PRAGMA foreign_keys = ON;

-- Reversible network-data silo. Only independently verified, on-chain-confirmed
-- network proofs may be credited. Credits represent redeemable delivery entitlement,
-- not a claim that physical bandwidth is stored in D1.
CREATE TABLE IF NOT EXISTS bandwidth_silo_ledger (
 id TEXT PRIMARY KEY,
 wallet TEXT NOT NULL,
 entry_type TEXT NOT NULL CHECK(entry_type IN ('credit','redemption_reserve','redemption_release','adjustment')),
 bytes_delta TEXT NOT NULL CHECK(length(bytes_delta) BETWEEN 1 AND 16 AND bytes_delta NOT GLOB '*[^0-9]*'),
 source_ref TEXT NOT NULL UNIQUE,
 status TEXT NOT NULL CHECK(status IN ('available','reserved','released','reversed')),
 evidence_ref TEXT,
 created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_bandwidth_silo_wallet ON bandwidth_silo_ledger(wallet,created_at DESC);
CREATE INDEX IF NOT EXISTS idx_bandwidth_silo_source ON bandwidth_silo_ledger(source_ref);

CREATE TABLE IF NOT EXISTS bandwidth_silo_redemptions (
 id TEXT PRIMARY KEY,
 wallet TEXT NOT NULL,
 bytes_requested TEXT NOT NULL CHECK(length(bytes_requested) BETWEEN 1 AND 16 AND bytes_requested NOT GLOB '*[^0-9]*'),
 delivery_status TEXT NOT NULL CHECK(delivery_status IN ('queued','fulfilling','fulfilled','failed','cancelled')),
 provider_ref TEXT,
 delivery_evidence_ref TEXT,
 idempotency_key TEXT NOT NULL UNIQUE,
 created_at INTEGER NOT NULL,
 updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_bandwidth_silo_redemptions_wallet ON bandwidth_silo_redemptions(wallet,created_at DESC);
CREATE INDEX IF NOT EXISTS idx_bandwidth_silo_redemptions_status ON bandwidth_silo_redemptions(delivery_status,created_at);

CREATE TABLE IF NOT EXISTS bandwidth_silo_challenges (
 id TEXT PRIMARY KEY,
 wallet TEXT NOT NULL,
 action TEXT NOT NULL CHECK(action IN ('credit','redeem')),
 message TEXT NOT NULL,
 expires_at INTEGER NOT NULL,
 used_at INTEGER,
 created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_bandwidth_silo_challenges_wallet ON bandwidth_silo_challenges(wallet,created_at DESC);
