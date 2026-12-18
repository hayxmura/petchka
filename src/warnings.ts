// 警告（SPEC §7）：日の合計kgと、燃え尽きの合格判定。
// 推測で埋めない：判定に必要な値（外気のデータ、設定）が無ければ「unknown」を返す。

import type { LoggerRow, PetchkaEvent } from './api';
import { timeValue } from './graphModel';
import type { RemoteSettings } from './remoteSettings';

function numberOrUndefined(settings: RemoteSettings, key: string): number | undefined {
  const value = settings[key];
  if (typeof value === 'number') return value;
  if (typeof value === 'string' && value.trim() !== '' && !Number.isNaN(Number(value))) return Number(value);
  return undefined;
}

/** その日（dateは"YYYY-MM-DD"）の④（外気）の平均気温。データが無ければ未定義。 */
export function dayOutsideAvg(logger: LoggerRow[], date: string): number | undefined {
  const temps = logger
    .filter((r) => r.device === '④' && r.tempC !== undefined && r.at.startsWith(date))
    .map((r) => r.tempC as number);
  if (temps.length === 0) return undefined;
  return temps.reduce((a, b) => a + b, 0) / temps.length;
}

export type DailyTotalCheck =
  | { status: 'ok' }
  | { status: 'warn'; reason: string }
  | { status: 'unknown'; reason: string };

/**
 * 日の合計kgが目安を超えていないか。
 * 外気の日平均が5℃以下／10℃超のときだけ判定する（SPEC §2）。その間は目安が無いのでunknown。
 */
export function checkDailyTotal(totalKg: number, outsideAvgC: number | undefined, settings: RemoteSettings): DailyTotalCheck {
  const coldThreshold = numberOrUndefined(settings, 'day_outdoor_cold_threshold_c');
  const hotThreshold = numberOrUndefined(settings, 'day_outdoor_hot_threshold_c');
  if (outsideAvgC === undefined) return { status: 'unknown', reason: '外気のデータが未取得です。' };
  if (coldThreshold === undefined || hotThreshold === undefined) {
    return { status: 'unknown', reason: '外気のしきい値の設定が未取得です。' };
  }

  if (outsideAvgC <= coldThreshold) {
    const min = numberOrUndefined(settings, 'day_kg_cold_min');
    const max = numberOrUndefined(settings, 'day_kg_cold_max');
    if (max === undefined) return { status: 'unknown', reason: '寒い日の目安の設定が未取得です。' };
    return totalKg > max
      ? { status: 'warn', reason: `寒い日の目安（${min ?? '?'}〜${max}kg）を超えています。` }
      : { status: 'ok' };
  }

  if (outsideAvgC > hotThreshold) {
    const hotMax = numberOrUndefined(settings, 'load_max_kg');
    if (hotMax === undefined) return { status: 'unknown', reason: '暖かい日の目安の設定が未取得です。' };
    return totalKg > hotMax
      ? { status: 'warn', reason: `暖かい日の目安（約${hotMax}kg）を超えています。` }
      : { status: 'ok' };
  }

  return { status: 'unknown', reason: '中間的な気温のため、目安がありません。' };
}

export type PassCheck = 'pass' | 'fail' | 'unknown';

/** 燃え尽きの1〜3時間後に、壁が合格ライン以上だったか（SPEC §7）。 */
export function checkPass(
  burnoutAt: string,
  events: PetchkaEvent[],
  wallLogger: { at: string; value: number }[],
  settings: RemoteSettings,
): PassCheck {
  const passWallC = numberOrUndefined(settings, 'pass_wall_c');
  const hMin = numberOrUndefined(settings, 'pass_window_h_min');
  const hMax = numberOrUndefined(settings, 'pass_window_h_max');
  if (passWallC === undefined || hMin === undefined || hMax === undefined) return 'unknown';

  const start = timeValue(burnoutAt) + hMin * 3600000;
  const end = timeValue(burnoutAt) + hMax * 3600000;

  const values: number[] = [];
  for (const e of events) {
    if (e.deleted || e.wallC === undefined) continue;
    const t = timeValue(e.at);
    if (t >= start && t <= end) values.push(e.wallC);
  }
  for (const p of wallLogger) {
    const t = timeValue(p.at);
    if (t >= start && t <= end) values.push(p.value);
  }
  if (values.length === 0) return 'unknown';

  return Math.max(...values) >= passWallC ? 'pass' : 'fail';
}
