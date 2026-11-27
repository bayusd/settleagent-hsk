#!/usr/bin/env bash
# One-command live testnet deploy + demo for SettleAgent.
#   bash scripts/deploy-testnet.sh
# Prerequisites:
#   - tHSK on the RELAYER wallet (claim at https://faucet.hashkeychain.net/faucet
#     or https://thirdweb.com/133/faucet — see ../FAUCET-CLAIM.md)
#   - keys in ~/workspace/hsk-horizon/.keys/ (buyer/seller/relayer/merchant/app.json)
# Output: DEPLOY-RESULT.md with real tx hashes + explorer links.
set -euo pipefail
export PATH="$HOME/.foundry/bin:$PATH"
ROOT="$HOME/workspace/hsk-horizon/settleagent"
KEYS="$HOME/workspace/hsk-horizon/.keys"
RPC_URL="https://testnet.hsk.xyz"
cd "$ROOT"

[ -d contracts/lib/forge-std ] || (cd contracts && forge install foundry-rs/forge-std >/dev/null 2>&1; cd "$ROOT")

RELAYER_KEY=$(python3 -c "import json;print(json.load(open('$KEYS/relayer.json'))['privateKey'])")
BUYER_ADDR=$(python3 -c "import json;print(json.load(open('$KEYS/buyer.json'))['address'])")
RELAYER_ADDR=$(python3 -c "import json;print(json.load(open('$KEYS/relayer.json'))['address'])")

echo "== balances =="
echo -n "relayer tHSK: "; cast balance "$RELAYER_ADDR" --rpc-url "$RPC_URL"
echo -n "buyer tHSK:   "; cast balance "$BUYER_ADDR" --rpc-url "$RPC_URL"
REL_BAL=$(cast balance "$RELAYER_ADDR" --rpc-url "$RPC_URL")
if [ "$REL_BAL" = "0" ]; then
  echo "FATAL: relayer has 0 tHSK — claim faucet first (see ../FAUCET-CLAIM.md)"
  exit 1
fi

echo "== deploy contracts =="
DEPLOY_OUT=$(cd contracts && RELAYER_KEY="$RELAYER_KEY" BUYER_ADDRESS="$BUYER_ADDR" DEPLOY_STANDIN=1 \
  forge script script/Deploy.s.sol --rpc-url "$RPC_URL" --broadcast 2>&1)
echo "$DEPLOY_OUT" | grep -E "SettlementReceipt:|SettleUSD:|Minted"
RECEIPT=$(echo "$DEPLOY_OUT" | grep "SettlementReceipt:" | awk '{print $2}')
TOKEN=$(echo "$DEPLOY_OUT" | grep "SettleUSD:" | awk '{print $2}')
[ -n "$RECEIPT" ] && [ -n "$TOKEN" ] || { echo "deploy parse failed"; echo "$DEPLOY_OUT" | tail -20; exit 1; }

echo "== verify source on explorer (best effort) =="
forge verify-contract "$RECEIPT" contracts/src/SettlementReceipt.sol:SettlementReceipt \
  --rpc-url "$RPC_URL" --verifier blockscout \
  --verifier-url "https://testnet-explorer.hskchain.net/api" 2>&1 | tail -2 || true
forge verify-contract "$TOKEN" contracts/src/SettleUSD.sol:SettleUSD \
  --rpc-url "$RPC_URL" --verifier blockscout \
  --verifier-url "https://testnet-explorer.hskchain.net/api" 2>&1 | tail -2 || true

echo "== run live demo (3 settlements) =="
RPC_URL="$RPC_URL" TOKEN_ADDRESS="$TOKEN" TOKEN_SYMBOL=sUSD RECEIPT_ADDRESS="$RECEIPT" \
  npx tsx scripts/demo.ts

echo ""
echo "DONE. See DEPLOY-RESULT.md"
echo "Receipt: $RECEIPT"
echo "Token:   $TOKEN"
