# SIGMA bandwidth node

Each auditor (two separate operators): `AUDITOR_PRIVATE_KEY=… SIGMA_API_URL=… PUBLIC_URL=https://… TOKEN_ADDRESS=0x… node node/receiver.js`

### Automatic auditing (no manual signing)

Run the first auditor (the one in `evidenceHosts`) as the lead and point it at the other operator's auditor:
`PEER_AUDITORS=https://auditor-b.example node node/receiver.js` (the second auditor runs unchanged).
When a delivery completes, the lead reads each peer's own measurement, asks the peer to sign (a peer signs only what it measured itself, once per task), signs, checks that the signatures are distinct and valid, and submits the attestation. Receipts are saved before submission, so a restart or a temporary server error (5xx) resumes with the same signatures; a refusal from the server is reported, not retried. The node agent detects this through `GET /receipt/<taskId>` (`attested`, `pending`, `failed`, `disabled`) and falls back to signing and submitting itself when the lead is not automatic. The two keys must belong to separate operators; one key used twice is rejected.

Node owner: `node node/agent.js config.json`, then opt in at http://127.0.0.1:8787.

```json
{ "apiBaseUrl": "https://token-miner.pages.dev", "wallet": "0xYourPublicAddress",
  "tokenAddress": "0x…", "chainId": 8217, "dataFile": "dataset.bin",
  "auditors": ["https://auditor-a.example", "https://auditor-b.example"] }
```

The server must list both auditor addresses in `SIGMA_NETWORK_AUDITOR_ADDRESSES` and the first auditor's host in `SIGMA_NETWORK_EVIDENCE_HOSTS`.
Caps count task data sent, not protocol overhead. A phone hotspot looks like Wi-Fi. Measurements are kept in `DATA_DIR` for one hour.

Auditor setup: run `node node/receiver.js keygen auditor.key`, keep that file private, and start with `AUDITOR_KEY_FILE=auditor.key`. Put an HTTPS reverse proxy in front.
