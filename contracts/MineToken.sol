// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;
import "@openzeppelin/contracts/token/ERC20/ERC20.sol";

/// ERC-20 whose only issuance is proof-of-work.
contract MineToken is ERC20 {
    uint256 public constant ADJUST_EVERY = 16;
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

    constructor(string memory n, string memory s, uint256 cap, uint256 reward_,
        uint256 halving, uint256 seconds_, uint8 bits) ERC20(n, s)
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
        uint256 reward = currentReward();
        require(reward > 0, "mining finished");
        // msg.sender is hashed, so a copied nonce is useless to a front-runner
        bytes32 h = keccak256(abi.encodePacked(challenge, msg.sender, nonce));
        require(uint256(h) <= difficultyTarget, "invalid or stale work");

        challenge = keccak256(abi.encodePacked(h, blockhash(block.number - 1)));
        if (++solves % ADJUST_EVERY == 0) _retarget();
        _mint(msg.sender, reward);
        emit Mined(msg.sender, nonce, reward);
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
