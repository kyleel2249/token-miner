# D1 migrations

Apply the SQL migration to a newly created SIGMA-only D1 database:

npx wrangler d1 create sigma-platform-db
npx wrangler d1 migrations apply sigma-platform-db --local
npx wrangler d1 migrations apply sigma-platform-db --remote

Set the returned database_id in wrangler.toml. Do not reuse the DataX D1 database.

After creating the database, replace the placeholder database_id in wrangler.toml before deploying Pages.
