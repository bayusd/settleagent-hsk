# SettleAgent — Live deployment result (HSK Chain testnet)

Generated: 2026-11-27T22:23:11.205Z
Network: hashkey-testnet (chain 133) — RPC https://testnet.hsk.xyz
Explorer: https://testnet-explorer.hskchain.net

## Contracts

- Token: sUSD `0xbA68Bc16a439a4df3498e008D9D55bc24231DbA5` — https://testnet-explorer.hskchain.net/address/0xbA68Bc16a439a4df3498e008D9D55bc24231DbA5
- SettlementReceipt: `0x83FdE742898644F0FD693e9F465923065B5b763E` — https://testnet-explorer.hskchain.net/address/0x83FdE742898644F0FD693e9F465923065B5b763E

## Wallets (testnet only)

- Merchant (DataVendor, ES256K JWT signer): `0x079c4BB8406D9458Ddc38a20f4002e052148Df96`
- Seller payee: `0x2b04A729955B7A33548C44177112aDecC28aDD8D`
- Buyer (ProcureBot): `0xDF1446a367e102690C452A71AC85E2a5D157456b`
- Gateway relayer (advances gas): `0xC86a171e906c8a3d26AE441B964846433e3Fe4dE`

## Settlements (live, on-chain)

### 1. hsk-market-brief — 0.10 sUSD

- Cart mandate: `ORDER-20261127222120-C7F054`
- Payment request: `PAY-REQ-CBA86FC7B026`
- Flow: `54c623c2-359a-4a78-9c92-8e482841bb44`
- Status: `payment-finalized`
- Settlement tx: `0x1b47976694b1c6b2c6b04f4ef3f0f28976452346185113bf28750ada5cca9545` — https://testnet-explorer.hskchain.net/tx/0x1b47976694b1c6b2c6b04f4ef3f0f28976452346185113bf28750ada5cca9545
- Receipt tx: `0x49f7dc3416b916940cd2fe592c2cfe083e227e53d3cb73323fe47876ac863fad` — https://testnet-explorer.hskchain.net/tx/0x49f7dc3416b916940cd2fe592c2cfe083e227e53d3cb73323fe47876ac863fad

### 2. hsk-whale-watch — 0.10 sUSD

- Cart mandate: `ORDER-20261127222157-210C55`
- Payment request: `PAY-REQ-BB363D145240`
- Flow: `d52fc6d0-7bab-4a3b-a0d9-7dbe1ed58c13`
- Status: `payment-finalized`
- Settlement tx: `0xdd9fe7ecf1b56796e749bca8e370572d6fa14f09c3512331b6cac29d6405805b` — https://testnet-explorer.hskchain.net/tx/0xdd9fe7ecf1b56796e749bca8e370572d6fa14f09c3512331b6cac29d6405805b
- Receipt tx: `0xaba78f4b38de5f05f39bc3c1dfd62f8c5cc4f32a7889683950d3a7fdac64570a` — https://testnet-explorer.hskchain.net/tx/0xaba78f4b38de5f05f39bc3c1dfd62f8c5cc4f32a7889683950d3a7fdac64570a

### 3. hsk-gas-report — 0.10 sUSD

- Cart mandate: `ORDER-20261127222234-0718AF`
- Payment request: `PAY-REQ-2DF62C89520A`
- Flow: `b12884a8-ab3a-45ec-955f-6dfbe96b81f4`
- Status: `payment-finalized`
- Settlement tx: `0xf6d64cb3df7fcec6fdea615ee43ee2015ac5741ae3785d36c0808f2dc8589f8c` — https://testnet-explorer.hskchain.net/tx/0xf6d64cb3df7fcec6fdea615ee43ee2015ac5741ae3785d36c0808f2dc8589f8c
- Receipt tx: `0xab4106a13bdef2a19d9f0a068820cd1c4ea5f6e54d068069671a402ced1d702c` — https://testnet-explorer.hskchain.net/tx/0xab4106a13bdef2a19d9f0a068820cd1c4ea5f6e54d068069671a402ced1d702c

## Notes

- Gateway is an HSP-compatible implementation; official HSP QA credentials pending ops onboarding.
- Token note: see README section 'Token note' for whether the official testnet USDC or the SettleUSD stand-in was used.
