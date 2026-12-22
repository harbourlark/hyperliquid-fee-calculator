import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, extname } from 'node:path';
import type {
  AllInCostResult,
  ExportFormat,
  FeeScheduleSummary,
  FeeTierComparison,
  MultiWalletFeeAudit,
  UserFeeReport,
} from './types.js';

export type ExportRow = Record<string, string | number | boolean | null>;

export function resolveExportFormat(outPath: string, format?: string): ExportFormat {
  if (format !== undefined) {
    const f = format.toLowerCase();
    if (f === 'csv' || f === 'json' || f === 'jsonl') return f;
    throw new Error(`Invalid --format "${format}". Use csv, json, or jsonl.`);
  }
  const ext = extname(outPath).toLowerCase().replace('.', '');
  if (ext === 'csv' || ext === 'jsonl' || ext === 'ndjson') return ext === 'csv' ? 'csv' : 'jsonl';
  return 'json';
}

function csvCell(value: ExportRow[string]): string {
  if (value === null || value === undefined) return '';
  const text = typeof value === 'number' ? formatNumber(value) : String(value);
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function formatNumber(value: number): string {
  if (!Number.isFinite(value)) return '';
  return String(Number(value.toPrecision(12)));
}

export function toCsv(rows: readonly ExportRow[]): string {
  if (rows.length === 0) return '';
  const columns: string[] = [];
  for (const row of rows) {
    for (const key of Object.keys(row)) {
      if (!columns.includes(key)) columns.push(key);
    }
  }
  const lines = [columns.map((c) => csvCell(c)).join(',')];
  for (const row of rows) {
    lines.push(columns.map((c) => csvCell(row[c] ?? null)).join(','));
  }
  return lines.join('\n') + '\n';
}

export function toJsonl(rows: readonly ExportRow[]): string {
  return rows.map((row) => JSON.stringify(row)).join('\n') + (rows.length > 0 ? '\n' : '');
}

export function serialiseExport(
  format: ExportFormat,
  rows: readonly ExportRow[],
  jsonPayload: unknown,
): string {
  if (format === 'csv') return toCsv(rows);
  if (format === 'jsonl') return toJsonl(rows);
  return JSON.stringify(jsonPayload, null, 2) + '\n';
}

export function writeExport(
  outPath: string,
  format: ExportFormat,
  rows: readonly ExportRow[],
  jsonPayload: unknown,
): void {
  const dir = dirname(outPath);
  if (dir && dir !== '.') mkdirSync(dir, { recursive: true });
  writeFileSync(outPath, serialiseExport(format, rows, jsonPayload), 'utf8');
}

export function feeScheduleRows(schedule: FeeScheduleSummary): ExportRow[] {
  const rows: ExportRow[] = [
    {
      section: 'base',
      tier: '0',
      threshold: 0,
      perpTakerRate: schedule.basePerpTakerRate,
      perpMakerRate: schedule.basePerpMakerRate,
      spotTakerRate: schedule.baseSpotTakerRate,
      spotMakerRate: schedule.baseSpotMakerRate,
      discountPct: null,
      network: schedule.network,
    },
  ];
  for (const t of schedule.vipTiers) {
    rows.push({
      section: 'vip',
      tier: String(t.tier),
      threshold: t.minVolume14dUsd,
      perpTakerRate: t.perpTakerRate,
      perpMakerRate: t.perpMakerRate,
      spotTakerRate: t.spotTakerRate,
      spotMakerRate: t.spotMakerRate,
      discountPct: null,
      network: schedule.network,
    });
  }
  for (const t of schedule.makerRebateTiers) {
    rows.push({
      section: 'maker_rebate',
      tier: `MM${t.tier}`,
      threshold: t.minMakerSharePct,
      perpTakerRate: null,
      perpMakerRate: t.perpMakerRebateRate,
      spotTakerRate: null,
      spotMakerRate: null,
      discountPct: null,
      network: schedule.network,
    });
  }
  for (const t of schedule.stakingDiscountTiers) {
    rows.push({
      section: 'staking',
      tier: `S${t.tier}`,
      threshold: t.minHypeStaked,
      perpTakerRate: null,
      perpMakerRate: null,
      spotTakerRate: null,
      spotMakerRate: null,
      discountPct: t.discountPct,
      network: schedule.network,
    });
  }
  return rows;
}

export function userFeeRows(reports: readonly UserFeeReport[]): ExportRow[] {
  return reports.map((r) => ({
    address: r.address,
    network: r.network,
    days: r.days,
    perpMakerRate: r.perpMakerRate,
    perpTakerRate: r.perpTakerRate,
    spotMakerRate: r.spotMakerRate,
    spotTakerRate: r.spotTakerRate,
    stakingDiscountPct: r.activeStakingDiscountPct,
    referralDiscountPct: r.activeReferralDiscountPct,
    rolling14dVolumeUsd: r.rolling14dVolumeUsd,
    currentVipTier: r.currentVipTier,
    nextVipTier: r.nextVipTier,
    volumeToNextVipTierUsd: r.volumeToNextVipTierUsd,
    fillCount: r.fillCount,
    totalFillNotionalUsd: r.totalFillNotionalUsd,
    tradingFeesPaidUsd: r.totalTradingFeesPaidUsd,
    builderFeesPaidUsd: r.totalBuilderFeesPaidUsd,
    netFundingUsd: r.netFundingUsd,
    closedPnlUsd: r.totalClosedPnlUsd,
    effectiveFeeBps: r.effectiveFeeBps,
  }));
}

export function multiWalletRows(audit: MultiWalletFeeAudit): ExportRow[] {
  return userFeeRows(audit.wallets);
}

export function allInRows(result: AllInCostResult): ExportRow[] {
  const rows: ExportRow[] = [];
  const push = (leg: string, b: AllInCostResult['scenarios'][number]): void => {
    rows.push({
      coin: result.coin,
      market: result.market,
      network: result.network,
      side: result.side,
      roundTrip: result.roundTrip,
      leg,
      scenario: b.scenario,
      role: b.role,
      legSide: b.side,
      feeSource: result.feeSource,
      feeRate: b.feeRate,
      mid: result.mid,
      spreadBps: result.spreadBps,
      avgPx: b.avgPx,
      filledBase: b.filledBase,
      filledNotionalUsd: b.filledNotionalUsd,
      feeUsd: b.feeUsd,
      feeBps: b.feeBps,
      spreadCostUsd: b.spreadCostUsd,
      spreadCostBps: b.spreadCostBps,
      slippageUsd: b.slippageUsd,
      slippageBps: b.slippageBps,
      totalCostUsd: b.totalCostUsd,
      totalCostBps: b.totalCostBps,
      filledFully: b.filledFully,
    });
  };
  for (const s of result.scenarios) push(result.roundTrip ? 'round_trip' : 'one_way', s);
  if (result.roundTrip) {
    push('entry', result.legs.taker.entry);
    if (result.legs.taker.exit) push('exit', result.legs.taker.exit);
    push('entry', result.legs.maker.entry);
    if (result.legs.maker.exit) push('exit', result.legs.maker.exit);
  }
  return rows;
}

export function tierComparisonRows(cmp: FeeTierComparison): ExportRow[] {
  const rows: ExportRow[] = cmp.tiers.map((t) => ({
    section: 'vip',
    tier: String(t.tier),
    market: cmp.market,
    role: cmp.role,
    monthlyVolumeUsd: cmp.monthlyVolumeUsd,
    volume14dUsd: cmp.volume14dUsd,
    minVolume14dUsd: t.minVolume14dUsd,
    minHypeStaked: null,
    discountPct: null,
    makerRate: t.makerRate,
    takerRate: t.takerRate,
    monthlyFeeUsd: t.monthlyFeeUsd,
    monthlySavingUsd: t.monthlySavingVsBaseUsd,
    extra14dVolumeNeededUsd: t.extra14dVolumeNeededUsd,
    current: t.current,
  }));
  for (const s of cmp.staking) {
    rows.push({
      section: 'staking',
      tier: `S${s.tier}`,
      market: cmp.market,
      role: cmp.role,
      monthlyVolumeUsd: cmp.monthlyVolumeUsd,
      volume14dUsd: cmp.volume14dUsd,
      minVolume14dUsd: null,
      minHypeStaked: s.minHypeStaked,
      discountPct: s.discountPct,
      makerRate: null,
      takerRate: null,
      monthlyFeeUsd: s.monthlyFeeUsd,
      monthlySavingUsd: s.monthlySavingUsd,
      extra14dVolumeNeededUsd: null,
      current: false,
    });
  }
  return rows;
}
