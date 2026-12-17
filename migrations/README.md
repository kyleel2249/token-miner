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

Migrations are applied in order from `0001` through `0010`. The Cloudflare Pages manual deployment workflow runs the remote migration command before publishing the Pages build. Review pending migration names and SQL before production execution.

## What the migration groups add

- `0001`: wallet challenges, contributions, SIGMA ledger, audit log and marketplace schema.
- `0002`: USDT-primary reward accounting and bandwidth reward policy.
- `0003`: mUSD destination registration and payout queue.
- `0004`: itemized mUSD fees, net payout and gas reconciliation.
- `0005`: network tasks, independent auditor attestations and verifier-proof records.
- `0007`: makes the silo ledger append-only (updates and deletes are rejected).
- `0010`: data passes for SIGMA edge delivery of redemptions.
- `0008`: stores auditor gateway endpoints that self-register with signatures from the two already-authorised on-chain auditor identities; endpoints expire from discovery unless their heartbeat is refreshed.
- `0006`: reversible bandwidth silo ledger, redemption queue and wallet authorization challenges.

The balance endpoint credits any verified proof that the token contract reports as mined, so no manual step or signature is needed to store mined data.

The silo stores verified byte-denominated credits, not physical bandwidth. Credits may be created only from on-chain-confirmed SIGMA mining proofs. Redemption reserves credits and queues equivalent network-data delivery for a configured provider. Failed or cancelled provider deliveries restore the reserved credits. Configure `SIGMA_BANDWIDTH_PROVIDER_SECRET` on the Pages Functions environment before accepting provider settlement callbacks; no provider capacity is implied until a real delivery partner is connected.

The mUSD payout Worker is deployed separately from Pages and requires its own secrets and funded treasury. Applying D1 migrations does not activate contribution rewards, create a payable balance, or send a payout.

## Bandwidth silo provider activation

The Android Mine page exposes the silo balance, proof confirmation, crediting and redemption controls. To activate provider settlement after a real bandwidth-delivery partner has been contracted:

1. Apply migration `0006_bandwidth_silo.sql` to the existing `sigma-db` D1 database using the migration command above.
2. Set the Pages Functions secret with `npx wrangler@4 pages secret put SIGMA_BANDWIDTH_PROVIDER_SECRET --project-name token-miner`. Do not commit the secret.
3. Configure the provider to call `POST /api/silo/provider/update` with `Authorization: Bearer <secret>` and JSON containing `redemptionId`, `status` (`fulfilling`, `fulfilled`, `failed` or `cancelled`), and a provider reference. A fulfilled delivery must include a durable HTTPS `evidenceRef`.
4. Failed or cancelled deliveries restore the reserved bytes through an idempotent ledger entry. Fulfilled deliveries remain consumed and are recorded in redemption history.

A provider secret alone does not create bandwidth capacity or a provider relationship. Do not enable real redemption until the provider has agreed to supply and measure the corresponding network-data delivery.
