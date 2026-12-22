#!/usr/bin/env node
import {
  calculateLiveAllInCost,
  calculateLivePosition,
  compareLiveFeeTiers,
  executeLeverageUpdate,
  fetchFeeSchedule,
  fetchMarginSchedules,
  fetchMultiWalletFeeAudit,
  fetchUserFeeReport,
  parseAddressList,
} from './client.js';
import {
  allInRows,
  feeScheduleRows,
  multiWalletRows,
  resolveExportFormat,
  tierComparisonRows,
  userFeeRows,
  writeExport,
  type ExportRow,
} from './export.js';
import {
  formatAllInCost,
  formatFeeSchedule,
  formatFeeTierComparison,
  formatLeveragePlan,
  formatMarginSchedules,
  formatMultiWalletFeeAudit,
  formatPositionCalc,
  formatUserFeeReport,
} from './format.js';
import type {
  ExecutionMix,
  ExecutionRole,
  MarginMode,
  MarketKind,
  OrderBookSide,
  TradeSide,
} from './types.js';

interface ParsedArgs {
  command: string;
  positionals: string[];
  flags: Record<string, string | boolean>;
}

export function parseArgs(argv: string[]): ParsedArgs {
  const args = argv.slice(2);
  const command = args[0] && !args[0].startsWith('-') ? args[0] : 'help';
  const positionals: string[] = [];
  const flags: Record<string, string | boolean> = {};

  const start = command === 'help' && args[0] && args[0].startsWith('-') ? 0 : 1;
  for (let i = start; i < args.length; i++) {
    const token = args[i];
    if (token.startsWith('--')) {
      const key = token.slice(2);
      const eq = key.indexOf('=');
      if (eq !== -1) {
        flags[key.slice(0, eq)] = key.slice(eq + 1);
      } else {
        const next = args[i + 1];
        if (next && !next.startsWith('--')) {
          flags[key] = next;
          i += 1;
        } else {
          flags[key] = true;
        }
      }
    } else if (token === '-h') {
      flags.help = true;
    } else {
      positionals.push(token);
    }
  }

  return { command, positionals, flags };
}

function numFlag(flags: Record<string, string | boolean>, key: string): number | undefined {
  const val = flags[key];
  if (val === undefined || val === true) return undefined;
  const parsed = Number(val);
  if (!Number.isFinite(parsed)) {
    throw new Error(`Invalid numeric value for --${key}: ${val}`);
  }
  return parsed;
}

function strFlag(flags: Record<string, string | boolean>, key: string): string | undefined {
  const val = flags[key];
  return typeof val === 'string' ? val : undefined;
}

function printHelp(): void {
  console.log(`hl-fees - Hyperliquid Fee, Leverage & Liquidation Calculator CLI

Usage:
  hl-fees tiers [--market perp|spot|all] [--staking] [--testnet] [--json]
  hl-fees calc --coin BTC --side long|short --size 1 --leverage 10 [options]
  hl-fees user <0xAddress> [--days 14] [--testnet] [--json]
  hl-fees user --addresses <0xA,0xB,...> [--days 14] [--testnet] [--json] [--out file]
  hl-fees all-in --coin BTC --side buy|sell --usd 50000 [--round-trip] [--user 0xAddress] [options]
  hl-fees tiers-compare --monthly-volume 10000000 [--role taker|maker|mixed] [--market perp|spot]
  hl-fees margins [--coin BTC] [--top 15] [--testnet] [--json]
  hl-fees set-leverage --coin BTC --leverage 10 [--margin cross|isolated] [--live] [--testnet] [--json]

Calc options:
  --coin <symbol>         Perp symbol (e.g. BTC, ETH, SOL, HYPE)
  --side <long|short>     Position direction (default: long)
  --size <number>         Position size in base asset units
  --leverage <number>     Leverage multiplier (e.g. 10)
  --entry <price>         Entry price in USD (defaults to live Hyperliquid mark price)
  --exit <price>          Target exit price in USD (defaults to entry price)
  --margin <mode>         cross or isolated (default: cross)
  --collateral <usd>      Extra collateral buffer in USD (default: 0)
  --entry-role <role>     taker or maker (default: taker)
  --exit-role <role>      taker or maker (default: taker)
  --order <role>          Shortcut setting both entry and exit role (taker or maker)
  --hold-hours <hours>    Holding period in hours for funding estimate (default: 0)
  --user <0xAddress>      Use a wallet's live Hyperliquid fee tier instead of base rates
  --testnet               Query Hyperliquid testnet
  --json                  Print raw JSON output

All-in options:
  --coin <symbol>         Perp symbol (BTC) or spot pair (HYPE/USDC, @107)
  --market <perp|spot>    Market type (defaults to spot for pairs with / or @)
  --side <buy|sell>       Order direction (long and short are accepted too)
  --usd <amount>          Order size in USD notional
  --size <number>         Order size in base asset units (use either --usd or --size)
  --round-trip            Add the opposite exit leg on the current book
  --user <0xAddress>      Use a wallet's live maker and taker fee rates

Tier comparison options:
  --monthly-volume <usd>  Monthly trading volume to price across tiers
  --volume-14d <usd>      Override the 14-day volume used to place the current tier
  --role <mix>            taker, maker, or mixed (50% maker, 50% taker)
  --user <0xAddress>      Use a wallet's live 14-day volume

Export options (tiers, user, all-in, tiers-compare):
  --out <file>            Write results to a file
  --format <fmt>          csv, json, or jsonl (inferred from the file extension)
`);
}


