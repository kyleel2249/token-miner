# Deployment

1. Deploy the contracts on Kairos first (`npm run deploy`). MineToken and StakePool changed, and contracts are immutable, so existing deployments keep the old behaviour until redeployed. Migrate balances and pools deliberately.
2. Authorise the verifier address on the new token.
3. Apply migrations 0001 to 0006: `npx wrangler d1 migrations apply sigma-db --remote`.
4. Set Pages variables and secrets: SIGMA_TOKEN_ADDRESS, SIGMA_CHAIN_ID, SIGMA_RPC_URL, SIGMA_NETWORK_VERIFIER_PRIVATE_KEY, SIGMA_NETWORK_AUDITOR_ADDRESSES, SIGMA_ADMIN_WALLETS.
5. Set build variables SIGMA_PUBLIC_URL (required for the Android app to reach the API) and SIGMA_TOKEN_START_BLOCK. In GitHub Actions these are repository variables.
6. `npm run build`, then deploy `dist` with Functions.
7. Check /api/health, then run a task, attest, proof and stake on Kairos.
8. Deploy `firestore.rules` if Firebase is used.
9. The payout worker (`wrangler.musd-payout.toml`) needs its own secrets. Nothing enqueues payouts yet; see docs/musd-payouts.md.
