# MetaMask USD (mUSD) payouts

## Target asset and network
The payout asset is MetaMask USD (mUSD), not USDT. MetaMask's official documentation identifies mUSD as a dollar-pegged stablecoin supported on Ethereum Mainnet, Linea and Monad. SIGMA currently operates on Kaia; Kaia is not a documented mUSD network. This payout path therefore uses Linea Mainnet (chain ID 59144) as its initial settlement network. See https://metamask.com/money and https://support.metamask.com/manage-crypto/tokens/musd/.

The Ethereum mUSD contract shown on MetaMask's official token page is `0xacA92E438df0B2401fF60dA7E4337B687a2435DA`, with 6 decimals. Do not assume the same address is correct on Linea: configure `MUSD_TOKEN_ADDRESS` only after checking the official Linea contract address in MetaMask/LineaScan and confirming symbol and decimals on-chain.

## Wallet setup
The API supports a signed, expiring wallet challenge and stores a user-owned destination address plus chain ID in `musd_payout_wallets`. Users never submit seed phrases or private keys. Destination registration is not a payout.

## Payout worker
`workers/musd-payout-worker.js` is a separate Cloudflare Worker scheduled consumer. It processes only queued Linea payouts, checks the RPC chain ID, token symbol, six decimals and treasury token balance, submits ERC-20 transfers, records transaction hashes and marks payouts paid only after a successful receipt.

Configure a dedicated Cloudflare Worker with:
- D1 binding `SIGMA_DB` to the same SIGMA D1 database.
- Secret `MUSD_PAYOUT_PRIVATE_KEY` for a dedicated treasury wallet, never a user's wallet.
- `LINEA_RPC_URL` for a trusted Linea Mainnet RPC.
- `MUSD_TOKEN_ADDRESS` set to the verified official mUSD Linea contract.
- Cron trigger, e.g. every minute.

Fund the treasury with mUSD and enough ETH on Linea for gas. Never use the Kaia mining relayer key as a payout key.

## Queue and safety
The queue is separate from the USDT reward ledger. An upstream, independently verified bandwidth reward service must create a queue row with the exact micro-mUSD amount after conversion and a funded reserve check. The current contribution system does not yet issue bandwidth rewards, and this change does not enqueue fabricated rewards.

Rows are locked before sending. If a worker crashes in the ambiguous interval after broadcast but before recording a transaction hash, the row moves to `manual_review`; it is never blindly retried. A submitted transaction is tracked by hash and marked paid only after receipt status 1. Manual reconciliation is required for ambiguous sends.

No mUSD contract deployment, treasury funding, wallet signing, live transfer, or automatic payout activation is performed by this code change. The worker is a deployable component but remains inactive until secrets, D1 binding, verified contract address, funded treasury, cron trigger and verified reward queue producer are configured and reviewed.
