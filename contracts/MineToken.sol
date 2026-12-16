// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import "@openzeppelin/contracts/token/ERC20/extensions/ERC20Permit.sol";
import "@openzeppelin/contracts/utils/cryptography/SignatureChecker.sol";
import "@openzeppelin/contracts/access/Ownable.sol";
import "@openzeppelin/contracts/utils/Pausable.sol";

/// SIGMA issuance is based exclusively on independently attested network service.
/// No CPU hash puzzle, nonce search, GPU work or local processor benchmark can mint tokens.
contract MineToken is ERC20, ERC20Permit, Ownable, Pausable {
    uint256 public constant BYTES_PER_GIB = 1_073_741_824;
    uint256 public constant INITIAL_SIGMA_PER_GIB = 50 ether;
    /// @notice Fixed mUSD reference allocation: 1 MetaMask USD per verified GiB, in 6-decimal micro-mUSD.
    /// @dev This is an accounting reference only, not an on-chain mUSD transfer or funded payout.
    uint256 public constant REFERENCE_MUSD_MICRO_PER_GIB = 1_000_000;
    /// @notice Derived initial reference ratio: 0.02 mUSD per SIGMA (20,000 micro-mUSD).
    uint256 public constant REFERENCE_MUSD_MICRO_PER_SIGMA = 20_000;
    uint256 public constant MAX_PROOF_WINDOW = 15 minutes;
    uint256 public constant MAX_QUALITY_BPS = 10_000;

    bytes32 private constant NETWORK_PROOF_TYPEHASH = keccak256(
        "NetworkProof(bytes32 taskId,address miner,uint256 verifiedBytes,uint32 durationSeconds,uint16 qualityBps,uint64 issuedAt,uint64 expiresAt,uint256 nonce)"
    );

    uint256 public immutable maxSupply;
    /// @notice Initial SIGMA reward rate per verified GiB, before bandwidth-based halvings.
    uint256 public immutable initialReward;
    /// @notice Number of verified GiB per reward halving era.
    uint256 public immutable halvingInterval;
    uint32 public minimumSessionSeconds;
    uint16 public minimumQualityBps;
    uint256 public maxBytesPerProof;

    uint256 public totalVerifiedBytes;
    uint256 public proofCount;
    mapping(address => bool) public verifiers;
    mapping(address => uint256) public networkNonces;
    mapping(bytes32 => bool) public usedTaskIds;

    event NetworkVerifierUpdated(address indexed verifier, bool enabled);
    event NetworkPolicyUpdated(uint256 maxBytesPerProof, uint32 minimumSessionSeconds, uint16 minimumQualityBps);
    event NetworkContributionMined(
        bytes32 indexed taskId, address indexed miner, address indexed verifier,
        uint256 verifiedBytes, uint32 durationSeconds, uint16 qualityBps, uint256 reward, uint256 totalVerifiedBytes, uint256 referenceMusdMicros
    );

    constructor(
        string memory n,
        string memory s,
        uint256 cap,
        uint256 rewardPerGiB,
        uint256 halvingGiB,
        uint32 minSessionSeconds,
        uint16 minQualityBps
    ) ERC20(n, s) ERC20Permit(n) Ownable(msg.sender) {
        require(cap > 0 && rewardPerGiB == INITIAL_SIGMA_PER_GIB && halvingGiB > 0, "bad economics");
        require(minSessionSeconds > 0 && minQualityBps <= MAX_QUALITY_BPS, "bad network policy");
        maxSupply = cap;
        initialReward = rewardPerGiB;
        halvingInterval = halvingGiB;
        minimumSessionSeconds = minSessionSeconds;
        minimumQualityBps = minQualityBps;
        maxBytesPerProof = BYTES_PER_GIB;
    }

    /// @notice Current SIGMA reward rate per GiB of independently verified traffic.
    function currentReward() public view returns (uint256) {
        uint256 era = totalVerifiedBytes / (halvingInterval * BYTES_PER_GIB);
        if (era >= 256) return 0;
        return initialReward >> era;
    }

    /// @notice mUSD reference allocation for verified bytes, in mUSD's 6-decimal base units.
    /// @dev This view function does not transfer or promise mUSD; payouts require the separate funded Linea treasury.
    function referenceMusdMicrosForBytes(uint256 verifiedBytes) external view returns (uint256) {
        // Includes the current emission rate and remaining supply cap.
        return referenceMusdMicrosForReward(rewardForBytes(verifiedBytes));
    }

    /// @notice Exact mUSD reference amount corresponding to a SIGMA reward, in micro-mUSD.
    function referenceMusdMicrosForReward(uint256 sigmaReward) public pure returns (uint256) {
        return sigmaReward * REFERENCE_MUSD_MICRO_PER_SIGMA / 1 ether;
    }

    /// @notice Reward for verified bytes. A proof that crosses a halving boundary is paid
    /// at each era's own rate, so no proof can claim the old rate for bytes past the boundary.
    function rewardForBytes(uint256 verifiedBytes) public view returns (uint256) {
        uint256 left = maxSupply - totalSupply();
        uint256 eraSize = halvingInterval * BYTES_PER_GIB;
        uint256 position = totalVerifiedBytes;
        uint256 remaining = verifiedBytes;
        uint256 reward;
        while (remaining > 0 && reward < left) {
            uint256 era = position / eraSize;
            if (era >= 256) break;
            uint256 rate = initialReward >> era;
            if (rate == 0) break;
            uint256 room = eraSize - (position % eraSize);
            uint256 chunk = remaining < room ? remaining : room;
            reward += rate * chunk / BYTES_PER_GIB;
            position += chunk;
            remaining -= chunk;
        }
        return reward < left ? reward : left;
    }

    /// @notice Emergency stop for new issuance. Transfers and staking are never paused.
    function pause() external onlyOwner { _pause(); }
    function unpause() external onlyOwner { _unpause(); }

    function setVerifier(address verifier, bool enabled) external onlyOwner {
        require(verifier != address(0), "zero verifier");
        verifiers[verifier] = enabled;
        emit NetworkVerifierUpdated(verifier, enabled);
    }

    function setNetworkPolicy(uint256 maxBytes, uint32 minSessionSeconds, uint16 minQualityBps) external onlyOwner {
        require(maxBytes > 0 && maxBytes <= 1_099_511_627_776, "invalid byte cap");
        require(minSessionSeconds > 0 && minQualityBps <= MAX_QUALITY_BPS, "invalid policy");
        maxBytesPerProof = maxBytes;
        require(minSessionSeconds >= minimumSessionSeconds && minQualityBps >= minimumQualityBps, "policy cannot be weakened");
        minimumSessionSeconds = minSessionSeconds;
        minimumQualityBps = minQualityBps;
        emit NetworkPolicyUpdated(maxBytes, minSessionSeconds, minQualityBps);
    }

    struct NetworkProof {
        bytes32 taskId;
        address miner;
        uint256 verifiedBytes;
        uint32 durationSeconds;
        uint16 qualityBps;
        uint64 issuedAt;
        uint64 expiresAt;
        uint256 nonce;
    }

    function submitNetworkProof(
        NetworkProof calldata proof,
        address verifier,
        bytes calldata signature
    ) external whenNotPaused {
        require(proof.miner != address(0) && proof.taskId != bytes32(0), "invalid identity");
        require(verifiers[verifier], "untrusted verifier");
        require(!usedTaskIds[proof.taskId], "task already used");
        require(proof.nonce == networkNonces[proof.miner], "invalid network nonce");
        require(proof.verifiedBytes > 0 && proof.verifiedBytes <= maxBytesPerProof, "invalid byte count");
        require(proof.durationSeconds >= minimumSessionSeconds, "session too short");
        require(proof.qualityBps >= minimumQualityBps && proof.qualityBps <= MAX_QUALITY_BPS, "quality below threshold");
        require(proof.issuedAt <= block.timestamp && proof.expiresAt > block.timestamp, "proof not active");
        require(proof.expiresAt > proof.issuedAt && proof.expiresAt - proof.issuedAt <= MAX_PROOF_WINDOW, "invalid proof window");

        bytes32 structHash = keccak256(abi.encode(
            NETWORK_PROOF_TYPEHASH, proof.taskId, proof.miner, proof.verifiedBytes,
            proof.durationSeconds, proof.qualityBps, proof.issuedAt, proof.expiresAt, proof.nonce
        ));
        bytes32 digest = _hashTypedDataV4(structHash);
        require(SignatureChecker.isValidSignatureNow(verifier, digest, signature), "invalid verifier signature");

        uint256 reward = rewardForBytes(proof.verifiedBytes);
        require(reward > 0, "reward exhausted or below precision");

        usedTaskIds[proof.taskId] = true;
        networkNonces[proof.miner] = proof.nonce + 1;
        totalVerifiedBytes += proof.verifiedBytes;
        proofCount += 1;
        _mint(proof.miner, reward);

        emit NetworkContributionMined(
            proof.taskId, proof.miner, verifier, proof.verifiedBytes,
            proof.durationSeconds, proof.qualityBps, reward, totalVerifiedBytes,
            referenceMusdMicrosForReward(reward)
        );
    }

    /// @dev Retained only to give older clients a clear failure instead of silently using CPU mining.
    function mine(uint256) external pure { revert("CPU mining disabled; network proof required"); }
    function mineFor(address, uint256) external pure { revert("CPU mining disabled; network proof required"); }
    function mineWithSig(address, uint256, uint256, uint256, bytes calldata) external pure {
        revert("CPU mining disabled; network proof required");
    }
}
