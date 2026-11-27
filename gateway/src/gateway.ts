import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { randomUUID, randomBytes } from "node:crypto";
import { ethers } from "ethers";
import { config } from "./config.js";
import { cartHash, canonicalJSON, signHmac, verifyHmac, signWebhook, type HmacHeaders } from "./lib/crypto-utils.js";
import { verifyEs256kJwt } from "./lib/jwt.js";
import {
  getTokenDomain,
  verifyDomainSeparator,
  recoverAuthSigner,
  TRANSFER_WITH_AUTHORIZATION_ABI,
  type Eip3009Auth,
  type TokenDomain,
} from "./lib/eip3009.js";
import * as store from "./store.js";
import type { PaymentRecord, PaymentStatus } from "./store.js";

const ROOT = path.resolve(import.meta.dirname, "..", "..");
const WEB_DIR = path.join(ROOT, "web");

const provider = new ethers.JsonRpcProvider(config.rpcUrl);
const relayer = new ethers.Wallet(config.relayerPrivateKey, provider);
const token = new ethers.Contract(config.tokenAddress, TRANSFER_WITH_AUTHORIZATION_ABI, provider);
const tokenRead = new ethers.Contract(
  config.tokenAddress,
  [
    "function balanceOf(address) view returns (uint256)",
    "function authorizationState(address,bytes32) view returns (bool)",
    "function DOMAIN_SEPARATOR() view returns (bytes32)",
  ],
  provider,
);
const receiptAbi = [
  "function record(string paymentRequestId,address payer,address payee,address token,uint256 amount,bytes32 txHash)",
  "function exists(string) view returns (bool)",
];
const receipt = config.receiptAddress
  ? new ethers.Contract(config.receiptAddress, receiptAbi, relayer)
  : null;

let tokenDomain: TokenDomain | null = null;

const RETRY_DELAYS_S = [60, 300, 900, 3600, 21600, 86400];

function nowIso(): string {
  return new Date().toISOString();
}

function sendJson(res: http.ServerResponse, code: number, body: unknown): void {
  const raw = JSON.stringify(body);
  res.writeHead(code, { "content-type": "application/json" });
  res.end(raw);
}

function err(res: http.ServerResponse, httpCode: number, code: number, msg: string): void {
  sendJson(res, httpCode, { code, msg, data: null });
}

function readBody(req: http.IncomingMessage): Promise<{ raw: string; json: unknown }> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on("data", (c) => chunks.push(c as Buffer));
    req.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8");
      try {
        resolve({ raw, json: raw ? JSON.parse(raw) : null });
      } catch {
        reject(new Error("invalid json"));
      }
    });
    req.on("error", reject);
  });
}

function hmacHeaders(req: http.IncomingMessage): HmacHeaders {
  return {
    appKey: String(req.headers["x-app-key"] || ""),
    signature: String(req.headers["x-signature"] || ""),
    timestamp: String(req.headers["x-timestamp"] || ""),
    nonce: String(req.headers["x-nonce"] || ""),
  };
}

// ------------------------------------------------------------ webhook delivery
function logWebhook(entry: unknown): void {
  const f = path.join(config.dataDir, "webhooks.json");
  let arr: unknown[] = [];
  try {
    arr = JSON.parse(fs.readFileSync(f, "utf8"));
  } catch {
    arr = [];
  }
  arr.push(entry);
  fs.mkdirSync(config.dataDir, { recursive: true });
  fs.writeFileSync(f, JSON.stringify(arr, null, 2));
}

async function deliverWebhook(rec: PaymentRecord, attempt = 0): Promise<void> {
  if (!config.webhookUrl) return;
  const payload = webhookPayload(rec);
  const raw = JSON.stringify(payload);
  const { header } = signWebhook(config.appSecret, raw);
  try {
    const r = await fetch(config.webhookUrl, {
      method: "POST",
      headers: { "content-type": "application/json", "x-signature": header },
      body: raw,
      signal: AbortSignal.timeout(10_000),
    });
    logWebhook({ at: nowIso(), payment_request_id: rec.payment_request_id, status: rec.status, attempt, http: r.status });
    if (!r.ok && attempt < RETRY_DELAYS_S.length) {
      setTimeout(() => void deliverWebhook(rec, attempt + 1), RETRY_DELAYS_S[attempt] * 1000);
    }
  } catch (e) {
    logWebhook({ at: nowIso(), payment_request_id: rec.payment_request_id, status: rec.status, attempt, error: String(e) });
    if (attempt < RETRY_DELAYS_S.length) {
      setTimeout(() => void deliverWebhook(rec, attempt + 1), RETRY_DELAYS_S[attempt] * 1000);
    }
  }
}

