# Hyperliquid Fee, Leverage & Liquidation Calculator (`hl-fees`)

TypeScript CLI and library for inspecting live Hyperliquid trading fees, VIP volume tiers, maker rebates, HYPE staking fee discounts, tiered margin schedules, funding costs, net PnL, and liquidation prices. Version 1.1.0 adds all-in execution cost modelling that combines trading fees with live L2 order book spread and slippage, multi-wallet fee audits, VIP tier and HYPE staking comparisons, and CSV, JSON, and JSONL exports.

Powered by [`@siebly/hyperliquid-api`](https://www.npmjs.com/package/@siebly/hyperliquid-api), the leading community maintained open-source SDK for Hyperliquid. Full API and SDK guides live in the [Siebly Hyperliquid SDK docs](https://docs.siebly.com/hyperliquid/) and on [siebly.com](https://siebly.com/).

![Hyperliquid Fee Calculator live CLI demo](https://raw.githubusercontent.com/harbourlark/hyperliquid-fee-calculator/main/assets/demo.gif)

## Features

- **Live fee schedules (`tiers`)**: Pulls Hyperliquid perp and spot maker/taker rates, 14-day VIP volume tiers, maker rebate tiers (MM1 to MM3), referral discounts, and HYPE staking fee discount tiers directly from the exchange.
- **Position, PnL & liquidation calculator (`calc`)**: Computes initial margin, piecewise-linear tiered maintenance margin, cross and isolated liquidation prices, maker vs taker entry/exit fees, estimated hourly funding impact, breakeven exit price, gross/net PnL, and ROE using live mark prices and funding rates.
- **Wallet fee & fill report (`user`)**: Inspects any wallet's active perp and spot rates, active staking and referral discounts, 14-day rolling volume, distance to the next VIP tier, historical trading fees paid, builder fees, and net funding.
- **Tiered margin & funding overview (`margins`)**: Lists max leverage, maintenance margin tiers, hourly and annualised funding rates, and 24h notional volume across perp markets.
- **Dry-run-first leverage updates (`set-leverage`)**: Validates requested leverage and margin mode against live `maxLeverage` and `onlyIsolated` rules before printing the exact plan. Only sends a signed transaction when `--live` and `HYPERLIQUID_PRIVATE_KEY` are explicitly supplied.
- **All-in execution cost (`all-in`, alias `cost`)**: Walks the live L2 order book from `getOrderBook()` for a perp or spot market and combines the trading fee with the half-spread and book slippage of a market order. Shows fee, spread cost, slippage, and total cost in USD and bps against the mid price, compares taker, maker-in taker-out, and maker scenarios for one-way or `--round-trip` orders, reports the maker vs taker saving, and warns when visible depth covers only part of the requested size. Pass `--user` to price the order with a wallet's live fee rates.
- **Multi-wallet fee audit (`user --addresses`)**: Audits several wallets side by side, listing each wallet's active perp rates, VIP tier, 14-day volume, fills, fees paid, effective bps, builder fees, and net funding, plus combined totals and the perp taker rate range.
- **VIP tier & staking comparison (`tiers-compare`, alias `compare`)**: Prices a monthly trading volume across every VIP volume tier for taker, maker, or mixed execution, shows the monthly saving versus the base tier and the extra 14-day volume needed for each tier, then applies each HYPE staking discount on top of the current tier. Use `--user` to start from a wallet's live 14-day volume.
- **Structured exports (`--out`, `--format`)**: Writes fee schedules, wallet reports, multi-wallet audits, all-in cost estimates, and tier comparisons to CSV, JSON, or JSONL for desks, quant research, and trading bots.
- **Mainnet, testnet & JSON output**: Pass `--testnet` on any command to query Hyperliquid testnet, and `--json` for machine-readable output in scripts or trading bots.

## Quick start

Requires Node.js 20 or newer. No API key or private key is needed for `tiers`, `calc`, `user`, `all-in`, `tiers-compare`, `margins`, or dry-run `set-leverage`.

From npm, with Node.js 20 or newer:

```bash
# Run without installing
npx --yes hyperliquid-fee-calculator --help

# Or install globally, which adds the hl-fees command
npm install -g hyperliquid-fee-calculator
hl-fees --help
```

Or from a clone of this repository:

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

# All-in cost of a $250,000 BTC round trip: fee, spread, and L2 slippage
node dist/cli.js all-in --coin BTC --side buy --usd 250000 --round-trip

# Spot all-in cost for a base-sized HYPE sell, priced with a wallet's live fee rates
node dist/cli.js all-in --coin HYPE/USDC --side sell --size 2000 --user 0xYourAddress

# Export the all-in estimate as CSV
node dist/cli.js all-in --coin BTC --side buy --usd 250000 --round-trip --out costs.csv

# Audit several wallets side by side
node dist/cli.js user --addresses 0x010461c14e146ac35fe42271bdc1134ee31c703a,0xdfc24b077bc1425ad1dea75bcb6f8158e10df303

# Compare monthly fees across VIP tiers and HYPE staking discounts
node dist/cli.js tiers-compare --monthly-volume 20000000
node dist/cli.js tiers-compare --user 0xYourAddress --role mixed --out tiers.jsonl

# Export the live fee schedule as JSONL
node dist/cli.js tiers --staking --out fee-schedule.jsonl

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

### All-in execution cost

```text
$ hl-fees all-in --coin BTC --side buy --usd 250000 --round-trip
Hyperliquid All-in Execution Cost: BTC PERP BUY $250,000.00 notional (round trip, mainnet)
------------------------------------------------------------------------------------------------
Book:            bid $45,322.00 | ask $45,323.00 | mid $45,322.50 | spread 0.22 bps
Fee rates:       maker 1.50 bps | taker 4.50 bps (base tier)

Scenario              Avg price      Filled notional  Fee USD (bps)        Spread USD (bps)     Slippage USD (bps)   Total USD (bps)
---------------------------------------------------------------------------------------------------------------
Taker in + taker out  -              $499,987.10      +$224.99 (4.50)      +$5.52 (0.11)        +$7.38 (0.15)        +$237.89 (4.76)
Maker in + taker out  -              $499,974.20      +$149.99 (3.00)      $0.00 (0.00)         $0.00 (0.00)         +$149.99 (3.00)
Maker in + maker out  -              $499,979.72      +$75.00 (1.50)       -$5.52 (-0.11)       $0.00 (0.00)         +$69.48 (1.39)

Leg detail (entry and exit on the current book):
  Taker entry   buy  avg $45,324.34   fee +$112.50   spread +$2.76     slippage +$7.38     total +$122.64 (+4.91 bps)
  Taker exit    sell avg $45,322.00   fee +$112.49   spread +$2.76     slippage $0.00      total +$115.25 (+4.61 bps)
  Maker entry   buy  avg $45,322.00   fee +$37.50    spread -$2.76     slippage $0.00      total +$34.74 (+1.39 bps)
  Maker exit    sell avg $45,323.00   fee +$37.50    spread -$2.76     slippage $0.00      total +$34.74 (+1.39 bps)

Maker vs taker saving: $168.41 (3.37 bps) by resting passively instead of crossing the book, on both legs.
Costs are measured against the mid price; negative values are credits such as maker rebates or passive spread capture.
Maker rows assume the resting order fills at the current best bid (buys) or best ask (sells).
```

When the visible book cannot fill the full order, the estimate covers the filled portion and prints a warning:

```text
$ hl-fees all-in --coin HYPE/USDC --side buy --usd 2000000
Hyperliquid All-in Execution Cost: HYPE/USDC SPOT BUY $2,000,000.00 notional (one way, mainnet)
------------------------------------------------------------------------------------------------
Book:            bid $65.7140 | ask $65.7150 | mid $65.7145 | spread 0.15 bps
Fee rates:       maker 4.00 bps | taker 7.00 bps (base tier)

Scenario              Avg price      Filled notional  Fee USD (bps)        Spread USD (bps)     Slippage USD (bps)   Total USD (bps)
---------------------------------------------------------------------------------------------------------------
Taker (market)        $65.7540       $101,670.11      +$71.17 (7.00)       +$0.77 (0.08)        +$60.27 (5.93)       +$132.21 (13.01)
Maker (resting)       $65.7140       $101,608.30      +$40.64 (4.00)       -$0.77 (-0.08)       $0.00 (0.00)         +$39.87 (3.92)

Maker vs taker saving: $92.34 (9.09 bps) by resting passively instead of crossing the book.
Costs are measured against the mid price; negative values are credits such as maker rebates or passive spread capture.
Maker rows assume the resting order fills at the current best bid (buys) or best ask (sells).
Warning: Visible ask depth covers 5.1% of the requested entry size across 20 levels; costs reflect the filled portion only.
```

CSV export of the same BTC round trip (`--out costs.csv`):

```text
coin,market,network,side,roundTrip,leg,scenario,role,legSide,feeSource,feeRate,mid,spreadBps,avgPx,filledBase,filledNotionalUsd,feeUsd,feeBps,spreadCostUsd,spreadCostBps,slippageUsd,slippageBps,totalCostUsd,totalCostBps,filledFully
BTC,perp,mainnet,buy,true,round_trip,taker,taker,buy,base tier,0.00045,45331.5,0.220597156503,,5.51486808436,499981.0294,224.99146323,4.49987889707,5.51486808436,0.110298578251,13.4557323375,0.269117615045,243.962063652,4.87929509037,true
BTC,perp,mainnet,buy,true,round_trip,mixed,maker,buy,base tier,0.00015,45331.5,0.220597156503,,5.51486808436,499975.514531,149.990636,2.9998458075,0,0,13.4557323375,0.269117615045,163.446368337,3.26896342255,true
BTC,perp,mainnet,buy,true,round_trip,maker,maker,buy,base tier,0.00015,45331.5,0.220597156503,,5.51486808436,499994.485132,74.9991727698,1.5,-5.51486808436,-0.110298578251,0,0,69.4843046854,1.38970142175,true
```

### Multi-wallet fee audit

```text
$ hl-fees user --addresses 0x010461c14e146ac35fe42271bdc1134ee31c703a,0xdfc24b077bc1425ad1dea75bcb6f8158e10df303
Hyperliquid Multi-Wallet Fee Audit (mainnet, last 14d)
----------------------------------------------------------------------------------------------------------------------
Wallet          Perp maker  Perp taker  VIP  14d volume   Fills  Fees paid    Eff. bps  Builder fees  Net funding
----------------------------------------------------------------------------------------------------------------------
0x0104...703a   0.00 bps    1.44 bps    2    $65.10M      2000   $10.53       0.39      $0.00         -$1,735.41
0xdfc2...f303   0.00 bps    1.44 bps    0    $0.00        0      $0.00        0.00      $0.00         $0.00
----------------------------------------------------------------------------------------------------------------------
Total (2 wallets): 14d volume $65.10M | 2000 fills | fees paid $10.53 (0.39 bps avg) | builder fees $0.00 | net funding -$1,735.41
Perp taker rate range: 1.44 bps to 1.44 bps
```

### VIP tier and staking comparison

```text
$ hl-fees tiers-compare --monthly-volume 20000000
Hyperliquid Fee Tier and Staking Comparison (mainnet, perp, taker execution)
------------------------------------------------------------------------------------------------
Monthly volume:  $20,000,000.00 | 14d volume $9,333,333.33 | current VIP tier 1

VIP  14d volume from  Maker      Taker      Monthly fee   Saving vs base  Extra 14d volume  Status
------------------------------------------------------------------------------------------------
0    $0.00            0.0150%    0.0450%    $9,000.00     $0.00           $0.00             reached
1    $5.00M           0.0120%    0.0400%    $8,000.00     $1,000.00       $0.00             current
2    $25.00M          0.0080%    0.0350%    $7,000.00     $2,000.00       $15.67M           not reached
3    $100.00M         0.0040%    0.0300%    $6,000.00     $3,000.00       $90.67M           not reached
4    $500.00M         0.0000%    0.0280%    $5,600.00     $3,400.00       $490.67M          not reached
5    $2.00B           0.0000%    0.0260%    $5,200.00     $3,800.00       $1.99B            not reached
6    $7.00B           0.0000%    0.0240%    $4,800.00     $4,200.00       $6.99B            not reached

HYPE staking discounts applied on top of VIP tier 1:
Tier  Min HYPE staked  Discount  Monthly fee   Monthly saving  Saving vs base tier
--------------------------------------------------------------------------------
S1    10               5%        $7,600.00     $400.00         $1,400.00
S2    100              10%       $7,200.00     $800.00         $1,800.00
S3    1,000            15%       $6,800.00     $1,200.00       $2,200.00
S4    10,000           20%       $6,400.00     $1,600.00       $2,600.00
S5    100,000          30%       $5,600.00     $2,400.00       $3,400.00
S6    500,000          40%       $4,800.00     $3,200.00       $4,200.00
```

## TypeScript library usage

Import the calculation and live-data helpers directly inside your own Hyperliquid trading bot or analytics pipeline:

```ts
import {
  calculateLiveAllInCost,
  calculateLivePosition,
  compareLiveFeeTiers,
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

const allIn = await calculateLiveAllInCost({
  coin: 'BTC',
  side: 'buy',
  usd: 250_000,
  roundTrip: true,
});
for (const scenario of allIn.scenarios) {
  console.log(scenario.scenario, scenario.totalCostUsd, scenario.totalCostBps);
}

const tiers = await compareLiveFeeTiers({ monthlyVolumeUsd: 20_000_000 });
console.log(tiers.currentTier, tiers.staking.map((s) => s.monthlySavingUsd));
```

## Development

```bash
npm run typecheck
npm test
npm run build
```

## Frequently raised questions

**Do I need an API key or wallet private key to use the calculator?**
No. `tiers`, `calc`, `user`, `all-in`, `tiers-compare`, `margins`, and dry-run `set-leverage` use public Hyperliquid info endpoints via `@siebly/hyperliquid-api` without credentials. A private key (`HYPERLIQUID_PRIVATE_KEY`) is only read when you explicitly run `set-leverage --live`.

**How are Hyperliquid liquidation prices calculated for tiered margin markets?**
Each perp market maps to a live `marginTableId` returned by `getPerpAssetContexts()`. Maintenance margin is computed piecewise-linearly across notional tiers using `MMR = 1 / (2 * maxLeverage)` with continuous cumulative deductions at every tier boundary.

**How is the all-in execution cost calculated?**
The mid price is the average of the best bid and best ask. A taker order walks the opposite side of the live L2 book, and its price cost versus mid is split into the half-spread (mid to the touch) and slippage (touch to the volume-weighted fill price). The fee is the maker or taker rate applied to the filled notional. A maker order is modelled as resting at the best bid for buys or the best ask for sells, so it earns the half-spread as a credit and pays the maker rate. All bps figures use the filled size valued at the mid price.

**Where can I learn more about the underlying SDK?**
See the [Siebly Hyperliquid SDK docs](https://docs.siebly.com/hyperliquid/) or [siebly.io](https://siebly.io/) for full REST and WebSocket guides.

## License

MIT
