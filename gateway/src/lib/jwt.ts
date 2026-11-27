import { ethers } from "ethers";
import { base64urlDecode, base64urlEncode } from "./crypto-utils.js";

/** ES256K JWT (secp256k1, SHA-256) as used by HSP `merchant_authorization`.
 *  JOSE signature is the raw 64-byte r||s concatenation (NOT DER). */

export interface CartJwtClaims {
  iss: string;
  sub: string;
  aud: string;
  iat: number;
  exp: number;
  jti: string;
  cart_hash: string;
}

export function signEs256kJwt(privateKey: string, claims: CartJwtClaims): string {
  const header = { alg: "ES256K", typ: "JWT" };
  const h = base64urlEncode(Buffer.from(JSON.stringify(header)));
  const p = base64urlEncode(Buffer.from(JSON.stringify(claims)));
  const signingInput = `${h}.${p}`;
  // ES256K signs SHA-256(signingInput) directly (no "\x19Ethereum Signed Message" prefix).
  const hash = ethers.sha256(ethers.toUtf8Bytes(signingInput));
  const wallet = new ethers.Wallet(privateKey);
  const sig = wallet.signingKey.sign(hash); // {r, s, v}
  const raw = Buffer.concat([
    Buffer.from(sig.r.slice(2).padStart(64, "0"), "hex"),
    Buffer.from(sig.s.slice(2).padStart(64, "0"), "hex"),
  ]);
  return `${signingInput}.${base64urlEncode(raw)}`;
}

export function verifyEs256kJwt(
  token: string,
  expectedMerchantAddress: string,
): { ok: boolean; claims?: CartJwtClaims; error?: string; signer?: string } {
  const parts = token.split(".");
  if (parts.length !== 3) return { ok: false, error: "malformed jwt" };
  let header: { alg?: string };
  let claims: CartJwtClaims;
  try {
    header = JSON.parse(base64urlDecode(parts[0]).toString("utf8"));
    claims = JSON.parse(base64urlDecode(parts[1]).toString("utf8"));
  } catch {
    return { ok: false, error: "bad jwt encoding" };
  }
  if (header.alg !== "ES256K") return { ok: false, error: `unsupported alg ${header.alg}` };
  const signingInput = `${parts[0]}.${parts[1]}`;
  const hash = ethers.sha256(ethers.toUtf8Bytes(signingInput));
  const raw = base64urlDecode(parts[2]);
  if (raw.length !== 64) return { ok: false, error: "bad signature length" };
  const r = "0x" + raw.subarray(0, 32).toString("hex");
  const s = "0x" + raw.subarray(32).toString("hex");
  // Try both recovery ids; the signer must match the registered merchant address.
  for (const v of [27, 28]) {
    try {
      const sig = ethers.Signature.from({ r, s, v });
      const recovered = ethers.SigningKey.recoverPublicKey(hash, sig);
      const addr = ethers.computeAddress(recovered);
      if (addr.toLowerCase() === expectedMerchantAddress.toLowerCase()) {
        return { ok: true, claims, signer: addr };
      }
    } catch {
      /* try next v */
    }
  }
  return { ok: false, error: "signature does not match merchant key" };
}
