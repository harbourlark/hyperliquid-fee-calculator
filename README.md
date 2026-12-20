# Hyperliquid Fee, Leverage & Liquidation Calculator (`hl-fees`)

TypeScript CLI and library for inspecting live Hyperliquid trading fees, VIP volume tiers, maker rebates, HYPE staking fee discounts, tiered margin schedules, funding costs, net PnL, and liquidation prices.

Powered by [`@siebly/hyperliquid-api`](https://www.npmjs.com/package/@siebly/hyperliquid-api), the leading community maintained open-source SDK for Hyperliquid. Full API and SDK guides live in the [Siebly Hyperliquid SDK docs](https://docs.siebly.com/hyperliquid/) and on [siebly.com](https://siebly.com/).

![Hyperliquid Fee Calculator live CLI demo](https://raw.githubusercontent.com/harbourlark/hyperliquid-fee-calculator/main/assets/demo.gif)

## Features

- **Live fee schedules (`tiers`)**: Pulls Hyperliquid perp and spot maker/taker rates, 14-day VIP volume tiers, maker rebate tiers (MM1 to MM3), referral discounts, and HYPE staking fee discount tiers directly from the exchange.
- **Position, PnL & liquidation calculator (`calc`)**: Computes initial margin, piecewise-linear tiered maintenance margin, cross and isolated liquidation prices, maker vs taker entry/exit fees, estimated hourly funding impact, breakeven exit price, gross/net PnL, and ROE using live mark prices and funding rates.
- **Wallet fee & fill report (`user`)**: Inspects any wallet's active perp and spot rates, active staking and referral discounts, 14-day rolling volume, distance to the next VIP tier, historical trading fees paid, builder fees, and net funding.
- **Tiered margin & funding overview (`margins`)**: Lists max leverage, maintenance margin tiers, hourly and annualised funding rates, and 24h notional volume across perp markets.
- **Dry-run-first leverage updates (`set-leverage`)**: Validates requested leverage and margin mode against live `maxLeverage` and `onlyIsolated` rules before printing the exact plan. Only sends a signed transaction when `--live` and `HYPERLIQUID_PRIVATE_KEY` are explicitly supplied.
- **Mainnet, testnet & JSON output**: Pass `--testnet` on any command to query Hyperliquid testnet, and `--json` for machine-readable output in scripts or trading bots.

## Quick start

Requires Node.js 20 or newer. No API key or private key is needed for `tiers`, `calc`, `user`, `margins`, or dry-run `set-leverage`.

```bash
git clone https://github.com/harbourlark/hyperliquid-fee-calculator.git
cd hyperliquid-fee-calculator
npm install
npm run build
```

Run commands with `node dist/cli.js` (or link globally with `npm link` to use `hl-fees` directly):

```bash
# Live perp, spot, VIP, maker rebate and HYPE staking discount tiers
node dist/cli.js tiers --staking

# Calculate BTC long fees, tiered liquidation price, funding and net PnL
node dist/cli.js calc --coin BTC --side long --size 0.5 --leverage 10 --exit 50000 --hold-hours 24

# Use a specific wallet's live fee tier in the calculation
node dist/cli.js calc --coin ETH --side short --size 5 --leverage 5 --user 0xYourAddress --order maker

# Inspect a wallet's active fee rates, VIP progress, and historical fees paid
node dist/cli.js user 0xdfc24b077bc1425ad1dea75bcb6f8158e10df303 --days 14

# View tiered maintenance margin schedule for a market or top markets by volume
node dist/cli.js margins --coin BTC
node dist/cli.js margins --top 10

# Dry-run leverage check (pass --live with HYPERLIQUID_PRIVATE_KEY to submit)
node dist/cli.js set-leverage --coin BTC --leverage 10 --margin cross

# Query Hyperliquid testnet and output JSON
node dist/cli.js calc --coin ETH --side short --size 2 --leverage 5 --hold-hours 12 --testnet --json
```

## Example output

```text
$ hl-fees calc --coin BTC --side long --size 0.5 --leverage 10 --exit 50000 --hold-hours 24
Hyperliquid Position & Fee Calculator: BTC LONG 10x (cross)
------------------------------------------------------------------------
Position size:         0.5 BTC ($23,238.00 notional)
Entry / Exit price:    $46,476.00 -> $50,000.00 (max lev 40x)
Initial margin:        $2,323.80 (collateral: $2,323.80)
Maintenance margin:    $290.48 (MMR 1.25%)
Liquidation price:     $42,357.87 (8.86% from entry)
Entry / Exit fees:     $10.46 (4.50 bps) + $11.25 (4.50 bps) = $21.71
Estimated funding:     -$6.97 over 24h (0.0013%/h)
Breakeven exit price:  $46,531.80
Gross / Net PnL:       $1,762.00 gross | $1,733.32 net (+74.59% ROE)
```

## TypeScript library usage

Import the calculation and live-data helpers directly inside your own Hyperliquid trading bot or analytics pipeline:

```ts
import {
  calculateLivePosition,
  fetchFeeSchedule,
  fetchUserFeeReport,
} from 'hyperliquid-fee-calculator';

const schedule = await fetchFeeSchedule();
console.log('Base perp taker rate:', schedule.basePerpTakerRate);

const calc = await calculateLivePosition({
  coin: 'BTC',
  side: 'long',
  size: 0.5,
  leverage: 10,
  exitPrice: 50_000,
  entryRole: 'maker',
  exitRole: 'taker',
  holdHours: 24,
});

console.log({
  liquidationPrice: calc.liquidationPrice,
  totalTradingFeesUsd: calc.totalTradingFeesUsd,
  netPnlUsd: calc.netPnlUsd,
  breakevenExitPrice: calc.breakevenExitPrice,
});
```

## Development

```bash
npm run typecheck
npm test
npm run build
```

## Frequently raised questions

**Do I need an API key or wallet private key to use the calculator?**
No. `tiers`, `calc`, `user`, `margins`, and dry-run `set-leverage` use public Hyperliquid info endpoints via `@siebly/hyperliquid-api` without credentials. A private key (`HYPERLIQUID_PRIVATE_KEY`) is only read when you explicitly run `set-leverage --live`.

**How are Hyperliquid liquidation prices calculated for tiered margin markets?**
Each perp market maps to a live `marginTableId` returned by `getPerpAssetContexts()`. Maintenance margin is computed piecewise-linearly across notional tiers using `MMR = 1 / (2 * maxLeverage)` with continuous cumulative deductions at every tier boundary.

**Where can I learn more about the underlying SDK?**
See the [Siebly Hyperliquid SDK docs](https://docs.siebly.com/hyperliquid/) or [siebly.io](https://siebly.io/) for full REST and WebSocket guides.

## License

MIT
