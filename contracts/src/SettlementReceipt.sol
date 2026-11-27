// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title SettlementReceipt
/// @notice On-chain receipt registry for SettleAgent (HSK Chain Horizon, Track 2).
/// @dev The HSP-compatible gateway calls `record` once a settlement reaches
///      `payment-finalized`. One receipt per payment_request_id; duplicates revert.
///      Receipts are the tamper-evident audit trail for A2A settlements.
contract SettlementReceipt {
    struct Receipt {
        string paymentRequestId;
        address payer;
        address payee;
        address token;
        uint256 amount;
        bytes32 txHash;
        uint256 timestamp;
    }

    mapping(string => Receipt) private _receipts;
    string[] private _ids;

    event ReceiptRecorded(
        string indexed paymentRequestId,
        address indexed payer,
        address indexed payee,
        address token,
        uint256 amount,
        bytes32 txHash,
        uint256 timestamp
    );

    /// @notice Record a finalized settlement receipt. Callable by anyone;
    ///         the gateway is the expected caller. `txHash` must be the real
    ///         on-chain transferWithAuthorization transaction hash.
    function record(
        string calldata paymentRequestId,
        address payer,
        address payee,
        address token,
        uint256 amount,
        bytes32 txHash
    ) external {
        require(bytes(paymentRequestId).length > 0, "empty id");
        require(bytes(_receipts[paymentRequestId].paymentRequestId).length == 0, "duplicate receipt");
        require(payer != address(0) && payee != address(0), "zero address");
        require(amount > 0, "zero amount");
        require(txHash != bytes32(0), "zero tx hash");

        _receipts[paymentRequestId] = Receipt({
            paymentRequestId: paymentRequestId,
            payer: payer,
            payee: payee,
            token: token,
            amount: amount,
            txHash: txHash,
            timestamp: block.timestamp
        });
        _ids.push(paymentRequestId);

        emit ReceiptRecorded(paymentRequestId, payer, payee, token, amount, txHash, block.timestamp);
    }

    function getReceipt(string calldata paymentRequestId) external view returns (Receipt memory) {
        require(bytes(_receipts[paymentRequestId].paymentRequestId).length > 0, "not found");
        return _receipts[paymentRequestId];
    }

    function exists(string calldata paymentRequestId) external view returns (bool) {
        return bytes(_receipts[paymentRequestId].paymentRequestId).length > 0;
    }

    function count() external view returns (uint256) {
        return _ids.length;
    }

    function idAt(uint256 index) external view returns (string memory) {
        return _ids[index];
    }
}
