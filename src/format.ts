import type {
  FeeScheduleSummary,
  LeverageUpdatePlan,
  MarketKind,
  MarketMarginSchedule,
  PositionCalcResult,
  UserFeeReport,
} from './types.js';

export function fmtUsd(value: number, decimals = 2): string {
  const sign = value < 0 ? '-' : '';
  const abs = Math.abs(value);
  return `${sign}$${abs.toLocaleString('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  })}`;
}

export function fmtCompactUsd(value: number): string {
  const sign = value < 0 ? '-' : '';
  const abs = Math.abs(value);
  if (abs >= 1_000_000_000) return `${sign}$${(abs / 1_000_000_000).toFixed(2)}B`;
  if (abs >= 1_000_000) return `${sign}$${(abs / 1_000_000).toFixed(2)}M`;
  if (abs >= 1_000) return `${sign}$${(abs / 1_000).toFixed(1)}K`;
  return `${sign}$${abs.toFixed(2)}`;
}

export function fmtPrice(value: number): string {
  if (value >= 1000) return fmtUsd(value, 2);
  if (value >= 1) return fmtUsd(value, 4);
  return fmtUsd(value, 6);
}

export function fmtRatePct(rate: number): string {
  return `${(rate * 100).toFixed(4)}%`;
}

export function fmtBps(rate: number): string {
  return `${(rate * 10_000).toFixed(2)} bps`;
}

export function formatFeeSchedule(
  schedule: FeeScheduleSummary,
  market: MarketKind | 'all' = 'all',
  showStaking = false,
): string {
  const lines: string[] = [];
  lines.push(`Hyperliquid Fee Schedule (${schedule.network})`);
  lines.push(
    `Base Perp:  maker ${fmtRatePct(schedule.basePerpMakerRate)} (${fmtBps(schedule.basePerpMakerRate)}) | taker ${fmtRatePct(schedule.basePerpTakerRate)} (${fmtBps(schedule.basePerpTakerRate)})`,
  );
  lines.push(
    `Base Spot:  maker ${fmtRatePct(schedule.baseSpotMakerRate)} (${fmtBps(schedule.baseSpotMakerRate)}) | taker ${fmtRatePct(schedule.baseSpotTakerRate)} (${fmtBps(schedule.baseSpotTakerRate)})`,
  );
  lines.push(`Referral:   ${schedule.referralDiscountPct.toFixed(1)}% discount on taker/maker fees`);
  lines.push('');

  if (market === 'all' || market === 'perp') {
    lines.push('VIP Volume Tiers (14-day weighted volume):');
    lines.push(
      'Tier  14d Volume       Perp Taker   Perp Maker   Spot Taker   Spot Maker',
    );
    lines.push(
      '-------------------------------------------------------------------------',
    );
    lines.push(
      `0     Base             ${fmtRatePct(schedule.basePerpTakerRate).padEnd(12)} ${fmtRatePct(schedule.basePerpMakerRate).padEnd(12)} ${fmtRatePct(schedule.baseSpotTakerRate).padEnd(12)} ${fmtRatePct(schedule.baseSpotMakerRate)}`,
    );
    for (const row of schedule.vipTiers) {
      lines.push(
        `${String(row.tier).padEnd(5)} ${('> ' + fmtCompactUsd(row.minVolume14dUsd)).padEnd(16)} ${fmtRatePct(row.perpTakerRate).padEnd(12)} ${fmtRatePct(row.perpMakerRate).padEnd(12)} ${fmtRatePct(row.spotTakerRate).padEnd(12)} ${fmtRatePct(row.spotMakerRate)}`,
      );
    }
    lines.push('');
  } else if (market === 'spot') {
    lines.push('Spot VIP Volume Tiers (14-day weighted volume):');
    lines.push('Tier  14d Volume       Spot Taker   Spot Maker');
    lines.push('------------------------------------------------');
    lines.push(
      `0     Base             ${fmtRatePct(schedule.baseSpotTakerRate).padEnd(12)} ${fmtRatePct(schedule.baseSpotMakerRate)}`,
    );
    for (const row of schedule.vipTiers) {
      lines.push(
        `${String(row.tier).padEnd(5)} ${('> ' + fmtCompactUsd(row.minVolume14dUsd)).padEnd(16)} ${fmtRatePct(row.spotTakerRate).padEnd(12)} ${fmtRatePct(row.spotMakerRate)}`,
      );
    }
    lines.push('');
  }

  lines.push('Maker Rebate Tiers (14-day maker volume share):');
  lines.push('Tier  Maker Share      Perp Maker Rebate');
  lines.push('------------------------------------------');
  for (const row of schedule.makerRebateTiers) {
    lines.push(
      `MM${String(row.tier).padEnd(3)} ${('> ' + row.minMakerSharePct.toFixed(2) + '%').padEnd(16)} ${fmtRatePct(row.perpMakerRebateRate)} (${fmtBps(row.perpMakerRebateRate)})`,
    );
  }

  if (showStaking) {
    lines.push('');
    lines.push('HYPE Staking Fee Discount Tiers:');
    lines.push('Tier  Min HYPE Staked  Fee Discount');
    lines.push('-------------------------------------');
    for (const row of schedule.stakingDiscountTiers) {
      if (row.discountPct <= 0) continue;
      lines.push(
        `S${String(row.tier).padEnd(4)} ${row.minHypeStaked.toLocaleString('en-US').padEnd(16)} ${row.discountPct.toFixed(0)}%`,
      );
    }
  }

  return lines.join('\n');
}

