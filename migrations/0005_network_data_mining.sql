PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS network_task_challenges (
 id TEXT PRIMARY KEY,
 wallet TEXT NOT NULL,
 message TEXT NOT NULL,
 expires_at INTEGER NOT NULL,
 used_at INTEGER,
 created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_network_challenges_wallet ON network_task_challenges(wallet,created_at DESC);

CREATE TABLE IF NOT EXISTS network_tasks (
 task_id TEXT PRIMARY KEY,
 wallet TEXT NOT NULL,
 issued_at INTEGER NOT NULL,
 expires_at INTEGER NOT NULL,
 status TEXT NOT NULL CHECK(status IN ('pending','verified','rejected','expired')),
 created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_network_tasks_wallet ON network_tasks(wallet,created_at DESC);
CREATE INDEX IF NOT EXISTS idx_network_tasks_status ON network_tasks(status,expires_at);

CREATE TABLE IF NOT EXISTS network_wallet_nonces (
 wallet TEXT PRIMARY KEY,
 next_nonce INTEGER NOT NULL DEFAULT 0 CHECK(next_nonce>=0)
);

CREATE TABLE IF NOT EXISTS network_attestations (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 task_id TEXT NOT NULL REFERENCES network_tasks(task_id),
 auditor TEXT NOT NULL,
 receipt_message TEXT NOT NULL,
 signature TEXT NOT NULL,
 created_at INTEGER NOT NULL,
 UNIQUE(task_id,auditor)
);

CREATE TABLE IF NOT EXISTS network_proofs (
 task_id TEXT PRIMARY KEY REFERENCES network_tasks(task_id),
 wallet TEXT NOT NULL,
 verified_bytes TEXT NOT NULL,
 duration_seconds INTEGER NOT NULL,
 quality_bps INTEGER NOT NULL,
 issued_at INTEGER NOT NULL,
 expires_at INTEGER NOT NULL,
 nonce TEXT NOT NULL,
 verifier TEXT NOT NULL,
 signature TEXT NOT NULL,
 evidence_ref TEXT NOT NULL,
 status TEXT NOT NULL CHECK(status IN ('signed','submitted','confirmed','expired','failed')),
 tx_hash TEXT,
 created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_network_proofs_wallet ON network_proofs(wallet,created_at DESC);

CREATE UNIQUE INDEX IF NOT EXISTS idx_network_proofs_active_nonce ON network_proofs(wallet,nonce) WHERE status IN ('signed','submitted');
