// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import "@openzeppelin/contracts/token/ERC20/extensions/ERC20Permit.sol";
import "@openzeppelin/contracts/token/ERC20/extensions/ERC20Burnable.sol";
import "@openzeppelin/contracts/utils/cryptography/SignatureChecker.sol";
import "@openzeppelin/contracts/access/Ownable.sol";
import "@openzeppelin/contracts/utils/Pausable.sol";

interface ISigmaBandwidthSilo {
    function recordVerifiedBandwidth(address beneficiary, uint256 verifiedBytes, bytes32 taskId) external;
}

/// @title SIGMA - fixed-supply network-data token for Kaia
/// @notice The complete 21,000,000 SIGMA supply is minted once to this contract's reserve.
///         Mining rewards are transfers from the pre-minted mining allocation, never new minting.
///         No public or privileged mint function exists.
contract MineToken is ERC20, ERC20Permit, ERC20Burnable, Ownable {
    uint256 public constant BYTES_PER_GIB = 1_073_741_824;
    uint256 public constant INITIAL_SIGMA_PER_GIB = 1 ether;
    uint256 public constant REFERENCE_MUSD_MICRO_PER_GIB = 1_000_000_000;
    uint256 public constant REFERENCE_USDT_MICRO_PER_GIB = 1_000_000_000;
    uint256 public constant REFERENCE_MUSD_MICRO_PER_SIGMA = 1_000_000_000;
    uint256 public constant REFERENCE_USDT_MICRO_PER_SIGMA = 1_000_000_000;
    uint256 public constant MAX_PROOF_WINDOW = 15 minutes;
    uint256 public constant MAX_QUALITY_BPS = 10_000;
    uint256 public constant FIXED_MAX_SUPPLY = 21_000_000 ether;
    uint256 public constant MINING_ALLOCATION_BPS = 4_500;

    bytes32 private constant NETWORK_PROOF_TYPEHASH = keccak256(
        "NetworkProof(bytes32 taskId,address miner,uint256 verifiedBytes,uint32 durationSeconds,uint16 qualityBps,uint64 issuedAt,uint64 expiresAt,uint256 nonce)"
    );

    uint256 public immutable maxSupply;
    uint256 public immutable halvingInterval;
    uint32 public minimumSessionSeconds;
    uint16 public minimumQualityBps;
    uint256 public maxBytesPerProof;

    uint256 public totalVerifiedBytes;
    uint256 public proofCount;
    uint256 public miningReserveRemaining;
    uint256 public ecosystemReserveRemaining;
    address public bandwidthSilo;

    mapping(address => bool) public verifiers;
    mapping(address => bool) public authorizedMiningApplications;
    mapping(address => uint256) public networkNonces;
    mapping(bytes32 => bool) public usedTaskIds;

    event NetworkVerifierUpdated(address indexed verifier, bool enabled);
    event MiningApplicationUpdated(address indexed application, bool enabled);
    event NetworkPolicyUpdated(uint256 maxBytesPerProof, uint32 minimumSessionSeconds, uint16 minimumQualityBps);
    event BandwidthSiloUpdated(address indexed silo);
    event EcosystemReserveReleased(address indexed recipient, uint256 amount);
    event NetworkContributionMined(
        bytes32 indexed taskId, address indexed miner, address indexed verifier,
        uint256 verifiedBytes, uint32 durationSeconds, uint16 qualityBps,
        uint256 reward, uint256 totalVerifiedBytes,
        uint256 referenceMusdMicros, uint256 referenceUsdtMicros
    );

    constructor(
        string memory n,
        string memory s,
        uint256 halvingGiB,
        uint32 minSessionSeconds,
        uint16 minQualityBps
    ) ERC20(n, s) ERC20Permit(n) Ownable(msg.sender) {
        require(keccak256(bytes(n)) == keccak256(bytes("SIGMA")) &&
            keccak256(bytes(s)) == keccak256(bytes("SIGMA")), "invalid token identity");
        require(halvingGiB > 0, "invalid halving interval");
        require(minSessionSeconds > 0 && minQualityBps <= MAX_QUALITY_BPS, "bad network policy");

        maxSupply = FIXED_MAX_SUPPLY;
        halvingInterval = halvingGiB;
        minimumSessionSeconds = minSessionSeconds;
        minimumQualityBps = minQualityBps;
        maxBytesPerProof = BYTES_PER_GIB;

        miningReserveRemaining = FIXED_MAX_SUPPLY * MINING_ALLOCATION_BPS / 10_000;
        ecosystemReserveRemaining = FIXED_MAX_SUPPLY - miningReserveRemaining;

        // The only mint in the contract's lifetime: create the full fixed supply once.
        _mint(address(this), FIXED_MAX_SUPPLY);
    }

    function currentReward() public view returns (uint256) {
        uint256 era = totalVerifiedBytes / (halvingInterval * BYTES_PER_GIB);
        if (era >= 256) return 0;
        return INITIAL_SIGMA_PER_GIB >> era;
    }

    function referenceMusdMicrosForBytes(uint256 verifiedBytes) external view returns (uint256) {
        return referenceMusdMicrosForReward(rewardForBytes(verifiedBytes));
    }

    function referenceMusdMicrosForReward(uint256 sigmaReward) public pure returns (uint256) {
        return sigmaReward * REFERENCE_MUSD_MICRO_PER_SIGMA / 1 ether;
    }

    function referenceUsdtMicrosForReward(uint256 sigmaReward) public pure returns (uint256) {
        return sigmaReward * REFERENCE_USDT_MICRO_PER_SIGMA / 1 ether;
    }

    function referenceUsdtMicrosForBytes(uint256 verifiedBytes) external view returns (uint256) {
        return referenceUsdtMicrosForReward(rewardForBytes(verifiedBytes));
    }

    function rewardForBytes(uint256 verifiedBytes) public view returns (uint256) {
        uint256 reward = currentReward() * verifiedBytes / BYTES_PER_GIB;
        return reward < miningReserveRemaining ? reward : miningReserveRemaining;
    }

    /// @notice Owner-managed allowlist for independent mining/verifier applications.
    /// @dev A listed application signs the EIP-712 proof; any relayer may submit that signed proof.
    function setVerifier(address verifier, bool enabled) external onlyOwner {
        require(verifier != address(0), "zero verifier");
        verifiers[verifier] = enabled;
        authorizedMiningApplications[verifier] = enabled;
        emit NetworkVerifierUpdated(verifier, enabled);
        emit MiningApplicationUpdated(verifier, enabled);
    }

    function setMiningApplication(address application, bool enabled) external onlyOwner {
        require(application != address(0), "zero application");
        verifiers[application] = enabled;
        authorizedMiningApplications[application] = enabled;
        emit NetworkVerifierUpdated(application, enabled);
        emit MiningApplicationUpdated(application, enabled);
    }

    function setBandwidthSilo(address silo) external onlyOwner {
        require(silo != address(0) && silo.code.length > 0, "invalid silo");
        bandwidthSilo = silo;
        emit BandwidthSiloUpdated(silo);
    }

    function releaseEcosystemReserve(address recipient, uint256 amount) external onlyOwner {
        require(recipient != address(0) && recipient != address(this), "invalid recipient");
        require(amount > 0 && amount <= ecosystemReserveRemaining, "ecosystem reserve exceeded");
        ecosystemReserveRemaining -= amount;
        _transfer(address(this), recipient, amount);
        emit EcosystemReserveReleased(recipient, amount);
    }

    function setNetworkPolicy(uint256 maxBytes, uint32 minSessionSeconds, uint16 minQualityBps) external onlyOwner {
        require(maxBytes > 0 && maxBytes <= 1_099_511_627_776, "invalid byte cap");
        require(minSessionSeconds >= minimumSessionSeconds && minQualityBps >= minimumQualityBps &&
            minQualityBps <= MAX_QUALITY_BPS, "policy cannot be weakened");
        minimumSessionSeconds = minSessionSeconds;
        minimumQualityBps = minQualityBps;
        maxBytesPerProof = maxBytes;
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

    /// @notice Distributes pre-minted SIGMA for independently attested bandwidth.
    /// @dev The authorized mining application is the EIP-712 verifier. No tokens are minted here.
    function submitNetworkProof(
        NetworkProof calldata proof,
        address verifier,
        bytes calldata signature
    ) external whenNotPaused {
        require(proof.miner != address(0) && proof.taskId != bytes32(0), "invalid identity");
        require(verifiers[verifier] && authorizedMiningApplications[verifier], "unauthorized mining application");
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
        require(reward > 0, "mining reserve exhausted or below precision");
        require(bandwidthSilo != address(0), "bandwidth silo not configured");

        usedTaskIds[proof.taskId] = true;
        networkNonces[proof.miner] = proof.nonce + 1;
        totalVerifiedBytes += proof.verifiedBytes;
        proofCount += 1;
        miningReserveRemaining -= reward;

        // Transfer from the pre-minted mining reserve; totalSupply does not increase.
        _transfer(address(this), proof.miner, reward);
        ISigmaBandwidthSilo(bandwidthSilo).recordVerifiedBandwidth(proof.miner, proof.verifiedBytes, proof.taskId);

        emit NetworkContributionMined(
            proof.taskId, proof.miner, verifier, proof.verifiedBytes,
            proof.durationSeconds, proof.qualityBps, reward, totalVerifiedBytes,
            referenceMusdMicrosForReward(reward), referenceUsdtMicrosForReward(reward)
        );
    }

    function mine(uint256) external pure { revert("CPU mining disabled; network proof required"); }
    function mineFor(address, uint256) external pure { revert("CPU mining disabled; network proof required"); }
    function mineWithSig(address, uint256, uint256, uint256, bytes calldata) external pure {
        revert("CPU mining disabled; network proof required");
    }
}
