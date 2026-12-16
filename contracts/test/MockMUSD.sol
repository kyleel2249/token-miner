// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;
import "@openzeppelin/contracts/token/ERC20/ERC20.sol";

/// Test double for MetaMask USD (6 decimals). Never deployed outside tests.
contract MockMUSD is ERC20 {
    constructor() ERC20("MetaMask USD", "mUSD") { _mint(msg.sender, 1_000_000_000_000); }
    function decimals() public pure override returns (uint8) { return 6; }
}
