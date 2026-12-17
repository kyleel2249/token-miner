-- Byte counts for auditor-free delivery, measured by the API itself.
CREATE TABLE IF NOT EXISTS network_deliveries (
 task_id TEXT PRIMARY KEY REFERENCES network_tasks(task_id),
 wallet TEXT NOT NULL,
 bytes INTEGER NOT NULL CHECK(bytes>0),
 digest TEXT NOT NULL,
 updated_at INTEGER NOT NULL
);
