// 点火の目安（SPEC §7）。
// 直近の燃え尽き後のピーク（壁Wp、そのときの①＝R）から、壁−R が e^(−k·t) で縮むとして、
// 壁が点火の合図になる時刻を出す。確からしさを過大に見せないため、推測が効かないときは
// 「no-data」としてはっきり理由を出す（他で埋めない）。

import type { PetchkaEvent } from './api';
import { hoursBetween, stampFromTimeValue, timeValue } from './graphModel';

type Point = { at: string; value: number };

const PEAK_WINDOW_H = 2.5;

export type IgnitionEstimate =
  | {
      status: 'ok';
      burnoutAt: string;
      peakAt: string;
      peakWallC: number;
      referenceC: number;
      estimatedAt: string;
    }
  | {
      status: 'already';
      burnoutAt: string;
      peakAt: string;
      peakWallC: number;
      referenceC: number;
    }
  | { status: 'no-data'; reason: string };

/** 燃え尽きの後、0〜2.5時間のあいだでいちばん高かった壁の値（ピーク）を探す。 */
function findPeak(burnout: PetchkaEvent, events: PetchkaEvent[], wallLogger: Point[]): Point | undefined {
  const start = timeValue(burnout.at);
  const end = start + PEAK_WINDOW_H * 3600000;

  const candidates: Point[] = [];
  if (burnout.wallC !== undefined) candidates.push({ at: burnout.at, value: burnout.wallC });
  for (const e of events) {
    if (e.deleted || e.wallC === undefined) continue;
    const t = timeValue(e.at);
    if (t >= start && t <= end) candidates.push({ at: e.at, value: e.wallC });
  }
  for (const p of wallLogger) {
    const t = timeValue(p.at);
    if (t >= start && t <= end) candidates.push(p);
  }
  if (candidates.length === 0) return undefined;
  return candidates.reduce((best, c) => (c.value > best.value ? c : best));
}

/** ピークの時刻にいちばん近い①の値。①が1件も無ければ未定義。 */
function nearestReference(at: string, device1: Point[]): number | undefined {
  if (device1.length === 0) return undefined;
  const target = timeValue(at);
  const nearest = device1.reduce((best, p) =>
    Math.abs(timeValue(p.at) - target) < Math.abs(timeValue(best.at) - target) ? p : best,
  );
  return nearest.value;
}

function estimateFromBurnout(
  burnout: PetchkaEvent,
  events: PetchkaEvent[],
  wallLogger: Point[],
  device1: Point[],
  k: number,
  ignitionWallC: number,
): IgnitionEstimate {
  const peak = findPeak(burnout, events, wallLogger);
  if (!peak) return { status: 'no-data', reason: '燃え尽き後の壁の値がありません。' };

  const reference = nearestReference(peak.at, device1);
  if (reference === undefined) return { status: 'no-data', reason: '①のデータが無いため、目安を出せません。' };

  if (peak.value <= ignitionWallC) {
    return { status: 'already', burnoutAt: burnout.at, peakAt: peak.at, peakWallC: peak.value, referenceC: reference };
  }
  if (peak.value <= reference || ignitionWallC <= reference) {
    return { status: 'no-data', reason: '壁と①の関係から、目安が計算できません。' };
  }

  const ratio = (ignitionWallC - reference) / (peak.value - reference);
  const hoursFromPeak = -Math.log(ratio) / k;
  const estimatedAt = stampFromTimeValue(timeValue(peak.at) + hoursFromPeak * 3600000);

  return { status: 'ok', burnoutAt: burnout.at, peakAt: peak.at, peakWallC: peak.value, referenceC: reference, estimatedAt };
}

/** 直近の燃え尽きから、次の点火の目安を出す。 */
export function estimateNextIgnition(
  events: PetchkaEvent[],
  wallLogger: Point[],
  device1: Point[],
  k: number | undefined,
  ignitionWallC: number | undefined,
): IgnitionEstimate {
  if (k === undefined || ignitionWallC === undefined) {
    return { status: 'no-data', reason: '壁の冷え方の係数、または点火の合図の設定が未取得です。' };
  }

  const burnouts = events
    .filter((e) => !e.deleted && e.kind === '燃え尽き')
    .sort((a, b) => a.at.localeCompare(b.at));
  const last = burnouts[burnouts.length - 1];
  if (!last) return { status: 'no-data', reason: 'まだ燃え尽きの記録がありません。' };

  return estimateFromBurnout(last, events, wallLogger, device1, k, ignitionWallC);
}

export type PastAccuracy = {
  burnoutAt: string;
  actualIgnitionAt: string;
  estimatedAt: string | undefined;
  errorHours: number | undefined; // 実際 − 目安。正なら目安より遅く点火した
};

/**
 * 過去の「燃え尽き→次の点火」それぞれについて、同じ式で目安を出し直し、
 * 実際の点火時刻とどれだけずれていたかを返す（SPEC §7「外れた日は記録と比べて誤差を表示する」）。
 */
export function pastEstimateAccuracy(
  events: PetchkaEvent[],
  wallLogger: Point[],
  device1: Point[],
  k: number | undefined,
  ignitionWallC: number | undefined,
): PastAccuracy[] {
  if (k === undefined || ignitionWallC === undefined) return [];

  const live = events.filter((e) => !e.deleted).sort((a, b) => a.at.localeCompare(b.at));
  const results: PastAccuracy[] = [];

  for (let i = 0; i < live.length; i++) {
    const burnout = live[i];
    if (!burnout || burnout.kind !== '燃え尽き') continue;
    const nextIgnition = live.slice(i + 1).find((e) => e.kind === '点火');
    if (!nextIgnition) continue;

    const est = estimateFromBurnout(burnout, events, wallLogger, device1, k, ignitionWallC);
    const estimatedAt = est.status === 'ok' ? est.estimatedAt : est.status === 'already' ? est.peakAt : undefined;
    const errorHours = estimatedAt !== undefined ? hoursBetween(estimatedAt, nextIgnition.at) : undefined;

    results.push({ burnoutAt: burnout.at, actualIgnitionAt: nextIgnition.at, estimatedAt, errorHours });
  }

  return results;
}
