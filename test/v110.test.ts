import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { calculateAllInCost, compareFeeTiers, normaliseLevels, sweepBook } from '../src/cost.js';
import {
  allInRows,
  feeScheduleRows,
  resolveExportFormat,
  serialiseExport,
  tierComparisonRows,
  toCsv,
  toJsonl,
  writeExport,
} from '../src/export.js';
import { parseAddressList, summariseWalletReports } from '../src/client.js';
import { parseArgs } from '../src/cli.js';
import type { BookLevel, FeeScheduleSummary, UserFeeReport } from '../src/types.js';

const bids: BookLevel[] = [
  { px: 99.9, sz: 10 },
  { px: 99.8, sz: 20 },
  { px: 99.5, sz: 30 },
];
const asks: BookLevel[] = [
  { px: 100.1, sz: 10 },
  { px: 100.2, sz: 20 },
  { px: 100.5, sz: 30 },
];

const baseInput = {
  coin: 'TEST',
  market: 'perp' as const,
  bids,
  asks,
  makerRate: 0.00015,
  takerRate: 0.00045,
  feeSource: 'base tier',
};

const schedule: FeeScheduleSummary = {
  network: 'mainnet',
  basePerpMakerRate: 0.00015,
  basePerpTakerRate: 0.00045,
  baseSpotMakerRate: 0.0004,
  baseSpotTakerRate: 0.0007,
  referralDiscountPct: 4,
  vipTiers: [
    { tier: 1, minVolume14dUsd: 5_000_000, perpTakerRate: 0.0004, perpMakerRate: 0.00012, spotTakerRate: 0.0006, spotMakerRate: 0.0003 },
    { tier: 2, minVolume14dUsd: 25_000_000, perpTakerRate: 0.00035, perpMakerRate: 0.00008, spotTakerRate: 0.0005, spotMakerRate: 0.0002 },
  ],
  makerRebateTiers: [],
  stakingDiscountTiers: [
    { tier: 0, bpsOfMaxSupply: 0, minHypeStaked: 0, discountPct: 0 },
    { tier: 1, bpsOfMaxSupply: 0.0001, minHypeStaked: 10, discountPct: 5 },
    { tier: 2, bpsOfMaxSupply: 0.001, minHypeStaked: 100, discountPct: 10 },
  ],
};

describe('order book sweep', () => {
  it('normalises string levels and drops empty levels', () => {
    const levels = normaliseLevels([
      { px: '100.1', sz: '2', n: 3 },
      { px: '100.2', sz: '0' },
    ]);
    assert.deepEqual(levels, [{ px: 100.1, sz: 2, n: 3 }]);
  });

  it('fills a base-sized order across levels with a volume-weighted price', () => {
    const fill = sweepBook(asks, { base: 20 });
    assert.equal(fill.filledFully, true);
    assert.equal(fill.levelsUsed, 2);
    assert.ok(Math.abs(fill.notionalUsd - (10 * 100.1 + 10 * 100.2)) < 1e-9);
    assert.ok(Math.abs((fill.avgPx ?? 0) - 100.15) < 1e-9);
  });

  it('fills a USD-sized order and reports partial coverage on a thin book', () => {
    const full = sweepBook(asks, { usd: 1001 });
    assert.equal(full.filledFully, true);
    assert.ok(Math.abs(full.base - 10) < 1e-9);

    const partial = sweepBook(asks, { usd: 10_000_000 });
    assert.equal(partial.filledFully, false);
    assert.ok(partial.filledRatio < 0.01);
    assert.equal(partial.levelsUsed, 3);
  });

  it('rejects non-positive sizes', () => {
    assert.throws(() => sweepBook(asks, { base: 0 }));
  });
});