function webhookPayload(rec: PaymentRecord): Record<string, unknown> {
  return {
    event_type: "payment",
    payment_request_id: rec.payment_request_id,
    request_id: rec.request_id,
    cart_mandate_id: rec.content_id,
    payer_address: rec.payer_address,
    to_pay_address: rec.to_pay_address,
    amount: rec.pay_amount,
    order_amount: rec.order_amount,
    product_amount: rec.product_amount,
    pay_amount: rec.pay_amount,
    usd_amount: rec.usd_amount,
    gas_fee: rec.gas_fee,
    gas_fee_amount: rec.gas_fee_amount,
    gas_fee_advanced: rec.gas_fee_advanced,
    network_fee: rec.network_fee,
    service_fee: "0",
    base_fee: rec.base_fee,
    token: rec.token,
    token_address: rec.token_address,
    chain: rec.chain,
    network: rec.network,
    status: rec.status,
    created_at: rec.created_at,
    tx_signature: rec.tx_signature || undefined,
    included_at: rec.included_at || undefined,
    completed_at: rec.completed_at || undefined,
    status_reason: rec.status_reason,
  };
}

// ------------------------------------------------------------ order creation
async function handleCreateOrder(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
  const { raw, json } = await readBody(req);
  void raw;
  const url = new URL(req.url || "", "http://x");
  const auth = verifyHmac(config.appKey, config.appSecret, config.appKey, "POST", "/api/v1/merchant/orders", "", json, hmacHeaders(req));
  if (!auth.ok) return err(res, 401, 10002, `unauthorized: ${auth.error}`);
  const body = json as { cart_mandate?: { contents?: Record<string, unknown>; merchant_authorization?: string }; redirect_url?: string };
  const contents = body?.cart_mandate?.contents;
  const jwt = body?.cart_mandate?.merchant_authorization;
  if (!contents || typeof jwt !== "string") return err(res, 400, 10001, "cart_mandate.contents and merchant_authorization required");

  // 1. JWT: ES256K, merchant key, aud, expiry
  const v = verifyEs256kJwt(jwt, config.merchantAddress);
  if (!v.ok) return err(res, 401, 10002, `bad merchant_authorization: ${v.error}`);
  const claims = v.claims!;
  if (claims.aud !== "HashkeyMerchant") return err(res, 400, 10001, "jwt aud must be HashkeyMerchant");
  if (claims.iss !== config.merchantName || claims.sub !== config.merchantName) {
    return err(res, 400, 10001, "jwt iss/sub must be the merchant name");
  }
  const nowSec = Math.floor(Date.now() / 1000);
  if (claims.exp <= nowSec) return err(res, 400, 40001, "mandate expired");
  // 2. cart_hash over canonical contents
  if (claims.cart_hash !== cartHash(contents)) return err(res, 400, 10001, "cart_hash mismatch");
  // 3. amount validation: sum(display_items) == total; currency USD
  const pr = contents.payment_request as Record<string, unknown>;
  const details = pr?.details as Record<string, unknown>;
  const total = (details?.total as Record<string, unknown>)?.amount as Record<string, string>;
  if (!total || total.currency !== "USD") return err(res, 400, 10001, "details.total must be USD");
  const items = (details?.display_items as { amount: { currency: string; value: string } }[]) || [];
  const sum = items.reduce((a, it) => a + Number(it.amount.value), 0);
  if (items.length && Math.abs(sum - Number(total.value)) > 1e-9) {
    return err(res, 400, 10001, "display_items sum != total");
  }
  const methodData = (pr?.method_data as { data: { chain_id: number; contract_address: string; pay_to: string; coin: string } }[]) || [];
  const method = methodData[0];
  if (!method || method.data.chain_id !== config.chainId) return err(res, 400, 10001, "unsupported chain_id");
  if (method.data.contract_address.toLowerCase() !== config.tokenAddress.toLowerCase()) {
    return err(res, 400, 10001, "unsupported token contract");
  }
  const expiry = Date.parse(String(contents.cart_expiry));
  if (!Number.isFinite(expiry) || expiry <= Date.now()) return err(res, 400, 40001, "cart expired");

  const cartId = String(contents.id);
  const payReqId = String(details.id);
  if (store.findByCart(cartId).length > 0) return err(res, 409, 40001, "duplicate cart_mandate_id");
  const flowId = randomUUID();
  const created = nowIso();
  const rec: PaymentRecord = {
    content_id: cartId,
    payment_request_id: payReqId,
    request_id: "",
    flow_id: flowId,
    app_key: config.appKey,
    product_amount: total.value,
    order_amount: total.value,
    pay_amount: total.value,
    usd_product_amount: total.value,
    usd_additional_amount: "0",
    usd_amount: total.value,
    usd_amount_rate: "1",
    usd_pay_amount: total.value,
    token: method.data.coin,
    token_address: method.data.contract_address,
    payer_address: "",
    to_pay_address: method.data.pay_to,
    chain: `eip155:${config.chainId}`,
    network: config.networkName,
    extra_protocol: "eip3009",
    base_fee: "0",
    network_fee: "0",
    gas_fee: "0",
    gas_fee_amount: "0",
    gas_fee_advanced: true,
    gas_limit: 200000,
    status: "payment-required",
    status_reason: "awaiting payer authorization",
    tx_signature: "",
    receipt_tx_hash: "",
    deadline_time: new Date(expiry).toISOString(),
    created_at: created,
    updated_at: created,
    broadcast_at: "",
    included_at: "",
    completed_at: "",
    cart_mandate: contents,
    merchant_authorization: jwt,
    history: [{ status: "payment-required", at: created, note: "order created" }],
  };
  store.upsert(rec);
  sendJson(res, 200, {
    code: 0,
    msg: "success",
    data: {
      payment_request_id: payReqId,
      payment_url: `${config.gatewayBaseUrl}/flow/${flowId}`,
      multi_pay: false,
    },
  });
}

