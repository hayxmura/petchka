import { describe, it, expect } from 'vitest';
import { applyCalibration, fitCalibration } from './calibrationModel';
import type { CalibrationRow } from './api';

const pt = (loggerValue: number, irValue: number): CalibrationRow => ({
  at: '2026-12-18 08:00',
  loggerValue,
  irValue,
});

describe('点が足りないとき', () => {
  it('0〜2点は点不足（undefined）', () => {
    expect(fitCalibration([])).toBeUndefined();
    expect(fitCalibration([pt(40, 42)])).toBeUndefined();
    expect(fitCalibration([pt(40, 42), pt(50, 52)])).toBeUndefined();
  });

  it('ロガーの値が全部同じだと傾きが決まらない', () => {
    expect(fitCalibration([pt(40, 41), pt(40, 43), pt(40, 45)])).toBeUndefined();
  });
});

describe('最小二乗法でa, bを求める', () => {
  it('ぴったり一直線なら、その式が出る（壁 = ロガー + 2）', () => {
    const fit = fitCalibration([pt(30, 32), pt(40, 42), pt(50, 52), pt(60, 62)]);
    expect(fit?.a).toBeCloseTo(2, 6);
    expect(fit?.b).toBeCloseTo(1, 6);
  });

  it('ばらつきがあっても、それらしい式になる', () => {
    // 本当は 壁 = 0.9×ロガー + 5 くらいの関係に、少しだけばらつきを混ぜる
    const fit = fitCalibration([pt(30, 32), pt(40, 40.5), pt(50, 50), pt(60, 59.5), pt(70, 68)]);
    expect(fit).toBeDefined();
    expect(fit?.b).toBeGreaterThan(0.8);
    expect(fit?.b).toBeLessThan(1.0);
  });

  it('3点ちょうどでも計算する', () => {
    expect(fitCalibration([pt(30, 31), pt(40, 41), pt(50, 51)])).toEqual({ a: 1, b: 1 });
  });
});

describe('補正のあてはめ', () => {
  it('式があれば、a + b×値 になる', () => {
    expect(applyCalibration({ a: 2, b: 1 }, 40)).toBe(42);
    expect(applyCalibration({ a: 5, b: 0.9 }, 50)).toBeCloseTo(50, 1);
  });

  it('式が無ければ（点不足）、そのままの値', () => {
    expect(applyCalibration(undefined, 40)).toBe(40);
  });
});
