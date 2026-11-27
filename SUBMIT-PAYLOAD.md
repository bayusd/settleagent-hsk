# SettleAgent — DoraHacks BUIDL submit payload (copy-paste ready)

> Status: READY — live testnet demo done 28 Nov 2026 ~05:23 WIB (3/3 settlements finalized on-chain). Video rendered 89.6s, 1.8 MB.
> Submit via DoraHacks: https://dorahacks.io/hackathon/hskchainseoul/detail
> Deadline: Wednesday 3 Dec 2026, 11:00 WIB. Demo Day 5 Dec (online OK), results 6 Dec.

## Project name

SettleAgent

## Tagline (≤120 characters)

Two AI agents settling A2A on HSK Chain via the HSP protocol — mandates, EIP-3009, on-chain receipts.

## Track

Track 2: Agent Payments & A2A Settlement

## Description

SettleAgent is an end-to-end A2A settlement system on HSK Chain testnet built on the
HashKey Settlement Platform (HSP) protocol. DataVendor, a seller agent, publishes an
A2A agent card and sells on-chain market-intelligence reports (0.10 USDC each) by issuing
real HSP Cart Mandates: canonical JSON (RFC 8785) → SHA-256 cart_hash → ES256K JWT.
ProcureBot, a buyer agent, discovers the seller via its agent card, verifies the mandate
(JWT signature, cart_hash, expiry, amount vs spend caps of 0.50 USDC/tx and 5.00 USDC/day),
then signs an EIP-3009 transferWithAuthorization. An HSP-compatible gateway verifies the
mandate and the authorization on-chain, broadcasts the transfer, tracks the HSP payment
state machine to payment-finalized, records an on-chain receipt in the SettlementReceipt
contract, and delivers HMAC-signed webhooks. The dashboard shows every mandate, status
transition, settlement tx and receipt tx with explorer links.

Live demo: 3 consecutive settlements, all finalized on-chain (tx hashes in DEPLOY-RESULT.md).

Honest notes (also in the README): the gateway is an HSP-compatible implementation —
official HSP QA credentials require merchant onboarding via HashKey ops, which is pending;
and the demo settles in SettleUSD, a test-only EIP-3009 stand-in, because official HSK
testnet USDC has no public faucet — swapping to official USDC is a one-line config change.

## Repository

https://github.com/bayusd/settleagent-hsk

## Demo video

https://raw.githubusercontent.com/bayusd/settleagent-hsk/main/demo/settleagent-demo.mp4 (89.6s, 1280×720, 1.8 MB — rendered from live testnet data)

## Live deployment (testnet)

- Network: HSK Chain testnet (chain 133) — https://testnet.hsk.xyz
- Explorer: https://testnet-explorer.hskchain.net
- Token: SettleUSD (sUSD) `0xbA68Bc16a439a4df3498e008D9D55bc24231DbA5` — https://testnet-explorer.hskchain.net/address/0xbA68Bc16a439a4df3498e008D9D55bc24231DbA5
- SettlementReceipt: `0x83FdE742898644F0FD693e9F465923065B5b763E` — https://testnet-explorer.hskchain.net/address/0x83FdE742898644F0FD693e9F465923065B5b763E
- Settlement txs (all status 1, `payment-finalized` — full detail in DEPLOY-RESULT.md):
  - 0x1b47976694b1c6b2c6b04f4ef3f0f28976452346185113bf28750ada5cca9545 (receipt 0x49f7dc3416b916940cd2fe592c2cfe083e227e53d3cb73323fe47876ac863fad)
  - 0xdd9fe7ecf1b56796e749bca8e370572d6fa14f09c3512331b6cac29d6405805b (receipt 0xaba78f4b38de5f05f39bc3c1dfd62f8c5cc4f32a7889683950d3a7fdac64570a)
  - 0xf6d64cb3df7fcec6fdea615ee43ee2015ac5741ae3785d36c0808f2dc8589f8c (receipt 0xab4106a13bdef2a19d9f0a068820cd1c4ea5f6e54d068069671a402ced1d702c)
- Source verification on explorer: attempted — explorer API timed out (both in deploy script and manual retry); contracts deployed with on-chain code verified via `cast code` + all 6 receipts status 1.

## Contact

- Telegram: @Masapekecil
- Discord: bayujorsh
- GitHub: https://github.com/bayusd

## Prize wallet (EVM, for prize payout)

0xA06d43CfDF6e93230b7a43C9D8ae2cE3dd511d77

## Checklist before submit

- [x] Live testnet deploy done (28 Nov 2026 ~05:23 WIB — 3/3 settlements finalized)
- [x] DEPLOY-RESULT.md filled with real tx hashes
- [x] Demo video rendered (89.6s, ≤3 min) and pushed to demo/settleagent-demo.mp4
- [x] README links verified (repo, explorer, video)
- [ ] Submit BUIDL on DoraHacks before 3 Dec 2026 11:00 WIB
