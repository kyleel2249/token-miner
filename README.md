# SIGMA (SIGMA) — Kaia Network-Data Mining Token

This repository deploys one application-level network-data-mined ERC-20 token: **SIGMA (SIGMA)**. It is restricted to Kaia Mainnet and Kairos Testnet. It does not mine native KAIA or other tokens.

## Network configuration

| Network | Chain ID | RPC | Explorer |
|---|---:|---|---|
| Kaia Mainnet | 8217 (`0x2019`) | https://public-en.node.kaia.io | https://kaiascan.io |
| Kairos Testnet | 1001 (`0x3e9`) | https://public-en-kairos.node.kaia.io | https://kairos.kaiascan.io |

KAIA pays gas. Users pay none for mining rewards or staking (stake, withdraw, claim, fund): the Cloudflare sponsor wallet (`SIGMA_SPONSOR_PRIVATE_KEY`, else the verifier key) pays it and must hold KAIA. There is no proof submission step. Deployment and owner transactions still use the owner wallet's KAIA. The dashboard includes copyable RPC endpoints, a Mainnet RPC health check, and wallet add/switch controls. Public RPC endpoints may be rate-limited and do not carry an uptime guarantee; use a dedicated provider for sustained production traffic. SIGMA rewards are based on independently verified bandwidth delivery; CPU/GPU hashing is not a source of rewards.

## Requirements

- Node.js 22 or newer
- MetaMask or another EVM wallet configured for Kaia
- Git and npm

## Test and deploy to Kairos

```bash
git clone https://github.com/kyleel2249/token-miner.git
cd token-miner
git checkout main
npm ci
cp .env.example .env
npm run check
npm run build
npm run deploy:kairos
# After Kairos testing and independent review only:
# set CHAIN=kaia and CONFIRM_MAINNET=YES in .env
# npm run deploy:mainnet
```

The deployment script refuses mismatched chain IDs and requires `CONFIRM_MAINNET=YES` for mainnet. A new network-proof SIGMA token deployment is required. An already-deployed PoW token is immutable and cannot be converted in place.

## Token economics

The fixed-supply token distributes **1 SIGMA + 1,000 MetaMask USD (mUSD) reference + 1,000 USDT reference per GiB** (1,073,741,824 independently verified bytes). The SIGMA reward is transferred from a pre-minted reserve, not newly minted.

- Maximum supply: exactly 21,000,000 SIGMA, created once at deployment and held in contract reserves
- 45% (9,450,000 SIGMA) is the mining reserve; 55% (11,550,000 SIGMA) is the owner-controlled ecosystem reserve
- No public mint function exists; mining rewards transfer from the pre-minted mining reserve, so reward distribution never increases totalSupply
- Initial SIGMA reward: exactly 1 SIGMA transferred per verified GiB
- mUSD reference allocation: 1,000 mUSD per verified GiB (6-decimal micro-mUSD accounting)
- USDT reference allocation: 1,000 USDT per verified GiB (6-decimal micro-USDT accounting)
- Reference ratio: 1,000 mUSD and 1,000 USDT per SIGMA
- Halving interval: every 210,000 cumulative verified GiB; SIGMA issuance and both reference amounts halve together
- Reward calculations are proportional to independently verified bytes and subject to integer precision, available mining reserve and verifier policy. Burning permanently reduces totalSupply and does not replenish reserves
- Default minimum session: 60 seconds; default quality threshold: 70%; default maximum proof: 1 GiB

MetaMask describes mUSD as its USD-pegged stablecoin. Its Linea Mainnet contract is `0xacA92E438df0B2401fF60dA7E4337B687a2435DA`, with 6 decimals. SIGMA mining runs on Kaia, while mUSD settlement runs separately on Linea. The on-chain SIGMA contract records mUSD and USDT reference amounts only; it cannot transfer Linea mUSD from Kaia or transfer USDT without a separately configured payout rail. Actual mUSD payouts require independently verified reward entries, an active Linea destination, a funded mUSD/ETH treasury, and the separately configured payout Worker. Payouts are not activated merely by changing this reference schedule.

Both stablecoin references are accounting targets, not guarantees that every proof results in an immediate payout, not a reserve or redeemable balance, and not a promise that mUSD will always trade exactly at USD 1.00. Live market prices, payout fees and treasury availability remain separate. See [mining economics](docs/mining-economics.md) and [mUSD payout activation](docs/musd-payouts.md).

