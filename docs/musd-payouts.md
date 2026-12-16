# MetaMask USD (mUSD) payouts

## Settlement and automatic fee deduction

Payout quotes must express the gross mUSD conversion result and itemize all charges in integer micro-mUSD: conversion/service fees, Linea network fees, and a Linea ETH gas reserve. The recipient receives the net amount only:

`net mUSD = gross quoted mUSD - conversion/service fee - network fee - gas reserve`.

The quote producer supplies a current ETH/USD price (8-decimal integer), plus conversion/service, network, and gas-reserve fees in integer micro-mUSD. The gas reserve is calculated from the ETH/USD price. The total fee must equal the sum of those three components, and the net amount must equal gross mUSD less that total. The queue rejects non-reconciling amounts, missing itemization, zero/negative net amounts, and incomplete fee quotes. No transfer is sent when the quote's gas reserve is below the worker's current maximum gas estimate. A new quote is required instead.

Linea transaction gas is paid by the payout treasury in native ETH, not mUSD. The worker estimates gas, obtains the current maximum fee per gas, converts the maximum estimated ETH cost to micro-USD using the quote's ETH/USD value, and checks that the quote reserved at least that much. The transfer sends only the net mUSD. After confirmation, the worker records actual gas used, effective gas price, actual ETH cost, and its USD-equivalent cost. The user-facing ledger should show gross reward, each fee, net paid, and actual gas cost. The reserved gas fee is conservative; any unused reserve remains in treasury until a separately audited refund/reconciliation process is implemented. It must not be described as an actual charge.

Fee arithmetic uses integer units and rounds gas reserves upward. If fees consume the entire payout, the row is rejected and no zero-value transfer is sent. Fee quotes expire within five minutes; the Worker rejects expired quotes and insufficient gas reserves, holding the payout for re-quoting. Ambiguous sends are not retried automatically.

## D1 binding

The payout Worker and Pages Functions must bind `SIGMA_DB` to the supplied D1 database `sigma-db` (ID `03c3da62-9055-4cb4-9b88-e3627db833f6`). Apply migrations in order, including `0004_musd_net_fees.sql`, before deployment.

## Existing operational prerequisites

The destination network is Linea Mainnet (chain ID 59144); mUSD uses 6 decimals and the configured official token address is `0xacA92E438df0B2401fF60dA7E4337B687a2435DA`. The Worker still requires a dedicated `MUSD_PAYOUT_PRIVATE_KEY`, a trusted `LINEA_RPC_URL`, a funded mUSD treasury and Linea ETH. Never reuse the Kaia mining relayer key.

The upstream conversion/fee quote producer must be connected to independently verified bandwidth rewards. It must obtain the conversion quote and a reliable ETH/USD price, itemize provider/network charges, and call `enqueueMusdPayout` with the reconciled amounts. Contribution rewards remain disabled until that separately audited producer is implemented. This code does not claim that USDT is already swapped or bridged, and the Worker transfers only mUSD already held by the treasury.

No live transfer, treasury funding, secret creation, or remote D1 migration is performed in this repository change.
