// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;
import "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import "@openzeppelin/contracts/access/Ownable.sol";

/// Stake any standard ERC-20, earn a pre-funded reward token over time.
/// The owner can add rewards but has no way to withdraw stakers' funds.
contract StakePool is Ownable, ReentrancyGuard {
    using SafeERC20 for IERC20;
    uint256 private constant P = 1e18;

    IERC20 public immutable stakeToken;
    IERC20 public immutable rewardToken;
    uint256 public totalStaked;
    uint256 public rate;        // reward per second, scaled by P
    uint256 public periodEnd;
    uint256 public lastUpdate;
    uint256 public perToken;
    mapping(address => uint256) public staked;
    mapping(address => uint256) public paidPerToken;
    mapping(address => uint256) public rewards;

    constructor(IERC20 s, IERC20 r) Ownable(msg.sender) {
        stakeToken = s;
        rewardToken = r;
    }

    function _now() private view returns (uint256) {
        return block.timestamp < periodEnd ? block.timestamp : periodEnd;
    }

    function rewardPerToken() public view returns (uint256) {
        if (totalStaked == 0) return perToken;
        return perToken + (_now() - lastUpdate) * rate / totalStaked;
    }

    function earned(address a) public view returns (uint256) {
        return rewards[a] + staked[a] * (rewardPerToken() - paidPerToken[a]) / P;
    }

    modifier update(address a) {
        perToken = rewardPerToken();
        lastUpdate = _now();
        if (a != address(0)) {
            rewards[a] = earned(a);
            paidPerToken[a] = perToken;
        }
        _;
    }

    // Measures what actually arrived, so fee-on-transfer tokens stay solvent
    function _pull(IERC20 t, uint256 amount) private returns (uint256) {
        uint256 before = t.balanceOf(address(this));
        t.safeTransferFrom(msg.sender, address(this), amount);
        return t.balanceOf(address(this)) - before;
    }

    function fund(uint256 amount, uint256 duration) external onlyOwner nonReentrant update(address(0)) {
        require(duration > 0, "duration");
        uint256 got = _pull(rewardToken, amount);
        uint256 left = block.timestamp < periodEnd ? (periodEnd - block.timestamp) * rate : 0;
        rate = (got * P + left) / duration;
        require(rate > 0, "amount too small");
        lastUpdate = block.timestamp;
        periodEnd = block.timestamp + duration;
    }

    function stake(uint256 amount) external nonReentrant update(msg.sender) {
        uint256 got = _pull(stakeToken, amount);
        require(got > 0, "zero");
        staked[msg.sender] += got;
        totalStaked += got;
    }

    function withdraw(uint256 amount) external nonReentrant update(msg.sender) {
        require(amount > 0, "zero");
        staked[msg.sender] -= amount;
        totalStaked -= amount;
        stakeToken.safeTransfer(msg.sender, amount);
    }

    function claim() external nonReentrant update(msg.sender) {
        uint256 r = rewards[msg.sender];
        require(r > 0, "nothing to claim");
        rewards[msg.sender] = 0;
        rewardToken.safeTransfer(msg.sender, r);
    }
}
