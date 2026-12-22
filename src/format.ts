import type {
  FeeScheduleSummary,
  LeverageUpdatePlan,
  MarketKind,
  MarketMarginSchedule,
  PositionCalcResult,
  UserFeeReport,
  AllInCostResult,
  CostBreakdown,
  FeeTierComparison,
  MultiWalletFeeAudit,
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

export function fmtSignedUsd(value: number, decimals = 2): string {
  if (Math.abs(value) < 0.5 * 10 ** -decimals) return fmtUsd(0, decimals);
  return value > 0 ? `+${fmtUsd(value, decimals)}` : fmtUsd(value, decimals);
}

function fmtSignedBps(value: number): string {
  if (Math.abs(value) < 0.005) return '0.00 bps';
  return `${value > 0 ? '+' : ''}${value.toFixed(2)} bps`;
}

function shortAddress(address: string): string {
  return address.length > 12 ? `${address.slice(0, 6)}...${address.slice(-4)}` : address;
}

export function formatAllInCost(res: AllInCostResult): string {
  const lines: string[] = [];
  const sizeLabel =
    res.requestedUsd !== null
      ? `${fmtUsd(res.requestedUsd)} notional`
      : `${res.requestedSize} ${res.market === 'spot' ? res.coin.split('/')[0] : res.coin}`;
  lines.push(
    `Hyperliquid All-in Execution Cost: ${res.coin} ${res.market.toUpperCase()} ${res.side.toUpperCase()} ${sizeLabel} (${res.roundTrip ? 'round trip' : 'one way'}, ${res.network})`,
  );
  lines.push('------------------------------------------------------------------------------------------------');
  lines.push(
    `Book:            bid ${fmtPrice(res.bestBid)} | ask ${fmtPrice(res.bestAsk)} | mid ${fmtPrice(res.mid)} | spread ${res.spreadBps.toFixed(2)} bps`,
  );
  lines.push(
    `Fee rates:       maker ${fmtBps(res.makerRate)} | taker ${fmtBps(res.takerRate)} (${res.feeSource})`,
  );
  lines.push('');
  lines.push('Scenario              Avg price      Filled notional  Fee USD (bps)        Spread USD (bps)     Slippage USD (bps)   Total USD (bps)');
  lines.push('---------------------------------------------------------------------------------------------------------------');
  const label: Record<string, string> = {
    taker: res.roundTrip ? 'Taker in + taker out' : 'Taker (market)',
    mixed: 'Maker in + taker out',
    maker: res.roundTrip ? 'Maker in + maker out' : 'Maker (resting)',
  };
  for (const s of res.scenarios) {
    lines.push(
      `${label[s.scenario].padEnd(21)} ${(s.avgPx !== null ? fmtPrice(s.avgPx) : '-').padEnd(14)} ${fmtUsd(s.filledNotionalUsd).padEnd(16)} ${`${fmtSignedUsd(s.feeUsd)} (${s.feeBps.toFixed(2)})`.padEnd(20)} ${`${fmtSignedUsd(s.spreadCostUsd)} (${s.spreadCostBps.toFixed(2)})`.padEnd(20)} ${`${fmtSignedUsd(s.slippageUsd)} (${s.slippageBps.toFixed(2)})`.padEnd(20)} ${fmtSignedUsd(s.totalCostUsd)} (${s.totalCostBps.toFixed(2)})`,
    );
  }
  if (res.roundTrip) {
    lines.push('');
    lines.push('Leg detail (entry and exit on the current book):');
    const legs: Array<[string, CostBreakdown | undefined]> = [
      ['Taker entry', res.legs.taker.entry],
      ['Taker exit', res.legs.taker.exit],
      ['Maker entry', res.legs.maker.entry],
      ['Maker exit', res.legs.maker.exit],
    ];
    for (const [name, leg] of legs) {
      if (!leg) continue;
      lines.push(
        `  ${name.padEnd(13)} ${leg.side.padEnd(4)} avg ${fmtPrice(leg.avgPx ?? res.mid).padEnd(12)} fee ${fmtSignedUsd(leg.feeUsd).padEnd(10)} spread ${fmtSignedUsd(leg.spreadCostUsd).padEnd(10)} slippage ${fmtSignedUsd(leg.slippageUsd).padEnd(10)} total ${fmtSignedUsd(leg.totalCostUsd)} (${fmtSignedBps(leg.totalCostBps)})`,
      );
    }
  }
  lines.push('');
  lines.push(
    `Maker vs taker saving: ${fmtUsd(res.makerSavingsUsd)} (${res.makerSavingsBps.toFixed(2)} bps) by resting passively instead of crossing the book${res.roundTrip ? ', on both legs' : ''}.`,
  );
  lines.push('Costs are measured against the mid price; negative values are credits such as maker rebates or passive spread capture.');
  lines.push('Maker rows assume the resting order fills at the current best bid (buys) or best ask (sells).');
  for (const w of res.warnings) {
    lines.push(`Warning: ${w}`);
  }
  return lines.join('\n');
}

export function formatMultiWalletFeeAudit(audit: MultiWalletFeeAudit): string {
  const lines: string[] = [];
  lines.push(`Hyperliquid Multi-Wallet Fee Audit (${audit.network}, last ${audit.days}d)`);
  lines.push('----------------------------------------------------------------------------------------------------------------------');
  lines.push('Wallet          Perp maker  Perp taker  VIP  14d volume   Fills  Fees paid    Eff. bps  Builder fees  Net funding');
  lines.push('----------------------------------------------------------------------------------------------------------------------');
  for (const w of audit.wallets) {
    lines.push(
      `${shortAddress(w.address).padEnd(15)} ${fmtBps(w.perpMakerRate).padEnd(11)} ${fmtBps(w.perpTakerRate).padEnd(11)} ${String(w.currentVipTier).padEnd(4)} ${fmtCompactUsd(w.rolling14dVolumeUsd).padEnd(12)} ${String(w.fillCount).padEnd(6)} ${fmtUsd(w.totalTradingFeesPaidUsd).padEnd(12)} ${w.effectiveFeeBps.toFixed(2).padEnd(9)} ${fmtUsd(w.totalBuilderFeesPaidUsd).padEnd(13)} ${fmtUsd(w.netFundingUsd)}`,
    );
  }
  const t = audit.totals;
  lines.push('----------------------------------------------------------------------------------------------------------------------');
  lines.push(
    `Total (${t.walletCount} wallets): 14d volume ${fmtCompactUsd(t.rolling14dVolumeUsd)} | ${t.fillCount} fills | fees paid ${fmtUsd(t.totalTradingFeesPaidUsd)} (${t.effectiveFeeBps.toFixed(2)} bps avg) | builder fees ${fmtUsd(t.totalBuilderFeesPaidUsd)} | net funding ${fmtUsd(t.netFundingUsd)}`,
  );
  if (t.lowestPerpTakerRate !== null && t.highestPerpTakerRate !== null) {
    lines.push(
      `Perp taker rate range: ${fmtBps(t.lowestPerpTakerRate)} to ${fmtBps(t.highestPerpTakerRate)}`,
    );
  }
  for (const e of audit.errors) {
    lines.push(`Warning: ${e.address} could not be loaded (${e.error})`);
  }
  return lines.join('\n');
}

export function formatFeeTierComparison(
  cmp: FeeTierComparison & { wallet?: { address: string; rolling14dVolumeUsd: number; currentVipTier: number } },
): string {
  const lines: string[] = [];
  lines.push(
    `Hyperliquid Fee Tier and Staking Comparison (${cmp.network}, ${cmp.market}, ${cmp.role} execution)`,
  );
  lines.push('------------------------------------------------------------------------------------------------');
  lines.push(
    `Monthly volume:  ${fmtUsd(cmp.monthlyVolumeUsd)} | 14d volume ${fmtUsd(cmp.volume14dUsd)} | current VIP tier ${cmp.currentTier}`,
  );
  if (cmp.wallet) {
    lines.push(
      `Wallet:          ${cmp.wallet.address} (live 14d volume ${fmtUsd(cmp.wallet.rolling14dVolumeUsd)}, VIP tier ${cmp.wallet.currentVipTier})`,
    );
  }
  lines.push('');
  lines.push('VIP  14d volume from  Maker      Taker      Monthly fee   Saving vs base  Extra 14d volume  Status');
  lines.push('------------------------------------------------------------------------------------------------');
  for (const t of cmp.tiers) {
    const status = t.current ? 'current' : t.reached ? 'reached' : 'not reached';
    lines.push(
      `${String(t.tier).padEnd(4)} ${fmtCompactUsd(t.minVolume14dUsd).padEnd(16)} ${fmtRatePct(t.makerRate).padEnd(10)} ${fmtRatePct(t.takerRate).padEnd(10)} ${fmtUsd(t.monthlyFeeUsd).padEnd(13)} ${fmtUsd(t.monthlySavingVsBaseUsd).padEnd(15)} ${fmtCompactUsd(t.extra14dVolumeNeededUsd).padEnd(17)} ${status}`,
    );
  }
  if (cmp.staking.length > 0) {
    lines.push('');
    lines.push(`HYPE staking discounts applied on top of VIP tier ${cmp.currentTier}:`);
    lines.push('Tier  Min HYPE staked  Discount  Monthly fee   Monthly saving  Saving vs base tier');
    lines.push('--------------------------------------------------------------------------------');
    for (const s of cmp.staking) {
      lines.push(
        `S${String(s.tier).padEnd(4)} ${s.minHypeStaked.toLocaleString('en-US').padEnd(16)} ${(s.discountPct.toFixed(0) + '%').padEnd(9)} ${fmtUsd(s.monthlyFeeUsd).padEnd(13)} ${fmtUsd(s.monthlySavingUsd).padEnd(15)} ${fmtUsd(s.monthlySavingVsBaseUsd)}`,
      );
    }
  }
  return lines.join('\n');
}
