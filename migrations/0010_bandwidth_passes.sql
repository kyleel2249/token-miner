-- Data passes let SIGMA's own edge fulfil a redemption. Passes never expire.
-- Only the token hash is stored; the token is shown to the wallet owner once.
CREATE TABLE IF NOT EXISTS bandwidth_passes (
  redemption_id TEXT PRIMARY KEY REFERENCES bandwidth_silo_redemptions(id),
  token_hash TEXT NOT NULL UNIQUE,
  bytes_total INTEGER NOT NULL CHECK(bytes_total>0),
  bytes_used INTEGER NOT NULL DEFAULT 0 CHECK(bytes_used>=0 AND bytes_used<=bytes_total),
  revoked INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
