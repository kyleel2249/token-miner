-- Fixed-window request counters used to slow abuse of unauthenticated API routes.
CREATE TABLE IF NOT EXISTS rate_limits (
 bucket TEXT NOT NULL,
 window_start INTEGER NOT NULL,
 count INTEGER NOT NULL DEFAULT 0,
 PRIMARY KEY (bucket, window_start)
);
CREATE INDEX IF NOT EXISTS idx_rate_limits_window ON rate_limits(window_start);
CREATE INDEX IF NOT EXISTS idx_network_tasks_wallet_status ON network_tasks(wallet,status,expires_at);