// ------------------------------------------------------------ pay-mandate
async function handlePayMandate(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
  const { json } = await readBody(req);
  const body = json as { payment_mandate?: Eip3009Auth & { payment_request_id: string; request_id: string } };
  const pm = body?.payment_mandate;
  if (!pm?.payment_request_id || !pm?.from || !pm?.nonce) {
    return err(res, 400, 10001, "payment_mandate incomplete");
  }
  const rec = store.findByPaymentRequest(pm.payment_request_id);
  if (!rec) return err(res, 404, 10003, "payment_request_id not found");
  if (rec.status !== "payment-required") return err(res, 400, 40001, `mandate in state ${rec.status}`);
  if (!tokenDomain) tokenDomain = await getTokenDomain(provider, config.tokenAddress);

  // 1. amount must equal the mandate total (USD 1:1, 6 decimals)
  const expected = BigInt(Math.round(Number(rec.usd_amount) * 10 ** config.tokenDecimals));
  if (BigInt(pm.value) !== expected) return err(res, 400, 10001, "amount != mandate total");
  // 2. payee must match mandate
  if (pm.to.toLowerCase() !== rec.to_pay_address.toLowerCase()) return err(res, 400, 10001, "payee mismatch");
  // 3. ecrecover signer == from
  let signer: string;
  try {
    signer = recoverAuthSigner(tokenDomain, pm);
  } catch {
    return err(res, 400, 10001, "bad eip-3009 signature");
  }
  if (signer.toLowerCase() !== pm.from.toLowerCase()) return err(res, 400, 10001, "signer != from");
  // 4. validity window
  const nowSec = Math.floor(Date.now() / 1000);
  if (nowSec <= Number(pm.validAfter) || nowSec >= Number(pm.validBefore)) {
    return err(res, 400, 40001, "authorization outside validity window");
  }
  // 5. nonce unused + balance
  if (await tokenRead.authorizationState(pm.from, pm.nonce)) return err(res, 400, 10004, "nonce already used");
  const bal: bigint = await tokenRead.balanceOf(pm.from);
  if (bal < BigInt(pm.value)) return err(res, 400, 10001, "insufficient token balance");

  rec.payer_address = pm.from;
  rec.request_id = pm.request_id || `req_${randomBytes(8).toString("hex")}`;
  store.touch(rec, "payment-submitted", "authorization received");
  store.touch(rec, "payment-verified", `ecrecover ok, signer ${signer}`);

  // 6. broadcast transferWithAuthorization (gateway advances gas)
  let tx: ethers.TransactionResponse;
  try {
    store.touch(rec, "payment-processing", "broadcasting transferWithAuthorization");
    const tokenWithSigner = token.connect(relayer) as ethers.Contract;
    tx = await (tokenWithSigner as unknown as {
      transferWithAuthorization(a: string, b: string, c: bigint, d: bigint, e: bigint, f: string, g: number, h: string, i: string): Promise<ethers.TransactionResponse>;
    }).transferWithAuthorization(
      pm.from, pm.to, BigInt(pm.value), BigInt(pm.validAfter), BigInt(pm.validBefore), pm.nonce, pm.v, pm.r, pm.s,
    );
  } catch (e) {
    store.touch(rec, "payment-failed", `broadcast failed: ${String(e).slice(0, 200)}`);
    await deliverWebhook(rec);
    return err(res, 500, 10005, `broadcast failed: ${String(e).slice(0, 200)}`);
  }
  rec.tx_signature = tx.hash;
  rec.broadcast_at = nowIso();
  store.upsert(rec);
  sendJson(res, 200, { code: 0, msg: "success", data: { flow_id: rec.flow_id, tx_signature: tx.hash, status: rec.status } });
  void trackPayment(rec.flow_id, tx.hash);
}

