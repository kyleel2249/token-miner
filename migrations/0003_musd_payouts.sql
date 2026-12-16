PRAGMA foreign_keys = ON;
-- MetaMask USD (mUSD) destinations. Only officially supported mUSD networks are allowed.
CREATE TABLE IF NOT EXISTS musd_payout_wallets (
 wallet TEXT PRIMARY KEY,
 chain_id INTEGER NOT NULL CHECK(chain_id IN (1,59144,143)),
 verified_at INTEGER NOT NULL,
 verification_ref TEXT NOT NULL,
 active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1))
);
CREATE TABLE IF NOT EXISTS musd_payout_challenges (
 id TEXT PRIMARY KEY, wallet TEXT NOT NULL, chain_id INTEGER NOT NULL CHECK(chain_id IN (1,59144,143)),
 message TEXT NOT NULL, expires_at INTEGER NOT NULL, used_at INTEGER, created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_musd_payout_challenge_wallet ON musd_payout_challenges(wallet,created_at DESC);
-- Amounts are integer micro-mUSD (mUSD has 6 decimals). No automatic retries from 'sending'.
CREATE TABLE IF NOT EXISTS musd_payout_queue (
 id TEXT PRIMARY KEY,
 reward_ledger_id TEXT NOT NULL UNIQUE REFERENCES usdt_reward_ledger(id),
 wallet TEXT NOT NULL REFERENCES musd_payout_wallets(wallet),
 chain_id INTEGER NOT NULL CHECK(chain_id IN (1,59144,143)),
 token_contract TEXT NOT NULL,
 usdt_amount_microusd TEXT NOT NULL CHECK(length(usdt_amount_microusd) BETWEEN 1 AND 40 AND usdt_amount_microusd NOT GLOB '*[^0-9]*'),
 amount_micromusd TEXT NOT NULL CHECK(length(amount_micromusd) BETWEEN 1 AND 40 AND amount_micromusd NOT GLOB '*[^0-9]*'),
 quote_ref TEXT NOT NULL,
 status TEXT NOT NULL CHECK(status IN ('queued','sending','submitted','paid','failed','manual_review')),
 tx_hash TEXT,
 failure_reason TEXT,
 created_at INTEGER NOT NULL,
 updated_at INTEGER NOT NULL,
 submitted_at INTEGER,
 paid_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_musd_payout_queue_status ON musd_payout_queue(status,created_at);