function maybeExport(flags: Record<string, string | boolean>, rows: ExportRow[], payload: unknown): void {
  const out = strFlag(flags, 'out');
  if (!out) {
    if (flags.format !== undefined) {
      throw new Error('--format requires --out <file>.');
    }
    return;
  }
  const format = resolveExportFormat(out, strFlag(flags, 'format'));
  writeExport(out, format, rows, payload);
  console.error(`Wrote ${format.toUpperCase()} export to ${out}`);
}

function parseSide(raw: string | undefined): OrderBookSide {
  const side = (raw ?? 'buy').toLowerCase();
  if (side === 'buy' || side === 'long') return 'buy';
  if (side === 'sell' || side === 'short') return 'sell';
  throw new Error(`Invalid --side "${side}". Use buy or sell.`);
}

function parseMarket(raw: string | undefined): MarketKind | undefined {
  if (raw === undefined) return undefined;
  const m = raw.toLowerCase();
  if (m === 'perp' || m === 'spot') return m;
  throw new Error(`Invalid --market "${raw}". Use perp or spot.`);
}

async function main(): Promise<void> {
  const { command, positionals, flags } = parseArgs(process.argv);
  if (command === 'help' || flags.help) {
    printHelp();
    return;
  }

  const testnet = Boolean(flags.testnet);
  const asJson = Boolean(flags.json);

  switch (command) {
    case 'tiers': {
      const market = (strFlag(flags, 'market') ?? 'all') as MarketKind | 'all';
      const showStaking = Boolean(flags.staking);
      const schedule = await fetchFeeSchedule({ testnet });
      if (asJson) {
        console.log(JSON.stringify(schedule, null, 2));
      } else {
        console.log(formatFeeSchedule(schedule, market, showStaking));
      }
      maybeExport(flags, feeScheduleRows(schedule), schedule);
      return;
    }

    case 'calc': {
      const coin = strFlag(flags, 'coin') ?? positionals[0];
      const size = numFlag(flags, 'size');
      const leverage = numFlag(flags, 'leverage');
      if (!coin || size === undefined || leverage === undefined) {
        throw new Error('calc requires --coin <symbol>, --size <number>, and --leverage <number>.');
      }
      const side = (strFlag(flags, 'side') ?? 'long').toLowerCase() as TradeSide;
      if (side !== 'long' && side !== 'short') {
        throw new Error(`Invalid --side "${side}". Use long or short.`);
      }
      const marginRaw = strFlag(flags, 'margin');
      const marginMode = marginRaw ? (marginRaw.toLowerCase() as MarginMode) : undefined;
      const sharedRole = strFlag(flags, 'order') as ExecutionRole | undefined;
      const entryRole = (strFlag(flags, 'entry-role') ?? sharedRole ?? 'taker') as ExecutionRole;
      const exitRole = (strFlag(flags, 'exit-role') ?? sharedRole ?? 'taker') as ExecutionRole;

      const result = await calculateLivePosition({
        coin,
        side,
        size,
        leverage,
        marginMode,
        entryPrice: numFlag(flags, 'entry'),
        exitPrice: numFlag(flags, 'exit'),
        extraCollateralUsd: numFlag(flags, 'collateral'),
        entryRole,
        exitRole,
        holdHours: numFlag(flags, 'hold-hours') ?? 0,
        user: strFlag(flags, 'user'),
        testnet,
      });

      if (asJson) {
        console.log(JSON.stringify(result, null, 2));
      } else {
        console.log(formatPositionCalc(result));
      }
      return;
    }

    case 'user': {
      const multi = strFlag(flags, 'addresses');
      if (multi !== undefined || positionals.length > 1) {
        const addresses = parseAddressList([multi, ...positionals, strFlag(flags, 'address')]);
        if (addresses.length === 0) {
          throw new Error('user --addresses requires at least one wallet address.');
        }
        const days = numFlag(flags, 'days') ?? 14;
        const audit = await fetchMultiWalletFeeAudit(addresses, days, { testnet });
        if (asJson) {
          console.log(JSON.stringify(audit, null, 2));
        } else {
          console.log(formatMultiWalletFeeAudit(audit));
        }
        maybeExport(flags, multiWalletRows(audit), audit);
        return;
      }
      const address = positionals[0] ?? strFlag(flags, 'address') ?? strFlag(flags, 'user');
      if (!address) {
        throw new Error('user requires a wallet address: hl-fees user <0xAddress>');
      }
      const days = numFlag(flags, 'days') ?? 14;
      const report = await fetchUserFeeReport(address, days, { testnet });
      if (asJson) {
        console.log(JSON.stringify(report, null, 2));
      } else {
        console.log(formatUserFeeReport(report));
      }
      maybeExport(flags, userFeeRows([report]), report);
      return;
    }

    case 'margins': {
      const coin = strFlag(flags, 'coin') ?? positionals[0];
      const top = numFlag(flags, 'top') ?? 15;
      const schedules = await fetchMarginSchedules({ testnet });
      if (asJson) {
        const out = coin
          ? schedules.find((s) => s.coin.toUpperCase() === coin.toUpperCase()) ?? null
          : schedules
              .slice()
              .sort((a, b) => b.dayNotionalVolume - a.dayNotionalVolume)
              .slice(0, top);
        console.log(JSON.stringify(out, null, 2));
      } else {
        console.log(formatMarginSchedules(schedules, coin, top));
      }
      return;
    }

    case 'set-leverage': {
      const coin = strFlag(flags, 'coin') ?? positionals[0];
      const leverage = numFlag(flags, 'leverage');
      if (!coin || leverage === undefined) {
        throw new Error('set-leverage requires --coin <symbol> and --leverage <number>.');
      }
      const marginRaw = strFlag(flags, 'margin');
      const marginMode = marginRaw ? (marginRaw.toLowerCase() as MarginMode) : undefined;
      const live = Boolean(flags.live);
      const outcome = await executeLeverageUpdate({
        coin,
        leverage,
        marginMode,
        testnet,
        live,
        privateKey: process.env.HYPERLIQUID_PRIVATE_KEY,
      });

      if (asJson) {
        console.log(JSON.stringify(outcome, null, 2));
      } else {
        console.log(formatLeveragePlan(outcome.plan));
        if (outcome.response !== undefined) {
          console.log('Exchange response:', JSON.stringify(outcome.response));
        }
      }
      return;
    }

    case 'all-in':
    case 'cost': {
      const coin = strFlag(flags, 'coin') ?? positionals[0];
      if (!coin) {
        throw new Error('all-in requires --coin <symbol>.');
      }
      const usd = numFlag(flags, 'usd');
      const size = numFlag(flags, 'size');
      if ((usd === undefined) === (size === undefined)) {
        throw new Error('all-in requires exactly one of --usd <amount> or --size <base units>.');
      }
      const result = await calculateLiveAllInCost({
        coin,
        market: parseMarket(strFlag(flags, 'market')),
        side: parseSide(strFlag(flags, 'side') ?? positionals[1]),
        usd,
        size,
        roundTrip: Boolean(flags['round-trip']),
        user: strFlag(flags, 'user'),
        testnet,
      });
      if (asJson) {
        console.log(JSON.stringify(result, null, 2));
      } else {
        console.log(formatAllInCost(result));
      }
      maybeExport(flags, allInRows(result), result);
      return;
    }

    case 'tiers-compare':
    case 'compare': {
      const monthly = numFlag(flags, 'monthly-volume');
      const user = strFlag(flags, 'user');
      if (monthly === undefined && !user) {
        throw new Error('tiers-compare requires --monthly-volume <usd> or --user <0xAddress>.');
      }
      const role = (strFlag(flags, 'role') ?? 'taker').toLowerCase() as ExecutionMix;
      if (role !== 'taker' && role !== 'maker' && role !== 'mixed') {
        throw new Error(`Invalid --role "${role}". Use taker, maker, or mixed.`);
      }
      const market = parseMarket(strFlag(flags, 'market')) ?? 'perp';
      const result = await compareLiveFeeTiers({
        monthlyVolumeUsd: monthly ?? 0,
        volume14dUsd: numFlag(flags, 'volume-14d'),
        market,
        role,
        user,
        testnet,
      });
      if (asJson) {
        console.log(JSON.stringify(result, null, 2));
      } else {
        console.log(formatFeeTierComparison(result));
      }
      maybeExport(flags, tierComparisonRows(result), result);
      return;
    }

    default:
      throw new Error(`Unknown command: ${command}. Run "hl-fees --help" for usage.`);
  }
}

const isMain =
  process.argv[1] &&
  (process.argv[1].endsWith('cli.js') || process.argv[1].endsWith('hl-fees'));

if (isMain) {
  main().catch((err: unknown) => {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`Error: ${message}`);
    process.exitCode = 1;
  });
}
