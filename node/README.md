# SIGMA bandwidth node

Each auditor (two separate operators): `AUDITOR_PRIVATE_KEY=… SIGMA_API_URL=… PUBLIC_URL=https://… TOKEN_ADDRESS=0x… node node/receiver.js`

### Automatic auditing (no manual signing)

Run the first auditor (the one in `evidenceHosts`) as the lead and point it at the other operator's auditor:
`PEER_AUDITORS=https://auditor-b.example node node/receiver.js` (the second auditor runs unchanged).
When a delivery completes, the lead reads each peer's own measurement, asks the peer to sign (a peer signs only what it measured itself, once per task), signs, checks that the signatures are distinct and valid, and submits the attestation. Receipts are saved before submission, so a restart or a temporary server error (5xx) resumes with the same signatures; a refusal from the server is reported, not retried. The node agent detects this through `GET /receipt/<taskId>` (`attested`, `pending`, `failed`, `disabled`) and falls back to signing and submitting itself when the lead is not automatic. The two keys must belong to separate operators; one key used twice is rejected.

### Hardening

- **Hash cross-check.** Every auditor SHA-256s what it receives. The lead refuses to sign if any peer's hash differs, a peer refuses a `/sign` request whose `sha256` is not its own measurement, and the node agent refuses to continue if an auditor's hash differs from the file it sent.
- **Durable evidence.** `EVIDENCE_DIR` (default `<DATA_DIR>-evidence`) holds `evidence.log`, an append-only hash chain of `delivered`, `signed`, `attested` and `attest-failed` events, and one signed record per delivery. Working data is still pruned after an hour, but `GET /evidence/<taskId>` then returns the signed record (`archived: true`). `GET /log/head` returns the signed chain head and `GET /log/entries?from=1&limit=100` the entries. Set `EVIDENCE_MIRROR_URL` (and optionally `EVIDENCE_MIRROR_TOKEN`) to POST every entry to a second place; failures are logged and the local log stays authoritative. Verify offline with `node node/receiver.js verify-log evidence/evidence.log` and `verify-record evidence/<taskId>.json`. Back up this directory. Records contain wallet addresses, sizes and hashes, never the data.
- **Authenticated peers.** On the second auditor set `ALLOWED_CALLERS=<lead auditor address>`: `/sign` then requires a request signed by that key (bound to method, path, body and a 60-second window, with replay rejection). On the lead set `PEER_ADDRESSES=<peer auditor address>` to pin who may answer. With `ALLOWED_CALLERS` set, the node agent's manual signing fallback is refused, so use it with an automatic lead.
- **Rate limits.** Per client IP per minute: deliver 6000, sign 30, other reads 240 (`RATE_LIMIT_DELIVER`, `RATE_LIMIT_SIGN`, `RATE_LIMIT_READ`). Behind a reverse proxy set `TRUST_PROXY=1` so the last `X-Forwarded-For` entry is used. Limits are held in memory per process.

### Quality measurement

`qualityBps` is no longer fixed. Each auditor scores the delivery from what it observed itself (`node/quality.js`): 40% throughput (bytes per chunk-transfer time against a 2000 kbps target, `QUALITY_TARGET_KBPS`), 20% latency (round trips of auditor-initiated `GET /ping/<taskId>` + `POST /pong/<taskId>?nonce=` probes, full marks at 150 ms or less, zero at 1000 ms) and 40% stability (each stall costs 15%, plus twice the share of the session spent stalled, plus 10% per restarted delivery). The node agent answers three probes after the first chunk and one every `probeMs` (default 5 s); a node that never answers is capped at 8000. Pacing does not hurt the score because throughput is measured only while a chunk is arriving.

The receipt carries the lowest score any auditor measured. An auditor signs only a value at or below its own measurement and at or above `MIN_QUALITY_BPS` (default 7000, keep equal to `SIGMA_MIN_QUALITY_BPS` and the contract policy). The lead, and the node agent in manual mode, stop before signing when the result is below the minimum, so a failing delivery does not burn a task. The score and its parts are in `GET /evidence/<taskId>` (`qualityBps`, `quality`) and in the signed evidence log. The contract uses quality as a pass/fail threshold and records it in the `NetworkContributionMined` event; rewards are still based on verified bytes. Defaults can be tuned per auditor, so choose the target to match your policy.

Node owner: `node node/agent.js config.json`, then opt in at http://127.0.0.1:8787.

```json
{ "apiBaseUrl": "https://token-miner.pages.dev", "wallet": "0xYourPublicAddress",
  "tokenAddress": "0x…", "chainId": 8217, "dataFile": "dataset.bin",
  "auditors": ["https://auditor-a.example", "https://auditor-b.example"] }
```

The server must list both auditor addresses in `SIGMA_NETWORK_AUDITOR_ADDRESSES` and the first auditor's host in `SIGMA_NETWORK_EVIDENCE_HOSTS`.
Caps count task data sent, not protocol overhead. A phone hotspot looks like Wi-Fi. Measurements are kept in `DATA_DIR` for one hour.

Auditor setup: run `node node/receiver.js keygen auditor.key`, keep that file private, and start with `AUDITOR_KEY_FILE=auditor.key`. Put an HTTPS reverse proxy in front.
