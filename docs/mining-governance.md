# On-chain mining verifier and auditor governance

## Purpose

The deployed SIGMA token verifies a registered EIP-712 verifier signature, but its immutable bytecode does not enforce two auditor approvals. Cloudflare's existing two-auditor checks are defense-in-depth, not an on-chain requirement while a verifier EOA remains directly authorized.

MiningGovernance is an ERC-1271 smart-contract verifier. Register its address in the existing token's verifier allowlist. MineToken then calls isValidSignature for the proof digest. The governance contract accepts only an ABI-encoded bundle containing signatures from the configured independent verifier and both distinct auditors.

All three signatures must sign the exact MineToken.NetworkProof EIP-712 digest (domain: name SIGMA, version 1, chain ID, existing token address). This binds approvals to miner, task ID, bytes, duration, quality, timestamps and nonce. Existing task-ID and per-miner nonce replay protections remain active.

## Deployment and activation

1. Choose three independently controlled addresses. Do not reuse the owner, miner or one another.
2. Deploy MiningGovernance(verifier,auditor1,auditor2) on Kaia Mainnet.
3. Verify source and constructor arguments on Kaiascan.
4. As the existing token owner, call setVerifier(governanceAddress,true).
5. Confirm verifiers(governanceAddress) is true.
6. Revoke every previously authorized verifier EOA with setVerifier(oldVerifier,false). Otherwise that EOA can still submit directly and bypass the auditor gate.
7. Update Cloudflare proof submission and auditor signing clients to collect three signatures over the exact token EIP-712 NetworkProof typed data and ABI-encode them as (bytes,bytes,bytes) in the signature argument. The old personal-sign receipt signatures are not valid on-chain auditor signatures.
8. Keep Cloudflare evidence checks as additional controls, not replacements for on-chain checks.

## Safety properties

- Exactly two auditor addresses are configured.
- Verifier cannot also be either auditor.
- Auditors must be distinct.
- All three signers sign the same token-domain proof digest.
- Token fixed supply and reserve accounting are unchanged.
- No private keys are stored in source control or the Android app.
- CI never performs automatic mainnet activation.

## Integration boundary

This contract does not alter deployed MineToken bytecode. On-chain enforcement is activated by authorizing this contract as the verifier. The existing verifier EOA must be revoked after testing. Cloudflare and auditor signing clients must produce the three-signature bundle before mining can safely be enabled.
