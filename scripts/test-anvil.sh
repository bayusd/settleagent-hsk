#!/usr/bin/env bash
# Local end-to-end test on anvil (chain 133). Keys are read from
# ~/workspace/hsk-horizon/.keys/ and never printed.
set -euo pipefail
export PATH="$HOME/.foundry/bin:$PATH"
ROOT="$HOME/workspace/hsk-horizon/settleagent"
KEYS="$HOME/workspace/hsk-horizon/.keys"
cd "$ROOT"
[ -d contracts/lib/forge-std ] || (cd contracts && forge install foundry-rs/forge-std >/dev/null 2>&1)

RELAYER_KEY=$(python3 -c "import json;print(json.load(open('$KEYS/relayer.json'))['privateKey'])")
BUYER_ADDR=$(python3 -c "import json;print(json.load(open('$KEYS/buyer.json'))['address'])")
RELAYER_ADDR=$(python3 -c "import json;print(json.load(open('$KEYS/relayer.json'))['address'])")
SELLER_ADDR=$(python3 -c "import json;print(json.load(open('$KEYS/seller.json'))['address'])")

anvil --chain-id 133 --port 8545 --host 127.0.0.1 --block-time 2 > /tmp/anvil.log 2>&1 &
ANVIL_PID=$!
trap 'kill $ANVIL_PID 2>/dev/null; pkill -f "tsx gateway/src/gateway.ts" 2>/dev/null; pkill -f "tsx agents/seller.ts" 2>/dev/null; true' EXIT
sleep 3

# Fund the fresh wallets from anvil default account #0 (1 ETH each)
FUNDED_KEY=0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80
for A in "$BUYER_ADDR" "$RELAYER_ADDR" "$SELLER_ADDR"; do
  cast send "$A" --value 1ether --private-key "$FUNDED_KEY" --rpc-url http://127.0.0.1:8545 --json >/dev/null
done
echo "funded buyer/relayer/seller with 1 ETH each on anvil"

# Deploy contracts (stand-in token + receipt)
DEPLOY_OUT=$(cd contracts && RELAYER_KEY="$RELAYER_KEY" BUYER_ADDRESS="$BUYER_ADDR" DEPLOY_STANDIN=1 \
  forge script script/Deploy.s.sol --rpc-url http://127.0.0.1:8545 --broadcast 2>&1)
echo "$DEPLOY_OUT" | grep -E "SettlementReceipt:|SettleUSD:|Minted"
RECEIPT=$(echo "$DEPLOY_OUT" | grep "SettlementReceipt:" | awk '{print $2}')
TOKEN=$(echo "$DEPLOY_OUT" | grep "SettleUSD:" | awk '{print $2}')
echo "RECEIPT=$RECEIPT TOKEN=$TOKEN"
[ -n "$RECEIPT" ] && [ -n "$TOKEN" ] || { echo "deploy parse failed"; exit 1; }

export RPC_URL=http://127.0.0.1:8545
export TOKEN_ADDRESS="$TOKEN"
export TOKEN_SYMBOL=sUSD
export RECEIPT_ADDRESS="$RECEIPT"
export DATA_DIR="$ROOT/data-anvil"
rm -rf "$DATA_DIR"

npx tsx gateway/src/gateway.ts > /tmp/gateway.log 2>&1 &
sleep 4
npx tsx agents/seller.ts > /tmp/seller.log 2>&1 &
sleep 3

npx tsx agents/buyer.ts --count 3
echo "--- flows ---"
curl -s http://127.0.0.1:3000/data.json | python3 -c "
import json,sys
d=json.load(sys.stdin)
for f in d['flows']:
    print(f['payment_request_id'], f['status'], 'tx=', f['tx_signature'][:18], 'receipt_tx=', f['receipt_tx_hash'][:18])
print('total flows:', len(d['flows']))
"
