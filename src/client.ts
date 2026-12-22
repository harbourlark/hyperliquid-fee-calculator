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
  AllInCostResult,
  FeeTierComparison,
  ExecutionMix,
  MarketKind,
  MultiWalletFeeAudit,
  OrderBookSide,
} from './types.js';
import { calculateAllInCost, compareFeeTiers, normaliseLevels } from './cost.js';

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

export interface ResolvedMarket {
  market: MarketKind;
  displayCoin: string;
  bookCoin: string;
}

/**
 * Resolve a CLI coin into the book identifier used by getOrderBook().
 * Perps use the symbol directly (BTC). Spot accepts PURR/USDC, HYPE/USDC, or @107.
 */
export async function resolveMarketCoin(
  client: RestClient,
  coin: string,
  market?: MarketKind,
): Promise<ResolvedMarket> {
  const raw = coin.trim();
  const looksSpot = raw.includes('/') || raw.startsWith('@');
  const kind: MarketKind = market ?? (looksSpot ? 'spot' : 'perp');

  if (kind === 'perp') {
    const [meta] = await client.getPerpAssetContexts();
    const match = meta.universe.find((a) => a.name.toUpperCase() === raw.toUpperCase());
    if (!match) {
      throw new Error(`Unknown Hyperliquid perp market: ${raw}. For spot pairs use --market spot with e.g. HYPE/USDC.`);
    }
    return { market: 'perp', displayCoin: match.name, bookCoin: match.name };
  }

  const spot = await client.getSpotMetadata();
  if (raw.startsWith('@')) {
    const idx = Number(raw.slice(1));
    const pair = spot.universe.find((u) => u.index === idx);
    if (!pair) throw new Error(`Unknown Hyperliquid spot market: ${raw}`);
    const base = spot.tokens.find((t) => t.index === pair.tokens[0]);
    const quote = spot.tokens.find((t) => t.index === pair.tokens[1]);
    const display = pair.name.startsWith('@') && base && quote ? `${base.name}/${quote.name}` : pair.name;
    return { market: 'spot', displayCoin: display, bookCoin: pair.name };
  }

  const direct = spot.universe.find((u) => u.name.toUpperCase() === raw.toUpperCase());
  if (direct) return { market: 'spot', displayCoin: direct.name, bookCoin: direct.name };

  if (raw.includes('/')) {
    const [baseName, quoteName = 'USDC'] = raw.split('/');
    for (const pair of spot.universe) {
      const base = spot.tokens.find((t) => t.index === pair.tokens[0]);
      const quote = spot.tokens.find((t) => t.index === pair.tokens[1]);
      if (
        base?.name.toUpperCase() === baseName.toUpperCase() &&
        quote?.name.toUpperCase() === quoteName.toUpperCase()
      ) {
        return { market: 'spot', displayCoin: `${base.name}/${quote.name}`, bookCoin: pair.name };
      }
    }
  }
  throw new Error(`Unknown Hyperliquid spot market: ${raw}`);
}

export interface LiveAllInParams {
  coin: string;
  market?: MarketKind;
  side: OrderBookSide;
  usd?: number;
  size?: number;
  roundTrip?: boolean;
  user?: string;
  testnet?: boolean;
}

export async function calculateLiveAllInCost(params: LiveAllInParams): Promise<AllInCostResult> {
  const client = createClient({ testnet: params.testnet });
  const resolved = await resolveMarketCoin(client, params.coin, params.market);
  const [book, fees] = await Promise.all([
    client.getOrderBook({ coin: resolved.bookCoin }),
    client.getUserFees({ user: params.user ?? ZERO_ADDRESS }),
  ]);
  if (!book) {
    throw new Error(`No order book returned for ${resolved.displayCoin}.`);
  }

  const spot = resolved.market === 'spot';
  const makerRate = params.user
    ? Number(spot ? fees.userSpotAddRate : fees.userAddRate)
    : Number(spot ? fees.feeSchedule.spotAdd : fees.feeSchedule.add);
  const takerRate = params.user
    ? Number(spot ? fees.userSpotCrossRate : fees.userCrossRate)
    : Number(spot ? fees.feeSchedule.spotCross : fees.feeSchedule.cross);

  return calculateAllInCost({
    coin: resolved.displayCoin,
    bookCoin: resolved.bookCoin,
    market: resolved.market,
    side: params.side,
    usd: params.usd,
    size: params.size,
    roundTrip: params.roundTrip,
    bids: normaliseLevels(book.levels[0] ?? []),
    asks: normaliseLevels(book.levels[1] ?? []),
    makerRate,
    takerRate,
    feeSource: params.user ? `wallet ${params.user}` : 'base tier',
    network: params.testnet ? 'testnet' : 'mainnet',
  });
}

export interface TierCompareParams {
  monthlyVolumeUsd: number;
  volume14dUsd?: number;
  market?: MarketKind;
  role?: ExecutionMix;
  user?: string;
  testnet?: boolean;
}

