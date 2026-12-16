# SIGMA market-price feed

## Market price versus mining references

SIGMA market value is independent of its mining reward accounting. The initial mining reference schedule (SIGMA, mUSD and USDT amounts per verified GiB) is not a fixed exchange rate, peg, reserve, redemption promise or guaranteed sale price.

## Kaia DEX price source

After the SIGMA token is deployed on Kaia and a genuine liquidity pool is live, configure the Cloudflare Pages environment variable:

- `SIGMA_TOKEN_ADDRESS`: exact deployed SIGMA ERC-20 contract address on Kaia Mainnet.
- `SIGMA_MIN_POOL_LIQUIDITY_USD`: minimum reserve/liquidity per pool (default USD 10,000).
- `SIGMA_MIN_POOL_VOLUME_24H_USD`: minimum 24-hour pool volume (default USD 1,000).
- `SIGMA_MIN_POOL_TRADES_24H`: minimum combined buys and sells (default 10).
- `SIGMA_MAX_POOL_PRICE_DEVIATION_BPS`: maximum permitted deviation between qualifying pool prices (default 1,500 bps / 15%).
- `COINGECKO_API_KEY`: optional server-side CoinGecko API key used for USDT and KAIA reference prices.

The Pages Function queries GeckoTerminal's Kaia token-pools endpoint by the exact contract address. It accepts only pools that pass liquidity, volume and trade-count floors, computes the median USD price across qualifying pools, and rejects the quote when multiple qualified pools diverge beyond the configured limit. A single qualifying pool is labelled as a lower-confidence indicative estimate. If no pool passes the gates, SIGMA remains unpriced; the service never substitutes the mining reference ratio or a similarly named token.

The older `SIGMA_COINGECKO_ID` option remains as an explicit legacy aggregated-market fallback only when no contract address is configured. Prefer `SIGMA_TOKEN_ADDRESS` for contract-identity matching and Kaia DEX liquidity validation.

## API response and app display

`GET /api/prices` returns timestamped USDT/USD and KAIA/USD references plus SIGMA/USD, SIGMA per USDT, qualifying pool count, combined qualifying-pool liquidity, 24-hour volume and trade count, market cap, fully diluted valuation and 24-hour price movement when supplied by the DEX indexer. The dashboard labels these as indicative market conversions, not executable quotes or cash balances. Market-price snapshots are stored in the existing `market_price_snapshots` table when the SIGMA D1 binding is available.

The Android and web clients call the same Pages API. No API key is exposed to the browser. The client refreshes at a one-minute cadence, matching GeckoTerminal's public API cache/rate-limit guidance.

## Deployment and verification

1. Deploy SIGMA and verify the contract address on KaiaScan.
2. Create and fund a genuine SIGMA/USDT or SIGMA/KAIA liquidity pool. A token deployment or wallet import alone does not create a market.
3. Configure the Pages variables/secrets above and redeploy Pages.
4. Call `/api/prices` and confirm the response reports `GeckoTerminal · Kaia DEX`, a positive SIGMA USD price, qualifying liquidity and volume, and a fresh `asOf` timestamp.
5. Confirm the dashboard displays the same source and pool quality. If liquidity gates fail, the dashboard must continue to show SIGMA as unpriced.
6. Do not use this indicative endpoint as an on-chain oracle for contract execution, minting, staking rewards or payouts. Any on-chain oracle requires independent oracle design, manipulation resistance, heartbeat/deviation controls and audit.

This integration does not deploy the token, create liquidity, configure Cloudflare secrets, or activate mining/payout accounting.
