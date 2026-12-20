import { RestClient } from '@siebly/hyperliquid-api';
import {
  bpsOfMaxSupplyToHype,
  buildMarginTiers,
  calculatePosition,
  resolveVipProgress,
} from './math.js';
import type {
  ExecutionRole,
  FeeScheduleSummary,
  LeverageUpdatePlan,
  MarginMode,
  MarketMarginSchedule,
  PositionCalcResult,
  TradeSide,
  UserFeeReport,
} from './types.js';

const ZERO_ADDRESS = '0x0000000000000000000000000000000000000000';

export interface ClientOptions {
  testnet?: boolean;
  privateKey?: string;
}

export function createClient(options: ClientOptions = {}): RestClient {
  return new RestClient({
    testnet: Boolean(options.testnet),
    ...(options.privateKey ? { privateKey: options.privateKey } : {}),
  });
}

function parseFeeSchedule(
  raw: Awaited<ReturnType<RestClient['getUserFees']>>,
  testnet: boolean,
): FeeScheduleSummary {
  const fs = raw.feeSchedule;
  const vipTiers = (fs.tiers?.vip ?? []).map((t, idx) => ({
    tier: idx + 1,
    minVolume14dUsd: Number(t.ntlCutoff ?? 0),
    perpTakerRate: Number(t.cross ?? fs.cross),
    perpMakerRate: Number(t.add ?? fs.add),
    spotTakerRate: Number(t.spotCross ?? fs.spotCross),
    spotMakerRate: Number(t.spotAdd ?? fs.spotAdd),
  }));

  const makerRebateTiers = (fs.tiers?.mm ?? []).map((t, idx) => ({
    tier: idx + 1,
    minMakerSharePct: Number(t.makerFractionCutoff ?? 0) * 100,
    perpMakerRebateRate: Number(t.add ?? 0),
  }));

  const stakingDiscountTiers = (fs.stakingDiscountTiers ?? []).map((t, idx) => {
    const bps = Number(t.bpsOfMaxSupply ?? 0);
    return {
      tier: idx,
      bpsOfMaxSupply: bps,
      minHypeStaked: bpsOfMaxSupplyToHype(bps),
      discountPct: Number(t.discount ?? 0) * 100,
    };
  });

  return {
    network: testnet ? 'testnet' : 'mainnet',
    basePerpMakerRate: Number(fs.add),
    basePerpTakerRate: Number(fs.cross),
    baseSpotMakerRate: Number(fs.spotAdd),
    baseSpotTakerRate: Number(fs.spotCross),
    referralDiscountPct: Number(fs.referralDiscount) * 100,
    vipTiers,
    makerRebateTiers,
    stakingDiscountTiers,
  };
}

export async function fetchFeeSchedule(options: ClientOptions = {}): Promise<FeeScheduleSummary> {
  const client = createClient(options);
  const raw = await client.getUserFees({ user: ZERO_ADDRESS });
  return parseFeeSchedule(raw, Boolean(options.testnet));
}

export async function fetchMarginSchedules(
  options: ClientOptions = {},
): Promise<MarketMarginSchedule[]> {
  const client = createClient(options);
  const [meta, contexts] = await client.getPerpAssetContexts();

  const tableMap = new Map<number, ReadonlyArray<{ lowerBound: string; maxLeverage: number }>>();
  for (const [id, table] of meta.marginTables ?? []) {
    tableMap.set(id, table.marginTiers ?? []);
  }

  return meta.universe.map((asset, index) => {
    const ctx = contexts[index];
    const markPx = Number(ctx?.markPx ?? 0);
    const oraclePx = Number(ctx?.oraclePx ?? 0);
    const hourlyFundingRate = Number(ctx?.funding ?? 0);
    const openInterestBase = Number(ctx?.openInterest ?? 0);
    const rawTiers = tableMap.get(asset.marginTableId) ?? [];

    return {
      coin: asset.name,
      assetIndex: index,
      maxLeverage: asset.maxLeverage,
      onlyIsolated: Boolean(asset.onlyIsolated),
      marginTableId: asset.marginTableId,
      markPx,
      oraclePx,
      hourlyFundingRate,
      annualisedFundingPct: hourlyFundingRate * 24 * 365 * 100,
      dayNotionalVolume: Number(ctx?.dayNtlVlm ?? 0),
      openInterestNotional: openInterestBase * markPx,
      tiers: buildMarginTiers(rawTiers, asset.maxLeverage),
    };
  });
}

