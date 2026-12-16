PRAGMA foreign_keys = ON;
-- Authoritative future bandwidth reward denomination: integer micro-USDT (6 decimals).
CREATE TABLE IF NOT EXISTS usdt_reward_ledger (
 id TEXT PRIMARY KEY, wallet TEXT NOT NULL,
 entry_type TEXT NOT NULL CHECK(entry_type IN ('bandwidth_reward','payout_reservation','payout','reversal','adjustment')),
 amount_microusd TEXT NOT NULL CHECK(length(amount_microusd) BETWEEN 1 AND 40 AND amount_microusd NOT GLOB '*[^0-9]*'),
 status TEXT NOT NULL CHECK(status IN ('pending_verification','approved_unfunded','funded','paid','reversed')),
 contribution_id TEXT REFERENCES contributions(id), source_ref TEXT NOT NULL UNIQUE, price_snapshot_id TEXT, evidence_ref TEXT,
 created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_usdt_reward_wallet ON usdt_reward_ledger(wallet,created_at DESC);
CREATE INDEX IF NOT EXISTS idx_usdt_reward_status ON usdt_reward_ledger(status,created_at);
CREATE TABLE IF NOT EXISTS market_price_snapshots (
 id TEXT PRIMARY KEY, provider TEXT NOT NULL, base_currency TEXT NOT NULL CHECK(base_currency='USDT'),
 usdt_usd TEXT NOT NULL, kaia_usd TEXT, sigma_usd TEXT, sigma_asset_id TEXT, observed_at INTEGER NOT NULL, raw_digest TEXT
);
CREATE INDEX IF NOT EXISTS idx_market_prices_observed ON market_price_snapshots(observed_at DESC);
CREATE TABLE IF NOT EXISTS reward_funding_reserves (
 id TEXT PRIMARY KEY, currency TEXT NOT NULL CHECK(currency='USDT'), network TEXT NOT NULL, token_contract TEXT NOT NULL,
 available_microusd TEXT NOT NULL CHECK(length(available_microusd) BETWEEN 1 AND 40 AND available_microusd NOT GLOB '*[^0-9]*'),
 verified_at INTEGER NOT NULL, evidence_ref TEXT NOT NULL, status TEXT NOT NULL CHECK(status IN ('unverified','verified','depleted'))
);

-- A reward rate is deliberately unset until verified service economics and funding exist.
CREATE TABLE IF NOT EXISTS bandwidth_reward_policy (
 id TEXT PRIMARY KEY,
 usdt_microusd_per_gb TEXT NOT NULL CHECK(length(usdt_microusd_per_gb) BETWEEN 1 AND 40 AND usdt_microusd_per_gb NOT GLOB '*[^0-9]*'),
 status TEXT NOT NULL CHECK(status IN ('draft','active','retired')),
 effective_at INTEGER,
 approved_by TEXT,
 evidence_ref TEXT,
 created_at INTEGER NOT NULL,
 CHECK(status!='active' OR (effective_at IS NOT NULL AND approved_by IS NOT NULL AND evidence_ref IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS idx_bandwidth_reward_policy_status ON bandwidth_reward_policy(status,effective_at DESC);
