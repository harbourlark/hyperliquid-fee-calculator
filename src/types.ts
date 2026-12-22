export type TradeSide = 'long' | 'short';
export type MarginMode = 'cross' | 'isolated';
export type ExecutionRole = 'taker' | 'maker';
export type MarketKind = 'perp' | 'spot';

export interface MarginTier {
  lowerBound: number;
  maxLeverage: number;
  maintenanceMarginRate: number;
  maintenanceDeduction: number;
}

export interface MarketMarginSchedule {
  coin: string;
  assetIndex: number;
  maxLeverage: number;
  onlyIsolated: boolean;
  marginTableId: number;
  markPx: number;
  oraclePx: number;
  hourlyFundingRate: number;
  annualisedFundingPct: number;
  dayNotionalVolume: number;
  openInterestNotional: number;
  tiers: MarginTier[];
}

export interface VipTierRow {
  tier: number;
  minVolume14dUsd: number;
  perpTakerRate: number;
  perpMakerRate: number;
  spotTakerRate: number;
  spotMakerRate: number;
}

export interface MakerRebateTierRow {
  tier: number;
  minMakerSharePct: number;
  perpMakerRebateRate: number;
}

export interface StakingDiscountRow {
  tier: number;
  bpsOfMaxSupply: number;
  minHypeStaked: number;
  discountPct: number;
}

export interface FeeScheduleSummary {
  network: 'mainnet' | 'testnet';
  basePerpMakerRate: number;
  basePerpTakerRate: number;
  baseSpotMakerRate: number;
  baseSpotTakerRate: number;
  referralDiscountPct: number;
  vipTiers: VipTierRow[];
  makerRebateTiers: MakerRebateTierRow[];
  stakingDiscountTiers: StakingDiscountRow[];
}

export interface PositionCalcInput {
  coin: string;
  side: TradeSide;
  size: number;
  entryPrice: number;
  exitPrice?: number;
  leverage: number;
  marginMode: MarginMode;
  extraCollateralUsd?: number;
  entryRole: ExecutionRole;
  exitRole: ExecutionRole;
  makerRate: number;
  takerRate: number;
  hourlyFundingRate: number;
  holdHours: number;
  tiers: MarginTier[];
  maxLeverage: number;
}

export interface PositionCalcResult {
  coin: string;
  side: TradeSide;
  marginMode: MarginMode;
  size: number;
  entryPrice: number;
  exitPrice: number;
  leverage: number;
  maxLeverage: number;
  notionalUsd: number;
  initialMarginUsd: number;
  effectiveCollateralUsd: number;
  maintenanceMarginRate: number;
  maintenanceDeductionUsd: number;
  maintenanceMarginUsd: number;
  liquidationPrice: number | null;
  distanceToLiquidationPct: number | null;
  entryFeeRate: number;
  exitFeeRate: number;
  entryFeeUsd: number;
  exitFeeUsd: number;
  totalTradingFeesUsd: number;
  hourlyFundingRate: number;
  holdHours: number;
  estimatedFundingUsd: number;
  grossPnlUsd: number;
  netPnlUsd: number;
  roePct: number;
  breakevenExitPrice: number;
}

export interface UserFeeReport {
  network: 'mainnet' | 'testnet';
  address: string;
  days: number;
  perpMakerRate: number;
  perpTakerRate: number;
  spotMakerRate: number;
  spotTakerRate: number;
  activeReferralDiscountPct: number;
  activeStakingDiscountPct: number;
  rolling14dVolumeUsd: number;
  rolling14dMakerVolumeUsd: number;
  rolling14dTakerVolumeUsd: number;
  currentVipTier: number;
  nextVipTier: number | null;
  volumeToNextVipTierUsd: number | null;
  fillCount: number;
  makerFillCount: number;
  takerFillCount: number;
  totalFillNotionalUsd: number;
  totalTradingFeesPaidUsd: number;
  totalBuilderFeesPaidUsd: number;
  totalClosedPnlUsd: number;
  fundingEventCount: number;
  netFundingUsd: number;
  effectiveFeeBps: number;
}

export interface LeverageUpdatePlan {
  network: 'mainnet' | 'testnet';
  coin: string;
  assetIndex: number;
  requestedLeverage: number;
  maxLeverage: number;
  marginMode: MarginMode;
  onlyIsolated: boolean;
  isCross: boolean;
  valid: boolean;
  warnings: string[];
  dryRun: boolean;
}

