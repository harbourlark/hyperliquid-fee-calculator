import type {
  AllInCostInput,
  AllInCostResult,
  BookLevel,
  CostBreakdown,
  CostScenario,
  FeeTierComparison,
  FeeTierComparisonInput,
  FeeTierRow,
  MarketKind,
  ExecutionMix,
  OrderBookSide,
  StakingSavingRow,
  SweepFill,
} from './types.js';

export function normaliseLevels(
  levels: ReadonlyArray<{ px: string | number; sz: string | number; n?: number }>,
): BookLevel[] {
  return levels
    .map((l) => ({ px: Number(l.px), sz: Number(l.sz), ...(l.n !== undefined ? { n: l.n } : {}) }))
    .filter((l) => l.px > 0 && l.sz > 0);
}

/**
 * Walk one side of the L2 book to fill a market order sized in base units or USD.
 * Returns the filled amount, the volume-weighted average fill price, and whether
 * the visible book covered the full request.
 */
export function sweepBook(
  levels: readonly BookLevel[],
  size: { base?: number; usd?: number },
): SweepFill {
  const byUsd = size.usd !== undefined;
  const requested = byUsd ? (size.usd as number) : (size.base as number);
  if (!(requested > 0)) {
    throw new Error('Order size must be a positive number.');
  }

  let base = 0;
  let notional = 0;
  let levelsUsed = 0;
  let remaining = requested;

  for (const level of levels) {
    if (remaining <= 1e-12) break;
    let take: number;
    if (byUsd) {
      take = Math.min(level.sz, remaining / level.px);
    } else {
      take = Math.min(level.sz, remaining);
    }
    if (take <= 0) continue;
    base += take;
    notional += take * level.px;
    levelsUsed += 1;
    remaining -= byUsd ? take * level.px : take;
  }

  const tolerance = byUsd ? Math.max(1e-6, requested * 1e-9) : requested * 1e-9;
  const filledFully = remaining <= tolerance;
  const filledRatio =
    requested > 0 ? Math.min(1, (byUsd ? notional : base) / requested) : 0;

  return {
    base,
    notionalUsd: notional,
    avgPx: base > 0 ? notional / base : null,
    levelsUsed,
    filledFully,
    filledRatio,
  };
}

function breakdown(
  scenario: CostScenario,
  side: OrderBookSide,
  role: 'maker' | 'taker',
  feeRate: number,
  referenceMid: number,
  fill: SweepFill,
  priceCostUsd: number,
  spreadCostUsd: number,
  slippageUsd: number,
): CostBreakdown {
  const feeUsd = fill.notionalUsd * feeRate;
  const totalCostUsd = feeUsd + priceCostUsd;
  const midNotional = fill.base * referenceMid;
  const toBps = (usd: number): number => (midNotional > 0 ? (usd / midNotional) * 10_000 : 0);
  return {
    scenario,
    side,
    role,
    feeRate,
    avgPx: fill.avgPx,
    filledBase: fill.base,
    filledNotionalUsd: fill.notionalUsd,
    levelsUsed: fill.levelsUsed,
    filledFully: fill.filledFully,
    feeUsd,
    feeBps: toBps(feeUsd),
    spreadCostUsd,
    spreadCostBps: toBps(spreadCostUsd),
    slippageUsd,
    slippageBps: toBps(slippageUsd),
    priceCostUsd,
    totalCostUsd,
    totalCostBps: toBps(totalCostUsd),
  };
}

function takerLeg(
  scenario: CostScenario,
  side: OrderBookSide,
  feeRate: number,
  referenceMid: number,
  touch: number,
  fill: SweepFill,
): CostBreakdown {
  const dir = side === 'buy' ? 1 : -1;
  const avg = fill.avgPx ?? touch;
  const priceCostUsd = dir * (avg - referenceMid) * fill.base;
  const spreadCostUsd = dir * (touch - referenceMid) * fill.base;
  const slippageUsd = dir * (avg - touch) * fill.base;
  return breakdown(scenario, side, 'taker', feeRate, referenceMid, fill, priceCostUsd, spreadCostUsd, slippageUsd);
}

