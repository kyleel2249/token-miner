# SIGMA mining economics

## Initial reference conversion

The canonical initial relationship is:

**50 SIGMA = 1 MetaMask USD (mUSD) = 1 GiB** of independently verified network delivery.

- 1 GiB = 1,073,741,824 bytes.
- Initial emission: 50 SIGMA per verified GiB.
- Initial mUSD reference allocation: 1.000000 mUSD per verified GiB.
- Initial derived ratio: 0.020000 mUSD per SIGMA.
- mUSD uses 6 decimal places, so the contract's reference values are expressed in micro-mUSD (1 mUSD = 1,000,000 micro-mUSD).
- 1 MiB initially represents 0.048828125 SIGMA and approximately 0.000976 mUSD when rounded down to the nearest micro-mUSD.

The contract exposes `INITIAL_SIGMA_PER_GIB`, `REFERENCE_MUSD_MICRO_PER_GIB`, `REFERENCE_MUSD_MICRO_PER_SIGMA`, and `referenceMusdMicrosForBytes(bytes)`. The byte conversion follows the current SIGMA emission rate, so the mUSD reference allocation halves in step with SIGMA issuance. Constructor validation rejects an initial SIGMA reward other than 50 SIGMA/GiB.

## Halving and supply cap

The default halving interval remains 210,000 cumulative verified GiB. At each halving, both the SIGMA reward per GiB and its linked mUSD reference allocation are halved. For example:

| Era | SIGMA per GiB | mUSD reference per GiB |
|---|---:|---:|
| Initial | 50 | 1.000000 |
| First halving | 25 | 0.500000 |
| Second halving | 12.5 | 0.250000 |
| Third halving | 6.25 | 0.125000 |

Actual rewards remain proportional to accepted bytes and subject to integer precision, the hard SIGMA supply cap, verifier authorization, quality threshold, proof expiry, nonce/replay protection and per-proof byte cap.

## MetaMask USD settlement boundary

MetaMask identifies mUSD as its USD-pegged stablecoin. The configured Linea Mainnet mUSD token is `0xacA92E438df0B2401fF60dA7E4337B687a2435DA` (chain ID 59144, 6 decimals). SIGMA issuance is on Kaia (chain IDs 8217 / 1001); mUSD settlement is on Linea. A Kaia SIGMA contract cannot directly transfer a Linea token.

Accordingly, `referenceMusdMicrosForBytes` is a cross-chain payout reference calculation only. It does not mint, escrow, bridge or transfer mUSD. Actual mUSD payouts still require:
- a network-data proof independently validated and confirmed on Kaia;
- a corresponding funded reward-ledger entry and an eligible wallet registered on Linea;
- a valid quote with itemized conversion, network and gas fees;
- a funded Linea mUSD treasury and sufficient native ETH for gas;
- the separately deployed and enabled payout Worker.

The existing payout queue only pays funded ledger entries; changing mining economics does not activate the reward producer or create a payable balance. No mainnet deployment, D1 migration, treasury funding, or secret configuration is performed by this source change.

## Financial and accounting safety

The mUSD reference allocation is not a market quote, reserve, collateral, guaranteed redemption, guaranteed payout or promise that mUSD will always trade at exactly USD 1.00. MetaMask describes mUSD as USD-pegged, but market price, issuer terms, liquidity, fees and treasury availability remain external conditions. The reference must never be displayed as cash already earned or paid.

Live SIGMA market prices remain provider-sourced indicative data and must not be inferred from the mUSD reference ratio.

## Deployment compatibility

Solidity contracts are immutable after deployment. Updating repository source does not change existing deployed token bytecode or constructor values. The previous USD 1,000,000/GiB reference contract is incompatible with this new mUSD reference and must not be reused. Deploy a new contract on Kairos, configure the verifier, test proof and mUSD reference calculations, validate the Linea payout process end-to-end with a funded test treasury, and review staking and integrations before planning a deliberate mainnet migration. Never silently repoint an existing pool, payout worker or user balance to a replacement token.