export async function compareLiveFeeTiers(
  params: TierCompareParams,
): Promise<FeeTierComparison & { wallet?: { address: string; rolling14dVolumeUsd: number; currentVipTier: number } }> {
  const schedule = await fetchFeeSchedule({ testnet: params.testnet });
  let volume14dUsd = params.volume14dUsd;
  let wallet: { address: string; rolling14dVolumeUsd: number; currentVipTier: number } | undefined;
  let monthlyVolumeUsd = params.monthlyVolumeUsd;

  if (params.user) {
    const client = createClient({ testnet: params.testnet });
    const fees = await client.getUserFees({ user: params.user });
    let vlm = 0;
    for (const day of fees.dailyUserVlm ?? []) {
      vlm += Number(day.userAdd ?? 0) + Number(day.userCross ?? 0);
    }
    const progress = resolveVipProgress(vlm, schedule.vipTiers);
    wallet = { address: params.user, rolling14dVolumeUsd: vlm, currentVipTier: progress.currentVipTier };
    if (volume14dUsd === undefined) volume14dUsd = vlm;
    if (!(monthlyVolumeUsd > 0)) monthlyVolumeUsd = (vlm * 30) / 14;
  }

  const result = compareFeeTiers({
    schedule,
    monthlyVolumeUsd,
    volume14dUsd,
    market: params.market,
    role: params.role,
  });
  return wallet ? { ...result, wallet } : result;
}

export function parseAddressList(values: ReadonlyArray<string | undefined>): string[] {
  const out: string[] = [];
  for (const value of values) {
    if (!value) continue;
    for (const part of value.split(',')) {
      const addr = part.trim();
      if (!addr) continue;
      if (!/^0x[0-9a-fA-F]{40}$/.test(addr)) {
        throw new Error(`Invalid wallet address: ${addr}`);
      }
      if (!out.some((a) => a.toLowerCase() === addr.toLowerCase())) out.push(addr);
    }
  }
  return out;
}

export function summariseWalletReports(
  reports: readonly UserFeeReport[],
  errors: Array<{ address: string; error: string }>,
  days: number,
  testnet: boolean,
): MultiWalletFeeAudit {
  const totals = {
    walletCount: reports.length,
    rolling14dVolumeUsd: 0,
    fillCount: 0,
    totalFillNotionalUsd: 0,
    totalTradingFeesPaidUsd: 0,
    totalBuilderFeesPaidUsd: 0,
    netFundingUsd: 0,
    totalClosedPnlUsd: 0,
    effectiveFeeBps: 0,
    lowestPerpTakerRate: null as number | null,
    highestPerpTakerRate: null as number | null,
  };
  for (const r of reports) {
    totals.rolling14dVolumeUsd += r.rolling14dVolumeUsd;
    totals.fillCount += r.fillCount;
    totals.totalFillNotionalUsd += r.totalFillNotionalUsd;
    totals.totalTradingFeesPaidUsd += r.totalTradingFeesPaidUsd;
    totals.totalBuilderFeesPaidUsd += r.totalBuilderFeesPaidUsd;
    totals.netFundingUsd += r.netFundingUsd;
    totals.totalClosedPnlUsd += r.totalClosedPnlUsd;
    totals.lowestPerpTakerRate =
      totals.lowestPerpTakerRate === null ? r.perpTakerRate : Math.min(totals.lowestPerpTakerRate, r.perpTakerRate);
    totals.highestPerpTakerRate =
      totals.highestPerpTakerRate === null ? r.perpTakerRate : Math.max(totals.highestPerpTakerRate, r.perpTakerRate);
  }
  totals.effectiveFeeBps =
    totals.totalFillNotionalUsd > 0 ? (totals.totalTradingFeesPaidUsd / totals.totalFillNotionalUsd) * 10_000 : 0;
  return { network: testnet ? 'testnet' : 'mainnet', days, wallets: [...reports], errors, totals };
}

export async function fetchMultiWalletFeeAudit(
  addresses: readonly string[],
  days = 14,
  options: ClientOptions = {},
): Promise<MultiWalletFeeAudit> {
  if (addresses.length === 0) {
    throw new Error('Provide at least one wallet address.');
  }
  const reports: UserFeeReport[] = [];
  const errors: Array<{ address: string; error: string }> = [];
  for (const address of addresses) {
    try {
      reports.push(await fetchUserFeeReport(address, days, options));
    } catch (err) {
      errors.push({ address, error: err instanceof Error ? err.message : String(err) });
    }
  }
  if (reports.length === 0) {
    throw new Error(`No wallet reports could be loaded: ${errors.map((e) => `${e.address} (${e.error})`).join('; ')}`);
  }
  return summariseWalletReports(reports, errors, days, Boolean(options.testnet));
}
