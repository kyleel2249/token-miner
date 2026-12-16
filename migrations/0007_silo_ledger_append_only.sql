-- The silo ledger is the durable record of each wallet's network data.
-- Corrections are made with new entries, so existing rows can never be changed or removed.
CREATE TRIGGER IF NOT EXISTS bandwidth_silo_ledger_no_update
BEFORE UPDATE ON bandwidth_silo_ledger
BEGIN
  SELECT RAISE(ABORT, 'bandwidth_silo_ledger is append-only');
END;

CREATE TRIGGER IF NOT EXISTS bandwidth_silo_ledger_no_delete
BEFORE DELETE ON bandwidth_silo_ledger
BEGIN
  SELECT RAISE(ABORT, 'bandwidth_silo_ledger is append-only');
END;
