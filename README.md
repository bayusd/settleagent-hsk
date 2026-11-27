# SettleAgent — A2A Agent Payments on HSK Chain

Two AI agents settling automatically on **HSK Chain testnet** via the **HSP (HashKey Settlement Platform)** protocol.

Built for the **HSK Chain Horizon Hackathon (Seoul, DoraHacks)** — **Track 2: Agent Payments & A2A Settlement**.

- **Seller agent — DataVendor**: publishes an A2A agent card (`/.well-known/agent-card.json`), sells on-chain market-intelligence reports (0.10 USDC each), and issues real HSP Cart Mandates (canonical JSON RFC 8785 → SHA-256 `cart_hash` → ES256K JWT).
- **Buyer agent — ProcureBot**: discovers the seller via its agent card, verifies the mandate (JWT + `cart_hash` + expiry + amount vs spend caps: max 0.50 USDC/tx, max 5.00 USDC/day), then signs an **EIP-3009 `transferWithAuthorization`** and submits it to the gateway.
- **Gateway — HSP-compatible**: verifies the mandate JWT and the EIP-3009 authorization (ecrecover against the token's on-chain domain separator), broadcasts `transferWithAuthorization` to HSK testnet, tracks the HSP payment state machine (`payment-required → submitted → verified → processing → included → safe → finalized`), records an on-chain receipt, and delivers HMAC-signed webhooks.

Live demo: **3 consecutive settlements, all finalized on-chain** (see [`DEPLOY-RESULT.md`](DEPLOY-RESULT.md)).

- **Demo video (89.6s):** [`demo/settleagent-demo.mp4`](demo/settleagent-demo.mp4) — rendered from the live testnet run.
- **Deployed contracts (HSK testnet, chain 133):** SettleUSD `0xbA68Bc16a439a4df3498e008D9D55bc24231DbA5`, SettlementReceipt `0x83FdE742898644F0FD693e9F465923065B5b763E` — [explorer](https://testnet-explorer.hskchain.net).

## Architecture

```
ProcureBot (buyer)                DataVendor (seller)              HSP-compatible gateway
  │  1. GET /.well-known/agent-card.json + /catalog
  │ ──────────────────────────────────────────────► │
  │  2. POST /order (service_id)                     │
  │ ──────────────────────────────────────────────► │── builds Cart Mandate contents
  │                                                  │   canonical JSON → cart_hash
  │                                                  │   ES256K JWT (aud "HashkeyMerchant")
  │                                                  │── POST /api/v1/merchant/orders (HMAC) ──► │ verifies JWT + cart_hash
  │  3. mandate + payment_url ◄───────────────────── │   creates flow (payment-required)
  │  4. verify mandate (JWT/cart_hash/expiry/caps)   │
  │  5. sign EIP-3009 transferWithAuthorization      │
  │ ───────────────────────────────────────────────────────────────────────────────► │ POST /api/v1/payment/pay-mandate
  │                                                    verifies auth (ecrecover, nonce,
  │                                                    window, balance, amount)
  │                                                    broadcasts tx, tracks confirmations
  │                                                    records SettlementReceipt on-chain
  │                                                    webhook → seller (HMAC t=,v1=)
  │  6. poll GET /api/v1/payment/flow/:id → payment-finalized
```

## Contracts (Foundry, `contracts/`)

| Contract | Purpose |
|---|---|
| `SettlementReceipt.sol` | On-chain receipt registry. One receipt per `payment_request_id` (payer, payee, token, amount, settlement tx hash, timestamp). Written by the gateway at finalization. |
| `SettleUSD.sol` | **Test-only EIP-3009 stand-in token** (see [Token note](#token-note)). Same EIP-3009 interface as USDC; swapping to official USDC is a one-line config change. |

## Repo layout

```
contracts/   Foundry project (src, test, script/Deploy.s.sol)
gateway/     HSP-compatible gateway (Node/TS, no framework)
             src/gateway.ts  — merchant + payment APIs, state machine, webhooks
             src/config.ts   — env + key loading (keys live OUTSIDE the repo)
             src/store.ts    — JSON flow store
             src/lib/        — canonical JSON, ES256K JWT, EIP-3009, HMAC
agents/      seller.ts (DataVendor) · buyer.ts (ProcureBot)
web/         Static dashboard (served by the gateway at /)
scripts/     demo.ts (3-settlement live demo) · test-anvil.sh (local e2e)
docs/        HSP research notes
```

## Quick start (local, anvil)

```bash
npm install
cd contracts && forge install foundry-rs/forge-std && cd ..   # one-time
bash scripts/test-anvil.sh   # deploys contracts on anvil (chain 133), runs 3 settlements
```

The script funds fresh test wallets, deploys `SettlementReceipt` + `SettleUSD`,
starts the gateway + seller, and runs ProcureBot 3×. All 3 settlements must end
`payment-finalized` with a settlement tx and a receipt tx.

## Run on HSK testnet

```bash
# 1. Keys (fresh testnet wallets, mode 600) live in ../.keys/ — never in the repo:
#    buyer.json, seller.json, relayer.json, merchant.json, app.json
#    { "address": "0x...", "privateKey": "0x..." }
#    Generate with: cast wallet new --json

# 2. Deploy contracts (relayer pays gas; needs tHSK — see faucet note below)
cd contracts
RELAYER_KEY=$RELAYER_KEY BUYER_ADDRESS=$BUYER_ADDRESS DEPLOY_STANDIN=1 \
  forge script script/Deploy.s.sol --rpc-url https://testnet.hsk.xyz --broadcast

# 3. Run the live demo (needs TOKEN_ADDRESS + RECEIPT_ADDRESS from step 2)
cd ..
RPC_URL=https://testnet.hsk.xyz TOKEN_ADDRESS=<SettleUSD> TOKEN_SYMBOL=sUSD \
  RECEIPT_ADDRESS=<SettlementReceipt> npx tsx scripts/demo.ts
# → writes DEPLOY-RESULT.md with tx hashes + explorer links
```

Gateway: http://127.0.0.1:3000 · Seller: http://127.0.0.1:3001 · Dashboard: http://127.0.0.1:3000/

## Token note — read this before judging the demo

The HSP spec's official HSK-testnet USDC is `0x8FE3cB719Ee4410E236Cd6b72ab1fCDC06eF53c6`
(6 decimals, EIP-3009, Circle FiatToken proxy). It has **no public faucet** and its
supply is minter-gated, so no test USDC is obtainable headless — the same wall every
team in this track hits. The demo therefore settles in **`SettleUSD` (sUSD)**, a
test-only EIP-3009 token deployed by this project that implements the **exact same
`transferWithAuthorization` / domain-separator interface**. The gateway verifies the
domain separator **on-chain from whichever token is configured**, so pointing
`TOKEN_ADDRESS` at the official USDC contract is a one-line change and the whole
flow (mandate → EIP-3009 → receipt) runs byte-identically. No mock transactions are
used anywhere: every settlement is a real testnet transaction.

## Gateway note — honest limitation

The official HSP QA endpoint (`merchant-qa.hashkeymerchant.com`) requires merchant
onboarding via HashKey ops (email invite + `app_key`/`app_secret` from the console),
which cannot be obtained headlessly. This repo therefore ships an **HSP-compatible
gateway implementation** built faithfully from the public HSP specification
(HMAC auth, ES256K JWT mandates, x402 v2 method data, EIP-3009, the HSP payment
state machine, HMAC webhooks). Swapping to the official gateway is a config change
only. **This is not the official HashKey gateway and the README does not claim it is.**

## Testnet funds

- **tHSK (gas)**: official faucet https://faucet.hashkeychain.net/faucet
  (`POST /api/faucet/drip`, reCAPTCHA v2 + public HMAC) or thirdweb
  https://thirdweb.com/133/faucet (0.01 tHSK / 24h, wallet connect). Gas is ~1 gwei,
  so 0.01 tHSK covers ~150 transactions.
- **Test USDC**: no public faucet (see Token note). Stand-in `SettleUSD` is used.

## HSP protocol implemented

- Cart Mandate: `contents` (x402 v2 `method_data`, `details.total` USD, `cart_expiry`),
  canonical JSON (RFC 8785) → SHA-256 `cart_hash`, ES256K JWT (`iss`/`sub` merchant,
  `aud` `"HashkeyMerchant"`, `iat`/`exp`/`jti`/`cart_hash`).
- Merchant API auth: HMAC-SHA256 (`X-App-Key`, `X-Signature`, `X-Timestamp`, `X-Nonce`),
  ±300s skew, nonce anti-replay.
- Payment: EIP-3009 `transferWithAuthorization`, gateway-verified (ecrecover,
  nonce-unused, validity window, balance, amount == mandate total).
- State machine: `payment-required → submitted → verified → processing → included
  → safe (5 confs) → finalized (12 confs)` + `payment-failed`; receipt recorded
  on-chain at finalization.
- Webhooks: `X-Signature: t=<ts>,v1=<hmac>`, retries 1m/5m/15m/1h/6h/24h.
- APIs mirror HSP: `POST /api/v1/merchant/orders`, `GET /api/v1/merchant/payments`,
  `POST /api/v1/payment/pay-mandate`, `GET /api/v1/payment/flow/:id`.

## Hackathon

- Event: HSK Chain Horizon Hackathon Seoul (DoraHacks) — Track 2, total 12,000 USDT.
- Deadline: 3 Dec 2026 11:00 WIB. Demo Day 5 Dec, results 6 Dec.
- Testnet only. Mainnet deploy only if the project wins (per rules).

## License

MIT — see [LICENSE](LICENSE).
