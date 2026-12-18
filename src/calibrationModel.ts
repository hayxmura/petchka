// 壁ロガーの補正（SPEC §7）。ロガーの値と放射温度計の値の点から、
// 壁≒a＋b×ロガー値 のa, bを最小二乗法で求める。純粋な関数だけ。

import type { CalibrationRow } from './api';

export type CalibrationFit = { a: number; b: number };

/** これより点が少ないうちは「点不足」とする（私の判断。2点だと必ずぴったり通ってしまい、当てはまりの良し悪しが分からないため）。 */
export const MIN_CALIBRATION_POINTS = 3;

/**
 * 最小二乗法でa, bを求める。点が足りない、またはロガーの値が全部同じで
 * 傾きが決まらないときはundefined（点不足として扱う）。
 */
export function fitCalibration(points: CalibrationRow[]): CalibrationFit | undefined {
  if (points.length < MIN_CALIBRATION_POINTS) return undefined;

  const n = points.length;
  const meanX = points.reduce((s, p) => s + p.loggerValue, 0) / n;
  const meanY = points.reduce((s, p) => s + p.irValue, 0) / n;

  let num = 0;
  let den = 0;
  for (const p of points) {
    const dx = p.loggerValue - meanX;
    num += dx * (p.irValue - meanY);
    den += dx * dx;
  }
  if (den === 0) return undefined;

  const b = num / den;
  const a = meanY - b * meanX;
  return { a, b };
}

/** 補正式を1つの値にあてはめる。式が無ければ（点不足なら）そのままの値を返す。 */
export function applyCalibration(fit: CalibrationFit | undefined, loggerValue: number): number {
  if (!fit) return loggerValue;
  return fit.a + fit.b * loggerValue;
}