export function formatPositionCalc(res: PositionCalcResult): string {
  const lines: string[] = [];
  lines.push(
    `Hyperliquid Position & Fee Calculator: ${res.coin} ${res.side.toUpperCase()} ${res.leverage}x (${res.marginMode})`,
  );
  lines.push('------------------------------------------------------------------------');
  lines.push(`Position size:         ${res.size} ${res.coin} (${fmtUsd(res.notionalUsd)} notional)`);
  lines.push(
    `Entry / Exit price:    ${fmtPrice(res.entryPrice)} -> ${fmtPrice(res.exitPrice)} (max lev ${res.maxLeverage}x)`,
  );
  lines.push(
    `Initial margin:        ${fmtUsd(res.initialMarginUsd)} (collateral: ${fmtUsd(res.effectiveCollateralUsd)})`,
  );
  lines.push(
    `Maintenance margin:    ${fmtUsd(res.maintenanceMarginUsd)} (MMR ${(res.maintenanceMarginRate * 100).toFixed(2)}%)`,
  );
  lines.push(
    `Liquidation price:     ${res.liquidationPrice !== null ? fmtPrice(res.liquidationPrice) : 'None'} (${res.distanceToLiquidationPct !== null ? res.distanceToLiquidationPct.toFixed(2) + '% from entry' : 'fully collateralised'})`,
  );
  lines.push(
    `Entry / Exit fees:     ${fmtUsd(res.entryFeeUsd)} (${fmtBps(res.entryFeeRate)}) + ${fmtUsd(res.exitFeeUsd)} (${fmtBps(res.exitFeeRate)}) = ${fmtUsd(res.totalTradingFeesUsd)}`,
  );
  if (res.holdHours > 0) {
    lines.push(
      `Estimated funding:     ${fmtUsd(res.estimatedFundingUsd)} over ${res.holdHours}h (${(res.hourlyFundingRate * 100).toFixed(4)}%/h)`,
    );
  }
  lines.push(`Breakeven exit price:  ${fmtPrice(res.breakevenExitPrice)}`);
  lines.push(
    `Gross / Net PnL:       ${fmtUsd(res.grossPnlUsd)} gross | ${fmtUsd(res.netPnlUsd)} net (${res.roePct >= 0 ? '+' : ''}${res.roePct.toFixed(2)}% ROE)`,
  );
  return lines.join('\n');
}

export function formatUserFeeReport(report: UserFeeReport): string {
  const lines: string[] = [];
  lines.push(`Hyperliquid Wallet Fee Report (${report.network})`);
  lines.push(`Address:               ${report.address}`);
  lines.push('------------------------------------------------------------------------');
  lines.push(
    `Active Perp rates:     maker ${fmtRatePct(report.perpMakerRate)} (${fmtBps(report.perpMakerRate)}) | taker ${fmtRatePct(report.perpTakerRate)} (${fmtBps(report.perpTakerRate)})`,
  );
  lines.push(
    `Active Spot rates:     maker ${fmtRatePct(report.spotMakerRate)} (${fmtBps(report.spotMakerRate)}) | taker ${fmtRatePct(report.spotTakerRate)} (${fmtBps(report.spotTakerRate)})`,
  );
  lines.push(
    `Active discounts:      staking ${report.activeStakingDiscountPct.toFixed(1)}% | referral ${report.activeReferralDiscountPct.toFixed(1)}%`,
  );
  lines.push(
    `14d rolling volume:    ${fmtCompactUsd(report.rolling14dVolumeUsd)} (maker ${fmtCompactUsd(report.rolling14dMakerVolumeUsd)}, taker ${fmtCompactUsd(report.rolling14dTakerVolumeUsd)})`,
  );
  lines.push(
    `VIP tier status:       Tier ${report.currentVipTier}${report.nextVipTier !== null && report.volumeToNextVipTierUsd !== null ? ` (${fmtCompactUsd(report.volumeToNextVipTierUsd)} to Tier ${report.nextVipTier})` : ' (top tier)'}`,
  );
  lines.push(
    `Last ${report.days}d fills:        ${report.fillCount} fills (${report.makerFillCount} maker / ${report.takerFillCount} taker) | ${fmtCompactUsd(report.totalFillNotionalUsd)} notional`,
  );
  lines.push(
    `Trading fees paid:     ${fmtUsd(report.totalTradingFeesPaidUsd)} (${report.effectiveFeeBps.toFixed(2)} bps avg) | builder fees ${fmtUsd(report.totalBuilderFeesPaidUsd)}`,
  );
  lines.push(
    `Funding & closed PnL:  ${fmtUsd(report.netFundingUsd)} net funding (${report.fundingEventCount} events) | ${fmtUsd(report.totalClosedPnlUsd)} closed PnL`,
  );
  return lines.join('\n');
}

