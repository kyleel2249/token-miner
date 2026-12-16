# SIGMA network mining economics

## Fixed supply and allocation

SIGMA has a permanent maximum supply of **21,000,000 SIGMA**, with 18 decimals. The constructor creates the entire supply once and holds it in the token contract's reserve. There is no external mint function and no owner or mining-application mint privilege.

- **45% / 9,450,000 SIGMA:** verified network-mining reserve. Mining rewards are transferred from this reserve after an accepted EIP-712 proof.
- **55% / 11,550,000 SIGMA:** ecosystem reserve. The owner can release reviewed amounts for staking, Silo operations, liquidity and ecosystem distribution.
- Holders may burn their own tokens. Burns permanently reduce totalSupply and do not replenish either reserve.
- Owner and authorized mining applications can administer verified reward distribution, but cannot create new SIGMA. The owner allowlists the verifier/mining application; a valid signature, task ID, nonce, proof window, quality threshold and session duration are required.

## Initial verified-network reward schedule

The current target relationship per 1 GiB (1,073,741,824 independently verified bytes) is:

- **1 SIGMA** transferred to the miner from the pre-minted mining reserve.
- **1,000 MetaMask USD (mUSD)** as a separate reference reward, settled on Linea.
- **1,000 USDT** as a separate reference reward, requiring a separately configured USDT settlement rail.

At the initial rate, 1 SIGMA corresponds to 1,000 mUSD and 1,000 USDT reference units. Both stablecoin references use six-decimal base units. Amounts accrue only from independently attested delivered bytes and are subject to proof quality, session duration, replay protection, reserve availability and halving policy.

The default halving interval is 210,000 cumulative verified GiB. SIGMA and both stablecoin reference amounts halve together. The contract event records exact reference values for off-chain reconciliation.

## Silo bandwidth credits

After a valid mining proof, the SIGMA contract records the same verified byte count as a credit in SigmaBandwidthSilo. Credits are held in an account ledger and cannot be forged by a user. A user can request a quantity of bandwidth; the Silo debits credits and emits a request for the connected gateway. A gateway operator marks the request fulfilled only after real network service is provisioned and a service receipt is supplied. If service cannot be provided, the request can be cancelled and the byte credits are restored.

The Silo stores verified byte entitlements and redemption state; it does not store internet packets, create bandwidth capacity or itself deliver network service. Actual conversion back into usable bandwidth requires a real ISP/network gateway with capacity, routing, metering and independent fulfilment evidence. A ledger credit is not proof that a future service is already available.

## Stablecoin settlement is separate

SIGMA is issued on Kaia (chain IDs 8217/1001). The configured mUSD token is settled on Linea Mainnet (59144). These are separate chains. The SIGMA contract records mUSD and USDT reference amounts only; it cannot transfer Linea mUSD from Kaia or transfer USDT without a separate payout rail. Actual mUSD payouts require independently verified reward entries, an active Linea destination, a funded mUSD/ETH treasury, and the separately configured payout Worker. The USDT rail also requires a verified token/custody route, reserve funding and its own payout worker.

Both stablecoin references are accounting targets, not guaranteed immediate payouts, reserves, redeemable balances or promises that either asset will always trade at USD 1.00. The app must not label a reference amount as cash, available balance or paid until its own funded payout is confirmed on-chain. Net payout must be gross earned amount minus the applicable conversion, network and transaction costs.

## Wallet and Android behavior

The Android app launches MetaMask Mobile using its dapp deep link when no injected EVM provider is available. The user must approve wallet connection in MetaMask. Once connected, the app requests Kaia Mainnet for SIGMA mining/staking and Linea Mainnet for mUSD balance/settlement actions. Switching networks, signing messages and confirming transactions remain explicit wallet prompts. The app never requests a seed phrase or private key.

## Existing deployments

Solidity contracts are immutable. This source change does not modify an already deployed token or staking pool. A fresh deployment is required for the fixed-supply reserve design. Do not repoint an existing pool or user balance to a new contract without an explicit migration and reconciliation plan.

## Funding and operational gates

The reference schedule does not create stablecoins. Automatic mUSD/USDT payouts require sufficient reserves on their respective networks, a treasury signer with restricted permissions, a verified token contract and decimals, gas reserves, reliable payout workers, atomic/idempotent reservation, retry and reconciliation procedures, anti-fraud controls and legal/compliance review. Until those prerequisites exist, the mUSD and USDT figures remain reference rewards only.
