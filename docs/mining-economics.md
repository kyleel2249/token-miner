# SIGMA mining economics

## Canonical initial conversion

The network-mining contract fixes this initial protocol accounting relationship:

- 1 GiB = 1,073,741,824 verified bytes.
- 1 GiB earns at most 50 SIGMA at the initial emission rate, before supply-cap effects.
- 1 GiB carries a USD 1,000,000 reference accounting amount.
- The derived initial reference ratio is USD 20,000 per SIGMA.
- 1 MiB therefore represents 0.048828125 SIGMA and USD 976.5625 of reference accounting at the initial rate.
- 1 byte represents 50 / 1,073,741,824 SIGMA and USD 1,000,000 / 1,073,741,824 of reference accounting, subject to integer precision and contract reward rounding.

The contract exposes `BYTES_PER_GIB`, `INITIAL_SIGMA_PER_GIB`, `REFERENCE_USD_MICRO_PER_GIB`, `REFERENCE_USD_MICRO_PER_SIGMA`, and `referenceUsdMicrosForBytes(bytes)`. It rejects deployment with an initial reward other than 50 SIGMA/GiB. The deployment script also rejects a conflicting `REWARD_PER_GIB` override and verifies the economics of an existing token before reusing it.

## Reward emission and halving

The SIGMA reward is proportional to accepted bytes: `currentReward × verifiedBytes / 1,073,741,824`. The initial emission is 50 SIGMA/GiB. The existing default halving interval remains 210,000 cumulative verified GiB; each halving reduces the SIGMA emission rate. The USD 1,000,000/GiB amount is a fixed reference accounting metric and does not increase SIGMA issuance or make up for a halving.

The existing hard supply cap, verifier authorization, two-auditor attestation control plane, proof expiry, nonce/replay protection, quality gate and per-proof byte cap remain in force. No self-reported traffic or local CPU/GPU hashing can earn SIGMA.

## Accounting safety

The USD reference is **not**:
- an exchange price or price oracle;
- a fiat peg, collateral or funded reserve;
- a user cash balance or withdrawable amount;
- a redemption right, income guarantee or payout obligation.

Live SIGMA market price and market-derived SIGMA/USD conversions remain separate, provider-sourced, indicative data. USDT-first reward accounting and mUSD payout infrastructure remain separate systems with their existing activation gates. Do not use this reference value as a payout quote or as proof that the token is liquid.

## Deployment compatibility

Solidity contracts are immutable after deployment. Updating this repository does not alter a deployed token's constructor values or bytecode. A token deployed under earlier economics must not be represented as having the new on-chain reference getters. Deploy and validate a new contract on Kairos, configure the verifier, and review staking and dependent integrations before any mainnet migration. Never silently repoint an existing pool, payout worker or user balance to a replacement token.
