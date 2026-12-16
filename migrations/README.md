# D1 migrations

The application uses the existing SIGMA-only Cloudflare D1 database:

- Database name: `sigma-db`
- Database ID: `03c3da62-9055-4cb4-9b88-e3627db833f6`
- Pages binding: `SIGMA_DB`
- mUSD payout Worker binding: `SIGMA_DB`

The database ID is configured in both `wrangler.toml` and `wrangler.musd-payout.toml`. Keep them identical. Do not create a replacement database for routine deployments and do not reuse another product's D1 database.

## Check and apply migrations

```bash
npx wrangler@4 d1 migrations list sigma-db --remote
npx wrangler@4 d1 migrations apply sigma-db --remote
```

Migrations are applied in order from `0001` through `0006`. The Cloudflare Pages manual deployment workflow runs the remote migration command before publishing the Pages build. Review pending migration names and SQL before production execution.

## What the migration groups add

- `0001`: wallet challenges, contributions, SIGMA ledger, audit log and marketplace schema.
- `0002`: USDT-primary reward accounting and bandwidth reward policy.
- `0003`: mUSD destination registration and payout queue.
- `0004`: itemized mUSD fees, net payout and gas reconciliation.
- `0005`: network tasks, independent auditor attestations and verifier-proof records.
- `0006`: reversible bandwidth silo ledger, redemption queue and wallet authorization challenges.

The silo stores verified byte-denominated credits, not physical bandwidth. Credits may be created only from on-chain-confirmed SIGMA mining proofs. Redemption reserves credits and queues equivalent network-data delivery for a configured provider. Failed or cancelled provider deliveries restore the reserved credits. Configure `SIGMA_BANDWIDTH_PROVIDER_SECRET` on the Pages Functions environment before accepting provider settlement callbacks; no provider capacity is implied until a real delivery partner is connected.

The mUSD payout Worker is deployed separately from Pages and requires its own secrets and funded treasury. Applying D1 migrations does not activate contribution rewards, create a payable balance, or send a payout.