function makerLeg(
  scenario: CostScenario,
  side: OrderBookSide,
  feeRate: number,
  referenceMid: number,
  touch: number,
  base: number,
): CostBreakdown {
  const dir = side === 'buy' ? 1 : -1;
  const fill: SweepFill = {
    base,
    notionalUsd: base * touch,
    avgPx: base > 0 ? touch : null,
    levelsUsed: 1,
    filledFully: true,
    filledRatio: 1,
  };
  const priceCostUsd = dir * (touch - referenceMid) * base;
  return breakdown(scenario, side, 'maker', feeRate, referenceMid, fill, priceCostUsd, priceCostUsd, 0);
}

/**
 * Model the all-in execution cost of an order: trading fee plus the price cost of
 * crossing the spread and walking the live L2 book, compared with resting passively
 * at the touch as a maker. Round-trip mode adds the opposite exit on the same book.
 */
export function calculateAllInCost(input: AllInCostInput): AllInCostResult {
  const bids = [...input.bids].sort((a, b) => b.px - a.px);
  const asks = [...input.asks].sort((a, b) => a.px - b.px);
  if (bids.length === 0 || asks.length === 0) {
    throw new Error(`Order book for ${input.coin} is missing one side, so costs cannot be modelled.`);
  }
  const hasUsd = input.usd !== undefined;
  const hasSize = input.size !== undefined;
  if (hasUsd === hasSize) {
    throw new Error('Provide exactly one of --usd <amount> or --size <base units>.');
  }

  const bestBid = bids[0].px;
  const bestAsk = asks[0].px;
  const mid = (bestBid + bestAsk) / 2;
  const spread = bestAsk - bestBid;
  const spreadBps = (spread / mid) * 10_000;
  const roundTrip = Boolean(input.roundTrip);
  const entrySide = input.side;
  const exitSide: OrderBookSide = entrySide === 'buy' ? 'sell' : 'buy';
  const warnings: string[] = [];

  const entryLevels = entrySide === 'buy' ? asks : bids;
  const exitLevels = exitSide === 'buy' ? asks : bids;
  const entryTouch = entrySide === 'buy' ? bestAsk : bestBid;
  const exitTouch = exitSide === 'buy' ? bestAsk : bestBid;

  const entryFill = sweepBook(entryLevels, hasUsd ? { usd: input.usd } : { base: input.size });
  if (!entryFill.filledFully) {
    warnings.push(
      `Visible ${entrySide === 'buy' ? 'ask' : 'bid'} depth covers ${(entryFill.filledRatio * 100).toFixed(1)}% of the requested entry size across ${entryLevels.length} levels; costs reflect the filled portion only.`,
    );
  }
  if (entryFill.filledFully && entryFill.levelsUsed >= entryLevels.length && entryLevels.length > 0 && entryFill.levelsUsed > 1) {
    warnings.push('The entry order reaches the last visible book level, so real slippage may be higher.');
  }

  const base = entryFill.base;
  const takerEntry = takerLeg('taker', entrySide, input.takerRate, mid, entryTouch, entryFill);
  const makerEntry = makerLeg('maker', entrySide, input.makerRate, mid, entrySide === 'buy' ? bestBid : bestAsk, base);

  let exitTakerFill: SweepFill | null = null;
  if (roundTrip && base > 0) {
    exitTakerFill = sweepBook(exitLevels, { base });
    if (!exitTakerFill.filledFully) {
      warnings.push(
        `Visible ${exitSide === 'buy' ? 'ask' : 'bid'} depth covers ${(exitTakerFill.filledRatio * 100).toFixed(1)}% of the exit size across ${exitLevels.length} levels; exit costs reflect the filled portion only.`,
      );
    }
  }

  const combine = (scenario: CostScenario, entry: CostBreakdown, exit: CostBreakdown | null): CostBreakdown => {
    if (!exit) return entry;
    const midNotional = entry.filledBase * mid + exit.filledBase * mid;
    const toBps = (usd: number): number => (midNotional > 0 ? (usd / midNotional) * 10_000 : 0);
    const feeUsd = entry.feeUsd + exit.feeUsd;
    const spreadCostUsd = entry.spreadCostUsd + exit.spreadCostUsd;
    const slippageUsd = entry.slippageUsd + exit.slippageUsd;
    const totalCostUsd = entry.totalCostUsd + exit.totalCostUsd;
    return {
      scenario,
      side: entry.side,
      role: entry.role,
      feeRate: entry.feeRate,
      avgPx: null,
      filledBase: entry.filledBase,
      filledNotionalUsd: entry.filledNotionalUsd + exit.filledNotionalUsd,
      levelsUsed: Math.max(entry.levelsUsed, exit.levelsUsed),
      filledFully: entry.filledFully && exit.filledFully,
      feeUsd,
      feeBps: toBps(feeUsd),
      spreadCostUsd,
      spreadCostBps: toBps(spreadCostUsd),
      slippageUsd,
      slippageBps: toBps(slippageUsd),
      priceCostUsd: entry.priceCostUsd + exit.priceCostUsd,
      totalCostUsd,
      totalCostBps: toBps(totalCostUsd),
    };
  };

  const scenarios: CostBreakdown[] = [];
  const legs: AllInCostResult['legs'] = { taker: { entry: takerEntry }, maker: { entry: makerEntry } };

  if (roundTrip && exitTakerFill) {
    const takerExit = takerLeg('taker', exitSide, input.takerRate, mid, exitTouch, exitTakerFill);
    const makerExit = makerLeg('maker', exitSide, input.makerRate, mid, exitSide === 'buy' ? bestBid : bestAsk, base);
    const mixedExitTaker = takerLeg('mixed', exitSide, input.takerRate, mid, exitTouch, exitTakerFill);
    legs.taker.exit = takerExit;
    legs.maker.exit = makerExit;
    legs.mixed = { entry: { ...makerEntry, scenario: 'mixed' }, exit: { ...mixedExitTaker, scenario: 'mixed' } };
    scenarios.push(combine('taker', takerEntry, takerExit));
    scenarios.push(combine('mixed', makerEntry, mixedExitTaker));
    scenarios.push(combine('maker', makerEntry, makerExit));
  } else {
    scenarios.push(takerEntry, makerEntry);
  }

  const takerScenario = scenarios.find((s) => s.scenario === 'taker') as CostBreakdown;
  const makerScenario = scenarios.find((s) => s.scenario === 'maker') as CostBreakdown;
  const makerSavingsUsd = takerScenario.totalCostUsd - makerScenario.totalCostUsd;
  const makerSavingsBps = takerScenario.totalCostBps - makerScenario.totalCostBps;

  return {
    network: input.network ?? 'mainnet',
    coin: input.coin,
    bookCoin: input.bookCoin ?? input.coin,
    market: input.market,
    side: entrySide,
    roundTrip,
    requestedUsd: hasUsd ? (input.usd as number) : null,
    requestedSize: hasSize ? (input.size as number) : null,
    bestBid,
    bestAsk,
    mid,
    spread,
    spreadBps,
    bidLevels: bids.length,
    askLevels: asks.length,
    feeSource: input.feeSource,
    makerRate: input.makerRate,
    takerRate: input.takerRate,
    scenarios,
    legs,
    makerSavingsUsd,
    makerSavingsBps,
    warnings,
  };
}

