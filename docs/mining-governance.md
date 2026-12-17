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
7. Configure Cloudflare Pages: secret `SIGMA_NETWORK_VERIFIER_PRIVATE_KEY` (dedicated verifier key); variables `SIGMA_NETWORK_AUDITOR_ADDRESSES` (exactly the two auditor public addresses, comma-separated), `SIGMA_NETWORK_VERIFIER_ADDRESS` (public address corresponding to the verifier secret), `SIGMA_MINING_GOVERNANCE_ADDRESS` (deployed ERC-1271 governance contract), `SIGMA_TOKEN_ADDRESS`, `SIGMA_CHAIN_ID=8217`, `SIGMA_NETWORK_EVIDENCE_HOSTS` (exact HTTPS hostnames), and optional trusted `SIGMA_RPC_URL`.
8. The API is two-stage. First POST the measured task fields to `/api/network/prepare`; it returns the final proof, nonce, EIP-712 domain and types. Give the identical receipt JSON (including `proof`, `chainId`, `tokenAddress`, `wallet`, measurement fields and evidenceRef) to both auditors. Each auditor independently verifies delivery and runs `AUDITOR_PRIVATE_KEY=... node scripts/auditor.js sign receipt.json` locally. Never send auditor keys to Cloudflare or the miner.
9. Submit the same receipt plus the two generated signature JSON files using `SIGMA_API_URL=... node scripts/auditor.js submit receipt.json auditor-a.json auditor-b.json`. The API verifies both auditor signatures, checks that the configured governance contract is authorized by the token and that its three on-chain roles match Cloudflare configuration, signs the same proof with the verifier key, ABI-encodes `(bytes,bytes,bytes)`, and stores the bundle with the governance contract as the token verifier target for the miner status endpoint. The miner submits that bundle to `submitNetworkProof`.
10. Keep Cloudflare evidence checks as additional controls, not replacements for on-chain checks. Legacy personal-sign auditor receipts are no longer accepted by this on-chain proof flow.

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


## Windows CMD proof workflow

From the repository root, with Node.js 22+ and dependencies installed:

1. Obtain a pending task and perform a real network transfer. The measurement agent must retain durable evidence at an HTTPS hostname listed in `SIGMA_NETWORK_EVIDENCE_HOSTS`.
2. Call the prepare endpoint with the measured values. Example (replace values and API URL):

```cmd
curl -X POST "%SIGMA_API_URL%/api/network/prepare" -H "content-type: application/json" -d "{\"wallet\":\"MINER_WALLET\",\"taskId\":\"TASK_ID\",\"verifiedBytes\":1073741824,\"durationSeconds\":60,\"qualityBps\":9000,\"observedAt\":1900000000,\"evidenceRef\":\"https://evidence.example/task/receipt.json\"}"
```

3. Save the response proof and the exact submitted measurement fields in one `receipt.json` file. Do not edit the proof fields after preparation.
4. Each auditor independently checks the evidence and signs that receipt on its own secured machine:

```cmd
set AUDITOR_PRIVATE_KEY=LOCAL_AUDITOR_PRIVATE_KEY
node scripts/auditor.js sign receipt.json > auditor-a.json
```

5. Submit both signature files from an authorized operator machine:

```cmd
set SIGMA_API_URL=https://YOUR_PAGES_DOMAIN
node scripts/auditor.js submit receipt.json auditor-a.json auditor-b.json
```

6. The miner polls `/api/network/tasks/status` and submits the returned `signature` bundle through `scripts/miner.js`.

The prepared proof expires after ten minutes. If its nonce changes or it expires, prepare a new proof and obtain fresh signatures. Never reuse signatures across proofs. Never put private keys in a committed `.env`, Android assets, or chat.