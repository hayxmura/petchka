import { describe, it, expect } from 'vitest';
import { buildGraphSeries, rangeStartAt, summarizeRange, timeValue } from './graphModel';
import type { LoggerRow, PetchkaEvent } from './api';

const ev = (overrides: Partial<PetchkaEvent> & Pick<PetchkaEvent, 'id' | 'at' | 'kind'>): PetchkaEvent => ({
  atAccuracy: '正確',
  ...overrides,
});

const log = (at: string, device: LoggerRow['device'], tempC: number): LoggerRow => ({ at, device, tempC });

describe('時刻の範囲', () => {
  it('endからdays日前を計算する', () => {
    expect(rangeStartAt('2026-12-18 07:00', 1)).toBe('2026-12-17 07:00');
    expect(rangeStartAt('2026-12-18 07:00', 7)).toBe('2026-12-11 07:00');
  });

  it('日をまたいでも正しい', () => {
    expect(rangeStartAt('2026-01-01 00:30', 1)).toBe('2025-12-31 00:30');
  });

  it('timeValueは時系列順になる', () => {
    expect(timeValue('2026-12-17 07:00')).toBeLessThan(timeValue('2026-12-17 07:15'));
    expect(timeValue('2026-12-17 23:45')).toBeLessThan(timeValue('2026-12-18 00:00'));
  });
});

describe('グラフの系列', () => {
  const events: PetchkaEvent[] = [
    ev({ id: 'a', at: '2026-12-17 07:00', kind: '点火', wallC: 42 }),
    ev({ id: 'b', at: '2026-12-17 14:00', kind: '燃え尽き', wallC: 51 }),
    ev({ id: 'c', at: '2026-12-16 07:00', kind: '点火', wallC: 40 }), // 範囲外
    ev({ id: 'd', at: '2026-12-17 10:00', kind: '壁測定', wallC: 48 }),
    ev({ id: 'e', at: '2026-12-17 11:00', kind: 'メモ', deleted: true, wallC: 99 }),
  ];
  const logger: LoggerRow[] = [
    log('2026-12-17 06:00', '①', 17.0),
    log('2026-12-17 12:00', '①', 16.0),
    log('2026-12-17 12:00', '④', -2.0),
    log('2026-12-16 23:00', '①', 99), // 範囲外
    log('2026-12-17 09:00', '②', 20.0), // ①④以外は拾わない
  ];
  const start = '2026-12-17 00:00';
  const end = '2026-12-17 23:59';

  it('壁の点は範囲内の出来事から、時刻順に拾う', () => {
    const s = buildGraphSeries(events, logger, start, end);
    expect(s.wallPoints.map((p) => p.at)).toEqual(['2026-12-17 07:00', '2026-12-17 10:00', '2026-12-17 14:00']);
  });

  it('削除済みは拾わない', () => {
    const s = buildGraphSeries(events, logger, start, end);
    expect(s.wallPoints.some((p) => p.value === 99)).toBe(false);
  });

  it('①と④（外気）だけを系列にする', () => {
    const s = buildGraphSeries(events, logger, start, end);
    expect(s.device1).toEqual([
      { at: '2026-12-17 06:00', value: 17.0 },
      { at: '2026-12-17 12:00', value: 16.0 },
    ]);
    expect(s.outside).toEqual([{ at: '2026-12-17 12:00', value: -2.0 }]);
  });

  it('壁ロガーは、補正式が無ければ生の値のまま', () => {
    const withWall = [...logger, log('2026-12-17 08:00', '壁', 44)];
    const s = buildGraphSeries(events, withWall, start, end);
    expect(s.wallLogger).toEqual([{ at: '2026-12-17 08:00', value: 44 }]);
  });

  it('壁ロガーに補正式を当てはめる', () => {
    const withWall = [...logger, log('2026-12-17 08:00', '壁', 44)];
    const s = buildGraphSeries(events, withWall, start, end, { a: 2, b: 1 });
    expect(s.wallLogger).toEqual([{ at: '2026-12-17 08:00', value: 46 }]);
  });

  it('点火・燃え尽きの印を拾う', () => {
    const s = buildGraphSeries(events, logger, start, end);
    expect(s.ignitions).toEqual([{ at: '2026-12-17 07:00', wallC: 42 }]);
    expect(s.burnouts).toEqual([{ at: '2026-12-17 14:00', wallC: 51 }]);
  });

  it('範囲外は拾わない', () => {
    const s = buildGraphSeries(events, logger, start, end);
    expect(s.wallPoints.some((p) => p.at.startsWith('2026-12-16'))).toBe(false);
    expect(s.device1.some((p) => p.at.startsWith('2026-12-16'))).toBe(false);
  });
});

describe('期間のサマリー', () => {
  const events: PetchkaEvent[] = [
    ev({ id: 'a', at: '2026-12-17 07:00', kind: '点火', woodKg: 6, woodAccuracy: '正確' }),
    ev({ id: 'b', at: '2026-12-17 14:00', kind: '燃え尽き', wallC: 51 }),
    ev({ id: 'c', at: '2026-12-17 20:00', kind: '点火', woodKg: 6, woodAccuracy: '約' }),
    ev({ id: 'd', at: '2026-12-16 07:00', kind: '点火', woodKg: 99 }), // 範囲外
  ];
  const logger: LoggerRow[] = [
    log('2026-12-17 05:00', '①', 15.5),
    log('2026-12-17 06:00', '①', 14.2),
    log('2026-12-16 23:00', '①', -5), // 範囲外
  ];
  const start = '2026-12-17 00:00';
  const end = '2026-12-17 23:59';

  it('合計kgと点火回数', () => {
    const s = summarizeRange(events, logger, start, end);
    expect(s.totalKg).toBe(12);
    expect(s.ignitions).toBe(2);
  });

  it('確度が正確以外を含むと約になる', () => {
    expect(summarizeRange(events, logger, start, end).totalApprox).toBe(true);
  });

  it('①の最低（範囲内だけ）', () => {
    expect(summarizeRange(events, logger, start, end).device1Min).toBe(14.2);
  });

  it('①のデータが無ければ未定義', () => {
    expect(summarizeRange(events, [], start, end).device1Min).toBeUndefined();
  });
});
