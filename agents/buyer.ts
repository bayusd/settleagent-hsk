import fs from "node:fs";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { ethers } from "ethers";
import { config, buyerWallet } from "../gateway/src/config.js";
import { cartHash } from "../gateway/src/lib/crypto-utils.js";
import { verifyEs256kJwt } from "../gateway/src/lib/jwt.js";
import {
  getTokenDomain,
  verifyDomainSeparator,
  signTransferAuthorization,
} from "../gateway/src/lib/eip3009.js";

// ---------------------------------------------------------------- ProcureBot
// Buyer agent: discovers DataVendor via its A2A agent card, orders a service,
// verifies the HSP Cart Mandate (JWT + cart_hash + expiry + amount vs spend
// caps), then signs an EIP-3009 transferWithAuthorization and submits it to
// the HSP-compatible gateway. Spend policy: max 0.50 USDC per transaction,
// max 5.00 USDC per day (tracked in data/buyer-spend.json).

const PER_TX_MAX_USD = 0.5;
const DAILY_MAX_USD = 5.0;

interface SpendLog {
  day: string; // YYYY-MM-DD UTC
  totalUsd: number;
  txs: { at: string; payment_request_id: string; usd: number; tx_hash: string }[];
}

function spendFile(): string {
  return path.join(config.dataDir, "buyer-spend.json");
}

function loadSpend(): SpendLog {
  const today = new Date().toISOString().slice(0, 10);
  try {
    const s = JSON.parse(fs.readFileSync(spendFile(), "utf8")) as SpendLog;
    if (s.day === today) return s;
  } catch {
    /* fresh day */
  }
  return { day: today, totalUsd: 0, txs: [] };
}

function saveSpend(s: SpendLog): void {
  fs.mkdirSync(config.dataDir, { recursive: true });
  fs.writeFileSync(spendFile(), JSON.stringify(s, null, 2));
}

function parseArgs(): { service: string; seller: string; count: number } {
  const a = process.argv.slice(2);
  const get = (k: string, d: string): string => {
    const i = a.indexOf(k);
    return i >= 0 && a[i + 1] ? a[i + 1] : d;
  };
  return {
    service: get("--service", "hsk-market-brief"),
    seller: get("--seller", config.sellerBaseUrl),
    count: Number(get("--count", "1")),
  };
}

async function fetchJson(url: string, init?: RequestInit): Promise<unknown> {
  const r = await fetch(url, init);
  const j = (await r.json()) as { code?: number; msg?: string; data?: unknown };
  if (!r.ok) throw new Error(`HTTP ${r.status} from ${url}: ${JSON.stringify(j).slice(0, 300)}`);
  return j;
}

interface OrderData {
  service_id: string;
  cart_mandate_id: string;
  payment_request_id: string;
  flow_id: string;
  payment_url: string;
  cart_mandate: { contents: Record<string, unknown>; merchant_authorization: string };
  cart_hash: string;
}

