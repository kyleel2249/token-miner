# D1 migrations

Apply the SQL migration to a newly created SIGMA-only D1 database:

npx wrangler d1 create sigma-platform-db
npx wrangler d1 migrations apply sigma-platform-db --local
npx wrangler d1 migrations apply sigma-platform-db --remote

Attach the new database to the Cloudflare Pages project as a D1 binding named SIGMA_DB. Do not reuse the DataX D1 database.
\nApply the additional MetaMask payout schema after migration 0002:\n\n`npx wrangler d1 migrations apply sigma-platform-db --remote`\n
Apply the MetaMask USD payout schema after migration 0002:

```bash
npx wrangler d1 migrations apply sigma-platform-db --remote
```


Apply `0005_network_data_mining.sql` after 0001–0004 to create network task, auditor receipt, nonce and signed-proof records. Do not enable the API signer until the token contract verifier address and two independent auditor addresses are configured.
