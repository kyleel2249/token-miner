-- Self-registering, cryptographically authenticated auditor gateway endpoints.
CREATE TABLE IF NOT EXISTS network_auditor_gateways (
  auditor TEXT NOT NULL,
  url TEXT NOT NULL,
  last_seen INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (auditor, url)
);
CREATE INDEX IF NOT EXISTS idx_network_auditor_gateways_seen ON network_auditor_gateways(last_seen);
