import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { randomUUID, randomBytes } from "node:crypto";
import { config } from "../gateway/src/config.js";
import { cartHash, signHmac, verifyWebhook } from "../gateway/src/lib/crypto-utils.js";
import { signEs256kJwt } from "../gateway/src/lib/jwt.js";

// ---------------------------------------------------------------- DataVendor
// Seller agent: A2A agent card + service catalog + HSP Cart Mandate issuance.
// It is the "merchant backend": it builds the mandate, signs the ES256K JWT,
// and creates the order at the HSP-compatible gateway (HMAC auth).

export interface Service {
  id: string;
  name: string;
  description: string;
  price_usd: string; // "0.10"
  deliverable: string;
}

export const CATALOG: Service[] = [
  {
    id: "hsk-market-brief",
    name: "HSK On-Chain Market Brief",
    description: "Daily brief: HSK testnet activity, top movers, gas and block stats.",
    price_usd: "0.10",
    deliverable: "market-brief.md",
  },
  {
    id: "hsk-whale-watch",
    name: "HSK Whale Movement Digest",
    description: "Largest HSK testnet transfers in the last 1,000 blocks, ranked.",
    price_usd: "0.10",
    deliverable: "whale-digest.md",
  },
  {
    id: "hsk-gas-report",
    name: "HSK Gas & Activity Report",
    description: "Gas price distribution and transaction counts for the last 1,000 blocks.",
    price_usd: "0.10",
    deliverable: "gas-report.md",
  },
];

const AGENT_CARD = {
  protocolVersion: "0.3.0",
  name: "DataVendor",
  description: "Seller agent: on-chain HSK market intelligence, sold per-report via HSP Cart Mandates on HSK Chain testnet.",
  url: config.sellerBaseUrl,
  version: "1.0.0",
  provider: { organization: "SettleAgent", url: "https://github.com/bayusd/settleagent-hsk" },
  capabilities: { streaming: false, pushNotifications: true, stateTransitionHistory: false },
  defaultInputModes: ["text"],
  defaultOutputModes: ["text"],
  skills: CATALOG.map((s) => ({
    id: s.id,
    name: s.name,
    description: `${s.description} Price ${s.price_usd} ${config.tokenSymbol}.`,
    tags: ["hsk", "market-data", "a2a", "hsp", "x402"],
    examples: [`Buy the ${s.name} for ${s.price_usd} ${config.tokenSymbol}`],
  })),
  merchant: { name: config.merchantName, address: config.merchantAddress, pay_to: config.sellerAddress },
  payment: {
    protocol: "HSP / x402 v2",
    network: config.networkName,
    chain_id: config.chainId,
    token: config.tokenSymbol,
    token_address: config.tokenAddress,
    gateway: config.gatewayBaseUrl,
  },
};

function sendJson(res: http.ServerResponse, code: number, body: unknown): void {
  res.writeHead(code, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
}

function readBody(req: http.IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on("data", (c) => chunks.push(c as Buffer));
    req.on("end", () => {
      try {
        resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : null);
      } catch {
        reject(new Error("invalid json"));
      }
    });
    req.on("error", reject);
  });
}

