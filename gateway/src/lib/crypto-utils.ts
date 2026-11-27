import { createHash, createHmac, timingSafeEqual } from "node:crypto";

/** Canonical JSON per RFC 8785 (as used by HSP for cart_hash / HMAC body hash).
 *  Rules: object keys sorted lexicographically (recursive), arrays keep order,
 *  compact serialization, no whitespace. */
export function canonicalJSON(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return "[" + value.map(canonicalJSON).join(",") + "]";
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return "{" + keys.map((k) => JSON.stringify(k) + ":" + canonicalJSON(obj[k])).join(",") + "}";
}

export function sha256Hex(data: string | Buffer): string {
  return createHash("sha256").update(data).digest("hex");
}

export function cartHash(contents: unknown): string {
  return sha256Hex(canonicalJSON(contents));
}

export function base64urlEncode(buf: Buffer): string {
  return buf.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function base64urlDecode(s: string): Buffer {
  return Buffer.from(s.replace(/-/g, "+").replace(/_/g, "/"), "base64");
}

// ---------------------------------------------------------------- HMAC (HSP auth)
// message = "{METHOD}\n{PATH}\n{QUERY}\n{bodyHash}\n{timestamp}\n{nonce}"
// signature = hex(HMAC-SHA256(app_secret, message))
// bodyHash = hex(SHA256(canonicalJSON(body))) or "" for no body.

export interface HmacHeaders {
  appKey: string;
  signature: string;
  timestamp: string;
  nonce: string;
}

export function signHmac(
  appSecret: string,
  method: string,
  path: string,
  query: string,
  body: unknown | null,
  timestamp: number,
  nonce: string,
): string {
  const bodyHash = body === null ? "" : sha256Hex(canonicalJSON(body));
  const message = [method.toUpperCase(), path, query, bodyHash, String(timestamp), nonce].join("\n");
  return createHmac("sha256", appSecret).update(message).digest("hex");
}

const seenNonces = new Map<string, number>(); // nonce -> expiry epoch ms

export function verifyHmac(
  appKey: string,
  appSecret: string,
  expectedAppKey: string,
  method: string,
  path: string,
  query: string,
  body: unknown | null,
  headers: HmacHeaders,
): { ok: boolean; error?: string } {
  if (headers.appKey !== expectedAppKey) return { ok: false, error: "unknown app_key" };
  const now = Math.floor(Date.now() / 1000);
  const ts = Number(headers.timestamp);
  if (!Number.isFinite(ts) || Math.abs(now - ts) > 300) return { ok: false, error: "timestamp out of tolerance" };
  const nonceKey = `${appKey}:${headers.nonce}`;
  const prev = seenNonces.get(nonceKey);
  if (prev && prev > Date.now()) return { ok: false, error: "nonce replay" };
  const expected = signHmac(appSecret, method, path, query, body, ts, headers.nonce);
  const a = Buffer.from(expected);
  const b = Buffer.from(headers.signature || "");
  if (a.length !== b.length || !timingSafeEqual(a, b)) return { ok: false, error: "bad signature" };
  seenNonces.set(nonceKey, Date.now() + 300_000);
  return { ok: true };
}

// ------------------------------------------------------- Webhook signing (HSP)
// X-Signature: t=<unix_timestamp>,v1=<hmac_hex>
// message = timestamp + "." + raw_request_body ; key = app_secret
export function signWebhook(appSecret: string, rawBody: string): { header: string; timestamp: number } {
  const t = Math.floor(Date.now() / 1000);
  const v1 = createHmac("sha256", appSecret).update(`${t}.${rawBody}`).digest("hex");
  return { header: `t=${t},v1=${v1}`, timestamp: t };
}

export function verifyWebhook(appSecret: string, rawBody: string, header: string): boolean {
  const m = header.match(/t=(\d+),v1=([0-9a-f]+)/);
  if (!m) return false;
  const t = Number(m[1]);
  if (Math.abs(Math.floor(Date.now() / 1000) - t) > 300) return false;
  const expected = createHmac("sha256", appSecret).update(`${t}.${rawBody}`).digest("hex");
  const a = Buffer.from(expected);
  const b = Buffer.from(m[2]);
  return a.length === b.length && timingSafeEqual(a, b);
}
