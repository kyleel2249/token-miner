# API and command line tools

All POST bodies are JSON, limited to 16 KB. POST routes are rate limited per IP; the limiter needs migration 0006 and lets requests through if its table is unavailable.

| Route | Purpose |
|---|---|
| GET /api/health | Readiness |
| GET /api/network/status | Mining configuration |
| POST /api/network/challenge, POST /api/network/tasks | Request a signed network task |
| GET /api/network/tasks/status?wallet=&taskId= | Task and reward status (also retries payouts) |
| POST /api/network/renew | Re-issue an expired proof |
| POST /api/network/attest | Submit two auditor signatures |
| POST /api/contributions/challenge | One-use signing challenge |
| POST /api/contributions, POST /api/contributions/mine | Submit and list records |
| POST /api/admin/contributions/pending, /review | Administrator review (decision is verify or reject; self-review is blocked) |
| /api/payouts/musd/challenge, /wallet | Payout destination registration |

Auditor receipts now include the chain ID and token address, so signatures made with the earlier message format are rejected.

## Miner

    node --env-file=.env scripts/miner.js
    node --env-file=.env scripts/miner.js --task 0x...

Needs SIGMA_API_URL, CHAIN, RPC_URL, PRIVATE_KEY. `scripts/gaslessminer.js` submits through the relayer.

## Auditor

    AUDITOR_PRIVATE_KEY=... node scripts/auditor.js sign receipt.json > auditor-a.json
    SIGMA_API_URL=... node scripts/auditor.js submit receipt.json auditor-a.json auditor-b.json

Each auditor must be a separate operator who measured the delivery.

## Automatic auditors

Set `PEER_AUDITORS` on the lead auditor (`node node/receiver.js`) and it checks, signs and submits each delivery itself. See `node/README.md`. `GET /receipt/<taskId>` on an auditor returns `{state}`: `attested`, `pending`, `failed` (with `error`), `disabled` or `unknown`. `scripts/auditor.js` remains for manual signing.

Auditor extras: `GET /log/head`, `GET /log/entries`, and archived `GET /evidence/<taskId>` records are signed by the auditor key; `/sign` requests carry the delivered data's `sha256`. See the Hardening section of `node/README.md`.

Auditors also serve `GET /ping/<taskId>` and `POST /pong/<taskId>?nonce=…` for latency probes, and report `qualityBps` with a `quality` breakdown in `/evidence/<taskId>`. See the Quality measurement section of `node/README.md`.
