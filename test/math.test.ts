import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  bpsOfMaxSupplyToHype,
  buildMarginTiers,
  calculateMaintenanceMargin,
  calculatePosition,
  resolveVipProgress,
} from '../src/math.js';
import { parseArgs } from '../src/cli.js';

describe('margin tiers and maintenance margin', () => {
  it('computes continuous piecewise-linear deductions across tiers', () => {
    const tiers = buildMarginTiers(
      [
        { lowerBound: '0.0', maxLeverage: 10 },
        { lowerBound: '3000000.0', maxLeverage: 5 },
      ],
      10,
    );

    assert.equal(tiers.length, 2);
    assert.equal(tiers[0].maintenanceMarginRate, 0.05);
    assert.equal(tiers[0].maintenanceDeduction, 0);
    assert.equal(tiers[1].maintenanceMarginRate, 0.1);
    assert.equal(tiers[1].maintenanceDeduction, 150_000);

    // Continuity at boundary $3,000,000:
    // Tier 0: 3,000,000 * 0.05 = 150,000
    // Tier 1: 3,000,000 * 0.10 - 150,000 = 150,000
    const atBoundary = calculateMaintenanceMargin(3_000_000, tiers);
    assert.equal(atBoundary.maintenanceMarginUsd, 150_000);

    const aboveBoundary = calculateMaintenanceMargin(4_000_000, tiers);
    assert.equal(aboveBoundary.maintenanceMarginUsd, 250_000);
  });
});

describe('position, fee, funding and liquidation calculations', () => {
  const tiers = buildMarginTiers([{ lowerBound: 0, maxLeverage: 40 }], 40);

  it('calculates long position liquidation price, fees, funding and net PnL', () => {
    const res = calculatePosition({
      coin: 'BTC',
      side: 'long',
      size: 1,
      entryPrice: 50_000,
      exitPrice: 52_000,
      leverage: 10,
      marginMode: 'isolated',
      entryRole: 'taker',
      exitRole: 'maker',
      makerRate: 0.00015,
      takerRate: 0.00045,
      hourlyFundingRate: 0.0000125,
      holdHours: 24,
      tiers,
      maxLeverage: 40,
    });

    assert.equal(res.notionalUsd, 50_000);
    assert.equal(res.initialMarginUsd, 5_000);
    assert.equal(res.maintenanceMarginUsd, 625);
    assert.ok(res.liquidationPrice !== null && res.liquidationPrice < 50_000);
    // Expected long liq: (50000 - 5000) / (1 - 0.0125) = 45000 / 0.9875 = 45569.62
    assert.ok(Math.abs((res.liquidationPrice ?? 0) - 45569.620253) < 0.01);
    assert.equal(res.entryFeeUsd, 22.5);
    assert.ok(Math.abs(res.exitFeeUsd - 7.8) < 1e-9);
    assert.ok(Math.abs(res.totalTradingFeesUsd - 30.3) < 1e-9);
    assert.equal(res.estimatedFundingUsd, -15);
    assert.equal(res.grossPnlUsd, 2_000);
    assert.ok(Math.abs(res.netPnlUsd - (2_000 - 30.3 - 15)) < 1e-9);
    assert.ok(res.breakevenExitPrice > 50_000);
  });

  it('calculates short position liquidation price and positive funding receipt', () => {
    const res = calculatePosition({
      coin: 'ETH',
      side: 'short',
      size: 10,
      entryPrice: 3_000,
      exitPrice: 2_800,
      leverage: 5,
      marginMode: 'cross',
      entryRole: 'maker',
      exitRole: 'maker',
      makerRate: -0.00001, // MM1 rebate
      takerRate: 0.00045,
      hourlyFundingRate: 0.00002,
      holdHours: 10,
      tiers,
      maxLeverage: 40,
    });

    assert.ok(res.liquidationPrice !== null && res.liquidationPrice > 3_000);
    // Short earns positive funding when funding > 0
    assert.ok(Math.abs(res.estimatedFundingUsd - 6) < 1e-9);
    // Negative maker fee rate means rebate earned
    assert.ok(res.totalTradingFeesUsd < 0);
    assert.ok(res.netPnlUsd > res.grossPnlUsd);
  });

  it('rejects leverage above market maxLeverage', () => {
    assert.throws(() =>
      calculatePosition({
        coin: 'SOL',
        side: 'long',
        size: 10,
        entryPrice: 150,
        leverage: 50,
        marginMode: 'isolated',
        entryRole: 'taker',
        exitRole: 'taker',
        makerRate: 0.00015,
        takerRate: 0.00045,
        hourlyFundingRate: 0,
        holdHours: 0,
        tiers,
        maxLeverage: 20,
      }),
    );
  });
});

describe('VIP tiers, staking thresholds and CLI args', () => {
  it('converts bpsOfMaxSupply to HYPE staking thresholds', () => {
    assert.equal(bpsOfMaxSupplyToHype(0.0001), 10);
    assert.equal(bpsOfMaxSupplyToHype(0.001), 100);
    assert.equal(bpsOfMaxSupplyToHype(0.01), 1_000);
    assert.equal(bpsOfMaxSupplyToHype(5.0), 500_000);
  });

  it('resolves current VIP tier and gap to next tier', () => {
    const vip = [
      { tier: 1, minVolume14dUsd: 5_000_000, perpTakerRate: 0.0004, perpMakerRate: 0.00012, spotTakerRate: 0.0006, spotMakerRate: 0.0003 },
      { tier: 2, minVolume14dUsd: 25_000_000, perpTakerRate: 0.00035, perpMakerRate: 0.00008, spotTakerRate: 0.0005, spotMakerRate: 0.0002 },
    ];
    assert.deepEqual(resolveVipProgress(1_000_000, vip), {
      currentVipTier: 0,
      nextVipTier: 1,
      volumeToNextVipTierUsd: 4_000_000,
    });
    assert.deepEqual(resolveVipProgress(10_000_000, vip), {
      currentVipTier: 1,
      nextVipTier: 2,
      volumeToNextVipTierUsd: 15_000_000,
    });
    assert.deepEqual(resolveVipProgress(30_000_000, vip), {
      currentVipTier: 2,
      nextVipTier: null,
      volumeToNextVipTierUsd: null,
    });
  });

  it('parses CLI flags and positionals', () => {
    const parsed = parseArgs([
      'node',
      'hl-fees',
      'calc',
      '--coin',
      'BTC',
      '--size=0.5',
      '--leverage',
      '10',
      '--json',
    ]);
    assert.equal(parsed.command, 'calc');
    assert.equal(parsed.flags.coin, 'BTC');
    assert.equal(parsed.flags.size, '0.5');
    assert.equal(parsed.flags.leverage, '10');
    assert.equal(parsed.flags.json, true);
  });
});