// ------------------------------------------------------------ confirmation tracker
async function trackPayment(flowId: string, txHash: string): Promise<void> {
  const rec = store.findByFlow(flowId);
  if (!rec) return;
  try {
    for (;;) {
      const receiptTx = await provider.getTransactionReceipt(txHash);
      if (receiptTx) {
        if (receiptTx.status === 0) {
          store.touch(rec, "payment-failed", "on-chain tx reverted");
          await deliverWebhook(rec);
          return;
        }
        const tip = await provider.getBlockNumber();
        const confs = tip - receiptTx.blockNumber + 1;
        if (rec.status === "payment-processing" || rec.status === "payment-verified" || rec.status === "payment-submitted") {
          rec.included_at = nowIso();
          store.touch(rec, "payment-included", `block ${receiptTx.blockNumber}, ${confs} confs`);
          await deliverWebhook(rec);
        }
        if (confs >= config.safeConfs && rec.status === "payment-included") {
          store.touch(rec, "payment-safe", `${confs} confirmations`);
          await deliverWebhook(rec);
        }
        if (confs >= config.finalConfs && rec.status === "payment-safe") {
          // Record the on-chain receipt, then finalize.
          if (receipt) {
            try {
              const rtx = await receipt.record(
                rec.payment_request_id, rec.payer_address, rec.to_pay_address,
                rec.token_address, BigInt(Math.round(Number(rec.usd_amount) * 10 ** config.tokenDecimals)),
                txHash,
              );
              await rtx.wait(1);
              rec.receipt_tx_hash = rtx.hash;
            } catch (e) {
              store.touch(rec, "payment-failed", `receipt record failed: ${String(e).slice(0, 200)}`);
              await deliverWebhook(rec);
              return;
            }
          }
          rec.completed_at = nowIso();
          store.touch(rec, "payment-finalized", `finalized at ${confs} confirmations`);
          await deliverWebhook(rec);
          return;
        }
      }
      await new Promise<void>((r) => setTimeout(r, 2000));
    }
  } catch (e) {
    const r2 = store.findByFlow(flowId);
    if (r2 && r2.status !== "payment-finalized") {
      store.touch(r2, "payment-failed", `tracker error: ${String(e).slice(0, 200)}`);
      await deliverWebhook(r2);
    }
  }
}

// ------------------------------------------------------------ queries
function publicRecord(rec: PaymentRecord): Record<string, unknown> {
  const { cart_mandate, merchant_authorization, history, ...rest } = rec;
  void cart_mandate;
  void merchant_authorization;
  void history;
  return rest;
}

async function handleQueryPayments(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
  const url = new URL(req.url || "", "http://x");
  const q = url.searchParams.toString();
  const auth = verifyHmac(config.appKey, config.appSecret, config.appKey, "GET", "/api/v1/merchant/payments", q, null, hmacHeaders(req));
  if (!auth.ok) return err(res, 401, 10002, `unauthorized: ${auth.error}`);
  const cartId = url.searchParams.get("cart_mandate_id");
  const payReqId = url.searchParams.get("payment_request_id");
  const flowId = url.searchParams.get("flow_id");
  if ([cartId, payReqId, flowId].filter(Boolean).length !== 1) {
    return err(res, 400, 10001, "exactly one of cart_mandate_id, payment_request_id, flow_id required");
  }
  if (cartId) {
    const list = store.findByCart(cartId).map(publicRecord);
    return sendJson(res, 200, { code: 0, msg: "success", data: list });
  }
  const rec = payReqId ? store.findByPaymentRequest(payReqId) : store.findByFlow(flowId!);
  if (!rec) return err(res, 404, 10003, "not found");
  return sendJson(res, 200, { code: 0, msg: "success", data: publicRecord(rec) });
}

