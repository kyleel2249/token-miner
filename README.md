# Collective (CLT) — Kaia Proof-of-Work Token Miner

This repository deploys and mines one application-level proof-of-work ERC-20 token: **Collective (CLT)**. It is restricted to Kaia Mainnet and Kairos Testnet. It does not mine the native KAIA coin, validate Kaia blocks, or support mining other tokens.

## Network configuration

| Network | Chain ID | RPC | Explorer |
|---|---:|---|---|
| Kaia Mainnet | 8217 | https://public-en.node.kaia.io | https://kaiascan.io |
| Kairos Testnet | 1001 | https://public-en-kairos.node.kaia.io | https://kairos.kaiascan.io |

KAIA is required to pay deployment, mining and normal transaction gas. The browser miner performs CPU hashing; it does not currently use a GPU.

## Requirements

- Node.js 20.6 or newer
- MetaMask or another EVM wallet configured for Kaia
- A fresh deployer wallet funded with KAIA (test KAIA on Kairos; KAIA on mainnet)
- Git and npm

## Test and deploy to Kairos first

```bash
git clone https://github.com/kyleel2249/token-miner.git
cd token-miner
git checkout kaia-collective-only
npm install
cp .env.example .env
```

Edit `.env` and set:
```dotenv
CHAIN=kairos
RPC_URL=https://public-en-kairos.node.kaia.io
PRIVATE_KEY=0xYOUR_TEST_WALLET_PRIVATE_KEY
```

Never commit `.env`, share the private key, or use a wallet that holds unrelated assets. Run:
```bash
npm test
node --env-file=.env scripts/deploy.js
```

The deployment script prints the Collective token, forwarder and staking pool addresses plus transaction hashes. Save those addresses securely.

## Deploy Collective to Kaia Mainnet

After validating the Kairos deployment and application:
1. Fund a dedicated deployer wallet with enough KAIA for three contract deployments.
2. Change `CHAIN=kaia` and `RPC_URL=https://public-en.node.kaia.io`.
3. Set `CONFIRM_MAINNET=YES` explicitly.
4. Run `node --env-file=.env scripts/deploy.js`.
5. Verify each transaction and contract address on https://kaiascan.io.

The script refuses a mismatched chain ID, and refuses mainnet deployment unless `CONFIRM_MAINNET=YES` is set. It always creates the token with the fixed name `Collective` and symbol `CLT`. If `TOKEN_ADDRESS` is supplied to deploy only the pool, it must resolve to a token whose on-chain name and symbol are exactly Collective/CLT.

## Token economics defaults

- Maximum supply: 21,000,000 CLT
- Initial mining reward: 50 CLT
- Halving interval: 210,000 successful mining submissions
- Target solve interval: 60 seconds (difficulty retargets every 16 solves)
- Initial difficulty: 22 bits

These are constructor defaults, not a promise of market value or mining income. A solution is submitted on-chain and costs KAIA gas. CPU-only browser/Node mining may be uncompetitive; benchmark on Kairos before mainnet.

## Mining

Set `CHAIN`, `RPC_URL`, `PRIVATE_KEY` and `TOKEN_ADDRESS` in `.env`, then run:
```bash
node --env-file=.env scripts/miner.js
```
The miner uses CPU threads and the deployer key to submit Collective solutions. For gasless mining, run a relayer configured only with the Collective address in `RELAYER_TOKENS`; users sign EIP-712 messages and the relayer pays KAIA gas, taking only the fee they approve.

## Staking

The generated pool stakes CLT and pays CLT rewards from a reward balance funded by the pool owner:
```bash
node --env-file=.env scripts/stake.js status
node --env-file=.env scripts/stake.js fund 1000 30
node --env-file=.env scripts/stake.js stake 100
node --env-file=.env scripts/stake.js claim
node --env-file=.env scripts/stake.js withdraw 100
```
Staking rewards are not automatic new issuance: the pool must be funded with already minted CLT.

## Cloudflare Pages

The dashboard is static. Wallet signatures and local CPU hashing run in the visitor's browser; no private key is sent to Cloudflare.
```bash
npm run build
npx wrangler@4 pages deploy dist --project-name=collective-miner
```
Set the Cloudflare Pages build output directory to `dist` and build command to `npm run build`. Review the hosting provider's acceptable-use terms before enabling browser mining.

## Security notes

Contracts have not had an independent audit. Use Kairos first, verify deployed source and bytecode, and obtain a professional audit before handling meaningful value. Keep deployer and relayer wallets separate, use a dedicated key with limited funds, and never place secrets in frontend code or repository files.
