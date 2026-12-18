import { describe, it, expect } from 'vitest';
import { checkDailyTotal, checkPass, dayOutsideAvg } from './warnings';
import type { LoggerRow, PetchkaEvent } from './api';
import type { RemoteSettings } from './remoteSettings';

const ev = (overrides: Partial<PetchkaEvent> & Pick<PetchkaEvent, 'id' | 'at' | 'kind'>): PetchkaEvent => ({
  atAccuracy: '正確',
  ...overrides,
});

const log = (at: string, device: LoggerRow['device'], tempC: number): LoggerRow => ({ at, device, tempC });

const SETTINGS: RemoteSettings = {
  day_outdoor_cold_threshold_c: 5,
  day_outdoor_hot_threshold_c: 10,
  day_kg_cold_min: 16,
  day_kg_cold_max: 19,
  load_max_kg: 8,
  pass_wall_c: 50,
  pass_window_h_min: 1,
  pass_window_h_max: 3,
};

describe('その日の外気平均', () => {
  it('④の、その日の分だけ平均する', () => {
    const logger = [log('2026-12-17 06:00', '④', 2), log('2026-12-17 18:00', '④', 4), log('2026-12-16 06:00', '④', -10)];
    expect(dayOutsideAvg(logger, '2026-12-17')).toBe(3);
  });

  it('データが無ければ未定義', () => {
    expect(dayOutsideAvg([], '2026-12-17')).toBeUndefined();
  });

  it('④以外は数えない', () => {
    expect(dayOutsideAvg([log('2026-12-17 06:00', '①', 20)], '2026-12-17')).toBeUndefined();
  });
});

describe('日の合計kgの判定', () => {
  it('寒い日（5℃以下）で超えていれば警告', () => {
    expect(checkDailyTotal(20, 3, SETTINGS)).toMatchObject({ status: 'warn' });
    expect(checkDailyTotal(18, 3, SETTINGS)).toEqual({ status: 'ok' });
  });

  it('暖かい日（10℃超）で超えていれば警告', () => {
    expect(checkDailyTotal(9, 15, SETTINGS)).toMatchObject({ status: 'warn' });
    expect(checkDailyTotal(8, 15, SETTINGS)).toEqual({ status: 'ok' });
  });

  it('5〜10℃の間は目安が無い（unknown）', () => {
    expect(checkDailyTotal(100, 7, SETTINGS)).toMatchObject({ status: 'unknown' });
  });

  it('外気のデータが無ければunknown', () => {
    expect(checkDailyTotal(100, undefined, SETTINGS)).toMatchObject({ status: 'unknown' });
  });

  it('設定が無ければunknown（推測しない）', () => {
    expect(checkDailyTotal(100, 3, {})).toMatchObject({ status: 'unknown' });
  });
});

describe('燃え尽きの合格判定', () => {
  it('1〜3時間後に50℃以上ならpass', () => {
    const events = [ev({ id: 'm', at: '2026-12-17 16:00', kind: '壁測定', wallC: 52 })];
    expect(checkPass('2026-12-17 14:00', events, [], SETTINGS)).toBe('pass');
  });

  it('50℃未満ならfail', () => {
    const events = [ev({ id: 'm', at: '2026-12-17 16:00', kind: '壁測定', wallC: 48 })];
    expect(checkPass('2026-12-17 14:00', events, [], SETTINGS)).toBe('fail');
  });

  it('壁ロガーの値も見る', () => {
    const wallLogger = [{ at: '2026-12-17 16:00', value: 55 }];
    expect(checkPass('2026-12-17 14:00', [], wallLogger, SETTINGS)).toBe('pass');
  });

  it('窓の外の値は見ない', () => {
    const events = [ev({ id: 'm', at: '2026-12-17 14:30', kind: '壁測定', wallC: 90 })]; // 1時間より前
    expect(checkPass('2026-12-17 14:00', events, [], SETTINGS)).toBe('unknown');
  });

  it('窓の中にデータが無ければunknown', () => {
    expect(checkPass('2026-12-17 14:00', [], [], SETTINGS)).toBe('unknown');
  });

  it('設定が無ければunknown', () => {
    const events = [ev({ id: 'm', at: '2026-12-17 16:00', kind: '壁測定', wallC: 90 })];
    expect(checkPass('2026-12-17 14:00', events, [], {})).toBe('unknown');
  });
});
