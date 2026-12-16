# SIGMA (SIGMA) — Kaia Proof-of-Work Token Miner

SIGMA is an application-level proof-of-work ERC-20 token for Kaia Mainnet and Kairos Testnet. This project adopts the same deployment architecture, frontend framework, design system and Cloudflare Pages operating model used in [DataX](https://github.com/kyleel2249/DataX), while retaining SIGMA's own mining, staking, gasless-relayer and contribution-review features.

## DataX architecture adopted

- **Frontend framework:** semantic HTML, vanilla JavaScript and CSS. DataX does not use React, Vue, Next.js or Vite; SIGMA follows that same lightweight stack.
- **Dashboard:** DataX workspace shell, responsive fixed sidebar, mobile navigation, top bar, environment banner, metric cards, panels, tables, responsive breakpoints, DM Sans and Space Grotesk typography, and the same dark navy/cyan visual system.
- **Hosting:** Cloudflare Pages, Git-connected build from repository root, static output in `dist/`.
- **Backend:** Cloudflare Pages Functions in the repository-root `functions/` directory.
- **Database:** Cloudflare D1, using a dedicated SIGMA database and the `SIGMA_DB` binding. Never reuse DataX's `DATA_DB` database or credentials.
- **Schema:** SQL migrations under `migrations/`.
- **Installability:** PWA manifest, service worker and offline static shell.
- **Build and local preview:** Node.js 22, npm scripts and Wrangler v4 using the explicit `wrangler.toml` config.
- **Security model:** wallet-authenticated, short-lived one-use challenges; administrator review; independent evidence references; source-separated ledgers; no client-side secrets.

The SIGMA dashboard keeps the DataX visual system but presents SIGMA-native information: proof-of-work mining, contract configuration, Kaia network parameters, staking pool controls, contribution records and the administrator review console. Existing mining and staking controls remain wired to the existing application code.

## Cloudflare Pages settings

Connect `kyleel2249/token-miner` in Cloudflare Dashboard → Workers & Pages → Create application → Pages → Connect to Git.

| Setting | Value |
|---|---|
| Project name | `token-miner` |
| Production branch | `main` |
| Framework preset | `None` |
| Root directory | `/` (repository root; blank also means root) |
| Build command | `npm run build` |
| Build output directory | `dist` |
| Build runtime | Node.js 22 |

Cloudflare discovers Pages Functions from the root `functions/` folder. Do not move Functions into `dist/`; the build script copies the public `web/` assets into `dist/` and compiles the SIGMA contract artifacts.

### Local build and preview

```bash
npm ci
npm test
npm run check
npm run build
npm run dev
```

### Manual deployment

```bash
npx wrangler login
npm run deploy:cloudflare
```

The deploy command uses `--config wrangler.toml` explicitly. A Git-connected Pages project deploys automatically when its configured production branch receives a push; do not configure a separate dashboard deploy command.

## D1 configuration

Create a **separate** D1 database for SIGMA (for example, `sigma-platform-db`). In Cloudflare Pages → token-miner → Settings → Bindings, attach that database using the exact binding name `SIGMA_DB`. Set `SIGMA_ADMIN_WALLETS` as a Pages environment variable containing the authorised administrator wallet addresses. Apply migrations from the repository root:

```bash
npx wrangler@4 --config wrangler.toml d1 migrations apply sigma-platform-db --remote
```

The repository deliberately contains no fabricated D1 database ID. The API returns a service-unavailable response until the real database binding is attached. Do not reuse DataX's database ID, binding or credentials.

DataX's broader production design also uses Queues for asynchronous reconciliation, Durable Objects for coordinated/idempotent work and R2 for encrypted evidence artifacts. Those services should be attached only when the SIGMA workload needs them and their real Cloudflare resource IDs, retention policies and access controls have been configured; no placeholder resource IDs are committed.

## Network configuration

| Network | Chain ID | RPC | Explorer |
|---|---:|---|---|
| Kaia Mainnet | 8217 | https://public-en.node.kaia.io | https://kaiascan.io |
| Kairos Testnet | 1001 | https://public-en-kairos.node.kaia.io | https://kairos.kaiascan.io |

KAIA pays deployment, mining and normal transaction gas. Browser mining uses CPU, not GPU.

## Token economics

- Maximum supply: 21,000,000 SIGMA
- Initial mining reward: 50 SIGMA
- Halving interval: 210,000 successful submissions
- Target solve interval: 60 seconds; difficulty retargets every 16 solves
- Initial difficulty: 22 bits

These are constructor defaults, not a promise of market value or mining income. On-chain submissions cost KAIA gas. Benchmark on Kairos before mainnet.

## Mining, staking and contribution records

Set `CHAIN`, `RPC_URL`, `PRIVATE_KEY` and `TOKEN_ADDRESS` in `.env`, then run `node --env-file=.env scripts/miner.js`. Gasless mining uses EIP-712 signatures and a relayer configured only for the SIGMA contract.

The staking pool stakes SIGMA and pays from an already-funded reward balance. It does not mint new SIGMA. Run `node --env-file=.env scripts/stake.js status` to inspect it.

The DataX-style contribution ledger uses wallet-signed submissions, one-use EIP-191 challenges, administrator review, audit records and separate accounting categories. Submitted records start as pending with zero eligible bytes. Wallet control does not prove bandwidth delivery. Administrator review requires an independent evidence reference. No ISP/network gateway is connected, and no contribution rewards, token issuance, fiat peg, cash balance or cash redemption are active. Marketplace tables are groundwork only; checkout and settlement are inactive.

## Security and operating boundaries

Contracts have not had an independent audit. Keep deployer and relayer wallets separate, use dedicated keys with limited funds, and never put secrets in frontend code or repository files. A real bandwidth gateway, financial operations, contribution reward mechanism and any additional issuance path require separate engineering, legal and security review.

The PWA caches only the public application shell. Account and contribution API calls still require a connection. No live bandwidth measurement, contribution reward payout, cash redemption or marketplace settlement is implied by the dashboard.