export async function fetchUserFeeReport(
  address: string,
  days = 14,
  options: ClientOptions = {},
): Promise<UserFeeReport> {
  const client = createClient(options);
  const endTime = Date.now();
  const startTime = endTime - Math.max(1, days) * 24 * 60 * 60 * 1000;

  const [feesRaw, fills, funding] = await Promise.all([
    client.getUserFees({ user: address }),
    client.getUserFillsByTime({ user: address, startTime, endTime, aggregateByTime: false }),
    client.getUserFundingHistory({ user: address, startTime, endTime }),
  ]);

  const schedule = parseFeeSchedule(feesRaw, Boolean(options.testnet));

  let rolling14dMakerVolumeUsd = 0;
  let rolling14dTakerVolumeUsd = 0;
  for (const day of feesRaw.dailyUserVlm ?? []) {
    rolling14dMakerVolumeUsd += Number(day.userAdd ?? 0);
    rolling14dTakerVolumeUsd += Number(day.userCross ?? 0);
  }
  const rolling14dVolumeUsd = rolling14dMakerVolumeUsd + rolling14dTakerVolumeUsd;
  const vipProgress = resolveVipProgress(rolling14dVolumeUsd, schedule.vipTiers);

  let makerFillCount = 0;
  let takerFillCount = 0;
  let totalFillNotionalUsd = 0;
  let totalTradingFeesPaidUsd = 0;
  let totalBuilderFeesPaidUsd = 0;
  let totalClosedPnlUsd = 0;

  for (const fill of fills) {
    if (fill.crossed) {
      takerFillCount += 1;
    } else {
      makerFillCount += 1;
    }
    totalFillNotionalUsd += Math.abs(Number(fill.px) * Number(fill.sz));
    totalTradingFeesPaidUsd += Number(fill.fee ?? 0);
    totalBuilderFeesPaidUsd += Number(fill.builderFee ?? 0);
    totalClosedPnlUsd += Number(fill.closedPnl ?? 0);
  }

  let netFundingUsd = 0;
  for (const entry of funding) {
    netFundingUsd += Number(entry.delta?.usdc ?? 0);
  }

  const effectiveFeeBps =
    totalFillNotionalUsd > 0 ? (totalTradingFeesPaidUsd / totalFillNotionalUsd) * 10_000 : 0;

  return {
    network: options.testnet ? 'testnet' : 'mainnet',
    address,
    days,
    perpMakerRate: Number(feesRaw.userAddRate),
    perpTakerRate: Number(feesRaw.userCrossRate),
    spotMakerRate: Number(feesRaw.userSpotAddRate),
    spotTakerRate: Number(feesRaw.userSpotCrossRate),
    activeReferralDiscountPct: Number(feesRaw.activeReferralDiscount ?? 0) * 100,
    activeStakingDiscountPct: Number(feesRaw.activeStakingDiscount?.discount ?? 0) * 100,
    rolling14dVolumeUsd,
    rolling14dMakerVolumeUsd,
    rolling14dTakerVolumeUsd,
    currentVipTier: vipProgress.currentVipTier,
    nextVipTier: vipProgress.nextVipTier,
    volumeToNextVipTierUsd: vipProgress.volumeToNextVipTierUsd,
    fillCount: fills.length,
    makerFillCount,
    takerFillCount,
    totalFillNotionalUsd,
    totalTradingFeesPaidUsd,
    totalBuilderFeesPaidUsd,
    totalClosedPnlUsd,
    fundingEventCount: funding.length,
    netFundingUsd,
    effectiveFeeBps,
  };
}

export interface LiveCalcParams {
  coin: string;
  side: TradeSide;
  size: number;
  leverage: number;
  marginMode?: MarginMode;
  entryPrice?: number;
  exitPrice?: number;
  extraCollateralUsd?: number;
  entryRole?: ExecutionRole;
  exitRole?: ExecutionRole;
  holdHours?: number;
  user?: string;
  testnet?: boolean;
}

