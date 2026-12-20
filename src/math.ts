import type {
  MarginTier,
  PositionCalcInput,
  PositionCalcResult,
  VipTierRow,
} from './types.js';

const HYPE_MAX_SUPPLY = 1_000_000_000;

/**
 * Convert Hyperliquid bpsOfMaxSupply into the corresponding HYPE token threshold.
 * 1 bps of 1,000,000,000 HYPE = 100,000 HYPE.
 */
export function bpsOfMaxSupplyToHype(bpsOfMaxSupply: number): number {
  return Math.round((bpsOfMaxSupply / 10_000) * HYPE_MAX_SUPPLY);
}

/**
 * Build piecewise-linear maintenance margin tiers from Hyperliquid's marginTable entries.
 * Each tier's maintenance margin rate is 1 / (2 * maxLeverage), with cumulative deductions
 * so the maintenance margin function stays continuous across notional boundaries.
 */
export function buildMarginTiers(
  rawTiers: ReadonlyArray<{ lowerBound: string | number; maxLeverage: number }>,
  fallbackMaxLeverage: number,
): MarginTier[] {
  const sorted = (rawTiers.length > 0
    ? rawTiers.map((t) => ({
        lowerBound: Number(t.lowerBound),
        maxLeverage: Number(t.maxLeverage),
      }))
    : [{ lowerBound: 0, maxLeverage: fallbackMaxLeverage }]
  ).sort((a, b) => a.lowerBound - b.lowerBound);

  const result: MarginTier[] = [];
  let prevDeduction = 0;

  for (let i = 0; i < sorted.length; i++) {
    const tier = sorted[i];
    const mmr = 1 / (2 * Math.max(1, tier.maxLeverage));
    let deduction = 0;
    if (i > 0) {
      const prev = result[i - 1];
      deduction = prevDeduction + tier.lowerBound * (mmr - prev.maintenanceMarginRate);
    }
    prevDeduction = deduction;
    result.push({
      lowerBound: tier.lowerBound,
      maxLeverage: tier.maxLeverage,
      maintenanceMarginRate: mmr,
      maintenanceDeduction: deduction,
    });
  }

  return result;
}

/**
 * Select the active margin tier for a given position notional value in USD.
 */
export function selectMarginTier(notionalUsd: number, tiers: readonly MarginTier[]): MarginTier {
  if (tiers.length === 0) {
    return {
      lowerBound: 0,
      maxLeverage: 20,
      maintenanceMarginRate: 0.025,
      maintenanceDeduction: 0,
    };
  }
  let active = tiers[0];
  for (const tier of tiers) {
    if (notionalUsd >= tier.lowerBound) {
      active = tier;
    } else {
      break;
    }
  }
  return active;
}

/**
 * Calculate Hyperliquid maintenance margin required for a notional position size.
 */
export function calculateMaintenanceMargin(
  notionalUsd: number,
  tiers: readonly MarginTier[],
): { tier: MarginTier; maintenanceMarginUsd: number } {
  const tier = selectMarginTier(notionalUsd, tiers);
  const maintenanceMarginUsd = Math.max(
    0,
    notionalUsd * tier.maintenanceMarginRate - tier.maintenanceDeduction,
  );
  return { tier, maintenanceMarginUsd };
}

/**
 * Calculate full position economics: initial and maintenance margin, tiered liquidation price,
 * entry/exit fees, estimated funding cost, gross and net PnL, ROE, and breakeven exit price.
 */