async function createOrder(service: Service): Promise<Record<string, unknown>> {
  const now = new Date();
  const expiry = new Date(now.getTime() + 2 * 60 * 60 * 1000);
  const cartId = `ORDER-${now.toISOString().replace(/[-:.TZ]/g, "").slice(0, 14)}-${randomBytes(3).toString("hex").toUpperCase()}`;
  const payReqId = `PAY-REQ-${randomBytes(6).toString("hex").toUpperCase()}`;
  const contents = {
    id: cartId,
    user_cart_confirmation_required: true,
    payment_request: {
      method_data: [
        {
          supported_methods: "https://www.x402.org/",
          data: {
            x402Version: 2,
            network: config.networkName,
            chain_id: config.chainId,
            contract_address: config.tokenAddress,
            pay_to: config.sellerAddress,
            coin: config.tokenSymbol,
          },
        },
      ],
      details: {
        id: payReqId,
        display_items: [{ label: service.name, amount: { currency: "USD", value: service.price_usd } }],
        total: { label: "Total", amount: { currency: "USD", value: service.price_usd } },
      },
    },
    cart_expiry: expiry.toISOString().replace(/\.\d{3}Z$/, "Z"),
    merchant_name: config.merchantName,
  };
  const hash = cartHash(contents);
  const iat = Math.floor(Date.now() / 1000);
  const jwt = signEs256kJwt(config.merchantPrivateKey, {
    iss: config.merchantName,
    sub: config.merchantName,
    aud: "HashkeyMerchant",
    iat,
    exp: iat + 3600,
    jti: `JWT-${iat}-${randomBytes(6).toString("hex")}`,
    cart_hash: hash,
  });

  // HMAC-signed call to the gateway (HSP merchant API).
  const body = { cart_mandate: { contents, merchant_authorization: jwt } };
  const ts = Math.floor(Date.now() / 1000);
  const nonce = randomBytes(8).toString("hex");
  const sig = signHmac(config.appSecret, "POST", "/api/v1/merchant/orders", "", body, ts, nonce);
  const r = await fetch(`${config.gatewayBaseUrl}/api/v1/merchant/orders`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-app-key": config.appKey,
      "x-signature": sig,
      "x-timestamp": String(ts),
      "x-nonce": nonce,
    },
    body: JSON.stringify(body),
  });
  const out = (await r.json()) as { code: number; msg: string; data?: { payment_request_id: string; payment_url: string; multi_pay: boolean } };
  if (!r.ok || out.code !== 0) throw new Error(`gateway rejected order: ${JSON.stringify(out)}`);
  return {
    service_id: service.id,
    cart_mandate_id: cartId,
    payment_request_id: payReqId,
    flow_id: out.data!.payment_url.split("/flow/")[1],
    payment_url: out.data!.payment_url,
    cart_mandate: { contents, merchant_authorization: jwt },
    cart_hash: hash,
  };
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url || "/", "http://x");
    if (req.method === "GET" && url.pathname === "/.well-known/agent-card.json") {
      return sendJson(res, 200, AGENT_CARD);
    }
    if (req.method === "GET" && url.pathname === "/catalog") {
      return sendJson(res, 200, { merchant: config.merchantName, pay_to: config.sellerAddress, services: CATALOG });
    }
    if (req.method === "POST" && url.pathname === "/order") {
      const body = (await readBody(req)) as { service_id?: string };
      const service = CATALOG.find((s) => s.id === body?.service_id);
      if (!service) return sendJson(res, 404, { code: 10003, msg: `unknown service ${body?.service_id}` });
      const order = await createOrder(service);
      console.log(`[seller] order ${order.cart_mandate_id} service=${service.id} flow=${order.flow_id}`);
      return sendJson(res, 200, { code: 0, msg: "success", data: order });
    }
    if (req.method === "POST" && url.pathname === "/webhook") {
      const chunks: Buffer[] = [];
      req.on("data", (c) => chunks.push(c as Buffer));
      req.on("end", () => {
        const raw = Buffer.concat(chunks).toString("utf8");
        const ok = verifyWebhook(config.appSecret, raw, String(req.headers["x-signature"] || ""));
        let payload: Record<string, unknown> = {};
        try {
          payload = JSON.parse(raw);
        } catch {
          /* ignore */
        }
        const f = path.join(config.dataDir, "webhooks.json");
        let arr: unknown[] = [];
        try {
          arr = JSON.parse(fs.readFileSync(f, "utf8"));
        } catch {
          arr = [];
        }
        arr.push({ at: new Date().toISOString(), verified: ok, payload });
        fs.mkdirSync(config.dataDir, { recursive: true });
        fs.writeFileSync(f, JSON.stringify(arr, null, 2));
        console.log(`[seller] webhook ${String(payload.status)} ${String(payload.payment_request_id)} verified=${ok}`);
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ code: 0 }));
      });
      return;
    }
    return sendJson(res, 404, { code: 10003, msg: "not found" });
  } catch (e) {
    console.error(e);
    return sendJson(res, 500, { code: 10005, msg: String(e).slice(0, 300) });
  }
});

function main(): void {
  // Publish the agent card where the gateway dashboard can serve it too.
  fs.mkdirSync(config.dataDir, { recursive: true });
  fs.writeFileSync(path.join(config.dataDir, "agent-card.json"), JSON.stringify(AGENT_CARD, null, 2));
  server.listen(config.sellerPort, "127.0.0.1", () => {
    console.log(`[seller] DataVendor listening on ${config.sellerBaseUrl}`);
    console.log(`[seller] agent card: ${config.sellerBaseUrl}/.well-known/agent-card.json`);
  });
}

main();
