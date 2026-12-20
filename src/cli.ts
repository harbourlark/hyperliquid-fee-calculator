#!/usr/bin/env node
import {
  calculateLivePosition,
  executeLeverageUpdate,
  fetchFeeSchedule,
  fetchMarginSchedules,
  fetchUserFeeReport,
} from './client.js';
import {
  formatFeeSchedule,
  formatLeveragePlan,
  formatMarginSchedules,
  formatPositionCalc,
  formatUserFeeReport,
} from './format.js';
import type { ExecutionRole, MarginMode, MarketKind, TradeSide } from './types.js';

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
`);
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