export async function calculateLivePosition(params: LiveCalcParams): Promise<PositionCalcResult> {
  const client = createClient({ testnet: params.testnet });
  const targetCoin = params.coin.toUpperCase();

  const [schedules, userFees] = await Promise.all([
    fetchMarginSchedules({ testnet: params.testnet }),
    client.getUserFees({ user: params.user ?? ZERO_ADDRESS }),
  ]);

  const market = schedules.find((m) => m.coin.toUpperCase() === targetCoin);
  if (!market) {
    throw new Error(`Unknown Hyperliquid perp market: ${targetCoin}`);
  }

  const entryPrice = params.entryPrice ?? market.markPx;
  const makerRate = params.user ? Number(userFees.userAddRate) : Number(userFees.feeSchedule.add);
  const takerRate = params.user ? Number(userFees.userCrossRate) : Number(userFees.feeSchedule.cross);

  return calculatePosition({
    coin: market.coin,
    side: params.side,
    size: params.size,
    entryPrice,
    exitPrice: params.exitPrice,
    leverage: params.leverage,
    marginMode: params.marginMode ?? (market.onlyIsolated ? 'isolated' : 'cross'),
    extraCollateralUsd: params.extraCollateralUsd,
    entryRole: params.entryRole ?? 'taker',
    exitRole: params.exitRole ?? 'taker',
    makerRate,
    takerRate,
    hourlyFundingRate: market.hourlyFundingRate,
    holdHours: params.holdHours ?? 0,
    tiers: market.tiers,
    maxLeverage: market.maxLeverage,
  });
}

export async function planLeverageUpdate(params: {
  coin: string;
  leverage: number;
  marginMode?: MarginMode;
  testnet?: boolean;
}): Promise<LeverageUpdatePlan> {
  const schedules = await fetchMarginSchedules({ testnet: params.testnet });
  const targetCoin = params.coin.toUpperCase();
  const market = schedules.find((m) => m.coin.toUpperCase() === targetCoin);
  if (!market) {
    throw new Error(`Unknown Hyperliquid perp market: ${targetCoin}`);
  }

  const marginMode: MarginMode = params.marginMode ?? (market.onlyIsolated ? 'isolated' : 'cross');
  const warnings: string[] = [];

  if (!Number.isInteger(params.leverage) || params.leverage < 1) {
    warnings.push('Leverage must be a whole number >= 1.');
  }
  if (params.leverage > market.maxLeverage) {
    warnings.push(
      `Requested ${params.leverage}x exceeds ${market.coin} max leverage (${market.maxLeverage}x).`,
    );
  }
  if (market.onlyIsolated && marginMode === 'cross') {
    warnings.push(`${market.coin} supports isolated margin only; switch to --margin isolated.`);
  }

  return {
    network: params.testnet ? 'testnet' : 'mainnet',
    coin: market.coin,
    assetIndex: market.assetIndex,
    requestedLeverage: params.leverage,
    maxLeverage: market.maxLeverage,
    marginMode,
    onlyIsolated: market.onlyIsolated,
    isCross: marginMode === 'cross',
    valid: warnings.length === 0,
    warnings,
    dryRun: true,
  };
}

export async function executeLeverageUpdate(params: {
  coin: string;
  leverage: number;
  marginMode?: MarginMode;
  testnet?: boolean;
  live?: boolean;
  privateKey?: string;
}): Promise<{ plan: LeverageUpdatePlan; response?: unknown }> {
  const plan = await planLeverageUpdate(params);
  if (!params.live) {
    return { plan };
  }
  if (!plan.valid) {
    throw new Error(`Refusing to send invalid leverage update: ${plan.warnings.join(' ')}`);
  }
  if (!params.privateKey) {
    throw new Error('Set HYPERLIQUID_PRIVATE_KEY when using --live.');
  }

  const client = createClient({
    testnet: params.testnet,
    privateKey: params.privateKey,
  });

  const response = await client.updateLeverage({
    asset: plan.assetIndex,
    isCross: plan.isCross,
    leverage: plan.requestedLeverage,
  });

  return {
    plan: { ...plan, dryRun: false },
    response,
  };
}
