# SIGMA contribution platform

A DataX-inspired Cloudflare Pages + Functions + D1 foundation runs alongside the Kaia network-data miner.

## Components
- The browser/Node client requests network tasks; SIGMA MineToken issues rewards only for independently attested network-data delivery.
- Pages Functions provide wallet-signed contribution intake and administrator review.
- D1 stores one-use challenges, contribution records, a source-separated ledger, audit records and marketplace schema.
- Every contribution starts pending with zero eligible bytes. Submitted counters are claims, not proof of delivered or billable bandwidth.
- Wallet authorization uses short-lived, one-use EIP-191 challenges. Challenge consumption is conditional to prevent replay.
- Administrator review requires a wallet listed in SIGMA_ADMIN_WALLETS and an independent evidence reference.

## Production boundaries
- The API does not issue SIGMA, mint tokens, create a cash balance, promise a fiat peg or process cash redemption.
- No ISP/network gateway is connected. A real gateway must independently attest delivery, consent, source, eligible bytes and attributable revenue before rewards can be considered.
- MineToken issuance is based on independently attested network-data delivery; CPU/GPU proof-of-work issuance is disabled. Do not add another mint path without a separate contract design, audit, supply-cap reconciliation and explicit deployment approval.
- The ledger schema separates network-mining rewards, contribution records, staking and marketplace activity. It is a record model, not proof that external events occurred.
- Marketplace tables are schema groundwork only; checkout and settlement are not active.
- D1 binding is SIGMA_DB, database name sigma-platform-db. Set the real database ID in wrangler.toml before deployment. Create a separate database; never reuse DataX database IDs or credentials.

## Setup
1. Create a Cloudflare D1 database named sigma-platform-db.
2. In Cloudflare Pages project settings, add a D1 database binding named SIGMA_DB and select the newly created database. Do not put a placeholder database ID in wrangler.toml.
3. Configure SIGMA_ADMIN_WALLETS as a Pages variable containing comma-separated administrator wallet addresses.
4. Apply migrations: npx wrangler d1 migrations apply sigma-platform-db --remote.
5. Deploy Pages with Functions enabled and verify /api/health.
6. Test contribution intake on Kairos first.

No contract deployment, provider connection, payout or financial movement is performed by this integration.


## Cloudflare Pages build settings
- Root directory: repository root (`/`).
- Build command: `npm ci && npm run build` (or `npm run build` when Cloudflare installs dependencies automatically).
- Build output directory: `dist`.
- Node.js version: 22, pinned with `.nvmrc`, `.node-version`, and `package.json` engines.
- Functions source: root-level `functions/`; do not set `functions` as the build output directory.
- D1 binding: configure `SIGMA_DB` in Pages → Settings → Functions → D1 database bindings after creating the SIGMA-only database. It is a runtime binding, not a build-time dependency.
- Build does not require `SIGMA_ADMIN_WALLETS`; that is a runtime Pages variable used for administrator authorization.

## USDT-first reward accounting
- Future bandwidth rewards are denominated in USDT, stored as integer micro-USDT in a separate reward ledger.
- KAIA and SIGMA are indicative equivalents only; their market prices never rewrite USDT balances.
- CoinGecko market rates are fetched server-side from `/api/prices`. SIGMA requires an explicitly verified `SIGMA_COINGECKO_ID`; no guessed price is substituted.
- The reward ledger and reserve tables are schema groundwork. No reward-credit or payout endpoint is active.
- Do not activate contributions until the network gateway, independent delivery verification, published USDT-per-GB rate, customer revenue/funded reserve, and audited Kaia USDT settlement path are available.
