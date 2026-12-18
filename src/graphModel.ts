// グラフ画面のための集計。見た目を持たない、純粋な関数だけ。
// 「YYYY-MM-DD HH:mm」はJSTの壁時計の文字列。実際のタイムゾーン変換はせず、
// 数字をそのままUTCとして扱う「見立てのUTC」で計算する（Apps Script側で踏んだ
// タイムゾーンの落とし穴を、ここでは最初から避けるため）。

import type { EventKind, LoggerDevice, LoggerRow, PetchkaEvent, WoodAccuracy } from './api';
import { applyCalibration, type CalibrationFit } from './calibrationModel';

export type RangeDays = 1 | 3 | 7;

function toPretendUtcMs(at: string): number {
  return new Date(`${at.replace(' ', 'T')}:00Z`).getTime();
}

function fromPretendUtcMs(ms: number): string {
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`;
}

/** 表示の軸に使う、時刻→横位置の計算に使える数値。 */
export function timeValue(at: string): number {
  return toPretendUtcMs(at);
}

/** timeValueの逆変換。点火の目安など、計算結果を時刻文字列に戻すときに使う。 */
export function stampFromTimeValue(ms: number): string {
  return fromPretendUtcMs(ms);
}

/** 2つの時刻の差（時間）。bがaより後なら正。 */
export function hoursBetween(a: string, b: string): number {
  return (toPretendUtcMs(b) - toPretendUtcMs(a)) / 3600000;
}

/** endから days日前の時刻文字列。 */
export function rangeStartAt(end: string, days: RangeDays): string {
  return fromPretendUtcMs(toPretendUtcMs(end) - days * 24 * 60 * 60 * 1000);
}

function withinRange(at: string, start: string, end: string): boolean {
  return at >= start && at <= end;
}

const KG_KINDS: EventKind[] = ['点火', '追加'];
const NOT_EXACT: WoodAccuracy[] = ['約', '以内', '未確認'];

export type TempPoint = { at: string; value: number };
export type EventMark = { at: string; wallC?: number };

export type GraphSeries = {
  wallPoints: TempPoint[]; // 壁（手測り、events由来）
  wallLogger: TempPoint[]; // 壁（ロガー、補正式があてはめ済み）
  device1: TempPoint[]; // ①
  outside: TempPoint[]; // ④（外気）
  ignitions: EventMark[];
  burnouts: EventMark[];
};

function byDevice(logger: LoggerRow[], device: LoggerDevice, start: string, end: string): TempPoint[] {
  return logger
    .filter((r) => r.device === device && r.tempC !== undefined && withinRange(r.at, start, end))
    .map((r) => ({ at: r.at, value: r.tempC as number }))
    .sort((a, b) => a.at.localeCompare(b.at));
}

export function buildGraphSeries(
  events: PetchkaEvent[],
  logger: LoggerRow[],
  start: string,
  end: string,
  wallFit?: CalibrationFit,
): GraphSeries {
  const live = events.filter((e) => !e.deleted && withinRange(e.at, start, end));

  const wallPoints = live
    .filter((e) => e.wallC !== undefined)
    .map((e) => ({ at: e.at, value: e.wallC as number }))
    .sort((a, b) => a.at.localeCompare(b.at));

  const ignitions = live
    .filter((e) => e.kind === '点火')
    .map((e) => ({ at: e.at, wallC: e.wallC }))
    .sort((a, b) => a.at.localeCompare(b.at));

  const burnouts = live
    .filter((e) => e.kind === '燃え尽き')
    .map((e) => ({ at: e.at, wallC: e.wallC }))
    .sort((a, b) => a.at.localeCompare(b.at));

  const wallLogger = byDevice(logger, '壁', start, end).map((p) => ({ at: p.at, value: applyCalibration(wallFit, p.value) }));

  return {
    wallPoints,
    wallLogger,
    device1: byDevice(logger, '①', start, end),
    outside: byDevice(logger, '④', start, end),
    ignitions,
    burnouts,
  };
}

export type RangeSummary = {
  totalKg: number;
  totalApprox: boolean;
  ignitions: number;
  device1Min: number | undefined;
};

export function summarizeRange(events: PetchkaEvent[], logger: LoggerRow[], start: string, end: string): RangeSummary {
  let totalKg = 0;
  let totalApprox = false;
  let ignitions = 0;

  for (const e of events) {
    if (e.deleted || !withinRange(e.at, start, end)) continue;
    if (e.kind === '点火') ignitions++;
    if (KG_KINDS.includes(e.kind) && e.woodKg !== undefined) {
      totalKg += e.woodKg;
      if (e.woodAccuracy !== undefined && NOT_EXACT.includes(e.woodAccuracy)) totalApprox = true;
    }
  }

  const device1Temps = byDevice(logger, '①', start, end).map((p) => p.value);
  const device1Min = device1Temps.length ? Math.min(...device1Temps) : undefined;

  return { totalKg, totalApprox, ignitions, device1Min };
}
