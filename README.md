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

## Gasless mining (no ETH needed to mine)
A miner finds work on their own CPU and signs a free EIP-712 message. A relayer submits it and pays the gas.
The work hash is bound to the miner's address, so a relayer can never redirect a reward to itself. The miner picks a
fee (0 to 50% is the contract hard cap; the client defaults to 10%) that the relayer keeps, and the fee is part of what the
miner signs. Signatures cover the current challenge, so they work once and cannot be replayed.

Contract entry points on `MineToken`: `mineFor(miner, nonce)` (permissionless, miner keeps 100%) and
`mineWithSig(miner, nonce, feeBps, deadline, signature)` (relayer paid from the reward; ERC-1271 wallets work).
Only tokens deployed from this version of `MineToken` support it; tokens deployed earlier and EIP-918 tokens do not.

Run a relayer (needs a funded gas wallet; keep it separate from any wallet that holds value):

    RELAYER_TOKENS=0xToken RELAYER_MIN_FEE_BPS=500 node --env-file=.env scripts/relayer.js

Mine with no gas balance and no RPC node:

    RELAYER_URL=https://relayer.example.com TOKEN_ADDRESS=0xToken MINER_PRIVATE_KEY=0x... node scripts/gaslessminer.js

Dashboard: build with `RELAYER_URL=https://relayer.example.com npm run build` to show the Gasless option. Only that
origin is added to the Content-Security-Policy.

Relayer safeguards: only listed tokens are sponsored; every request is simulated first so bad or stale work costs no gas;
per-miner and global rate limits; gas ceiling per transaction; optional minimum fee and minimum balance; 4 KB body limit;
CORS closed unless `RELAYER_CORS_ORIGIN` is set. Run it behind HTTPS and add IP-level limits at your proxy.
Known limit: anyone can front-run a relayer's submission with the free `mineFor` call, which makes the relayer's
transaction revert. Relayers should simulate right before sending and may use a private transaction endpoint.
Relayers earn the fee in the mined token, so choose `RELAYER_MIN_FEE_BPS` against your real gas costs.

## Gasless everything
Mining is gasless (above). Staking is too, through an ERC-2771 trusted forwarder (`MinerForwarder`) and EIP-2612 permits:
the user signs once, the relayer submits and pays. `stake`, `withdraw`, `claim` and `fund` are all supported, and for
permit-capable tokens (every `MineToken`) the approval is part of the same signature, so a wallet with zero ETH can stake.
A stake token without permit needs one normal approval first; the client says so.

    RELAYER_URL=https://relayer.example.com node --env-file=.env scripts/stake.js stake 100 --gasless

Run the relayer for both: `RELAYER_TOKENS=0xToken RELAYER_POOLS=0xPool node --env-file=.env scripts/relayer.js`.
It only sponsors the six user actions on listed pools (never ownership changes or value transfers), simulates first,
and rate limits per wallet. Unlike mining there is no reward fee on staking, so this is a subsidy by the relayer
operator: cap it with `RELAYER_MAX_PER_MINER_HOUR` and fund the relayer accordingly.

Gasless deployment: someone has to pay for the contracts, but it need not be the owner. A sponsor runs
`POOL_OWNER=0xTheirAddress node --env-file=.env scripts/deploy.js`; the pool belongs to `POOL_OWNER`, and the token has no owner.
The script also deploys the forwarder and prints `FORWARDER_ADDRESS` (set it to reuse one forwarder for several pools).
Pools deployed before this version have no forwarder and cannot be used gaslessly.

Contract changes in this version: `MineToken` is now ERC20Permit; `StakePool` takes `(stakeToken, rewardToken, owner, forwarder)`.
Use a trusted forwarder address only from this repo's `MinerForwarder`. A malicious forwarder could impersonate any staker.

## Ethereum Classic (ETC) and EthereumPoW (ETHW) mainnets
`CHAIN=etc` (chain ID 61) and `CHAIN=ethw` (chain ID 10001) are the real mainnets. Mordor (`CHAIN=mordor`, ID 63) is an ETC testnet kept
for rehearsal only; nothing uses it unless you name it. Two separate things are supported.

**1. Deploy this project's mineable token on ETC or ETHW.** Both are EVM chains and the contracts target `paris`, so they run unchanged.
You do not have to find an RPC URL: leave `RPC_URL` blank and set `CHAIN`. The tools try the bundled endpoints in order and use the first
one that is reachable and reports the right chain ID (dead or wrong-chain endpoints are skipped). Your own `RPC_URL` always wins.

    CHAIN=etc  node --env-file=.env scripts/deploy.js
    CHAIN=ethw node --env-file=.env scripts/deploy.js

Bundled candidates (in `scripts/chains.js`): ETC `etc.blockscout.com/api/eth-rpc`, `rpc.ethereumclassic.net`, `rpc.etcplanets.com`,
`ethereum-classic.drpc.org`; ETHW `mainnet.ethereumpow.org`. Public endpoints are rate limited and change without notice
(`etc.rivet.link` was switched off in 2026 and is not bundled). For anything valuable use your own node or a paid provider and set `RPC_URL`.
`CHAIN` also makes every script refuse to run if `RPC_URL` is on a different chain.
The token you deploy is a new asset on that chain; gas is paid in ETC or ETHW, and gasless mining and staking work the same way.

**2. Mine the native ETC or ETHW coin.** Those coins come from block mining (Etchash for ETC, Ethash for ETHW), which needs a GPU and a
multi-gigabyte DAG, so a JavaScript CPU miner cannot do it. `scripts/coinminer.js` runs and watches a real GPU miner (lolMiner or T-Rex)
mining to your wallet through a pool. Everything except your address and the miner file is preconfigured:

    COIN=etc  MINER=lolminer MINER_PATH=/path/to/lolMiner WALLET=0xYourPublicAddress node scripts/coinminer.js
    COIN=ethw MINER=trex     MINER_PATH=/path/to/t-rex    WALLET=0xYourPublicAddress node scripts/coinminer.js

- Pools: ETC uses 2Miners (`etc.2miners.com:1010`, US and Asia variants) then WoolyPooly (`pool.woolypooly.com:35000`);
  ETHW uses 2Miners (`ethw.2miners.com:2020`) then WoolyPooly (`pool.woolypooly.com:3096`). Set `POOL=host:port,host:port` to use others.
- If the miner crashes it restarts with backoff and moves to the next pool; after a run of about five minutes it returns to the first pool.
- `POOL_TLS=1` uses encrypted stratum. Ports differ per pool, so set `POOL` yourself with the pool's SSL address when you turn it on.
- `WORKER` names the rig, `EXTRA_ARGS` passes extra flags (such as which GPUs to use) straight to the miner, never through a shell.
- Download the miner only from its official release page. `WALLET` is your public address; anything shaped like a private key is refused.
- The pool pays your address once its payout threshold is reached. Check profitability first: ASICs exist for Etchash and ETHW's network
  hashrate is large, so a few GPUs may earn little after electricity. Mining software can trip antivirus and some hosts forbid it.
- Pool addresses came from the pools' own setup pages; pools change ports and close, so confirm them before a long run.
