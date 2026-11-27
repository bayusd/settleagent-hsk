// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "forge-std/Test.sol";
import "../src/SettleUSD.sol";
import "../src/SettlementReceipt.sol";

contract SettleUSDTest is Test {
    SettleUSD token;
    SettlementReceipt receipts;

    uint256 buyerKey = 0xB0B;
    uint256 otherKey = 0x0BAD;
    address buyer;
    address seller;

    function setUp() public {
        token = new SettleUSD();
        receipts = new SettlementReceipt();
        buyer = vm.addr(buyerKey);
        seller = vm.addr(otherKey);
        token.mint(buyer, 100_000_000); // 100 sUSD
    }

    function _auth(uint256 value, uint256 validAfter, uint256 validBefore, bytes32 nonce)
        internal
        view
        returns (uint8 v, bytes32 r, bytes32 s)
    {
        bytes32 digest = keccak256(
            abi.encodePacked(
                "\x19\x01",
                token.DOMAIN_SEPARATOR(),
                keccak256(
                    abi.encode(
                        token.TRANSFER_WITH_AUTHORIZATION_TYPEHASH(),
                        buyer,
                        seller,
                        value,
                        validAfter,
                        validBefore,
                        nonce
                    )
                )
            )
        );
        (v, r, s) = vm.sign(buyerKey, digest);
    }

    function testTransferWithAuthorization() public {
        bytes32 nonce = keccak256("n1");
        (uint8 v, bytes32 r, bytes32 s) = _auth(100_000, 0, block.timestamp + 3600, nonce);
        token.transferWithAuthorization(buyer, seller, 100_000, 0, block.timestamp + 3600, nonce, v, r, s);
        assertEq(token.balanceOf(seller), 100_000);
        assertTrue(token.authorizationState(buyer, nonce));
    }

    function testNonceReuseReverts() public {
        bytes32 nonce = keccak256("n1");
        (uint8 v, bytes32 r, bytes32 s) = _auth(100_000, 0, block.timestamp + 3600, nonce);
        token.transferWithAuthorization(buyer, seller, 100_000, 0, block.timestamp + 3600, nonce, v, r, s);
        vm.expectRevert("nonce used");
        token.transferWithAuthorization(buyer, seller, 100_000, 0, block.timestamp + 3600, nonce, v, r, s);
    }

    function testExpiredReverts() public {
        bytes32 nonce = keccak256("n2");
        (uint8 v, bytes32 r, bytes32 s) = _auth(100_000, 0, block.timestamp - 1, nonce);
        vm.expectRevert("expired");
        token.transferWithAuthorization(buyer, seller, 100_000, 0, block.timestamp - 1, nonce, v, r, s);
    }

    function testWrongSignerReverts() public {
        bytes32 nonce = keccak256("n3");
        bytes32 digest = keccak256(
            abi.encodePacked(
                "\x19\x01",
                token.DOMAIN_SEPARATOR(),
                keccak256(
                    abi.encode(
                        token.TRANSFER_WITH_AUTHORIZATION_TYPEHASH(),
                        buyer,
                        seller,
                        100_000,
                        0,
                        block.timestamp + 3600,
                        nonce
                    )
                )
            )
        );
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(otherKey, digest); // seller signs as buyer
        vm.expectRevert("bad signature");
        token.transferWithAuthorization(buyer, seller, 100_000, 0, block.timestamp + 3600, nonce, v, r, s);
    }

    function testReceiptRecordAndDuplicate() public {
        receipts.record("PAY-1", buyer, seller, address(token), 100_000, bytes32(uint256(0xabc)));
        assertEq(receipts.count(), 1);
        assertTrue(receipts.exists("PAY-1"));
        SettlementReceipt.Receipt memory rc = receipts.getReceipt("PAY-1");
        assertEq(rc.payer, buyer);
        assertEq(rc.amount, 100_000);
        vm.expectRevert("duplicate receipt");
        receipts.record("PAY-1", buyer, seller, address(token), 100_000, bytes32(uint256(0xabc)));
    }
}
