# SIGMA deployment register

This directory is the permanent, version-controlled location for public deployment metadata only.

## Rules

- Never commit private keys, seed phrases, RPC API secrets, relayer keys or other credentials.
- Do not invent or pre-fill contract addresses.
- Add a network record only after its deployment transactions have succeeded and each address has been checked on the matching explorer.
- Keep Kairos and Mainnet records separate.
- Record the deployment commit, compiler settings, constructor arguments, transaction hashes, explorer links, owner/multisig and verification status.
- Do not describe Silo byte credits as delivered bandwidth until the gateway has actually provisioned service and supplied a receipt.

## Record template

Copy this template into a network-specific Markdown file after deployment:

```markdown
# SIGMA — <network>

- Network:
- Chain ID:
- Deployment date (UTC):
- Source commit:
- Solidity compiler: 0.8.26
- Optimizer: enabled, 200 runs
- EVM target: Paris
- Deployer:
- Administrative owner / multisig:

| Component | Address | Deployment transaction | Explorer verification |
|---|---|---|---|
| SIGMA token | | | |
| Bandwidth Silo | | | |
| Mining verifier / application | | | |
| Staking forwarder | | | |
| Staking pool | | | |

- Initial total supply: 21,000,000 SIGMA
- Maximum supply: 21,000,000 SIGMA
- Initial mining reserve: 9,450,000 SIGMA
- Initial ecosystem reserve: 11,550,000 SIGMA
- Liquidity: not created by the deployment script
- Post-deployment integrity check: pending / passed
```

No Mainnet address is published here until an actual Mainnet deployment has occurred.
