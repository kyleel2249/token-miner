# Cloudflare production deployment and recovery

## What is deployed

- **Pages project:** `token-miner` (production branch `main`)
- **Pages output:** `dist/`
- **Pages Functions:** `functions/` (compiled by Wrangler during deployment)
- **D1 database:** `sigma-db`, ID `03c3da62-9055-4cb4-9b88-e3627db833f6`
- **D1 binding:** `SIGMA_DB`
- **Separate payout Worker:** `sigma-musd-payout-worker`, configured by `wrangler.musd-payout.toml`

The production GitHub Actions workflow now runs on pushes to `main` and can also be started manually. Pull requests run CI and the Android build but do not deploy to production.

## Why the previous deployments failed

The release pipeline was blocked by failures before deployment:
- JavaScript syntax and global-scope collisions stopped the web build.
- An inline splash-screen script violated the site's Content Security Policy.
- The SIGMA contract source contained a pause modifier without the matching inherited contract support.
- Tests contained stale assumptions about earlier mining and API behavior.
- API route entries referenced missing handlers.
- The Cloudflare deployment workflow was manual-only and did not run the Pages Functions compilation check.

These issues are addressed in the activation branch. CI and the production workflow now validate source, contracts, web assets, Pages Functions, D1 migrations and the deployed API health endpoint.

## Required GitHub Actions secrets

In repository Settings → Secrets and variables → Actions → Secrets, configure:

- `CLOUDFLARE_API_TOKEN`: token with **Cloudflare Pages Write** and **D1 Edit** permissions.
- `CLOUDFLARE_ACCOUNT_ID`: Cloudflare account ID that owns the Pages project and D1 database.

Do not place Cloudflare credentials in repository files, source code or chat. The workflow no longer PATCHes the Pages project build settings; direct Wrangler upload does not require that extra Pages Edit operation.

## Pages runtime configuration

The following are Pages Functions secrets or variables, configured in Cloudflare Pages → Settings → Variables and Secrets:

- `SIGMA_NETWORK_VERIFIER_PRIVATE_KEY`: dedicated network-proof signer key.
- `SIGMA_NETWORK_AUDITOR_ADDRESSES`: comma-separated addresses of at least two independent auditors.
- `SIGMA_NETWORK_EVIDENCE_HOSTS`: comma-separated exact HTTPS evidence hostnames.
- `SIGMA_TOKEN_ADDRESS`: deployed Kaia Mainnet SIGMA token address.
- `SIGMA_CHAIN_ID=8217`
- `SIGMA_RPC_URL`: optional trusted Kaia Mainnet RPC override.
- `SIGMA_BANDWIDTH_PROVIDER_SECRET`: only after a real bandwidth provider is integrated.
- `SIGMA_ADMIN_WALLETS`: optional comma-separated platform administrator wallets.

Keep private keys and provider secrets in Cloudflare secret storage. A signer key is not a substitute for independent auditors or real network measurement infrastructure.

## Automated Pages deployment

On a successful push to `main`, the workflow:

1. Installs exact lockfile dependencies with `npm ci`.
2. Runs `npm run check`.
3. Builds the static site into `dist/`.
4. Compiles Pages Functions.
5. Confirms access to the `token-miner` Pages project.
6. Applies pending migrations to the existing `sigma-db` database.
7. Deploys `dist/` and the Functions using Wrangler.
8. Polls `https://token-miner.pages.dev/api/health` until the API reports both `status=ok` and `database=ok`.

A failed health check fails the release instead of silently treating an asset upload as a healthy application.

## Manual Windows CMD deployment

Run from the repository root in Command Prompt:

```cmd
npm ci
npm run check
npm run build
npm run build:pages-functions
set CLOUDFLARE_API_TOKEN=YOUR_TOKEN
set CLOUDFLARE_ACCOUNT_ID=YOUR_ACCOUNT_ID
npx wrangler@4 d1 migrations list sigma-db --remote --config wrangler.toml
npm run deploy:cloudflare
```

The token needs Pages Write and D1 Edit permissions. Do not paste its value into chat or commit it to Git.

## Separate mUSD payout Worker

The payout Worker has a one-minute scheduled trigger and can submit real Linea mUSD transfers from its configured treasury for queue items whose reward ledger is already marked funded. It is therefore **not deployed automatically with Pages**.

To deploy it, first:
1. Confirm the existing `sigma-db` database has the required migrations.
2. Configure `MUSD_PAYOUT_PRIVATE_KEY` as a Worker secret for `sigma-musd-payout-worker`.
3. Confirm the configured Linea RPC, mUSD token address, treasury balance and gas funding.
4. Confirm the payout queue and reward ledger contain only intended funded payments.

Then set the GitHub Actions repository variable `DEPLOY_MUSD_PAYOUT_WORKER=true`. The production workflow checks that the Worker secret exists before deploying the Worker. The API token also needs Workers Scripts Read and Write permissions for this optional step.

For manual deployment in CMD after configuring the Worker secret:

```cmd
npx wrangler@4 secret list --config wrangler.musd-payout.toml
npm run deploy:musd-worker
```

Do not enable this optional deployment unless automatic settlement of already-funded queue items is intended.

## D1 migration safety

Keep using the existing `sigma-db` database ID in both Wrangler configurations. Do not create a replacement database. Review new SQL migrations before production; migrations must be backward-compatible with the currently deployed Pages Functions version.

## Troubleshooting

- **Missing `CLOUDFLARE_API_TOKEN` or account ID:** add the two GitHub Actions secrets above.
- **Pages project not found:** verify the token belongs to the account that owns the `token-miner` project and that the project production branch is `main`.
- **D1 migration failure:** inspect `npx wrangler@4 d1 migrations list sigma-db --remote --config wrangler.toml`; do not manually delete migration records or recreate the database.
- **Pages Functions compile failure:** run `npm run build:pages-functions` locally and inspect the first bundler error.
- **Health endpoint degraded:** verify the Pages `SIGMA_DB` binding and that all migrations have completed.
- **Mining proof signer unavailable:** verify the Pages verifier secret, auditor allowlist, evidence host allowlist, token address and Kaia RPC configuration.
- **Payout Worker not deployed:** confirm the opt-in repository variable, Worker secret and Workers Scripts permissions.

## Release integrity

A green CI run proves the code and build steps passed. A successful Pages upload is not, by itself, proof that the D1-backed API or every external service is operational. The production health check covers the API and D1 connection; mining, bandwidth delivery and payout settlement still require their independent provider, signer and funding configurations.
