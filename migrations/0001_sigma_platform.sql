PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS wallet_challenges (
 id TEXT PRIMARY KEY, wallet TEXT NOT NULL, purpose TEXT NOT NULL CHECK(purpose IN ('contribution','admin')),
 message TEXT NOT NULL, expires_at INTEGER NOT NULL, used_at INTEGER, created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_wallet_challenges_wallet ON wallet_challenges(wallet,created_at);
CREATE TABLE IF NOT EXISTS contributions (
 id TEXT PRIMARY KEY, wallet TEXT NOT NULL, source TEXT NOT NULL,
 reported_bytes INTEGER NOT NULL CHECK(reported_bytes>=0), eligible_bytes INTEGER NOT NULL DEFAULT 0 CHECK(eligible_bytes>=0),
 verification_status TEXT NOT NULL DEFAULT 'pending' CHECK(verification_status IN ('pending','verified','rejected')),
 evidence_ref TEXT, verifier_wallet TEXT, verification_note TEXT, idempotency_key TEXT NOT NULL UNIQUE,
 submitted_at INTEGER NOT NULL, verified_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_contributions_wallet ON contributions(wallet,submitted_at DESC);
CREATE INDEX IF NOT EXISTS idx_contributions_status ON contributions(verification_status,submitted_at);
CREATE TABLE IF NOT EXISTS sigma_ledger (
 id TEXT PRIMARY KEY, wallet TEXT NOT NULL,
 entry_type TEXT NOT NULL CHECK(entry_type IN ('pow_reward','contribution_reward','stake_deposit','stake_withdrawal','marketplace_debit','marketplace_credit','adjustment')),
 amount_atoms TEXT NOT NULL, status TEXT NOT NULL CHECK(status IN ('pending','confirmed','reversed')),
 source_ref TEXT NOT NULL UNIQUE, chain_id INTEGER, tx_hash TEXT, created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sigma_ledger_wallet ON sigma_ledger(wallet,created_at DESC);
CREATE TABLE IF NOT EXISTS audit_log (
 id TEXT PRIMARY KEY, actor_wallet TEXT NOT NULL, action TEXT NOT NULL, subject_ref TEXT NOT NULL, details_json TEXT NOT NULL, created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_audit_subject ON audit_log(subject_ref,created_at DESC);
CREATE TABLE IF NOT EXISTS marketplace_products (
 id TEXT PRIMARY KEY, title TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', price_atoms TEXT NOT NULL,
 currency TEXT NOT NULL DEFAULT 'SIGMA', status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','active','archived')), created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS marketplace_orders (
 id TEXT PRIMARY KEY, wallet TEXT NOT NULL, product_id TEXT NOT NULL REFERENCES marketplace_products(id),
 amount_atoms TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','paid','fulfilled','cancelled','refunded')),
 payment_tx_hash TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
);