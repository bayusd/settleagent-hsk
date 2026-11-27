// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "forge-std/Script.sol";
import "../src/SettleUSD.sol";
import "../src/SettlementReceipt.sol";

/// @notice Deploys SettlementReceipt and (testnet-only) SettleUSD.
/// @dev Run: forge script script/Deploy.s.sol --rpc-url $RPC_URL --broadcast --private-key $RELAYER_KEY
///      SettleUSD is deployed ONLY when DEPLOY_STANDIN=1 (official USDC unavailable).
contract Deploy is Script {
    function run() external {
        uint256 key = vm.envUint("RELAYER_KEY");
        bool standin = vm.envOr("DEPLOY_STANDIN", uint256(0)) == 1;
        address buyer = vm.envAddress("BUYER_ADDRESS");

        vm.startBroadcast(key);

        SettlementReceipt receipts = new SettlementReceipt();
        console.log("SettlementReceipt:", address(receipts));

        if (standin) {
            SettleUSD token = new SettleUSD();
            console.log("SettleUSD:", address(token));
            // Fund the demo buyer with 100 sUSD (100_000_000 base units).
            token.mint(buyer, 100_000_000);
            console.log("Minted 100 sUSD to buyer:", buyer);
        }

        vm.stopBroadcast();
    }
}
