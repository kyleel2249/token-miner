# SIGMA contribution platform

A Cloudflare Pages + Pages Functions + D1 foundation runs alongside the Kaia network-data miner.

## Components
- The browser requests network tasks; SIGMA MineToken issues rewards only for independently attested network-data delivery.
- Pages Functions provide wallet-signed contribution intake and administrator review.
- D1 stores one-use challenges, contribution records, a source-separated ledger, audit records and marketplace schema.
- Every contribution starts pending with zero eligible bytes. Submitted counters are claims, not proof of delivered or billable bandwidth.
- Wallet authorization uses short-lived, one-use EIP-191 challenges. Challenge consumption is conditional to prevent replay.
- Administrator review requires a wallet listed in SIGMA_ADMIN_WALLETS and an independent evidence reference.
- Network proofs require two distinct allowlisted auditors (neither may be the miner) and an HTTPS evidence URL whose exact hostname is in SIGMA_NETWORK_EVIDENCE_HOSTS.
- The optional Node relayer sponsors approved SIGMA staking-pool calls only. It does not relay CPU mining proofs or mint tokens.

## Production boundaries
- The API does not issue SIGMA, mint tokens, create a cash balance, promise a fiat peg or process cash redemption.
- No ISP/network gateway is connected. A real gateway must independently attest delivery, consent, source, eligible bytes and attributable revenue before rewards can be considered.
- MineToken issuance is based on independently attested network-data delivery; CPU/GPU proof-of-work issuance is disabled. Do not add another mint path without a separate contract design, audit, supply-cap reconciliation and explicit deployment approval.
- The ledger schema separates network-mining rewards, contribution records, staking and marketplace activity. It is a record model, not proof that external events occurred.
- Marketplace tables are schema groundwork only; checkout and settlement are not active.
- The live D1 database is named `sigma-db`, ID `03c3da62-9055-4cb4-9b88-e3627db833f6`. Both Pages and the mUSD payout Worker bind it as `SIGMA_DB`. The IDs in `wrangler.toml` and `wrangler.musd-payout.toml` must remain aligned.

## Setup and deployment
1. Keep the existing SIGMA-only D1 database `sigma-db`; do not create a replacement database or reuse another product's database.
2. In Cloudflare Pages project settings, bind `SIGMA_DB` to database ID `03c3da62-9055-4cb4-9b88-e3627db833f6`.
3. Configure `SIGMA_ADMIN_WALLETS` as a Pages secret/variable containing comma-separated administrator wallet addresses.
4. Check pending migrations with `npx wrangler@4 d1 migrations list sigma-db --remote`.
5. Apply pending migrations in order with `npx wrangler@4 d1 migrations apply sigma-db --remote`.
6. Deploy Pages and verify `/api/health`.
7. Test contribution intake on Kairos first.

No contract deployment, provider connection, payout or financial movement is performed by the contribution platform setup.

## Cloudflare Pages build settings
- Root directory: repository root (`/`).
- Build command: `npm run build`.
- Build output directory: `dist`.
- Node.js version: 22, pinned with `.nvmrc`, `.node-version`, and `package.json` engines.
- Functions source: root-level `functions/`; do not set `functions` as the build output directory.
- D1 binding: `SIGMA_DB` is a runtime binding, not a build-time dependency.
- `SIGMA_ADMIN_WALLETS` is a runtime Pages secret/variable used for administrator authorization.

## USDT-first reward accounting
- Future bandwidth rewards are denominated in USDT, stored as integer micro-USDT in a separate reward ledger.
- KAIA and SIGMA are indicative equivalents only; their market prices never rewrite USDT balances.
- CoinGecko market rates are fetched server-side from `/api/prices`. SIGMA requires an explicitly verified `SIGMA_COINGECKO_ID`; no guessed price is substituted.
- The reward ledger and reserve tables are schema groundwork. No reward-credit or payout endpoint is active.
- Do not activate contributions until the network gateway, independent delivery verification, published USDT-per-GB rate, customer revenue/funded reserve, and audited Kaia USDT settlement path are available.

## Android application and reward policy (December 2026)
- The supported client experience is Android-only: Home, Mine, Wallet, Convert and Staking are five independent destinations in a fixed bottom navigation bar. Cloudflare Pages remains the API/static delivery host.
- The target reward schedule is 1 SIGMA + 1,000 mUSD reference + 1,000 USDT reference per independently verified GiB.
- Stablecoin amounts are accounting references only. They are not created by network traffic and do not become payable until funded treasury reserves, verified token contracts, settlement queues and receipt reconciliation are deployed and enabled.
- MetaMask integration uses the MetaMask Dapp deep link when Android WebView has no injected EIP-1193 provider. The user must still approve wallet connection, signatures and transactions.
