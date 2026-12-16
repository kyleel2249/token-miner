# SIGMA (SIGMA) — Kaia Proof-of-Work Token Miner

This repository deploys and mines one application-level proof-of-work ERC-20 token: **SIGMA (SIGMA)**. It is restricted to Kaia Mainnet and Kairos Testnet. It does not mine native KAIA or other tokens.

## Network configuration

| Network | Chain ID | RPC | Explorer |
|---|---:|---|---|
| Kaia Mainnet | 8217 | https://public-en.node.kaia.io | https://kaiascan.io |
| Kairos Testnet | 1001 | https://public-en-kairos.node.kaia.io | https://kairos.kaiascan.io |

KAIA pays deployment, mining and normal transaction gas. Browser mining currently uses CPU, not GPU.

## Requirements

- Node.js 20.6 or newer
- MetaMask or another EVM wallet configured for Kaia
- Git and npm

## Test and deploy to Kairos

```bash
git clone https://github.com/kyleel2249/token-miner.git
cd token-miner
git checkout kaia-collective-only
npm install
cp .env.example .env
npm test
npm run build
```

The deployment script refuses mismatched chain IDs and requires `CONFIRM_MAINNET=YES` for mainnet. A new SIGMA token deployment is required; an existing Collective token cannot be renamed.

## Token economics

- Maximum supply: 21,000,000 SIGMA
- Initial mining reward: 50 SIGMA
- Halving interval: 210,000 successful submissions
- Target solve interval: 60 seconds; difficulty retargets every 16 solves
- Initial difficulty: 22 bits

These are constructor defaults, not a promise of market value or mining income. On-chain submissions cost KAIA gas. Benchmark on Kairos before mainnet.

## Mining and staking

Set `CHAIN`, `RPC_URL`, `PRIVATE_KEY` and `TOKEN_ADDRESS` in `.env`, then run `node --env-file=.env scripts/miner.js`. Gasless mining uses EIP-712 signatures and a relayer configured only for the SIGMA contract.

The staking pool stakes SIGMA and pays from an already-funded reward balance. It does not mint new SIGMA. Run `node --env-file=.env scripts/stake.js status` to inspect it.

## DataX-style contribution platform

The new contribution ledger adds Cloudflare Pages Functions, D1 migrations, wallet-signed submissions, one-use EIP-191 challenges, administrator review, audit records and separate accounting categories. Open `/contributions.html` from the dashboard.

Every submitted record starts as pending with zero eligible bytes. A wallet signature proves control of that wallet; it does not prove bandwidth delivery. Administrator review requires an independent evidence reference. No ISP/network gateway is connected, and no contribution rewards, token issuance, fiat peg, cash balance or cash redemption are active. Marketplace tables are groundwork only; checkout and settlement are not active.

### Cloudflare setup

1. Create a separate D1 database: `npx wrangler d1 create sigma-platform-db`.
2. In Cloudflare Pages → token-miner → Settings → Functions → D1 database bindings, add binding name `SIGMA_DB` and select the new database.
3. Set the Pages variable `SIGMA_ADMIN_WALLETS` to comma-separated administrator wallet addresses.
4. Apply schema: `npx wrangler d1 migrations apply sigma-platform-db --remote`.
5. Build and deploy: `npm run build && npx wrangler@4 pages deploy dist --project-name=token-miner`.
6. Check `/api/health` and test on Kairos before production use.

The repository does not contain a fabricated D1 database ID. The Functions API returns HTTP 503 until the real D1 binding is attached in Cloudflare.

Do not reuse DataX database IDs or credentials. The platform API does not issue tokens or move funds. See [platform architecture](docs/platform-architecture.md).

## Security

Contracts have not had an independent audit. Keep deployer and relayer wallets separate, use dedicated keys with limited funds, and never put secrets in frontend code or repository files. A real bandwidth gateway, financial operations, contribution reward mechanism and any additional issuance path require separate engineering, legal and security review.
