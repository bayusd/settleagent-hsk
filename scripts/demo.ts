import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { config } from "../gateway/src/config.js";

// ---------------------------------------------------------------- Demo runner
// Runs the full end-to-end demo against the configured chain:
//   1. starts the HSP-compatible gateway + DataVendor seller (if not running)
//   2. runs ProcureBot for 3 different services (3 settlements, 0.10 each)
//   3. writes DEPLOY-RESULT.md + data/demo-results.json
// Requires env: RPC_URL, TOKEN_ADDRESS, TOKEN_SYMBOL, RECEIPT_ADDRESS.
// Keys are read from ~/workspace/hsk-horizon/.keys/ (never from the repo).

const ROOT = path.resolve(import.meta.dirname, "..");

function log(msg: string): void {
  console.log(`[demo] ${msg}`);
}

async function waitUp(url: string, label: string, timeoutMs = 60_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(5000) });
      if (r.ok || r.status === 404) {
        log(`${label} up (${url})`);
        return;
      }
    } catch {
      /* not up yet */
    }
    if (Date.now() > deadline) throw new Error(`${label} did not come up at ${url}`);
    await new Promise((r) => setTimeout(r, 2000));
  }
}

function startProc(name: string, cmd: string, args: string[], env: NodeJS.ProcessEnv): ChildProcess {
  const p = spawn(cmd, args, { cwd: ROOT, env, stdio: ["ignore", "pipe", "pipe"] });
  p.stdout?.on("data", (d) => process.stdout.write(`[${name}] ${d}`));
  p.stderr?.on("data", (d) => process.stderr.write(`[${name}] ${d}`));
  return p;
}

async function runBuyer(count: number): Promise<unknown[]> {
  return new Promise((resolve, reject) => {
    const p = spawn("npx", ["tsx", "agents/buyer.ts", "--count", String(count)], {
      cwd: ROOT,
      env: process.env,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let out = "";
    let err = "";
    p.stdout?.on("data", (d) => {
      out += d;
      process.stdout.write(`[buyer] ${d}`);
    });
    p.stderr?.on("data", (d) => {
      err += d;
      process.stderr.write(`[buyer-err] ${d}`);
    });
    p.on("exit", (code) => {
      if (code !== 0) return reject(new Error(`buyer exited ${code}: ${err.slice(0, 500)}`));
      const f = path.join(config.dataDir, "demo-results.json");
      resolve(JSON.parse(fs.readFileSync(f, "utf8")) as unknown[]);
    });
  });
}

async function main(): Promise<void> {
  log(`chain ${config.chainId} rpc ${config.rpcUrl}`);
  log(`token ${config.tokenSymbol} ${config.tokenAddress}`);
  log(`receipt ${config.receiptAddress || "(none)"}`);
  if (!config.receiptAddress) throw new Error("RECEIPT_ADDRESS is required for the live demo");

  const env = { ...process.env };
  const children: ChildProcess[] = [];
  const stop = () => {
    for (const c of children) c.kill("SIGTERM");
  };
  process.on("SIGINT", () => {
    stop();
    process.exit(1);
  });

  // Gateway
  let gatewayUp = false;
  try {
    const r = await fetch(`${config.gatewayBaseUrl}/data.json`, { signal: AbortSignal.timeout(3000) });
    gatewayUp = r.ok;
  } catch {
    gatewayUp = false;
  }
  if (!gatewayUp) children.push(startProc("gateway", "npx", ["tsx", "gateway/src/gateway.ts"], env));
  await waitUp(`${config.gatewayBaseUrl}/data.json`, "gateway");

  // Seller
  let sellerUp = false;
  try {
    const r = await fetch(`${config.sellerBaseUrl}/catalog`, { signal: AbortSignal.timeout(3000) });
    sellerUp = r.ok;
  } catch {
    sellerUp = false;
  }
  if (!sellerUp) children.push(startProc("seller", "npx", ["tsx", "agents/seller.ts"], env));
  await waitUp(`${config.sellerBaseUrl}/catalog`, "seller");

  // 3 settlements
  const results = (await runBuyer(3)) as Record<string, unknown>[];
  const finalized = results.filter((r) => r.status === "payment-finalized");
  log(`${finalized.length}/${results.length} settlements finalized`);

  // DEPLOY-RESULT.md
  const lines = [
    "# SettleAgent — Live deployment result (HSK Chain testnet)",
    "",
    `Generated: ${new Date().toISOString()}`,
    `Network: ${config.networkName} (chain ${config.chainId}) — RPC ${config.rpcUrl}`,
    `Explorer: https://testnet-explorer.hskchain.net`,
    "",
    "## Contracts",
    "",
    `- Token: ${config.tokenSymbol} \`${config.tokenAddress}\` — ${config.explorerAddress(config.tokenAddress)}`,
    `- SettlementReceipt: \`${config.receiptAddress}\` — ${config.explorerAddress(config.receiptAddress)}`,
    "",
    "## Wallets (testnet only)",
    "",
    `- Merchant (DataVendor, ES256K JWT signer): \`${config.merchantAddress}\``,
    `- Seller payee: \`${config.sellerAddress}\``,
    `- Buyer (ProcureBot): \`${config.buyerAddress}\``,
    `- Gateway relayer (advances gas): \`${config.relayerAddress}\``,
    "",
    "## Settlements (live, on-chain)",
    "",
    ...results.map((r, i) => [
      `### ${i + 1}. ${String(r.service_id)} — ${String(r.amount_usd)} ${config.tokenSymbol}`,
      "",
      `- Cart mandate: \`${String(r.cart_mandate_id)}\``,
      `- Payment request: \`${String(r.payment_request_id)}\``,
      `- Flow: \`${String(r.flow_id)}\``,
      `- Status: \`${String(r.status)}\``,
      `- Settlement tx: \`${String(r.tx_hash)}\` — ${String(r.explorer_tx)}`,
      `- Receipt tx: \`${String(r.receipt_tx_hash)}\` — ${String(r.explorer_receipt_tx)}`,
      "",
    ].join("\n")),
    "## Notes",
    "",
    "- Gateway is an HSP-compatible implementation; official HSP QA credentials pending ops onboarding.",
    "- Token note: see README section 'Token note' for whether the official testnet USDC or the SettleUSD stand-in was used.",
    "",
  ];
  fs.writeFileSync(path.join(ROOT, "DEPLOY-RESULT.md"), lines.join("\n"));
  log("wrote DEPLOY-RESULT.md");
  stop();
  if (finalized.length !== 3) throw new Error(`only ${finalized.length}/3 settlements finalized`);
  log("DEMO OK: 3/3 settlements finalized on-chain");
}

void main().catch((e) => {
  console.error(`[demo] FATAL: ${e instanceof Error ? e.message : String(e)}`);
  process.exit(1);
});
