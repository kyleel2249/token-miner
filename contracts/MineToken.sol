// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;
import "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import "@openzeppelin/contracts/token/ERC20/extensions/ERC20Permit.sol";
import "@openzeppelin/contracts/utils/cryptography/SignatureChecker.sol";

/// ERC-20 whose only issuance is proof-of-work.
/// Gasless mining: the work hash is bound to the miner's address, so anyone (a relayer) may pay gas to
/// submit a solution; the reward always goes to the miner, never to the submitter. A miner who wants a
/// relayer to be paid can sign an EIP-712 message that releases a capped share of the reward to it.
/// ERC20Permit (EIP-2612) lets holders approve spenders, such as the staking pool, without paying gas.
contract MineToken is ERC20, ERC20Permit {
    uint256 public constant ADJUST_EVERY = 16;
    uint256 public constant MAX_RELAYER_FEE_BPS = 5000; // a relayer can never be granted more than 50%
    bytes32 private constant MINE_TYPEHASH =
        keccak256("Mine(address miner,uint256 nonce,bytes32 challenge,uint256 feeBps,uint256 deadline)");
    uint256 public immutable maxSupply;
    uint256 public immutable initialReward;
    uint256 public immutable halvingInterval; // solves per era
    uint256 public immutable targetSeconds;   // desired time between solves
    uint256 public immutable maxTarget;       // easiest allowed difficulty

    bytes32 public challenge;
    uint256 public difficultyTarget;
    uint256 public solves;
    uint256 public lastAdjust;

    event Mined(address indexed miner, uint256 nonce, uint256 reward);
    event Relayed(address indexed miner, address indexed relayer, uint256 fee);

    constructor(string memory n, string memory s, uint256 cap, uint256 reward_,
        uint256 halving, uint256 seconds_, uint8 bits) ERC20(n, s) ERC20Permit(n)
    {
        require(cap > 0 && reward_ > 0 && halving > 0 && seconds_ > 0, "bad config");
        maxSupply = cap;
        initialReward = reward_;
        halvingInterval = halving;
        targetSeconds = seconds_;
        maxTarget = type(uint256).max >> bits;
        difficultyTarget = type(uint256).max >> bits;
        lastAdjust = block.timestamp;
        challenge = keccak256(abi.encodePacked(block.chainid, address(this), blockhash(block.number - 1)));
    }

    function currentReward() public view returns (uint256) {
        uint256 r = initialReward >> (solves / halvingInterval);
        uint256 left = maxSupply - totalSupply();
        return r < left ? r : left;
    }

    function mine(uint256 nonce) external {
        _mine(msg.sender, nonce, address(0), 0);
    }

    /// Gasless: anyone may submit work found by `miner`; the full reward goes to `miner`.
    function mineFor(address miner, uint256 nonce) external {
        _mine(miner, nonce, address(0), 0);
    }

    /// Gasless with a relayer fee: `miner` signed (EIP-712, ERC-1271 wallets supported) that the caller
    /// may keep `feeBps` of the reward. The signature covers the current challenge, so it is single-use.
    function mineWithSig(address miner, uint256 nonce, uint256 feeBps, uint256 deadline, bytes calldata signature) external {
        require(feeBps <= MAX_RELAYER_FEE_BPS, "fee too high");
        require(block.timestamp <= deadline, "signature expired");
        bytes32 digest = _hashTypedDataV4(keccak256(abi.encode(MINE_TYPEHASH, miner, nonce, challenge, feeBps, deadline)));
        require(SignatureChecker.isValidSignatureNow(miner, digest, signature), "bad signature");
        _mine(miner, nonce, msg.sender, feeBps);
    }

    function _mine(address miner, uint256 nonce, address relayer, uint256 feeBps) private {
        require(miner != address(0), "zero miner");
        uint256 reward = currentReward();
        require(reward > 0, "mining finished");
        // the miner is hashed, so a copied nonce only ever pays the miner who found it
        bytes32 h = keccak256(abi.encodePacked(challenge, miner, nonce));
        require(uint256(h) <= difficultyTarget, "invalid or stale work");

        challenge = keccak256(abi.encodePacked(h, blockhash(block.number - 1)));
        if (++solves % ADJUST_EVERY == 0) _retarget();
        uint256 fee = reward * feeBps / 10000;
        _mint(miner, reward - fee);
        if (fee > 0) {
            _mint(relayer, fee);
            emit Relayed(miner, relayer, fee);
        }
        emit Mined(miner, nonce, reward);
    }

    function _retarget() private {
        uint256 expected = ADJUST_EVERY * targetSeconds;
        uint256 actual = block.timestamp - lastAdjust;
        if (actual < expected / 4) actual = expected / 4;
        if (actual > expected * 4) actual = expected * 4;
        if (actual == 0) actual = 1;
        uint256 unit = difficultyTarget / expected;
        uint256 next = unit > maxTarget / actual ? maxTarget : unit * actual;
        difficultyTarget = next == 0 ? 1 : next;
        lastAdjust = block.timestamp;
    }
}