function scenarioFee(
  volumeUsd: number,
  role: ExecutionMix,
  makerRate: number,
  takerRate: number,
): number {
  if (role === 'maker') return volumeUsd * makerRate;
  if (role === 'taker') return volumeUsd * takerRate;
  return volumeUsd * ((makerRate + takerRate) / 2);
}



/**
 * Compare fees across VIP volume tiers and HYPE staking discount tiers for a given
 * monthly trading volume, showing monthly fees, savings versus the base tier, and
 * the extra 14-day volume needed to reach each VIP tier.
 */
export function compareFeeTiers(input: FeeTierComparisonInput): FeeTierComparison {
  const schedule = input.schedule;
  const market: MarketKind = input.market ?? 'perp';
  const role: ExecutionMix = input.role ?? 'taker';
  const monthlyVolumeUsd = input.monthlyVolumeUsd;
  if (!(monthlyVolumeUsd >= 0)) {
    throw new Error('Monthly volume must be zero or a positive number.');
  }
  const volume14dUsd = input.volume14dUsd ?? (monthlyVolumeUsd * 14) / 30;

  const baseMaker = market === 'spot' ? schedule.baseSpotMakerRate : schedule.basePerpMakerRate;
  const baseTaker = market === 'spot' ? schedule.baseSpotTakerRate : schedule.basePerpTakerRate;

  const tierDefs = [
    { tier: 0, minVolume14dUsd: 0, makerRate: baseMaker, takerRate: baseTaker },
    ...schedule.vipTiers.map((t) => ({
      tier: t.tier,
      minVolume14dUsd: t.minVolume14dUsd,
      makerRate: market === 'spot' ? t.spotMakerRate : t.perpMakerRate,
      takerRate: market === 'spot' ? t.spotTakerRate : t.perpTakerRate,
    })),
  ];

  let currentTier = 0;
  for (const t of tierDefs) {
    if (volume14dUsd >= t.minVolume14dUsd) currentTier = t.tier;
  }

  const baseMonthlyFeeUsd = scenarioFee(monthlyVolumeUsd, role, baseMaker, baseTaker);

  const tiers: FeeTierRow[] = tierDefs.map((t) => {
    const monthlyFeeUsd = scenarioFee(monthlyVolumeUsd, role, t.makerRate, t.takerRate);
    return {
      tier: t.tier,
      minVolume14dUsd: t.minVolume14dUsd,
      makerRate: t.makerRate,
      takerRate: t.takerRate,
      effectiveRate: monthlyVolumeUsd > 0 ? monthlyFeeUsd / monthlyVolumeUsd : role === 'maker' ? t.makerRate : role === 'taker' ? t.takerRate : (t.makerRate + t.takerRate) / 2,
      monthlyFeeUsd,
      monthlySavingVsBaseUsd: baseMonthlyFeeUsd - monthlyFeeUsd,
      extra14dVolumeNeededUsd: Math.max(0, t.minVolume14dUsd - volume14dUsd),
      reached: volume14dUsd >= t.minVolume14dUsd,
      current: t.tier === currentTier,
    };
  });

  const currentRow = tiers.find((t) => t.current) ?? tiers[0];
  const staking: StakingSavingRow[] = schedule.stakingDiscountTiers
    .filter((s) => s.discountPct > 0)
    .map((s) => {
      const factor = 1 - s.discountPct / 100;
      const monthlyFeeUsd = currentRow.monthlyFeeUsd * factor;
      return {
        tier: s.tier,
        minHypeStaked: s.minHypeStaked,
        discountPct: s.discountPct,
        monthlyFeeUsd,
        monthlySavingUsd: currentRow.monthlyFeeUsd - monthlyFeeUsd,
        monthlySavingVsBaseUsd: baseMonthlyFeeUsd - monthlyFeeUsd,
      };
    });

  return {
    network: schedule.network,
    market,
    role,
    monthlyVolumeUsd,
    volume14dUsd,
    currentTier,
    baseMonthlyFeeUsd,
    tiers,
    staking,
  };
}
