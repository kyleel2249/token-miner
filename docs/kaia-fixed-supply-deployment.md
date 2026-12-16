# SIGMA fixed-supply Kaia deployment

## Contract design

- Token: SIGMA / SIGMA, ERC-20 with 18 decimals and EIP-2612 permit.
- Chain: Kaia Mainnet (8217); test first on Kairos (1001).
- Maximum supply: exactly 21,000,000 SIGMA.
- The full supply is minted once in the constructor to the token contract's reserve. There is no public mint function and no owner/miner mint privilege.
- 45% (9,450,000 SIGMA) is reserved for verified network mining rewards. Rewards are transfers from that pre-minted allocation after a short-lived EIP-712 proof signed by an owner-authorized mining application/verifier.
- 55% (11,550,000 SIGMA) is the ecosystem reserve. The owner can release amounts from it for staking, Silo operations, liquidity and ecosystem distribution. The mining reserve cannot be released through the ecosystem-reserve function.
- Holders can burn their own SIGMA. Burning reduces totalSupply permanently; it does not restore either reserve and cannot be reminted.
- The existing project economics are retained: 1 SIGMA per independently verified GiB initially; 1,000 mUSD and 1,000 USDT are reference accounting amounts per SIGMA, not on-chain stablecoin payouts. The reward rate halves every configured number of verified GiB (default 210,000).
- SigmaBandwidthSilo receives byte credits only from the SIGMA token after a valid proof. A user can request bandwidth against credits; an authorized gateway operator marks a request fulfilled only after actual service is provisioned, or cancels it and restores credits. The chain records accounting and service receipts; it cannot itself deliver internet traffic.
- The existing StakePool is deployed with SIGMA as both stake and reward token. Rewards must be funded from a released ecosystem allocation. No liquidity pool is created.

## Roles and security boundaries

- Token owner: deployer initially; manages verifier/mining-app authorization, policy, Silo address and ecosystem reserve releases. Transfer ownership to a hardware-backed multisig before production operations.
- Mining application/verifier: owner-authorized EIP-712 signer. It can attest proofs but cannot mint or withdraw reserves. Any relayer can submit a correctly signed proof; replayed task IDs/nonces fail.
- Silo gateway operator: owner-authorized service operator. It can confirm a bandwidth request only after provisioning real network service; it cannot credit arbitrary bytes.
- Staking pool owner: configured POOL_OWNER; can schedule only prefunded rewards. Stakers can withdraw their principal and claim earned rewards.
- User wallet: controls its tokens, transfers, permits, staking and burns.

Do not place private keys, seed phrases, RPC credentials or API secrets in frontend code or Git. The deployment script reads PRIVATE_KEY and RPC_URL from the local environment.

## Requirements

- Node.js 22+
- npm ci
- A dedicated deployer wallet funded with KAIA on the selected network
- A separately operated verifier/mining application and real bandwidth gateway before activating rewards/redemptions

## Kairos test deployment

1. Clone the repository and install locked dependencies:

   ```bash
   git clone https://github.com/kyleel2249/token-miner.git
   cd token-miner
   git checkout feature/kaia-fixed-supply-sigma-silo
   npm ci
   ```

2. Configure local environment (never commit .env):

   ```bash
   cp .env.example .env
   ```

   Set CHAIN=kairos, RPC_URL=https://public-en-kairos.node.kaia.io, PRIVATE_KEY to a dedicated Kairos deployer key. NETWORK_VERIFIER_ADDRESS and SILO_OPERATOR_ADDRESS are optional at first; without them mining and bandwidth redemption remain disabled.

3. Run tests and compile/build:

   ```bash
   npm ci
   npm test
   npm run check
   npm run build
   ```

4. Deploy:

   ```bash
   npm run deploy
   ```

   Save the printed deployment record: token, Silo, staking pool, forwarder, owner, transaction hashes and constructor arguments. Verify token totalSupply and token-contract balance are both 21,000,000 SIGMA immediately after deployment.

5. Test on Kairos: import SIGMA using the deployed token address; test a verifier-signed network proof; confirm SIGMA is transferred from the reserve (totalSupply remains unchanged); confirm Silo byte credit; request, fulfil and cancel bandwidth requests; test staking, claims, withdrawals and burning. Do not treat Silo credits as delivered bandwidth until the gateway has actually provisioned it.

## Mainnet deployment

Only after Kairos tests and independent contract review:

1. Fund the deployer with KAIA and confirm the correct wallet.
2. Set CHAIN=kaia, RPC_URL=https://public-en.node.kaia.io, and CONFIRM_MAINNET=YES.
3. Confirm MAX_SUPPLY is unset or exactly 21000000; any other value is rejected.
4. Run npm test, npm run check and npm run build.
5. Run npm run deploy. The script never creates liquidity.
6. Store the deployment record securely and configure the app with the new token, Silo and pool addresses. Existing immutable token deployments cannot be upgraded in place; migrate user balances only through an explicit, audited migration process.

The deploy script refuses Mainnet unless CONFIRM_MAINNET=YES and refuses TOKEN_ADDRESS reuse because a legacy inflationary contract cannot be converted into the new fixed-supply contract.

## KaiaScan verification

For each deployed contract, open the contract address on https://kaiascan.io and select Verify & Publish (wording may vary). Use Solidity Standard JSON Input or the single-file verification flow with the exact source and settings:

- Compiler: Solidity 0.8.26
- Optimization: enabled
- Optimizer runs: 200
- EVM version: Paris
- License: MIT
- Constructor arguments must match the deployment record exactly.

Constructor arguments:

- MineToken: ("SIGMA", "SIGMA", halvingGiB, minSessionSeconds, minQualityBps); defaults are ("SIGMA", "SIGMA", 210000, 60, 7000).
- SigmaBandwidthSilo: (tokenAddress, ownerAddress).
- MinerForwarder: no constructor arguments.
- StakePool: (tokenAddress, tokenAddress, poolOwner, forwarderAddress).

Verify the token first, then Silo, forwarder and staking pool. Confirm KaiaScan reports the expected chain, bytecode match, token name/symbol, 18 decimals, maxSupply 21,000,000 SIGMA and initial totalSupply 21,000,000 SIGMA.

## After deployment

- Transfer token and Silo ownership to a hardware-backed multisig.
- Authorize only independently controlled mining verifiers and a real bandwidth gateway operator.
- Keep verifier signing keys separate from deployer/owner keys.
- Release ecosystem reserve only in reviewed amounts. The 45% mining reserve is separate and cannot be withdrawn through the ecosystem release function.
- Fund staking rewards explicitly after choosing a sustainable duration and rate.
- Add liquidity later through a separately reviewed DEX transaction; keep LP custody and lock policy transparent.
- The 1,000 mUSD and 1,000 USDT figures are reference values only. They do not create stablecoins, collateral, reserves or automatic payouts. Existing Linea mUSD/USDT payout infrastructure remains separate.
- Obtain an independent smart-contract security audit before mainnet use. This implementation is not represented as audited.
