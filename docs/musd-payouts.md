# MetaMask USD (mUSD) payouts

## Target asset and network
The payout asset is MetaMask USD (mUSD), not USDT. MetaMask's official documentation identifies mUSD as a dollar-pegged stablecoin supported on Ethereum Mainnet, Linea and Monad. SIGMA currently operates on Kaia; Kaia is not a documented mUSD network. This payout path therefore uses Linea Mainnet (chain ID 59144) as its initial settlement network. See https://metamask.com/money and https://support.metamask.com/manage-crypto/tokens/musd/.

The Ethereum mUSD contract shown on MetaMask's official token page is `0xacA92E438df0B2401fF60dA7E4337B687a2435DA`, with 6 decimals. The official m0-platform deployment registry lists the same mUSD proxy on Linea: `0xacA92E438df0B2401fF60dA7E4337B687a2435DA`. See https://github.com/m0-platform/mUSD. The token uses 6 decimals.

## Wallet setup
The API supports a signed, expiring wallet challenge and stores a user-owned destination address plus chain ID in `musd_payout_wallets`. Users never submit seed phrases or private keys. Destination registration is not a payout.

## Payout worker
`workers/musd-payout-worker.js` is a separate Cloudflare Worker scheduled consumer. It processes only queued Linea payouts, checks the RPC chain ID, token symbol, six decimals and treasury token balance, submits ERC-20 transfers, records transaction hashes and marks payouts paid only after a successful receipt.

Deploy the worker using `npx wrangler deploy --config wrangler.musd-payout.toml` after replacing the D1 database ID. Configure a dedicated Cloudflare Worker with:
- D1 binding `SIGMA_DB` to the same SIGMA D1 database.
- Secret `MUSD_PAYOUT_PRIVATE_KEY` for a dedicated treasury wallet, never a user's wallet.
- `LINEA_RPC_URL` for a trusted Linea Mainnet RPC.
- `MUSD_TOKEN_ADDRESS` set to the verified official mUSD Linea contract.
- Cron trigger, e.g. every minute.

Fund the treasury with mUSD and enough ETH on Linea for gas. Never use the Kaia mining relayer key as a payout key.

## Queue and safety
The queue is separate from the USDT reward ledger. An upstream, independently verified bandwidth reward service must call `enqueueMusdPayout` with a funded USDT ledger entry, the actual quoted mUSD output amount in micro-units, and a verifiable quote reference. Do not assume USDT and mUSD are exactly interchangeable at every instant; record the quote and fees. The queue records both the USDT liability and mUSD settlement amount. The current contribution system does not yet issue bandwidth rewards, and this change does not enqueue fabricated rewards.

Rows are locked before sending. If a worker crashes in the ambiguous interval after broadcast but before recording a transaction hash, the row moves to `manual_review`; it is never blindly retried. A submitted transaction is tracked by hash and marked paid only after receipt status 1. Manual reconciliation is required for ambiguous sends.

No mUSD contract deployment, treasury funding, wallet signing, live transfer, or automatic payout activation is performed by this code change. The worker is a deployable component but remains inactive until secrets, D1 binding, verified contract address, funded treasury, cron trigger and verified reward queue producer are configured and reviewed.

## Conversion integrity

The USDT reward ledger remains the primary liability record. At settlement time, the approved conversion service must quote USDT to mUSD on Linea, include slippage and fees, and pass the resulting micro-mUSD amount plus a durable quote reference to `enqueueMusdPayout`. The worker transfers only mUSD already held by the treasury; it does not swap USDT or bridge assets. The treasury therefore needs sufficient mUSD and Linea ETH. A failed quote, missing reserve, stale quote, or missing destination must leave the reward unpaid rather than silently substituting a different token or network.