describe('all-in execution cost', () => {
  it('splits taker cost into fee, half spread and book slippage for a buy', () => {
    const res = calculateAllInCost({ ...baseInput, side: 'buy', size: 20 });
    const taker = res.scenarios.find((s) => s.scenario === 'taker')!;
    const maker = res.scenarios.find((s) => s.scenario === 'maker')!;

    assert.equal(res.mid, 100);
    assert.ok(Math.abs(res.spreadBps - 20) < 1e-9);
    // VWAP 100.15: price cost 0.15 * 20 = 3.00, half spread 0.10 * 20 = 2.00, slippage 1.00
    assert.ok(Math.abs(taker.avgPx! - 100.15) < 1e-9);
    assert.ok(Math.abs(taker.spreadCostUsd - 2) < 1e-9);
    assert.ok(Math.abs(taker.slippageUsd - 1) < 1e-9);
    const notional = 10 * 100.1 + 10 * 100.2;
    assert.ok(Math.abs(taker.feeUsd - notional * 0.00045) < 1e-9);
    assert.ok(Math.abs(taker.totalCostUsd - (taker.feeUsd + 3)) < 1e-9);
    assert.ok(Math.abs(taker.feeBps + taker.spreadCostBps + taker.slippageBps - taker.totalCostBps) < 1e-9);

    // Maker buy rests at best bid 99.9: spread credit 0.10 * 20 = -2.00, fee 1998 * 0.00015
    assert.equal(maker.avgPx, 99.9);
    assert.ok(Math.abs(maker.spreadCostUsd + 2) < 1e-9);
    assert.equal(maker.slippageUsd, 0);
    assert.ok(Math.abs(maker.feeUsd - 1998 * 0.00015) < 1e-9);
    assert.ok(Math.abs(res.makerSavingsUsd - (taker.totalCostUsd - maker.totalCostUsd)) < 1e-9);
    assert.ok(res.makerSavingsUsd > 0);
    assert.equal(res.warnings.length, 0);
  });

  it('mirrors the maths for a sell that walks the bids', () => {
    const res = calculateAllInCost({ ...baseInput, side: 'sell', size: 20 });
    const taker = res.scenarios.find((s) => s.scenario === 'taker')!;
    const maker = res.scenarios.find((s) => s.scenario === 'maker')!;
    assert.ok(Math.abs(taker.avgPx! - 99.85) < 1e-9);
    assert.ok(Math.abs(taker.spreadCostUsd - 2) < 1e-9);
    assert.ok(Math.abs(taker.slippageUsd - 1) < 1e-9);
    assert.equal(maker.avgPx, 100.1);
    assert.ok(maker.spreadCostUsd < 0);
  });

  it('supports USD sizing and maker rebates', () => {
    const res = calculateAllInCost({ ...baseInput, side: 'buy', usd: 1001, makerRate: -0.00001 });
    const taker = res.scenarios.find((s) => s.scenario === 'taker')!;
    const maker = res.scenarios.find((s) => s.scenario === 'maker')!;
    assert.ok(Math.abs(taker.filledBase - 10) < 1e-9);
    assert.ok(Math.abs(taker.slippageUsd) < 1e-9);
    assert.ok(maker.feeUsd < 0);
  });

  it('adds round-trip legs and a maker-in taker-out scenario', () => {
    const res = calculateAllInCost({ ...baseInput, side: 'buy', size: 20, roundTrip: true });
    assert.deepEqual(
      res.scenarios.map((s) => s.scenario),
      ['taker', 'mixed', 'maker'],
    );
    const taker = res.scenarios[0];
    const exit = res.legs.taker.exit!;
    assert.equal(exit.side, 'sell');
    assert.ok(Math.abs(taker.totalCostUsd - (res.legs.taker.entry.totalCostUsd + exit.totalCostUsd)) < 1e-9);
    // Exit sells 20 into bids: VWAP 99.85, cost 3.00
    assert.ok(Math.abs(exit.avgPx! - 99.85) < 1e-9);
    const mixed = res.scenarios[1];
    assert.ok(mixed.totalCostUsd < taker.totalCostUsd);
    assert.ok(res.scenarios[2].totalCostUsd < mixed.totalCostUsd);
  });

  it('warns when visible depth cannot fill the order and prices the filled portion', () => {
    const res = calculateAllInCost({ ...baseInput, side: 'buy', size: 500 });
    const taker = res.scenarios.find((s) => s.scenario === 'taker')!;
    assert.equal(taker.filledFully, false);
    assert.equal(taker.filledBase, 60);
    assert.ok(res.warnings.some((w) => w.includes('covers 12.0%')));
  });

  it('warns on a partial round-trip exit', () => {
    const thinBids: BookLevel[] = [{ px: 99.9, sz: 5 }];
    const res = calculateAllInCost({ ...baseInput, bids: thinBids, side: 'buy', size: 10, roundTrip: true });
    assert.ok(res.warnings.some((w) => w.includes('exit size')));
  });

  it('rejects missing sizes, double sizes and one-sided books', () => {
    assert.throws(() => calculateAllInCost({ ...baseInput, side: 'buy' }));
    assert.throws(() => calculateAllInCost({ ...baseInput, side: 'buy', size: 1, usd: 100 }));
    assert.throws(() => calculateAllInCost({ ...baseInput, asks: [], side: 'buy', size: 1 }));
  });
});

