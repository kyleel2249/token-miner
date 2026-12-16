-- Net mUSD settlement: conversion, network and gas fees are deducted before the recipient transfer.
ALTER TABLE musd_payout_queue ADD COLUMN conversion_fee_microusd TEXT NOT NULL DEFAULT '0';
ALTER TABLE musd_payout_queue ADD COLUMN fee_microusd TEXT NOT NULL DEFAULT '0';
ALTER TABLE musd_payout_queue ADD COLUMN network_fee_microusd TEXT NOT NULL DEFAULT '0';
ALTER TABLE musd_payout_queue ADD COLUMN gas_reserve_microusd TEXT NOT NULL DEFAULT '0';
ALTER TABLE musd_payout_queue ADD COLUMN eth_usd_price_e8 TEXT NOT NULL DEFAULT '0';
ALTER TABLE musd_payout_queue ADD COLUMN net_amount_micromusd TEXT NOT NULL DEFAULT '0';
ALTER TABLE musd_payout_queue ADD COLUMN fee_breakdown_json TEXT NOT NULL DEFAULT '{}';
ALTER TABLE musd_payout_queue ADD COLUMN gas_used TEXT;
ALTER TABLE musd_payout_queue ADD COLUMN effective_gas_price_wei TEXT;
ALTER TABLE musd_payout_queue ADD COLUMN actual_gas_cost_wei TEXT;
ALTER TABLE musd_payout_queue ADD COLUMN actual_gas_cost_microusd TEXT;
CREATE INDEX IF NOT EXISTS idx_musd_payout_net_status ON musd_payout_queue(status,chain_id,created_at);
ALTER TABLE musd_payout_queue ADD COLUMN fee_quote_expires_at INTEGER NOT NULL DEFAULT 0;\n