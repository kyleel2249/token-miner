// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;
import "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import "@openzeppelin/contracts/access/Ownable.sol";
import "@openzeppelin/contracts/metatx/ERC2771Context.sol";
import "@openzeppelin/contracts/token/ERC20/extensions/IERC20Permit.sol";

/// Stake any standard ERC-20, earn a pre-funded reward token over time.
/// The owner can add rewards but has no way to withdraw stakers' funds.
/// Gasless: calls relayed through the trusted forwarder act as the signer (ERC-2771), and the
/// *WithPermit functions let a holder approve and act in one signed step (EIP-2612 tokens).
contract StakePool is Ownable, ReentrancyGuard, ERC2771Context {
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

    /// `owner_` may differ from the deployer, so a sponsor can pay for deployment on someone's behalf.
    /// `forwarder_` may be address(0) to disable relayed calls.
    constructor(IERC20 s, IERC20 r, address owner_, address forwarder_) Ownable(owner_) ERC2771Context(forwarder_) {
        stakeToken = s;
        rewardToken = r;
    }

    function _msgSender() internal view override(Context, ERC2771Context) returns (address) {
        return ERC2771Context._msgSender();
    }

    function _msgData() internal view override(Context, ERC2771Context) returns (bytes calldata) {
        return ERC2771Context._msgData();
    }

    function _contextSuffixLength() internal view override(Context, ERC2771Context) returns (uint256) {
        return ERC2771Context._contextSuffixLength();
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
        // While nothing is staked no one can earn, so the schedule is pushed back by the idle
        // time instead of stranding those rewards in the contract forever.
        if (totalStaked == 0 && periodEnd > lastUpdate) {
            periodEnd += block.timestamp - lastUpdate;
            lastUpdate = block.timestamp;
        }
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
        t.safeTransferFrom(_msgSender(), address(this), amount);
        return t.balanceOf(address(this)) - before;
    }

    function fund(uint256 amount, uint256 duration) external onlyOwner nonReentrant update(address(0)) {
        _fund(amount, duration);
    }

    function fundWithPermit(uint256 amount, uint256 duration, uint256 deadline, uint8 v, bytes32 r, bytes32 sig)
        external onlyOwner nonReentrant update(address(0))
    {
        _permit(rewardToken, amount, deadline, v, r, sig);
        _fund(amount, duration);
    }

    function stake(uint256 amount) external nonReentrant update(_msgSender()) {
        _stake(amount);
    }

    function stakeWithPermit(uint256 amount, uint256 deadline, uint8 v, bytes32 r, bytes32 sig)
        external nonReentrant update(_msgSender())
    {
        _permit(stakeToken, amount, deadline, v, r, sig);
        _stake(amount);
    }

    function withdraw(uint256 amount) external nonReentrant update(_msgSender()) {
        require(amount > 0, "zero");
        address who = _msgSender();
        staked[who] -= amount;
        totalStaked -= amount;
        stakeToken.safeTransfer(who, amount);
    }

    function claim() external nonReentrant update(_msgSender()) {
        address who = _msgSender();
        uint256 r = rewards[who];
        require(r > 0, "nothing to claim");
        rewards[who] = 0;
        rewardToken.safeTransfer(who, r);
    }

    function _fund(uint256 amount, uint256 duration) private {
        require(duration > 0, "duration");
        uint256 got = _pull(rewardToken, amount);
        uint256 left = block.timestamp < periodEnd ? (periodEnd - block.timestamp) * rate : 0;
        rate = (got * P + left) / duration;
        require(rate > 0, "amount too small");
        lastUpdate = block.timestamp;
        periodEnd = block.timestamp + duration;
    }

    function _stake(uint256 amount) private {
        uint256 got = _pull(stakeToken, amount);
        require(got > 0, "zero");
        staked[_msgSender()] += got;
        totalStaked += got;
    }

    // A front-runner may burn the permit signature first; the later transfer still works if the allowance exists
    function _permit(IERC20 t, uint256 amount, uint256 deadline, uint8 v, bytes32 r, bytes32 sig) private {
        try IERC20Permit(address(t)).permit(_msgSender(), address(this), amount, deadline, v, r, sig) {} catch {}
    }
}
