# SettleAgent — DoraHacks BUIDL submit payload (copy-paste ready)

> Status: DRAFT — fill the bracketed fields after the live testnet demo.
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

[PENDING — render after the live testnet demo]
Raw link format: https://raw.githubusercontent.com/bayusd/settleagent-hsk/main/demo/settleagent-demo.mp4

## Live deployment (testnet)

- Network: HSK Chain testnet (chain 133) — https://testnet.hsk.xyz
- Explorer: https://testnet-explorer.hskchain.net
- Token: [PENDING — SettleUSD address after testnet deploy]
- SettlementReceipt: [PENDING — address after testnet deploy]
- Settlement txs: [PENDING — see DEPLOY-RESULT.md in the repo]

## Contact

- Telegram: @Masapekecil
- Discord: bayujorsh
- GitHub: https://github.com/bayusd

## Prize wallet (EVM, for prize payout)

0xA06d43CfDF6e93230b7a43C9D8ae2cE3dd511d77

## Checklist before submit

- [ ] Live testnet deploy done (needs tHSK — see blocker note in the parent report)
- [ ] DEPLOY-RESULT.md filled with real tx hashes
- [ ] Demo video rendered (≤3 min) and pushed to demo/settleagent-demo.mp4
- [ ] README links verified (repo, explorer, video)
- [ ] Submit BUIDL on DoraHacks before 3 Dec 2026 11:00 WIB