## Mining and staking

CPU proof-of-work mining and its legacy token relay are retired. `scripts/miner.js` exits with an explanatory message by design. Mining starts immediately: the device sends data to the SIGMA API, which counts it, signs the reward and pays the gas. No auditors are needed and miners submit no proof. `GET /api/network/readiness` lists anything that would block a payout. The two-auditor flow stays in the repository and runs only if `SIGMA_SKIP_AUDITORS` is set to `false`. The optional EIP-712 relayer sponsors SIGMA staking-pool actions only; it does not mint tokens or relay mining proofs.

The staking pool stakes SIGMA and pays from an already-funded reward balance. It does not mint new SIGMA. Run `node --env-file=.env scripts/stake.js status` to inspect it.

## DataX-style contribution platform

The new contribution ledger adds Cloudflare Pages Functions, D1 migrations, wallet-signed submissions, one-use EIP-191 challenges, administrator review, audit records and separate accounting categories. Open `/contributions.html` from the dashboard.

Every submitted record starts as pending with zero eligible bytes. A wallet signature proves control of that wallet; it does not prove bandwidth delivery. Administrator review requires an independent evidence reference. No ISP/network gateway is connected, and no contribution rewards, token issuance, fiat peg, cash balance or cash redemption are active. Marketplace tables are groundwork only; checkout and settlement are not active.

### Cloudflare setup

1. Use the SIGMA-only D1 database already configured in `wrangler.toml` (database name `sigma-db`; do not create a replacement database for routine deployment).
2. In Cloudflare Pages → token-miner → Settings → Bindings → D1 database, verify binding name `SIGMA_DB` points to that same database ID.
3. Set the Pages variable `SIGMA_ADMIN_WALLETS` to comma-separated administrator wallet addresses.
4. Review pending migrations, then apply them with `npx wrangler@4 d1 migrations apply sigma-db --remote`.
5. Build and deploy with `npm run check && npm run build && npx wrangler@4 pages deploy dist --project-name=token-miner --branch=main`.
6. Check `/api/health` and test on Kairos before production use.