describe('fee tier and staking comparison', () => {
  it('prices monthly volume across VIP tiers and places the current tier from 14d volume', () => {
    const cmp = compareFeeTiers({ schedule, monthlyVolumeUsd: 20_000_000 });
    assert.ok(Math.abs(cmp.volume14dUsd - (20_000_000 * 14) / 30) < 1e-6);
    assert.equal(cmp.currentTier, 1);
    assert.equal(cmp.baseMonthlyFeeUsd, 9_000);
    assert.equal(cmp.tiers[1].monthlyFeeUsd, 8_000);
    assert.equal(cmp.tiers[1].monthlySavingVsBaseUsd, 1_000);
    assert.equal(cmp.tiers[1].current, true);
    assert.ok(Math.abs(cmp.tiers[2].extra14dVolumeNeededUsd - (25_000_000 - (20_000_000 * 14) / 30)) < 1e-6);
    assert.equal(cmp.tiers[0].extra14dVolumeNeededUsd, 0);
  });

  it('applies HYPE staking discounts on top of the current tier', () => {
    const cmp = compareFeeTiers({ schedule, monthlyVolumeUsd: 20_000_000 });
    assert.equal(cmp.staking.length, 2);
    assert.ok(Math.abs(cmp.staking[0].monthlyFeeUsd - 7_600) < 1e-9);
    assert.ok(Math.abs(cmp.staking[0].monthlySavingUsd - 400) < 1e-9);
    assert.ok(Math.abs(cmp.staking[1].monthlySavingVsBaseUsd - 1_800) < 1e-9);
  });

  it('supports maker and mixed execution, spot rates, and explicit 14d volume', () => {
    const maker = compareFeeTiers({ schedule, monthlyVolumeUsd: 1_000_000, role: 'maker' });
    assert.ok(Math.abs(maker.baseMonthlyFeeUsd - 150) < 1e-9);
    const mixed = compareFeeTiers({ schedule, monthlyVolumeUsd: 1_000_000, role: 'mixed' });
    assert.ok(Math.abs(mixed.baseMonthlyFeeUsd - 300) < 1e-9);
    const spot = compareFeeTiers({ schedule, monthlyVolumeUsd: 1_000_000, market: 'spot' });
    assert.ok(Math.abs(spot.baseMonthlyFeeUsd - 700) < 1e-9);
    const explicit = compareFeeTiers({ schedule, monthlyVolumeUsd: 1_000_000, volume14dUsd: 30_000_000 });
    assert.equal(explicit.currentTier, 2);
  });
});