export function formatMarginSchedules(
  schedules: readonly MarketMarginSchedule[],
  coin?: string,
  top = 15,
): string {
  const lines: string[] = [];
  if (coin) {
    const match = schedules.find((s) => s.coin.toUpperCase() === coin.toUpperCase());
    if (!match) return `Market not found: ${coin}`;
    lines.push(
      `Hyperliquid Margin Schedule: ${match.coin} (max ${match.maxLeverage}x, ${match.onlyIsolated ? 'isolated-only' : 'cross/isolated'})`,
    );
    lines.push(
      `Mark: ${fmtPrice(match.markPx)} | Funding: ${(match.hourlyFundingRate * 100).toFixed(4)}%/h (${match.annualisedFundingPct.toFixed(1)}% APR) | 24h Vol: ${fmtCompactUsd(match.dayNotionalVolume)}`,
    );
    lines.push('');
    lines.push('Tier  Notional Lower Bound  Max Leverage  Maint. Margin  Deduction');
    lines.push('-------------------------------------------------------------------');
    match.tiers.forEach((t, i) => {
      lines.push(
        `${String(i + 1).padEnd(5)} ${fmtCompactUsd(t.lowerBound).padEnd(21)} ${(t.maxLeverage + 'x').padEnd(13)} ${((t.maintenanceMarginRate * 100).toFixed(2) + '%').padEnd(14)} ${fmtUsd(t.maintenanceDeduction)}`,
      );
    });
    return lines.join('\n');
  }

  const ranked = [...schedules]
    .sort((a, b) => b.dayNotionalVolume - a.dayNotionalVolume)
    .slice(0, top);

  lines.push(`Hyperliquid Perp Margin & Funding Overview (top ${ranked.length} by 24h volume)`);
  lines.push('Coin       Mark Price    Max Lev  Tiers  Funding/h   Ann. APR   24h Volume');
  lines.push('---------------------------------------------------------------------------');
  for (const m of ranked) {
    lines.push(
      `${m.coin.padEnd(10)} ${fmtPrice(m.markPx).padEnd(13)} ${(m.maxLeverage + 'x').padEnd(8)} ${String(m.tiers.length).padEnd(6)} ${((m.hourlyFundingRate * 100).toFixed(4) + '%').padEnd(11)} ${(m.annualisedFundingPct.toFixed(1) + '%').padEnd(10)} ${fmtCompactUsd(m.dayNotionalVolume)}`,
    );
  }
  return lines.join('\n');
}

export function formatLeveragePlan(plan: LeverageUpdatePlan): string {
  const lines: string[] = [];
  lines.push(
    `Leverage Update [${plan.dryRun ? 'DRY-RUN' : 'LIVE'}] (${plan.network})`,
  );
  lines.push('------------------------------------------------------------------------');
  lines.push(`Market:      ${plan.coin} (asset index ${plan.assetIndex})`);
  lines.push(`Leverage:    ${plan.requestedLeverage}x (max ${plan.maxLeverage}x)`);
  lines.push(`Margin mode: ${plan.marginMode}${plan.onlyIsolated ? ' (isolated-only market)' : ''}`);
  lines.push(`Valid:       ${plan.valid ? 'yes' : 'no'}`);
  if (plan.warnings.length > 0) {
    for (const w of plan.warnings) {
      lines.push(`Warning:     ${w}`);
    }
  }
  if (plan.dryRun) {
    lines.push('Dry-run only. Re-run with --live and HYPERLIQUID_PRIVATE_KEY to submit.');
  }
  return lines.join('\n');
}