export function calculatePosition(input: PositionCalcInput): PositionCalcResult {
  if (!(input.size > 0)) {
    throw new Error('Position size must be a positive number.');
  }
  if (!(input.entryPrice > 0)) {
    throw new Error('Entry price must be a positive number.');
  }
  if (!(input.leverage > 0)) {
    throw new Error('Leverage must be a positive number.');
  }
  if (input.leverage > input.maxLeverage) {
    throw new Error(
      `Requested leverage ${input.leverage}x exceeds ${input.coin} max leverage (${input.maxLeverage}x).`,
    );
  }

  const exitPrice = input.exitPrice ?? input.entryPrice;
  if (!(exitPrice > 0)) {
    throw new Error('Exit price must be a positive number.');
  }

  const notionalUsd = input.size * input.entryPrice;
  const exitNotionalUsd = input.size * exitPrice;
  const initialMarginUsd = notionalUsd / input.leverage;
  const extraCollateral = Math.max(0, input.extraCollateralUsd ?? 0);
  const effectiveCollateralUsd = initialMarginUsd + extraCollateral;

  const { tier, maintenanceMarginUsd } = calculateMaintenanceMargin(notionalUsd, input.tiers);
  const mmr = tier.maintenanceMarginRate;
  const deduction = tier.maintenanceDeduction;

  // Hyperliquid liquidation price:
  // Long:  collateral + size * (liqPx - entryPx) = size * liqPx * mmr - deduction
  //        => liqPx = (entryPx - (collateral + deduction) / size) / (1 - mmr)
  // Short: collateral + size * (entryPx - liqPx) = size * liqPx * mmr - deduction
  //        => liqPx = (entryPx + (collateral + deduction) / size) / (1 + mmr)
  const sideSign = input.side === 'long' ? 1 : -1;
  const denom = 1 - sideSign * mmr;
  const rawLiq =
    denom > 0
      ? (input.entryPrice - sideSign * ((effectiveCollateralUsd + deduction) / input.size)) / denom
      : null;

  const liquidationPrice = rawLiq !== null && Number.isFinite(rawLiq) && rawLiq > 0 ? rawLiq : null;
  const distanceToLiquidationPct =
    liquidationPrice !== null
      ? (Math.abs(input.entryPrice - liquidationPrice) / input.entryPrice) * 100
      : null;

  const entryFeeRate = input.entryRole === 'maker' ? input.makerRate : input.takerRate;
  const exitFeeRate = input.exitRole === 'maker' ? input.makerRate : input.takerRate;
  const entryFeeUsd = notionalUsd * entryFeeRate;
  const exitFeeUsd = exitNotionalUsd * exitFeeRate;
  const totalTradingFeesUsd = entryFeeUsd + exitFeeUsd;

  // Positive funding rate: longs pay shorts every hour.
  // Returned as net PnL impact (negative = cost paid, positive = funding received).
  const holdHours = Math.max(0, input.holdHours);
  const estimatedFundingUsd = -sideSign * notionalUsd * input.hourlyFundingRate * holdHours;

  const grossPnlUsd = sideSign * (exitPrice - input.entryPrice) * input.size;
  const netPnlUsd = grossPnlUsd - totalTradingFeesUsd + estimatedFundingUsd;
  const roePct = initialMarginUsd > 0 ? (netPnlUsd / initialMarginUsd) * 100 : 0;

  // Solve for exit price where netPnlUsd = 0:
  // sideSign * (be - entry) * size - entryFee - size * be * exitFeeRate + estimatedFunding = 0
  // be * size * (sideSign - exitFeeRate) = sideSign * entry * size + entryFee - estimatedFunding
  const beDenom = input.size * (sideSign - exitFeeRate);
  const breakevenExitPrice =
    Math.abs(beDenom) > 1e-12
      ? (sideSign * input.entryPrice * input.size + entryFeeUsd - estimatedFundingUsd) / beDenom
      : input.entryPrice;

  return {
    coin: input.coin.toUpperCase(),
    side: input.side,
    marginMode: input.marginMode,
    size: input.size,
    entryPrice: input.entryPrice,
    exitPrice,
    leverage: input.leverage,
    maxLeverage: input.maxLeverage,
    notionalUsd,
    initialMarginUsd,
    effectiveCollateralUsd,
    maintenanceMarginRate: mmr,
    maintenanceDeductionUsd: deduction,
    maintenanceMarginUsd,
    liquidationPrice,
    distanceToLiquidationPct,
    entryFeeRate,
    exitFeeRate,
    entryFeeUsd,
    exitFeeUsd,
    totalTradingFeesUsd,
    hourlyFundingRate: input.hourlyFundingRate,
    holdHours,
    estimatedFundingUsd,
    grossPnlUsd,
    netPnlUsd,
    roePct,
    breakevenExitPrice,
  };
}

/**
 * Determine current VIP tier (0 = base tier) and USD volume needed for the next tier.
 */
export function resolveVipProgress(
  rolling14dVolumeUsd: number,
  vipTiers: readonly VipTierRow[],
): {
  currentVipTier: number;
  nextVipTier: number | null;
  volumeToNextVipTierUsd: number | null;
} {
  const sorted = [...vipTiers].sort((a, b) => a.minVolume14dUsd - b.minVolume14dUsd);
  let currentVipTier = 0;
  for (const row of sorted) {
    if (rolling14dVolumeUsd >= row.minVolume14dUsd) {
      currentVipTier = row.tier;
    } else {
      return {
        currentVipTier,
        nextVipTier: row.tier,
        volumeToNextVipTierUsd: Math.max(0, row.minVolume14dUsd - rolling14dVolumeUsd),
      };
    }
  }
  return {
    currentVipTier,
    nextVipTier: null,
    volumeToNextVipTierUsd: null,
  };
}
