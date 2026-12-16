# SIGMA Kaia deployment runbook

This runbook uses the repository's existing Solidity 0.8.26 + solc + ethers deployment toolchain. Do not add a second Hardhat configuration: the project already compiles its Solidity sources through `scripts/common.js`, and its existing tests cover token, mining-proof, Silo and staking behavior.

## Network identity

| Network | Chain ID | RPC | Explorer |
|---|---:|---|---|
| Kaia Mainnet | 8217 | https://public-en.node.kaia.io | https://kaiascan.io |
| Kairos Testnet | 1001 | https://public-en-kairos.node.kaia.io | https://kairos.kaiascan.io |

Use a dedicated RPC provider for production traffic where possible. Public RPC endpoints can be rate-limited and do not guarantee commercial uptime.

## 1. Local setup

Requirements: Node.js 22+, npm, Git and a wallet funded with KAIA on the selected network.

```bash
git clone https://github.com/kyleel2249/token-miner.git
cd token-miner
git checkout main
npm ci
cp .env.example .env
```

Keep `.env` local. Never commit private keys, seed phrases, RPC credentials or verifier signing keys.

## 2. Kairos test deployment

Set the following in `.env`:

```dotenv
CHAIN=kairos
RPC_URL=https://public-en-kairos.node.kaia.io
PRIVATE_KEY=<dedicated Kairos deployer key>
CONFIRM_MAINNET=
```

Then run:

```bash
npm run check
npm run build
npm run deploy:kairos
```

The script deploys the fixed-supply SIGMA token, Silo, staking forwarder and staking pool. It does not create a liquidity pool. If no verifier or Silo operator is configured, network reward submission and bandwidth fulfilment remain inactive until the owner configures those roles.

Save all addresses and transaction hashes from the deployment output. Import the test token into a Kairos wallet and test transfers, signed network proofs, replay rejection, Silo credits, request/cancel/fulfil paths, staking, claims, withdrawals and burns.

## 3. Verify a deployment

Set the four contract addresses printed by the deployment script in your local `.env`:

```dotenv
TOKEN_ADDRESS=<SIGMA token address>
SILO_ADDRESS=<Silo address>
POOL_ADDRESS=<staking pool address>
FORWARDER_ADDRESS=<forwarder address>
```

Run:

```bash
npm run verify:deployment
```

The checker verifies the live chain ID, deployed bytecode, token identity and decimals, the 21-million cap, reserve bounds, token-to-Silo linkage, Silo-to-token linkage, staking token configuration and trusted forwarder. It does not prove that an external bandwidth provider is operating or that the contracts have been independently audited.

## 4. Mainnet release gate

Do not deploy to Mainnet until all of the following are true:

- Kairos deployment and all existing automated tests pass.
- Contract source and deployment parameters have been independently reviewed.
- The deployer wallet is funded with KAIA and is not the everyday application wallet.
- Administrative ownership is planned for a hardware-backed multisig.
- Verifier signing and gateway operator keys are separately controlled.
- The actual network verifier and bandwidth provider are operational and independently tested, or remain disabled.
- Staking rewards are funded from an explicitly released ecosystem allocation.
- The team accepts that a contract deployment and confirmed transaction are irreversible.

## 5. Mainnet deployment

Change the local environment to:

```dotenv
CHAIN=kaia
RPC_URL=https://public-en.node.kaia.io
CONFIRM_MAINNET=YES
PRIVATE_KEY=<dedicated Mainnet deployer key>
```

Run the checks again, then:

```bash
npm run check
npm run build
npm run deploy:mainnet
```

The Mainnet entry point refuses to run unless `CONFIRM_MAINNET=YES`; the shared deployer independently checks chain ID 8217. Do not set this confirmation for routine builds or Kairos testing.

After deployment, set the four addresses and run `npm run verify:deployment` against Mainnet. Verify each contract's source on Kaiascan using the exact source and settings:

- Solidity 0.8.26
- Optimizer enabled, 200 runs
- EVM version Paris
- MIT license
- Exact constructor arguments from the deployment output

## 6. Post-deployment operations

1. Transfer token and Silo ownership to the approved multisig after confirming the multisig address and signers.
2. Verify the multisig is the actual on-chain owner.
3. Authorize only independently operated verifier/mining application addresses.
4. Authorize a Silo operator only after it can provision real bandwidth and provide unique service receipts.
5. Fund staking rewards explicitly; staking does not mint new SIGMA.
6. Keep the 45% mining reserve and 55% ecosystem reserve accounting visible.
7. Add liquidity only through a separate, reviewed transaction when the project is ready. The deployment scripts do not create liquidity.
8. Publish public addresses and transaction hashes in `deployments/`; never publish secrets.

## Economic and operational limits

The token has 18 decimals and a hard 21,000,000 SIGMA maximum. The full supply is created once at deployment and held in contract reserves. Mining rewards transfer from the 9,450,000 SIGMA mining allocation; they do not mint additional tokens. The 11,550,000 SIGMA ecosystem allocation is released only by the owner. Burning reduces total supply permanently and does not replenish reserves.

The mUSD and USDT amounts in the existing mining economics are reference accounting values, not stablecoin collateral, automatic payouts or a guaranteed USD peg. Kaia contracts cannot themselves deliver physical network bandwidth: Silo credits are accounting entitlements until an actual gateway has provisioned service and recorded a valid receipt.

An independent security audit is required before production use. This repository's tests and deployment checks are not a substitute for an audit.
