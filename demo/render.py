#!/usr/bin/env python3
"""Render the SettleAgent demo video (<=3 min) from REAL live testnet data.

Scenes are 1280x720 PIL slides; narration is synthesized with /opt/hatch/bin/tts.
Every address / tx hash / status shown comes from DEPLOY-RESULT.md and
data/demo-results.json of the live testnet run. No mocks, no placeholders:
the script REFUSES to render if DEPLOY-RESULT.md still contains PENDING.
Output: demo/settleagent-demo.mp4
"""
import json
import os
import re
import subprocess
import sys

from PIL import Image, ImageDraw, ImageFont

W, H = 1280, 720
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "demo")
FRAMES = os.path.join(OUT, "frames")
AUDIO = os.path.join(OUT, "audio")
os.makedirs(FRAMES, exist_ok=True)
os.makedirs(AUDIO, exist_ok=True)

BG = (11, 18, 32)
TEAL = (45, 212, 191)
AMBER = (251, 191, 36)
GREEN = (52, 211, 153)
WHITE = (241, 245, 249)
MUTED = (148, 163, 184)
LINE = (51, 65, 85)

F_TITLE = "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"
F_BODY = "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"
F_MONO = "/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf"


def font(path, size):
    return ImageFont.truetype(path, size)


def wrap(draw, text, fnt, max_w):
    words, lines, cur = text.split(), [], ""
    for w in words:
        t = (cur + " " + w).strip()
        if draw.textlength(t, font=fnt) <= max_w:
            cur = t
        else:
            if cur:
                lines.append(cur)
            cur = w
    if cur:
        lines.append(cur)
    return lines


def short(h):
    return h[:10] + "..." + h[-8:] if len(h) > 20 else h


def load_facts():
    result_md = os.path.join(ROOT, "DEPLOY-RESULT.md")
    if not os.path.exists(result_md):
        sys.exit("FATAL: DEPLOY-RESULT.md missing — run scripts/demo.ts on testnet first")
    md = open(result_md).read()
    if "PENDING" in md:
        sys.exit("FATAL: DEPLOY-RESULT.md still contains PENDING — live testnet demo not done yet")
    token = re.search(r"Token: \S+ `([^`]+)`", md).group(1)
    receipt = re.search(r"SettlementReceipt: `([^`]+)`", md).group(1)
    txs = re.findall(r"Settlement tx: `([^`]+)`", md)
    rtxs = re.findall(r"Receipt tx: `([^`]+)`", md)
    results = json.load(open(os.path.join(ROOT, "data", "demo-results.json")))
    assert len(txs) >= 3 and len(rtxs) >= 3 and len(results) >= 3, "need 3 finalized settlements"
    return {"token": token, "receipt": receipt, "txs": txs, "rtxs": rtxs, "results": results}


def render(scene, idx, total):
    img = Image.new("RGB", (W, H), BG)
    d = ImageDraw.Draw(img)
    d.rectangle([0, 0, W, 6], fill=TEAL)
    d.text((80, 44), scene["kicker"], font=font(F_MONO, 24), fill=TEAL)
    y = 84
    for line in wrap(d, scene["title"], font(F_TITLE, 46), 1120):
        d.text((80, y), line, font=font(F_TITLE, 46), fill=WHITE)
        y += 56
    y += 14
    for item in scene.get("body", []):
        kind = item[0]
        if kind == "text":
            for line in wrap(d, item[1], font(F_BODY, 27), 1120):
                d.text((80, y), line, font=font(F_BODY, 27), fill=(203, 213, 225))
                y += 38
            y += 8
        elif kind == "mono":
            for line in wrap(d, item[1], font(F_MONO, 21), 1120):
                d.text((80, y), line, font=font(F_MONO, 21), fill=MUTED)
                y += 30
            y += 8
        elif kind == "addr":
            d.text((80, y), item[1], font=font(F_MONO, 24), fill=AMBER)
            d.text((80, y + 34), item[2], font=font(F_MONO, 23), fill=WHITE)
            y += 76
        elif kind == "big":
            d.text((80, y), item[1], font=font(F_TITLE, 40), fill=item[2])
            y += 56
    d.line([80, H - 64, W - 80, H - 64], fill=LINE, width=2)
    d.text((80, H - 48), "SETTLEAGENT  ·  HSK CHAIN TESTNET 133  ·  TRACK 2", font=font(F_MONO, 20), fill=MUTED)
    d.text((W - 80 - d.textlength(f"{idx}/{total}", font=font(F_MONO, 20)), H - 48),
           f"{idx}/{total}", font=font(F_MONO, 20), fill=MUTED)
    path = os.path.join(FRAMES, f"scene{idx:02d}.png")
    img.save(path)
    return path


