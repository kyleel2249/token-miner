// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import "@openzeppelin/contracts/interfaces/IERC1271.sol";
import "@openzeppelin/contracts/access/Ownable.sol";

/// @title SIGMA Mining Governance
/// @notice ERC-1271 verifier gate requiring one verifier and two distinct auditors
///         to sign the exact SIGMA NetworkProof EIP-712 digest.
contract MiningGovernance is IERC1271, Ownable {
    bytes4 private constant MAGIC_VALUE = 0x1626ba7e;
    bytes4 private constant INVALID_VALUE = 0xffffffff;

    address public verifier;
    address public auditor1;
    address public auditor2;

    event VerifierUpdated(address indexed previousVerifier, address indexed newVerifier);
    event AuditorsUpdated(address indexed auditor1, address indexed auditor2);

    error ZeroAddress();
    error DuplicateRole();

    constructor(address initialVerifier, address initialAuditor1, address initialAuditor2)
        Ownable(msg.sender)
    {
        _setVerifier(initialVerifier);
        _setAuditors(initialAuditor1, initialAuditor2);
    }

    function setVerifier(address nextVerifier) external onlyOwner { _setVerifier(nextVerifier); }
    function setAuditors(address nextAuditor1, address nextAuditor2) external onlyOwner {
        _setAuditors(nextAuditor1, nextAuditor2);
    }

    function _setVerifier(address nextVerifier) internal {
        if (nextVerifier == address(0)) revert ZeroAddress();
        if (nextVerifier == auditor1 || nextVerifier == auditor2) revert DuplicateRole();
        address previous = verifier;
        verifier = nextVerifier;
        emit VerifierUpdated(previous, nextVerifier);
    }

    function _setAuditors(address nextAuditor1, address nextAuditor2) internal {
        if (nextAuditor1 == address(0) || nextAuditor2 == address(0)) revert ZeroAddress();
        if (nextAuditor1 == nextAuditor2 || nextAuditor1 == verifier || nextAuditor2 == verifier)
            revert DuplicateRole();
        auditor1 = nextAuditor1;
        auditor2 = nextAuditor2;
        emit AuditorsUpdated(nextAuditor1, nextAuditor2);
    }

    /// @notice MineToken supplies its EIP-712 NetworkProof digest through ERC-1271.
    /// @dev signature = abi.encode(verifierSignature, auditorSignature1, auditorSignature2).
    function isValidSignature(bytes32 digest, bytes calldata signature)
        external view override returns (bytes4)
    {
        (bytes memory verifierSig, bytes memory auditorSigA, bytes memory auditorSigB) =
            abi.decode(signature, (bytes, bytes, bytes));

        (address recoveredVerifier, ECDSA.RecoverError verifierError,) =
            ECDSA.tryRecover(digest, verifierSig);
        if (verifierError != ECDSA.RecoverError.NoError || recoveredVerifier != verifier)
            return INVALID_VALUE;

        (address recoveredA, ECDSA.RecoverError errorA,) = ECDSA.tryRecover(digest, auditorSigA);
        (address recoveredB, ECDSA.RecoverError errorB,) = ECDSA.tryRecover(digest, auditorSigB);
        if (errorA != ECDSA.RecoverError.NoError || errorB != ECDSA.RecoverError.NoError)
            return INVALID_VALUE;
        if (recoveredA == recoveredB) return INVALID_VALUE;
        if (!((recoveredA == auditor1 && recoveredB == auditor2) ||
              (recoveredA == auditor2 && recoveredB == auditor1))) return INVALID_VALUE;
        return MAGIC_VALUE;
    }

    function roleStatus() external view returns (address, address, address, bool) {
        return (verifier, auditor1, auditor2,
            verifier != address(0) && auditor1 != address(0) && auditor2 != address(0));
    }
}