// ------------------------------------------------------------ static / dashboard
function serveFile(res: http.ServerResponse, file: string, type: string): void {
  try {
    const data = fs.readFileSync(file);
    res.writeHead(200, { "content-type": type });
    res.end(data);
  } catch {
    res.writeHead(404);
    res.end("not found");
  }
}

function dashboardData(): Record<string, unknown> {
  const flows = store.loadAll().map((r) => {
    const { merchant_authorization, ...rest } = r as PaymentRecord & { merchant_authorization: string };
    void merchant_authorization;
    return {
      ...rest,
      explorer_tx: r.tx_signature ? config.explorerTx(r.tx_signature) : "",
      explorer_receipt_tx: r.receipt_tx_hash ? config.explorerTx(r.receipt_tx_hash) : "",
      explorer_payer: r.payer_address ? config.explorerAddress(r.payer_address) : "",
      explorer_payee: r.to_pay_address ? config.explorerAddress(r.to_pay_address) : "",
    };
  });
  return {
    generated_at: nowIso(),
    network: { name: config.networkName, chain_id: config.chainId, rpc: config.rpcUrl },
    token: { address: config.tokenAddress, symbol: config.tokenSymbol, decimals: config.tokenDecimals, explorer: config.explorerAddress(config.tokenAddress) },
    receipt_contract: config.receiptAddress ? { address: config.receiptAddress, explorer: config.explorerAddress(config.receiptAddress) } : null,
    merchant: { name: config.merchantName, address: config.merchantAddress, seller_address: config.sellerAddress },
    gateway: "HSP-compatible (official HSP QA credentials pending ops onboarding)",
    flows,
  };
}

// ------------------------------------------------------------ server
const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url || "/", "http://x");
    if (req.method === "POST" && url.pathname === "/api/v1/merchant/orders") return await handleCreateOrder(req, res);
    if (req.method === "POST" && url.pathname === "/api/v1/payment/pay-mandate") return await handlePayMandate(req, res);
    if (req.method === "GET" && url.pathname === "/api/v1/merchant/payments") return await handleQueryPayments(req, res);
    if (req.method === "GET" && url.pathname.startsWith("/api/v1/payment/flow/")) {
      const id = url.pathname.split("/").pop()!;
      const rec = store.findByFlow(id);
      if (!rec) return err(res, 404, 10003, "flow not found");
      return sendJson(res, 200, { code: 0, msg: "success", data: publicRecord(rec) });
    }
    if (req.method === "GET" && url.pathname === "/data.json") return sendJson(res, 200, dashboardData());
    if (req.method === "GET" && (url.pathname === "/" || url.pathname === "/index.html")) {
      return serveFile(res, path.join(WEB_DIR, "index.html"), "text/html");
    }
    if (req.method === "GET" && url.pathname === "/.well-known/agent-card.json") {
      const f = path.join(config.dataDir, "agent-card.json");
      if (fs.existsSync(f)) return serveFile(res, f, "application/json");
      return err(res, 404, 10003, "agent card not registered yet");
    }
    return err(res, 404, 10003, "not found");
  } catch (e) {
    console.error(e);
    return err(res, 500, 10005, String(e).slice(0, 300));
  }
});

async function main(): Promise<void> {
  tokenDomain = await getTokenDomain(provider, config.tokenAddress);
  const ok = await verifyDomainSeparator(provider, config.tokenAddress, tokenDomain);
  console.log(`[gateway] token ${config.tokenSymbol} ${config.tokenAddress} domain ok=${ok} chain=${tokenDomain.chainId} name=${tokenDomain.name} v=${tokenDomain.version}`);
  console.log(`[gateway] relayer ${relayer.address} receipt=${config.receiptAddress || "(none — set RECEIPT_ADDRESS)"}`);
  server.listen(config.gatewayPort, "127.0.0.1", () => {
    console.log(`[gateway] listening on ${config.gatewayBaseUrl}`);
  });
}

void main();