async function settleOnce(serviceId: string, sellerBase: string, provider: ethers.Provider): Promise<Record<string, unknown>> {
  // 1. A2A discovery: agent card + catalog
  const card = (await fetchJson(`${sellerBase}/.well-known/agent-card.json`)) as {
    name: string;
    merchant: { name: string; address: string; pay_to: string };
    payment: { chain_id: number; token_address: string; token: string };
  };
  if (card.payment.chain_id !== config.chainId) throw new Error(`seller chain ${card.payment.chain_id} != ${config.chainId}`);
  if (card.payment.token_address.toLowerCase() !== config.tokenAddress.toLowerCase()) {
    throw new Error(`seller token ${card.payment.token_address} != ${config.tokenAddress}`);
  }
  const catalog = (await fetchJson(`${sellerBase}/catalog`)) as {
    services: { id: string; name: string; price_usd: string }[];
  };
  const service = catalog.services.find((s) => s.id === serviceId);
  if (!service) throw new Error(`service ${serviceId} not in catalog`);
  console.log(`[buyer] discovered ${card.name}; service=${service.name} price=${service.price_usd} ${config.tokenSymbol}`);

  // 2. Order -> Cart Mandate
  const orderRes = (await fetchJson(`${sellerBase}/order`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ service_id: serviceId }),
  })) as { data: OrderData };
  const order = orderRes.data;
  const { contents, merchant_authorization: jwt } = order.cart_mandate;

  // 3. VERIFY mandate before signing anything
  const v = verifyEs256kJwt(jwt, card.merchant.address);
  if (!v.ok) throw new Error(`mandate JWT rejected: ${v.error}`);
  if (v.claims!.aud !== "HashkeyMerchant") throw new Error("mandate aud mismatch");
  if (v.claims!.iss !== card.merchant.name || v.claims!.sub !== card.merchant.name) throw new Error("mandate iss/sub mismatch");
  if (v.claims!.exp * 1000 <= Date.now()) throw new Error("mandate JWT expired");
  if (v.claims!.cart_hash !== cartHash(contents)) throw new Error("cart_hash mismatch");
  if (v.claims!.cart_hash !== order.cart_hash) throw new Error("cart_hash != seller-advertised hash");
  if (Date.parse(String(contents.cart_expiry)) <= Date.now()) throw new Error("cart expired");
  const details = (contents.payment_request as Record<string, unknown>).details as Record<string, unknown>;
  const total = (details.total as Record<string, unknown>).amount as { currency: string; value: string };
  if (total.currency !== "USD") throw new Error("total currency != USD");
  if (total.value !== service.price_usd) throw new Error(`mandate total ${total.value} != catalog price ${service.price_usd}`);
  const amountUsd = Number(total.value);
  if (amountUsd > PER_TX_MAX_USD) throw new Error(`amount ${amountUsd} exceeds per-tx cap ${PER_TX_MAX_USD}`);
  const spend = loadSpend();
  if (spend.totalUsd + amountUsd > DAILY_MAX_USD) {
    throw new Error(`daily cap exceeded: spent ${spend.totalUsd} + ${amountUsd} > ${DAILY_MAX_USD}`);
  }
  console.log(`[buyer] mandate verified: cart=${order.cart_mandate_id} hash=${order.cart_hash.slice(0, 16)}... signer=${v.signer}`);

  // 4. EIP-3009 authorization (domain verified on-chain first)
  const domain = await getTokenDomain(provider, config.tokenAddress);
  const domainOk = await verifyDomainSeparator(provider, config.tokenAddress, domain);
  if (!domainOk) throw new Error("token DOMAIN_SEPARATOR mismatch — refusing to sign");
  const wallet = new ethers.Wallet(buyerWallet().privateKey, provider);
  const value = BigInt(Math.round(amountUsd * 10 ** config.tokenDecimals));
  const nowSec = Math.floor(Date.now() / 1000);
  const auth = await signTransferAuthorization(wallet, domain, {
    from: wallet.address,
    to: card.merchant.pay_to,
    value,
    validAfter: BigInt(nowSec - 60),
    validBefore: BigInt(nowSec + 3600),
    nonce: "0x" + randomBytes(32).toString("hex"),
  });
  console.log(`[buyer] signed EIP-3009: ${amountUsd} ${config.tokenSymbol} -> ${card.merchant.pay_to} nonce=${auth.nonce.slice(0, 12)}...`);

  // 5. Submit payment mandate to the gateway
  const payRes = (await fetchJson(`${config.gatewayBaseUrl}/api/v1/payment/pay-mandate`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      payment_mandate: { ...auth, payment_request_id: order.payment_request_id, request_id: `req_${randomBytes(8).toString("hex")}` },
    }),
  })) as { data: { flow_id: string; tx_signature: string; status: string } };
  const txHash = payRes.data.tx_signature;
  console.log(`[buyer] submitted: flow=${payRes.data.flow_id} tx=${txHash}`);
  console.log(`[buyer] explorer: ${config.explorerTx(txHash)}`);

  // 6. Poll the flow until terminal
  const deadline = Date.now() + 300_000;
  for (;;) {
    if (Date.now() > deadline) throw new Error("poll timeout waiting for finalization");
    const flow = (await fetchJson(`${config.gatewayBaseUrl}/api/v1/payment/flow/${order.flow_id}`)) as {
      data: { status: string; status_reason: string; tx_signature: string; receipt_tx_hash: string };
    };
    const st = flow.data.status;
    if (st === "payment-finalized" || st === "payment-failed") {
      if (st === "payment-failed") throw new Error(`settlement failed: ${flow.data.status_reason}`);
      spend.totalUsd += amountUsd;
      spend.txs.push({ at: new Date().toISOString(), payment_request_id: order.payment_request_id, usd: amountUsd, tx_hash: txHash });
      saveSpend(spend);
      return {
        service_id: serviceId,
        cart_mandate_id: order.cart_mandate_id,
        payment_request_id: order.payment_request_id,
        flow_id: order.flow_id,
        tx_hash: txHash,
        receipt_tx_hash: flow.data.receipt_tx_hash,
        status: st,
        amount_usd: total.value,
        explorer_tx: config.explorerTx(txHash),
        explorer_receipt_tx: flow.data.receipt_tx_hash ? config.explorerTx(flow.data.receipt_tx_hash) : "",
      };
    }
    await new Promise((r) => setTimeout(r, 3000));
  }
}

async function main(): Promise<void> {
  const { service, seller, count } = parseArgs();
  const provider = new ethers.JsonRpcProvider(config.rpcUrl);
  const wallet = new ethers.Wallet(buyerWallet().privateKey, provider);
  const token = new ethers.Contract(
    config.tokenAddress,
    ["function balanceOf(address) view returns (uint256)"],
    provider,
  );
  const bal: bigint = await token.balanceOf(wallet.address);
  console.log(`[buyer] wallet ${wallet.address} balance ${(Number(bal) / 10 ** config.tokenDecimals).toFixed(6)} ${config.tokenSymbol}`);
  const results: Record<string, unknown>[] = [];
  const services = count > 1
    ? ["hsk-market-brief", "hsk-whale-watch", "hsk-gas-report"].slice(0, count)
    : [service];
  for (const s of services) {
    console.log(`\n=== settlement: ${s} ===`);
    const r = await settleOnce(s, seller, provider);
    results.push(r);
    console.log(`[buyer] FINALIZED ${s} tx=${String(r.tx_hash)}`);
  }
  const out = path.join(config.dataDir, "demo-results.json");
  fs.mkdirSync(config.dataDir, { recursive: true });
  fs.writeFileSync(out, JSON.stringify(results, null, 2));
  console.log(`\n[buyer] ${results.length} settlement(s) finalized. Results: ${out}`);
}

void main().catch((e) => {
  console.error(`[buyer] FATAL: ${e instanceof Error ? e.message : String(e)}`);
  process.exit(1);
});
