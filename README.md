# Token Miner: proof-of-work minting and stake-for-rewards (EVM)

## What it does
- `MineToken`: new ERC-20 issued only by solving keccak256 puzzles (halving, supply cap, difficulty retarget).
- `StakePool`: stake any standard ERC-20, earn a reward token you pre-fund.

This is application-level mining and staking. It does not secure a blockchain or act as a validator.
An existing token cannot be made mineable; only a token deployed from `MineToken` can be mined.
Rebasing tokens are not supported in the pool.

## Run
Needs Node 20.6 or newer.

    npm install
    cp .env.example .env      # fill in; see variable notes below
    npm test
    node --env-file=.env scripts/deploy.js
    node --env-file=.env scripts/miner.js
    node --env-file=.env scripts/stake.js status
    node --env-file=.env scripts/stake.js fund 1000 30
    node --env-file=.env scripts/stake.js stake 100

If STAKE_TOKEN or REWARD_TOKEN is blank, it defaults to the mined token.
To add a pool to an existing token, set TOKEN_ADDRESS (skips the token deploy) and STAKE_TOKEN.

## Before real money
- Deploy to a testnet first. The contracts have not had an independent audit.
- The JavaScript miner is CPU-only; a GPU miner would outcompete it on a public chain.
- Each solve costs gas. Raise BITS if solves come too fast, lower it if too slow.

## Variables
RPC_URL node endpoint. PRIVATE_KEY (secret) gas-paying wallet; use a fresh one. TOKEN_ADDRESS and POOL_ADDRESS are printed by deploy.
STAKE_TOKEN / REWARD_TOKEN optional ERC-20 addresses. THREADS miner CPU threads. NAME, SYMBOL, MAX_SUPPLY, REWARD, HALVING, BLOCK_SECONDS, BITS set the new token.

## Cloudflare Pages dashboard
The site is static. Wallet signing, and mining after you press Start, happen in the visitor's browser; no private key or hashing is on Cloudflare.

    npm run build
    npm run deploy:cloudflare     # asks you to log in to Cloudflare

Git integration: build command `npm run build`, output directory `dist`.
Check Cloudflare's current terms on crypto mining before publishing the Mine panel.

---

# token-miner
## GitHub Actions
`CI` tests and builds on each push. `Deploy to Cloudflare Pages` runs only when started by hand; it needs the repository secrets `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`, and an existing Pages project named `token-miner`.

## Mining several tokens at once
Works with contracts from this repo and with EIP-918 tokens (the 0xBitcoin interface). All must be on the same network.
Ordinary ERC-20 tokens have no mining functions and are skipped. CPU threads are shared between tokens.

    node --env-file=.env scripts/multiminer.js 0xTokenA 0xTokenB

Or set TOKEN_ADDRESSES (comma-separated). In the dashboard, list extra addresses in the Mine panel.
Every solution is its own transaction and costs gas. On mainnet, GPU miners will usually beat this CPU miner.
