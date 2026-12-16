# USDT-primary bandwidth reward accounting

## Currency hierarchy
- USDT is the authoritative denomination for future eligible bandwidth rewards and the reward ledger.
- KAIA and SIGMA are indicative equivalents calculated from timestamped market prices. They do not change the USDT liability.
- SIGMA proof-of-work issuance and prefunded SIGMA staking remain separate. No additional SIGMA mint path is introduced.

## Current implementation boundary
The /api/prices Pages Function reads USDT, KAIA and an optional configured SIGMA asset from CoinGecko. Set SIGMA_COINGECKO_ID to the exact CoinGecko asset ID for the deployed/traded SIGMA token. If absent, SIGMA equivalent is shown as unavailable; the application never substitutes a guessed price. COINGECKO_API_KEY is optional and must be configured as a server-side Pages secret/variable, never in browser code.

The dashboard includes a USDT-to-KAIA/SIGMA calculator and displays live indicative price equivalents. It does not claim a user has earned the entered amount. The USDT reward ledger schema stores integer micro-USDT and supports explicit verification/funding/payment states. A separate bandwidth reward policy table holds the USDT-per-GB rate; a policy cannot become active without an effective time, approver and evidence reference. No API currently credits that ledger or reserves funds.

## Activation gates
Actual bandwidth rewards and USDT withdrawals remain disabled until all of the following are independently delivered and reviewed:
1. An opt-in network gateway records delivered traffic, task identity, destination allowlist, device limits and tamper-resistant usage evidence.
2. An independent verifier accepts the contribution and computes eligible bytes.
3. A published, configurable USDT-per-GB rate is approved and backed by customer revenue or an explicitly funded reserve.
4. The supported Kaia USDT contract address, decimals, chain ID, custody model and payout signer are verified.
5. Payout reservations are atomic and idempotent; on-chain transfers are confirmed before ledger entries become paid.
6. Reconciliation, fraud controls, withdrawal limits, sanctions/AML obligations, privacy retention and incident response are reviewed.

Never credit a reward from a client-reported byte counter or a wallet signature alone. Never represent an indicative market conversion as a trade quote, a cash balance, a funded reserve or an executable withdrawal. Market data may be stale or unavailable; balances remain denominated in USDT and do not change when KAIA/SIGMA prices move.

## Cloudflare configuration
- Add optional SIGMA_COINGECKO_ID as a Pages variable once the exact asset ID is verified.
- Add optional COINGECKO_API_KEY as a Pages secret, if using a CoinGecko Demo/Pro key.
- Apply migration 0002 after the existing 0001_sigma_platform.sql migration.
- The price endpoint does not require a D1 write or a token contract deployment.

No wallet transaction, contract deployment, reserve funding or payout is performed by this feature.


## Revised target economics
The target schedule is 1 SIGMA + 1,000 MetaMask USD (mUSD) reference + 1,000 USDT reference per GiB of independently verified network data. The SIGMA token's initial on-chain emission rate is 1 SIGMA/GiB, and the contract exposes corresponding 6-decimal reference amounts for mUSD and USDT. These are reference liabilities, not automatic transfers. The existing mUSD payout service handles only separately funded queue entries; an equivalent USDT payout rail, verified token contract, funded reserve and audited reconciliation are not implemented by this policy change. Until both payout rails are independently funded and verified, the app must not display these references as available cash or mark rewards paid.
