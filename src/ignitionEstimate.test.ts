import { describe, it, expect } from 'vitest';
import { estimateNextIgnition, pastEstimateAccuracy } from './ignitionEstimate';
import type { PetchkaEvent } from './api';

const ev = (overrides: Partial<PetchkaEvent> & Pick<PetchkaEvent, 'id' | 'at' | 'kind'>): PetchkaEvent => ({
  atAccuracy: '正確',
  ...overrides,
});

const K = 0.0737;
const IGNITION = 42;

describe('settingsが未取得のとき', () => {
  it('合図の値が無ければ no-data', () => {
    const r = estimateNextIgnition([], [], [], K, undefined);
    expect(r.status).toBe('no-data');
  });
});

describe('データが足りないとき', () => {
  it('燃え尽きが無ければ no-data', () => {
    const r = estimateNextIgnition([], [], [], K, IGNITION);
    expect(r).toEqual({ status: 'no-data', reason: 'まだ燃え尽きの記録がありません。' });
  });

  it('燃え尽き後の壁の値が無ければ no-data', () => {
    const events = [ev({ id: 'b', at: '2026-12-17 14:00', kind: '燃え尽き' })];
    const r = estimateNextIgnition(events, [], [], K, IGNITION);
    expect(r.status).toBe('no-data');
  });

  it('①のデータが無ければ no-data（壁の値はあっても）', () => {
    const events = [ev({ id: 'b', at: '2026-12-17 14:00', kind: '燃え尽き', wallC: 60 })];
    const r = estimateNextIgnition(events, [], [], K, IGNITION);
    expect(r).toEqual({ status: 'no-data', reason: '①のデータが無いため、目安を出せません。' });
  });
});

describe('ピークが既に合図以下のとき', () => {
  it('already を返す', () => {
    const events = [ev({ id: 'b', at: '2026-12-17 14:00', kind: '燃え尽き', wallC: 40 })];
    const device1 = [{ at: '2026-12-17 14:00', value: 18 }];
    const r = estimateNextIgnition(events, [], device1, K, IGNITION);
    expect(r).toEqual({ status: 'already', burnoutAt: '2026-12-17 14:00', peakAt: '2026-12-17 14:00', peakWallC: 40, referenceC: 18 });
  });
});

describe('目安の計算', () => {
  it('燃え尽き後にもっと高いピークがあれば、それを使う', () => {
    const events = [
      ev({ id: 'b', at: '2026-12-17 14:00', kind: '燃え尽き', wallC: 58 }),
      ev({ id: 'm', at: '2026-12-17 15:00', kind: '壁測定', wallC: 61 }), // ピーク
      ev({ id: 'm2', at: '2026-12-17 17:00', kind: '壁測定', wallC: 50 }), // 2.5h超：対象外
    ];
    const device1 = [{ at: '2026-12-17 15:00', value: 18 }];
    const r = estimateNextIgnition(events, [], device1, K, IGNITION);
    expect(r.status).toBe('ok');
    if (r.status === 'ok') {
      expect(r.peakAt).toBe('2026-12-17 15:00');
      expect(r.peakWallC).toBe(61);
      expect(r.referenceC).toBe(18);
      // 壁61→42、①=18、k=0.0737 のとき、何時間後かを手計算で確かめる
      const expectedHours = -Math.log((IGNITION - 18) / (61 - 18)) / K;
      // estimatedAtは分までの文字列なので、秒未満の誤差（最大30秒）は出る。
      const diffMs = new Date(`${r.estimatedAt.replace(' ', 'T')}:00Z`).getTime() - new Date('2026-12-17T15:00:00Z').getTime();
      expect(diffMs / 3600000).toBeCloseTo(expectedHours, 1);
    }
  });

  it('①は、ピーク時刻にいちばん近いものを選ぶ', () => {
    const events = [ev({ id: 'b', at: '2026-12-17 14:00', kind: '燃え尽き', wallC: 60 })];
    const device1 = [
      { at: '2026-12-17 06:00', value: 10 },
      { at: '2026-12-17 13:45', value: 19 }, // いちばん近い
      { at: '2026-12-18 06:00', value: 5 },
    ];
    const r = estimateNextIgnition(events, [], device1, K, IGNITION);
    expect(r.status).toBe('ok');
    if (r.status === 'ok') expect(r.referenceC).toBe(19);
  });

  it('壁ロガーのほうがイベントより高ければ、そちらをピークにする', () => {
    const events = [ev({ id: 'b', at: '2026-12-17 14:00', kind: '燃え尽き', wallC: 58 })];
    const wallLogger = [{ at: '2026-12-17 15:30', value: 63 }];
    const device1 = [{ at: '2026-12-17 15:30', value: 18 }];
    const r = estimateNextIgnition(events, wallLogger, device1, K, IGNITION);
    expect(r.status).toBe('ok');
    if (r.status === 'ok') expect(r.peakWallC).toBe(63);
  });
});

describe('過去の当たり具合', () => {
  it('次の点火が無い（最後の燃え尽き）はスキップする', () => {
    const events = [ev({ id: 'b', at: '2026-12-17 14:00', kind: '燃え尽き', wallC: 60 })];
    expect(pastEstimateAccuracy(events, [], [{ at: '2026-12-17 14:00', value: 18 }], K, IGNITION)).toEqual([]);
  });

  it('実際の点火時刻との差（時間）を返す', () => {
    const events = [
      ev({ id: 'b', at: '2026-12-17 14:00', kind: '燃え尽き', wallC: 60 }),
      ev({ id: 'i', at: '2026-12-18 02:00', kind: '点火', wallC: 42 }),
    ];
    const device1 = [{ at: '2026-12-17 14:00', value: 18 }];
    const [result] = pastEstimateAccuracy(events, [], device1, K, IGNITION);
    expect(result?.burnoutAt).toBe('2026-12-17 14:00');
    expect(result?.actualIgnitionAt).toBe('2026-12-18 02:00');
    expect(result?.errorHours).toBeDefined();
  });

  it('合図の設定が無ければ空', () => {
    expect(pastEstimateAccuracy([], [], [], K, undefined)).toEqual([]);
  });
});
