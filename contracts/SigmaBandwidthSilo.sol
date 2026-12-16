// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import "@openzeppelin/contracts/access/Ownable.sol";
import "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

/// @title SIGMA Bandwidth Silo
/// @notice Records independently verified bandwidth credits and prevents double redemption.
///         A redemption request is an on-chain instruction to the connected bandwidth gateway;
///         actual network service must be provisioned and attested off-chain by that gateway.
contract SigmaBandwidthSilo is Ownable, ReentrancyGuard {
    struct BandwidthRequest {
        address requester;
        uint256 bytesRequested;
        uint64 createdAt;
        uint8 status; // 0=pending, 1=fulfilled, 2=cancelled
    }

    address public immutable sigmaToken;
    mapping(address => bool) public operators;
    mapping(address => uint256) public availableBytes;
    mapping(bytes32 => bool) public recordedTaskIds;
    mapping(bytes32 => BandwidthRequest) public requests;

    uint256 public totalCreditedBytes;
    uint256 public totalPendingBytes;
    uint256 public totalFulfilledBytes;

    event OperatorUpdated(address indexed operator, bool enabled);
    event BandwidthCredited(address indexed beneficiary, bytes32 indexed taskId, uint256 bytesCredited);
    event BandwidthRequested(address indexed requester, bytes32 indexed requestId, uint256 bytesRequested);
    event BandwidthProvisioned(address indexed requester, bytes32 indexed requestId, bytes32 serviceReceipt, uint256 bytesProvisioned);
    event BandwidthRequestCancelled(address indexed requester, bytes32 indexed requestId, uint256 bytesRestored, bytes32 reason);

    modifier onlyOperatorOrOwner() {
        require(msg.sender == owner() || operators[msg.sender], "not silo operator");
        _;
    }

    constructor(address token_, address owner_) Ownable(owner_) {
        require(token_ != address(0) && token_.code.length > 0, "invalid SIGMA token");
        sigmaToken = token_;
    }

    /// @notice Called only by the SIGMA contract after a verified mining proof succeeds.
    function recordVerifiedBandwidth(address beneficiary, uint256 verifiedBytes, bytes32 taskId) external {
        require(msg.sender == sigmaToken, "only SIGMA token");
        require(beneficiary != address(0) && verifiedBytes > 0 && taskId != bytes32(0), "invalid credit");
        require(!recordedTaskIds[taskId], "task already credited");
        recordedTaskIds[taskId] = true;
        availableBytes[beneficiary] += verifiedBytes;
        totalCreditedBytes += verifiedBytes;
        emit BandwidthCredited(beneficiary, taskId, verifiedBytes);
    }

    /// @notice Convert stored byte credits into a request for real bandwidth service.
    /// @dev Credits are debited immediately; only a gateway operator can mark service fulfilled.
    function requestBandwidth(uint256 bytesRequested, bytes32 requestId) external nonReentrant {
        require(bytesRequested > 0 && requestId != bytes32(0), "invalid request");
        require(requests[requestId].requester == address(0), "request already exists");
        availableBytes[msg.sender] -= bytesRequested;
        requests[requestId] = BandwidthRequest(msg.sender, bytesRequested, uint64(block.timestamp), 0);
        totalPendingBytes += bytesRequested;
        emit BandwidthRequested(msg.sender, requestId, bytesRequested);
    }

    /// @notice Gateway confirms only after it has actually provisioned the requested data service.
    function completeBandwidthRequest(bytes32 requestId, bytes32 serviceReceipt) external onlyOperatorOrOwner {
        BandwidthRequest storage r = requests[requestId];
        require(r.requester != address(0) && r.status == 0, "request not pending");
        require(serviceReceipt != bytes32(0), "missing service receipt");
        r.status = 1;
        totalPendingBytes -= r.bytesRequested;
        totalFulfilledBytes += r.bytesRequested;
        emit BandwidthProvisioned(r.requester, requestId, serviceReceipt, r.bytesRequested);
    }

    /// @notice Cancels an unfulfilled request and restores the user's byte credits.
    function cancelBandwidthRequest(bytes32 requestId, bytes32 reason) external nonReentrant {
        BandwidthRequest storage r = requests[requestId];
        require(r.requester != address(0) && r.status == 0, "request not pending");
        require(msg.sender == r.requester || msg.sender == owner() || operators[msg.sender], "not request authority");
        r.status = 2;
        totalPendingBytes -= r.bytesRequested;
        availableBytes[r.requester] += r.bytesRequested;
        emit BandwidthRequestCancelled(r.requester, requestId, r.bytesRequested, reason);
    }

    function setOperator(address operator, bool enabled) external onlyOwner {
        require(operator != address(0), "zero operator");
        operators[operator] = enabled;
        emit OperatorUpdated(operator, enabled);
    }
}
