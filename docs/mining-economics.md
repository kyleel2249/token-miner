# SIGMA network mining economics

## Initial target schedule

The target relationship per 1 GiB (1,073,741,824 bytes) of independently verified network delivery is:

- **1 SIGMA** minted to the miner on Kaia.
- **1,000 MetaMask USD (mUSD)** as a separate reference reward, settled on Linea.
- **1,000 USDT** as a separate reference reward, requiring a separately configured USDT settlement rail.

At the initial rate, 1 SIGMA corresponds to 1,000 mUSD and 1,000 USDT reference units. Both stablecoin references use six-decimal base units (1,000 tokens = 1,000,000,000 micro-units). Amounts accrue only from independently attested delivered bytes and are subject to proof quality, time, replay protection, supply cap and halving policy.

## Issuance and halving

MineToken.INITIAL_SIGMA_PER_GIB is 1 SIGMA. The constructor rejects any other initial emission value. The default halving interval remains 210,000 cumulative verified GiB. At each halving, SIGMA issuance and both stablecoin reference amounts halve together. The contract event records referenceMusdMicros and referenceUsdtMicros for off-chain reconciliation.

The mobile app performs network contribution tasks; it does not perform CPU/GPU proof-of-work. A client-reported byte counter is not accepted as proof. Minting requires a registered verifier's signature over a short-lived, one-use proof supported by independently collected delivery evidence.

## Settlement is not automatic merely because a reference exists

SIGMA is issued on Kaia (chain IDs 8217/1001). The configured mUSD token is settled on Linea Mainnet (59144). These are separate chains. The current mUSD payout worker only processes funded ledger entries and deducts quoted fees from the gross reward before sending the net amount. The USDT ledger exists, but a production USDT payout worker, verified token/custody route, reserve funding and reconciled settlement are not yet configured. The app must not mark either stablecoin reference as cash, available balance or paid until its own funded payout is confirmed on-chain.

For each asset, net payout must be gross earned amount minus applicable conversion, network and transaction costs. The user must see gross, each fee, net amount, destination, network and transaction hash. A payout is complete only after a successful on-chain receipt and matching token Transfer event. No automatic spending approval is requested from the user's wallet; treasury payouts require funded, authorized payout infrastructure.

## Wallet and Android behavior

The Android app launches MetaMask Mobile using its dapp deep link when no injected EVM provider is available. The user must approve wallet connection in MetaMask. Once connected, the app requests Kaia Mainnet for SIGMA mining/staking and Linea Mainnet for mUSD balance/settlement actions. Switching networks, signing messages and confirming transactions remain explicit wallet prompts. The app never requests a seed phrase or private key.

## Existing deployments

Solidity contracts are immutable. This source change does not modify an already deployed token or staking pool. A new token deployment is required to adopt the 1 SIGMA/GiB schedule. Do not repoint an existing pool or user balance to a new contract without a migration and reconciliation plan. Test the new contract and all reward references on Kairos before a deliberate mainnet deployment.

## Funding and operational gates

The target schedule does not create stablecoins. Automatic mUSD/USDT payouts require sufficient reserves on their respective networks, a treasury signer with restricted permissions, a verified token contract and decimals, gas reserves, a reliable payout worker, atomic/idempotent reservation, retry and reconciliation procedures, anti-fraud controls and legal/compliance review. Until these prerequisites exist, only SIGMA on-chain issuance is executable; stablecoin amounts remain clearly labelled reference rewards.