The repository contains the configured SIGMA D1 binding. The Android app calls the Cloudflare Pages API through APP_CONFIG.apiBaseUrl (default https://token-miner.pages.dev); verify the Pages project is deployed and the Android WebView CORS origin is allowed before release.

Do not reuse DataX database IDs or credentials. The platform API does not issue tokens or move funds. See [platform architecture](docs/platform-architecture.md).


## Android application and Cloudflare backend architecture

The SIGMA web application now uses the same presentation and deployment approach as the DataX application while retaining SIGMA's mining, staking, wallet and contract behavior.

- **Dashboard/framework:** Android-first vanilla HTML/CSS/JavaScript interface packaged with Capacitor. The supported application UI is a mobile-only five-destination layout: Home, Mine, Wallet, Convert and Staking, with fixed bottom navigation, large touch targets and responsive typography. Cloudflare Pages remains the API/backend host and build source; desktop layout is not a supported app target.
- **Static application:** the `web/` directory contains the dashboard, supporting pages, PWA manifest, service worker, offline page and SVG app icon.
- **Build pipeline:** `npm run build` runs `npm run check` first, then stages the web app into a clean `dist/` directory, compiles the existing Solidity artifacts, copies the ethers browser bundle and validates required local assets. Contract compilation and the existing mining scripts remain intact.
- **Cloudflare Pages:** repository root is the project root; use framework preset `None`, build command `npm run build`, and output directory `dist`. The root-level `functions/` directory remains the Pages Functions source.
- **Backend/data:** Cloudflare Pages Functions and a dedicated D1 database bound as `SIGMA_DB`. Migrations remain under `migrations/`; the contribution API retains wallet-signed, one-use EIP-191 challenges and administrator review.
- **PWA:** installable dashboard with an offline application shell. Wallet, mining, staking, relayer and API operations still require network access.

### Cloudflare Pages Git settings

| Setting | Value |
|---|---|
| Project name | `token-miner` |
| Production branch | `main` |
| Framework preset | `None` |
| Root directory | `/` (repository root; blank also means root) |
| Build command | `npm run build` |
| Build output directory | `dist` |
| Node.js | `22` |

Do not copy DataX's `DATA_DB` binding or database ID into SIGMA. The SIGMA-only database is named `sigma-db` and its ID is pinned in `wrangler.toml` and `wrangler.musd-payout.toml`. Verify that Cloudflare Pages and the payout Worker both bind this same database as `SIGMA_DB`. Configure `SIGMA_ADMIN_WALLETS` as a Pages environment variable. The API returns HTTP 503 until the D1 binding is present; this is intentional and avoids fake success responses.

The DataX design system is reused as a UI and application-shell foundation, not as a source of SIGMA monetary rules. DTX balances, its GH₵1 reference value, cash repurchase controls, simulated reserves and bandwidth rewards are not imported into SIGMA. SIGMA remains a Kaia network-data-mined token with its capped supply, verifier-attested issuance, gasless relayer and prefunded staking pool.

## Security

Contracts have not had an independent audit. Keep deployer and relayer wallets separate, use dedicated keys with limited funds, and never put secrets in frontend code or repository files. A real bandwidth gateway, financial operations, contribution reward mechanism and any additional issuance path require separate engineering, legal and security review.

## USDT-primary bandwidth reward accounting

Future verified bandwidth rewards are denominated in USDT. KAIA and SIGMA are display equivalents sourced from live indicative market prices; price changes never alter the USDT ledger. The dashboard now includes a preview calculator and a clear inactive-rewards notice. See [SIGMA market pricing](docs/sigma-market-pricing.md) and [USDT-primary reward accounting](docs/usdt-primary-rewards.md) for the ledger schema, provider configuration and activation gates.

Configure `SIGMA_COINGECKO_ID` only after verifying the exact CoinGecko asset ID for the deployed SIGMA token. Until then the SIGMA equivalent is intentionally unavailable. Optionally set `COINGECKO_API_KEY` as a Cloudflare Pages secret. Apply `migrations/0002_usdt_primary_rewards.sql` after migration 0001. No bandwidth rewards or USDT withdrawals are activated: there is no connected network gateway or verified USDT reserve.


## MetaMask USD bandwidth payouts

The mUSD payout foundation uses Linea Mainnet (chain ID 59144), a signed MetaMask destination registration flow, a quote-bound payout queue, and a separate scheduled Cloudflare Worker. Read [mUSD payout setup and activation](docs/musd-payouts.md). Actual payouts remain inactive until the D1 migration, Worker secrets, funded mUSD/ETH treasury, and verified bandwidth reward producer are configured.


## Android application and automatic APK builds

SIGMA's existing web dashboard is packaged as an Android application with Capacitor 8. The Android app loads the same built `dist/` application; the Cloudflare Pages web deployment and the Android package remain separate outputs.

### Local Android build

Requirements: Node.js 22+, Java 21, Android SDK Platform 36 and Android Build Tools 36.0.0.

```bash
npm install
npm run android:build
```

The first Android build creates the native `android/` project automatically. Later builds sync the current web bundle and rebuild the APK without replacing the native project. Open the generated project in Android Studio with `npm run android:open`.

The build also configures Google's public Maven Central mirror ahead of Maven Central. This helps avoid shared-runner HTTP 429 rate limits while retaining Maven Central as a fallback. Gradle workers are capped at two to reduce concurrent dependency requests.

The installable debug APK is written to:

```
android/app/build/outputs/apk/debug/app-debug.apk
```

### GitHub Actions automation

`.github/workflows/android-apk.yml` builds the APK on every push to `main`, every pull request, manual workflow dispatch, and GitHub deployment event. Version tags matching `v*` also attach the generated APK to the GitHub Release. Every successful run uploads a 30-day artifact named `sigma-android-apk-<run number>`.

The APK is debug-signed for direct device testing. A production Play Store release should use a dedicated Android release keystore stored as GitHub Actions secrets; never commit signing keys or passwords. The Android wrapper does not change the Cloudflare deployment or activate inactive bandwidth rewards/payout functions.

### Android wallet note

The Android package embeds the current web application. The dashboard's injected-wallet connection currently expects a browser wallet provider (`window.ethereum`). A standalone WebView does not guarantee that MetaMask injects this provider, so wallet connection and signing need a separately tested MetaMask SDK or WalletConnect integration before treating the APK as a fully native wallet experience.


## Network-data mining (CPU mining retired)

SIGMA's new issuance path is based on verified network contribution, not processor work. The token contract rejects the legacy `mine`, `mineFor` and `mineWithSig` CPU proof-of-work entry points. No browser worker or local CPU hash rate can mint SIGMA.

### Reward model
- A reward is proportional to independently verified bytes delivered: `reward = current_SIGMA_per_GiB × verified_bytes / 1,073,741,824`.
- The initial rate is configured as SIGMA per GiB at deployment (default 50 SIGMA/GiB).
- Halving is based on cumulative verified GiB, not solve count (default every 210,000 GiB).
- Each proof is bound to a miner wallet, unique task ID, byte count, duration, quality score, expiry and per-wallet nonce.
- The contract accepts proofs only from an owner-authorised verifier, and enforces a hard supply cap.
- A network task is not rewardable from self-reported traffic, screenshots or a speed test. The API requires two distinct allowlisted auditor signatures over the same receipt and a durable HTTPS evidence reference.

### Network verifier API
Apply `migrations/0005_network_data_mining.sql` after migrations 0001–0004. Configure Pages secrets:
- `SIGMA_NETWORK_VERIFIER_PRIVATE_KEY`: dedicated EIP-712 proof signer key; add its address as an authorised verifier on the deployed token.
- `SIGMA_NETWORK_AUDITOR_ADDRESSES`: comma-separated addresses for at least two independent network auditors; the miner wallet cannot act as its own auditor.
- `SIGMA_NETWORK_EVIDENCE_HOSTS`: comma-separated exact HTTPS hostnames allowed for auditor evidence (no wildcards or untrusted arbitrary URLs). The attestation endpoint refuses to sign proofs until this allowlist is configured.
- `SIGMA_TOKEN_ADDRESS`: the new network-mining token contract.
- `SIGMA_CHAIN_ID`: `8217` for Kaia Mainnet or `1001` for Kairos.
- Optional policy vars: `SIGMA_MAX_PROOF_BYTES`, `SIGMA_MIN_SESSION_SECONDS`, `SIGMA_MIN_QUALITY_BPS`.

**Auditor-free mode** (`SIGMA_SKIP_AUDITORS="true"`, the current `wrangler.toml` default): mining starts as soon as a task is issued. The miner sends data to `POST /api/network/deliver` (chunks up to 1 MiB) and then calls `POST /api/network/complete`; the API counts the bytes itself and signs the proof with the verifier key. Requirements: the token owner has called `setVerifier(<verifier address>, true)` and a bandwidth silo is set. The contract's 60 second minimum session still applies, and there is no daily credit cap unless `SIGMA_DIRECT_DAILY_MAX_BYTES` is set. This mode trusts a single server key, does not measure quality, and rewards data sent to the server rather than independently audited service delivery. Set the variable to `"false"` to restore the two-auditor flow. The auditor statements in this section describe that flow.

Routes: `GET /api/network/status`, `POST /api/network/challenge`, `POST /api/network/tasks`, and `POST /api/network/attest`. The attest route verifies two auditor signatures and returns a short-lived EIP-712 proof for `submitNetworkProof`.

The API is an attestation control plane, not a bandwidth data plane. A production node/edge service must deliver the actual customer-authorised data, collect independent measurements and have two separately operated auditors sign the same receipt. Do not configure auditor keys controlled by the same node operator. Until that service and the D1 migration are deployed, the dashboard must show network mining as pending and issue no rewards.

### Deployment compatibility
The new contract is not retroactive: an already-deployed immutable PoW token cannot be converted through a source update. Deploy the new contract on Kairos, configure the verifier, validate network proofs and staking, then plan a separately reviewed Kaia migration. Do not point existing live pools or payout systems at a new token until balances and integrations are migrated deliberately.


### Cloudflare Pages deployment settings

The Pages project `token-miner` must use root directory `/`, build command `npm run build`, and output directory `dist`. The manual `Deploy to Cloudflare Pages` workflow applies these settings through the Cloudflare Pages API before uploading the build. It requires GitHub Actions repository secrets:
- `CLOUDFLARE_API_TOKEN` with Cloudflare Pages Write permission.
- `CLOUDFLARE_ACCOUNT_ID`.

Node.js 22 is pinned in `.nvmrc` and `.node-version`. GitHub CI separately runs the contract/API tests, static build and Wrangler Pages Functions bundle check. The Pages preview status itself still depends on the Cloudflare project settings and credentials above.


## MetaMask USD (mUSD) wallet and withdrawals

SIGMA mining stays on Kaia. The mUSD wallet module uses MetaMask USD at `0xacA92E438df0B2401fF60dA7E4337B687a2435DA` on Linea Mainnet (chain ID 59144), matching the existing mUSD payout worker. The app checks the token name, symbol and 6-decimal precision before displaying a balance or sending a transfer.

- An already-authorised MetaMask session is detected without prompting. The user explicitly connects/registers when required.
- Registration signs a one-use wallet ownership challenge; it does not approve token spending.
- The wallet balance is read directly from the token contract.
- The Withdraw / send control transfers only from the connected user's wallet, after MetaMask displays and the user approves the transaction. Linea ETH is required for gas.
- Eligible platform rewards are a separate treasury payout process. They require funded reward-ledger entries and a funded payout treasury; this UI does not fabricate reward balances or withdraw from a platform treasury.

MetaMask Mobile can open the hosted dapp using its official dapp deep link when the Capacitor WebView has no injected provider.

## Firebase setup

The supplied Firebase web app configuration is wired into `web/firebase.js`. The app signs in anonymously and writes wallet-scoped connection state, mining status, and confirmed mined totals to Firestore. The rules in `firestore.rules` restrict each anonymous user to their own document.

Before production use, open Firebase Console for project `sigma-data-network` and:
1. Enable **Authentication → Sign-in method → Anonymous**.
2. Create the **Cloud Firestore** database.
3. Deploy the repository rules with `npx firebase-tools deploy --only firestore:rules` after signing in to Firebase CLI.
4. Register an Android app with package name `com.sigma.net` and download its real `google-services.json` into `android/app/google-services.json`.

The web SDK works with the provided web app configuration. The Android build includes Firebase BoM `35.3.0`, Auth, Firestore and Messaging libraries, and declares Google Services Gradle plugin `4.6.0`. It applies that plugin only when the Android-specific `google-services.json` exists, so CI can build an APK before the Android Firebase app registration is supplied. Do not create a fake Google Services file from the web app ID.

## Android foreground mining status

The Capacitor build script generates the native Android project, copies the Java plugin and foreground service from `android-template/`, adds notification and foreground-service permissions, and configures Firebase Gradle dependencies for either Groovy or Kotlin DSL. The foreground service displays connection state and on-chain confirmed SIGMA mining rewards in an ongoing notification. It is started only after the user starts a network contribution session and stopped when the user stops it.

Android keeps the notification and service alive while the app is backgrounded, subject to Android battery, notification and foreground-service policies. The service reports status; it does not perform CPU mining or replace the independently operated bandwidth-serving node and auditor services. Mined totals are calculated from the `NetworkContributionMined` event logs scanned since the configured token deployment block; set `sigmaTokenStartBlock` in `web/config.js` to the actual deployment block for complete lifetime totals. If left at `0`, the initial scan is limited to the latest 50,000 blocks.


## Fixed-supply Kaia contract deployment

The fixed-supply token, bandwidth Silo and deployment/verification process are documented in [Kaia fixed-supply deployment](docs/kaia-fixed-supply-deployment.md) and the [step-by-step Kaia deployment runbook](docs/kaia-deployment-runbook.md). Use `npm run deploy:kairos` for testnet, `npm run deploy:mainnet` for explicitly confirmed Mainnet deployment, and `npm run verify:deployment` to check deployed contract links and configuration. The Silo records verified byte credits and redemption requests; an authorized real-world gateway must provision actual bandwidth before a request is marked fulfilled.\n

## Silo redemption

Redeeming reserves silo bytes and returns a data pass (`sdp_…`, shown once, never expires). The SIGMA edge fulfils it: `POST /api/silo/deliver` with `token` and an `https://` file `url` (JSON or form post) streams the file and meters each byte against the pass. There is no per-redemption or total bandwidth cap.

- `POST /api/silo/pass` (signed): replace a lost token, or issue one for an older queued redemption.
- `POST /api/silo/cancel` (signed): return undelivered bytes to the silo.
- `POST /api/silo/pass/status`: bytes used and remaining.

Limits: delivery does not avoid the recipient's ISP or mobile data charges. Only public HTTPS addresses on the default port are fetched, and responses are always downloads. Cloudflare plan limits (CPU time, subrequests) still apply to very large files. The sponsor wallet's `SIGMA_SPONSOR_DAILY_TX` gas limit and the 1 GiB per-proof maximum are unchanged.

## Phone silo

`web/vault.js` saves files and pages fetched with a data pass into IndexedDB on the device. Saved items open offline and use no data, as often as you like, until you delete them or clear the app's storage. It does not store unused carrier data or provide internet access: anything not already saved still needs a connection.
