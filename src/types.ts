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