describe('structured exports', () => {
  it('resolves export format from flag or extension', () => {
    assert.equal(resolveExportFormat('a.csv'), 'csv');
    assert.equal(resolveExportFormat('a.jsonl'), 'jsonl');
    assert.equal(resolveExportFormat('a.txt'), 'json');
    assert.equal(resolveExportFormat('a.csv', 'json'), 'json');
    assert.throws(() => resolveExportFormat('a.csv', 'xml'));
  });

  it('serialises CSV with escaping, JSON and JSONL', () => {
    const rows = [
      { coin: 'BTC', note: 'a,b', value: 1.23456789012345 },
      { coin: 'ETH', note: 'say "hi"', value: null },
    ];
    const csv = toCsv(rows);
    assert.equal(csv.split('\n')[0], 'coin,note,value');
    assert.ok(csv.includes('"a,b"'));
    assert.ok(csv.includes('"say ""hi"""'));
    const jsonl = toJsonl(rows);
    assert.equal(jsonl.trim().split('\n').length, 2);
    assert.deepEqual(JSON.parse(jsonl.trim().split('\n')[1]), rows[1]);
    assert.deepEqual(JSON.parse(serialiseExport('json', rows, { rows })), { rows });
  });

  it('builds fee schedule, all-in and tier comparison rows and writes files', () => {
    assert.equal(feeScheduleRows(schedule).length, 1 + 2 + 3);
    const res = calculateAllInCost({ ...baseInput, side: 'buy', size: 20, roundTrip: true });
    const rows = allInRows(res);
    assert.equal(rows.length, 7);
    assert.equal(rows[0].leg, 'round_trip');
    const cmp = compareFeeTiers({ schedule, monthlyVolumeUsd: 20_000_000 });
    assert.equal(tierComparisonRows(cmp).length, 3 + 2);

    const dir = mkdtempSync(join(tmpdir(), 'hl-fees-'));
    const file = join(dir, 'nested', 'all-in.jsonl');
    writeExport(file, 'jsonl', rows, res);
    assert.equal(readFileSync(file, 'utf8').trim().split('\n').length, 7);
  });
});

describe('multi-wallet fee audit helpers', () => {
  const report = (address: string, fees: number, notional: number, taker: number): UserFeeReport => ({
    network: 'mainnet',
    address,
    days: 14,
    perpMakerRate: 0.00015,
    perpTakerRate: taker,
    spotMakerRate: 0.0004,
    spotTakerRate: 0.0007,
    activeReferralDiscountPct: 0,
    activeStakingDiscountPct: 0,
    rolling14dVolumeUsd: notional,
    rolling14dMakerVolumeUsd: 0,
    rolling14dTakerVolumeUsd: notional,
    currentVipTier: 0,
    nextVipTier: 1,
    volumeToNextVipTierUsd: 1,
    fillCount: 2,
    makerFillCount: 1,
    takerFillCount: 1,
    totalFillNotionalUsd: notional,
    totalTradingFeesPaidUsd: fees,
    totalBuilderFeesPaidUsd: 0,
    totalClosedPnlUsd: 0,
    fundingEventCount: 0,
    netFundingUsd: -1,
    effectiveFeeBps: 0,
  });

  it('parses comma separated addresses and removes duplicates', () => {
    const a = '0xdfc24b077bc1425ad1dea75bcb6f8158e10df303';
    const b = '0x010461c14e146ac35fe42271bdc1134ee31c703a';
    assert.deepEqual(parseAddressList([`${a}, ${b}`, a.toUpperCase().replace('0X', '0x')]), [a, b]);
    assert.throws(() => parseAddressList(['0x123']));
  });

  it('aggregates wallet totals and effective fee bps', () => {
    const audit = summariseWalletReports(
      [
        report('0xaaa', 10, 100_000, 0.00045),
        report('0xbbb', 30, 100_000, 0.0003),
      ],
      [{ address: '0xccc', error: 'timeout' }],
      14,
      false,
    );
    assert.equal(audit.totals.walletCount, 2);
    assert.equal(audit.totals.totalTradingFeesPaidUsd, 40);
    assert.ok(Math.abs(audit.totals.effectiveFeeBps - 2) < 1e-9);
    assert.equal(audit.totals.lowestPerpTakerRate, 0.0003);
    assert.equal(audit.totals.highestPerpTakerRate, 0.00045);
    assert.equal(audit.totals.netFundingUsd, -2);
    assert.equal(audit.errors.length, 1);
  });

  it('parses new CLI commands and export flags', () => {
    const parsed = parseArgs(['node', 'hl-fees', 'all-in', '--coin', 'BTC', '--usd=50000', '--round-trip', '--out', 'costs.csv']);
    assert.equal(parsed.command, 'all-in');
    assert.equal(parsed.flags.usd, '50000');
    assert.equal(parsed.flags['round-trip'], true);
    assert.equal(parsed.flags.out, 'costs.csv');
  });
});
