// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

/// Test double for the EIP-918 mining interface (as used by 0xBitcoin).
contract Mock918 {
    bytes32 public getChallengeNumber = keccak256("start");
    uint256 public getMiningTarget = type(uint256).max >> 8;
    uint256 public getMiningReward = 50;
    mapping(address => uint256) public balanceOf;

    function mint(uint256 nonce, bytes32 digest) external returns (bool) {
        bytes32 h = keccak256(abi.encodePacked(getChallengeNumber, msg.sender, nonce));
        require(h == digest && uint256(h) <= getMiningTarget, "bad work");
        getChallengeNumber = keccak256(abi.encodePacked(h));
        balanceOf[msg.sender] += getMiningReward;
        return true;
    }
}
