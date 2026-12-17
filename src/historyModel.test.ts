import { describe, it, expect } from 'vitest';
import {
  accuracyBadge,
  burnRunningTotal,
  dayLabel,
  groupByDay,
  isOverPeak,
  openBurnId,
} from './historyModel';
import type { PetchkaEvent } from './api';

const ev = (overrides: Partial<PetchkaEvent> & Pick<PetchkaEvent, 'id' | 'at' | 'kind'>): PetchkaEvent => ({
  atAccuracy: '正確',
  ...overrides,
});

describe('日付のラベル', () => {
  it('M/D（曜）の形', () => {
    expect(dayLabel('2026-12-17')).toBe('12/17（木）');
    expect(dayLabel('2026-12-20')).toBe('12/20（日）');
  });
});

describe('日ごとの集計', () => {
  it('日付でグループ化し、新しい日が先に来る', () => {
    const groups = groupByDay([
      ev({ id: 'a', at: '2026-12-15 19:20', kind: '点火', woodKg: 5 }),
      ev({ id: 'b', at: '2026-12-16 07:00', kind: '点火', woodKg: 6 }),
    ]);
    expect(groups.map((g) => g.date)).toEqual(['2026-12-16', '2026-12-15']);
  });

  it('日の中は新しい時刻が先', () => {
    const groups = groupByDay([
      ev({ id: 'a', at: '2026-12-16 07:00', kind: '点火', woodKg: 6 }),
      ev({ id: 'b', at: '2026-12-16 20:00', kind: '点火', woodKg: 6 }),
      ev({ id: 'c', at: '2026-12-16 14:00', kind: '燃え尽き' }),
    ]);
    expect(groups[0]?.items.map((e) => e.id)).toEqual(['b', 'c', 'a']);
  });

  it('合計kgは点火・追加だけを足す', () => {
    const groups = groupByDay([
      ev({ id: 'a', at: '2026-12-16 07:00', kind: '点火', woodKg: 6 }),
      ev({ id: 'b', at: '2026-12-16 14:00', kind: '燃え尽き', wallC: 50 }),
      ev({ id: 'c', at: '2026-12-16 21:00', kind: '追加', woodKg: 6 }),
    ]);
    expect(groups[0]?.totalKg).toBe(12);
  });

  it('点火の回数を数える', () => {
    const groups = groupByDay([
      ev({ id: 'a', at: '2026-12-16 07:00', kind: '点火', woodKg: 6 }),
      ev({ id: 'b', at: '2026-12-16 14:00', kind: '燃え尽き' }),
      ev({ id: 'c', at: '2026-12-16 20:00', kind: '点火', woodKg: 6 }),
    ]);
    expect(groups[0]?.ignitions).toBe(2);
  });

  it('薪の確度が正確以外を含むと、合計が約になる', () => {
    const exact = groupByDay([ev({ id: 'a', at: '2026-12-16 07:00', kind: '点火', woodKg: 6, woodAccuracy: '正確' })]);
    expect(exact[0]?.totalApprox).toBe(false);

    const approx = groupByDay([ev({ id: 'a', at: '2026-12-16 07:00', kind: '点火', woodKg: 6, woodAccuracy: '約' })]);
    expect(approx[0]?.totalApprox).toBe(true);
  });

  it('削除された行は数えない', () => {
    const groups = groupByDay([
      ev({ id: 'a', at: '2026-12-16 07:00', kind: '点火', woodKg: 6 }),
      ev({ id: 'b', at: '2026-12-16 08:00', kind: '点火', woodKg: 99, deleted: true }),
    ]);
    expect(groups[0]?.totalKg).toBe(6);
    expect(groups[0]?.ignitions).toBe(1);
  });
});

describe('焚きの途中合計', () => {
  it('同じ焚きの、その時刻までのkgを足す', () => {
    const events = [
      ev({ id: 'a', at: '2026-12-15 19:20', kind: '点火', woodKg: 5, burnId: 'burn-1' }),
      ev({ id: 'b', at: '2026-12-15 21:10', kind: '追加', woodKg: 6, burnId: 'burn-1' }),
    ];
    expect(burnRunningTotal(events, events[1] as PetchkaEvent)).toBe(11);
  });

  it('焚きIDが無ければ未定義', () => {
    const events = [ev({ id: 'a', at: '2026-12-15 19:20', kind: '追加', woodKg: 5 })];
    expect(burnRunningTotal(events, events[0] as PetchkaEvent)).toBeUndefined();
  });
});

describe('確度バッジ', () => {
  it('未確認が最優先', () => {
    expect(accuracyBadge(ev({ id: 'a', at: '2026-12-16 07:00', kind: '点火', atAccuracy: '未確認', woodAccuracy: '約' }))).toBe('未確認');
  });
  it('約', () => {
    expect(accuracyBadge(ev({ id: 'a', at: '2026-12-16 07:00', kind: '点火', atAccuracy: '正確', woodAccuracy: '約' }))).toBe('約');
  });
  it('全部正確なら出さない', () => {
    expect(accuracyBadge(ev({ id: 'a', at: '2026-12-16 07:00', kind: '点火', atAccuracy: '正確', woodAccuracy: '正確' }))).toBeUndefined();
  });
});

describe('壁のピーク超え', () => {
  it('settingsの値を超えたらtrue', () => {
    expect(isOverPeak(ev({ id: 'a', at: '2026-12-16 07:00', kind: '燃え尽き', wallC: 64 }), 60)).toBe(true);
  });
  it('超えていなければfalse', () => {
    expect(isOverPeak(ev({ id: 'a', at: '2026-12-16 07:00', kind: '燃え尽き', wallC: 55 }), 60)).toBe(false);
  });
  it('設定が未取得なら判定しない', () => {
    expect(isOverPeak(ev({ id: 'a', at: '2026-12-16 07:00', kind: '燃え尽き', wallC: 64 }), undefined)).toBe(false);
  });
});

describe('開いている焚き', () => {
  it('点火のあと燃え尽きが無ければ開いている', () => {
    const events = [ev({ id: 'a', at: '2026-12-16 07:00', kind: '点火', burnId: 'burn-1' })];
    expect(openBurnId(events)).toBe('burn-1');
  });
  it('燃え尽きが来たら閉じる', () => {
    const events = [
      ev({ id: 'a', at: '2026-12-16 07:00', kind: '点火', burnId: 'burn-1' }),
      ev({ id: 'b', at: '2026-12-16 14:00', kind: '燃え尽き', burnId: 'burn-1' }),
    ];
    expect(openBurnId(events)).toBeUndefined();
  });
  it('何も無ければ未定義', () => {
    expect(openBurnId([])).toBeUndefined();
  });
});