export type OrderBookSide = 'buy' | 'sell';
export type CostScenario = 'taker' | 'mixed' | 'maker';
export type ExecutionMix = 'maker' | 'taker' | 'mixed';
export type ExportFormat = 'csv' | 'json' | 'jsonl';

export interface BookLevel {
  px: number;
  sz: number;
  n?: number;
}

export interface SweepFill {
  base: number;
  notionalUsd: number;
  avgPx: number | null;
  levelsUsed: number;
  filledFully: boolean;
  filledRatio: number;
}

export interface AllInCostInput {
  coin: string;
  bookCoin?: string;
  market: MarketKind;
  side: OrderBookSide;
  usd?: number;
  size?: number;
  roundTrip?: boolean;
  bids: readonly BookLevel[];
  asks: readonly BookLevel[];
  makerRate: number;
  takerRate: number;
  feeSource: string;
  network?: 'mainnet' | 'testnet';
}

export interface CostBreakdown {
  scenario: CostScenario;
  side: OrderBookSide;
  role: 'maker' | 'taker';
  feeRate: number;
  avgPx: number | null;
  filledBase: number;
  filledNotionalUsd: number;
  levelsUsed: number;
  filledFully: boolean;
  feeUsd: number;
  feeBps: number;
  spreadCostUsd: number;
  spreadCostBps: number;
  slippageUsd: number;
  slippageBps: number;
  priceCostUsd: number;
  totalCostUsd: number;
  totalCostBps: number;
}

export interface AllInCostResult {
  network: 'mainnet' | 'testnet';
  coin: string;
  bookCoin: string;
  market: MarketKind;
  side: OrderBookSide;
  roundTrip: boolean;
  requestedUsd: number | null;
  requestedSize: number | null;
  bestBid: number;
  bestAsk: number;
  mid: number;
  spread: number;
  spreadBps: number;
  bidLevels: number;
  askLevels: number;
  feeSource: string;
  makerRate: number;
  takerRate: number;
  scenarios: CostBreakdown[];
  legs: {
    taker: { entry: CostBreakdown; exit?: CostBreakdown };
    maker: { entry: CostBreakdown; exit?: CostBreakdown };
    mixed?: { entry: CostBreakdown; exit: CostBreakdown };
  };
  makerSavingsUsd: number;
  makerSavingsBps: number;
  warnings: string[];
}

export interface FeeTierComparisonInput {
  schedule: FeeScheduleSummary;
  monthlyVolumeUsd: number;
  volume14dUsd?: number;
  market?: MarketKind;
  role?: ExecutionMix;
}

export interface FeeTierRow {
  tier: number;
  minVolume14dUsd: number;
  makerRate: number;
  takerRate: number;
  effectiveRate: number;
  monthlyFeeUsd: number;
  monthlySavingVsBaseUsd: number;
  extra14dVolumeNeededUsd: number;
  reached: boolean;
  current: boolean;
}

export interface StakingSavingRow {
  tier: number;
  minHypeStaked: number;
  discountPct: number;
  monthlyFeeUsd: number;
  monthlySavingUsd: number;
  monthlySavingVsBaseUsd: number;
}

export interface FeeTierComparison {
  network: 'mainnet' | 'testnet';
  market: MarketKind;
  role: ExecutionMix;
  monthlyVolumeUsd: number;
  volume14dUsd: number;
  currentTier: number;
  baseMonthlyFeeUsd: number;
  tiers: FeeTierRow[];
  staking: StakingSavingRow[];
}

export interface MultiWalletFeeAudit {
  network: 'mainnet' | 'testnet';
  days: number;
  wallets: UserFeeReport[];
  errors: Array<{ address: string; error: string }>;
  totals: {
    walletCount: number;
    rolling14dVolumeUsd: number;
    fillCount: number;
    totalFillNotionalUsd: number;
    totalTradingFeesPaidUsd: number;
    totalBuilderFeesPaidUsd: number;
    netFundingUsd: number;
    totalClosedPnlUsd: number;
    effectiveFeeBps: number;
    lowestPerpTakerRate: number | null;
    highestPerpTakerRate: number | null;
  };
}
