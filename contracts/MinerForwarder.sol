// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;
import "@openzeppelin/contracts/metatx/ERC2771Forwarder.sol";

/// Trusted forwarder for StakePool: verifies a user's EIP-712 request, then calls the pool on their behalf.
contract MinerForwarder is ERC2771Forwarder {
    constructor() ERC2771Forwarder("TokenMinerForwarder") {}
}