def tts(text, out):
    r = subprocess.run(["/opt/hatch/bin/tts", "speak", "--text", text,
                        "--language", "en", "--format", "wav", "--output", out],
                       capture_output=True, text=True, timeout=180)
    if r.returncode != 0:
        print("TTS FAILED:", r.stdout[-500:], r.stderr[-500:])
        raise SystemExit(1)
    with open(out, "rb") as f:
        data = f.read()
    idx = data.find(b"RIFF")
    if idx > 0:
        with open(out, "wb") as f:
            f.write(data[idx:])


def duration(path):
    r = subprocess.run(["ffprobe", "-v", "quiet", "-show_entries", "format=duration",
                        "-of", "json", path], capture_output=True, text=True)
    return float(json.loads(r.stdout)["format"]["duration"])


def main():
    f = load_facts()
    tx1, tx2, tx3 = (short(t) for t in f["txs"][:3])
    rtx1 = short(f["rtxs"][0])
    scenes = [
        {"kicker": "HSK CHAIN HORIZON  ·  TRACK 2: AGENT PAYMENTS & A2A SETTLEMENT",
         "title": "SettleAgent",
         "body": [("big", "Two AI agents. Real settlement. On-chain receipts.", TEAL),
                  ("text", "A2A agent payments on HSK Chain testnet, built on the HashKey Settlement Platform protocol."),
                  ("mono", "Chain 133  ·  HSP Cart Mandates  ·  EIP-3009  ·  Solo entry by bayusd")],
         "narr": "SettleAgent. Two AI agents settling payments automatically on HSK Chain testnet, using the HashKey Settlement Platform protocol."},
        {"kicker": "THE PROBLEM",
         "title": "Agents work together — but can't pay each other",
         "body": [("text", "One agent produces market intelligence. Another needs it. Today there is no standard way for agents to agree on price, authorize payment, and prove settlement happened."),
                  ("big", "SettleAgent gives agents a payment protocol.", WHITE)],
         "narr": "Agents work together, but they cannot pay each other. There is no standard way to agree on a price, authorize a payment, and prove the settlement happened. SettleAgent gives agents a payment protocol."},
        {"kicker": "THE AGENTS",
         "title": "DataVendor sells. ProcureBot buys.",
         "body": [("addr", "DataVendor (seller)", "A2A agent card + catalog  ·  3 reports at 0.10 USDC each"),
                  ("addr", "ProcureBot (buyer)", "Discovers via agent card  ·  spend caps 0.50 / tx, 5.00 / day"),
                  ("addr", "HSP gateway", "Verifies mandates + authorizations  ·  broadcasts  ·  tracks finality")],
         "narr": "DataVendor is the seller agent. It publishes an agent card and a catalog of three reports at ten cents each. ProcureBot is the buyer. It discovers the seller, checks the price against its spend caps, and pays. The gateway verifies everything and broadcasts."},
        {"kicker": "STEP 1  ·  CART MANDATE",
         "title": "The seller issues a real HSP Cart Mandate",
         "body": [("mono", "contents: x402 v2  ·  network hashkey-testnet  ·  chain 133"),
                  ("mono", "canonical JSON (RFC 8785)  →  SHA-256 cart_hash"),
                  ("mono", "ES256K JWT  ·  aud \"HashkeyMerchant\"  ·  signed by the merchant key"),
                  ("text", "The buyer verifies the JWT, the cart hash, the expiry, and the amount — before signing anything.")],
         "narr": "Step one: the seller issues a real HSP cart mandate. Canonical JSON is hashed, and the merchant signs an ES256K JWT. The buyer verifies the signature, the hash, the expiry, and the amount before signing anything."},
        {"kicker": "STEP 2  ·  EIP-3009 AUTHORIZATION",
         "title": "The buyer signs — the gateway settles",
         "body": [("mono", f"settlement tx 1: {tx1}"),
                  ("mono", f"settlement tx 2: {tx2}"),
                  ("mono", f"settlement tx 3: {tx3}"),
                  ("text", "Each payment is a transferWithAuthorization, verified on-chain against the token's domain separator and broadcast by the gateway.")],
         "narr": "Step two: the buyer signs an EIP-3009 transfer authorization. The gateway verifies the signature against the token's on-chain domain, then broadcasts the transfer. Three settlements, three confirmed transactions."},
        {"kicker": "STEP 3  ·  FINALIZED + RECEIPT",
         "title": "Finalized — with an on-chain receipt",
         "body": [("mono", "payment-required → submitted → verified → processing"),
                  ("mono", "→ included → safe → payment-finalized"),
                  ("addr", "Receipt tx (settlement 1)", rtx1),
                  ("text", "At finalization the gateway records a receipt in the SettlementReceipt contract — the tamper-evident audit trail.")],
         "narr": "Step three: each payment moves through the HSP state machine to payment finalized, and the gateway records a receipt on chain. That receipt is the tamper-evident audit trail for the settlement."},
        {"kicker": "DEPLOYED LIVE  ·  HSK TESTNET 133",
         "title": "Contracts, dashboard, and code",
         "body": [("addr", "Token (sUSD)", f["token"]),
                  ("addr", "SettlementReceipt", f["receipt"]),
                  ("addr", "Repo", "github.com/bayusd/settleagent-hsk"),
                  ("mono", "Dashboard: gateway /data.json  ·  explorer: testnet-explorer.hskchain.net")],
         "narr": "Everything is deployed live on HSK testnet, with the contracts, the dashboard, and the code all public."},
        {"kicker": "HSK CHAIN HORIZON  ·  TRACK 2",
         "title": "SettleAgent",
         "body": [("big", "Agents that can pay each other — with proof.", TEAL),
                  ("text", "Solo entry by bayusd  ·  Telegram @Masapekecil  ·  Discord bayujorsh"),
                  ("mono", "Testnet only. No real value moved.")],
         "narr": "SettleAgent. Agents that can pay each other, with proof. Built for the HSK Chain Horizon hackathon, track two."},
    ]
    total = len(scenes)
    segs = []
    for i, s in enumerate(scenes, 1):
        png = render(s, i, total)
        wav = os.path.join(AUDIO, f"scene{i:02d}.wav")
        tts(s["narr"], wav)
        dur = duration(wav) + 0.6
        seg = os.path.join(OUT, f"seg{i:02d}.mp4")
        subprocess.run(["ffmpeg", "-y", "-v", "error", "-loop", "1", "-i", png, "-i", wav,
                        "-t", f"{dur:.2f}", "-c:v", "libx264", "-pix_fmt", "yuv420p",
                        "-r", "24", "-c:a", "aac", "-b:a", "128k", "-shortest", seg], check=True)
        segs.append(seg)
        print(f"scene {i}/{total}: audio {dur - 0.6:.1f}s -> {seg}")
    lst = os.path.join(OUT, "concat.txt")
    with open(lst, "w") as f:
        for seg in segs:
            f.write(f"file '{seg}'\n")
    final = os.path.join(OUT, "settleagent-demo.mp4")
    subprocess.run(["ffmpeg", "-y", "-v", "error", "-f", "concat", "-safe", "0",
                    "-i", lst, "-c", "copy", final], check=True)
    d = duration(final)
    print(f"FINAL: {final}  {d:.1f}s  {os.path.getsize(final)/1e6:.1f} MB")
    if d > 180:
        sys.exit(f"FATAL: video {d:.0f}s exceeds the 3-minute limit")


if __name__ == "__main__":
    main()
