import { describe, it, expect } from 'vitest';
import { mergeWithQueue, readEventsCache, writeEventsCache, type Store } from './eventsCache';
import type { QueueItem } from './queue';
import type { PetchkaEvent } from './api';

function fakeStore(initial: Record<string, string> = {}): Store {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (k) => (map.has(k) ? (map.get(k) as string) : null),
    setItem: (k, v) => void map.set(k, v),
  };
}

const ev = (id: string, overrides: Partial<PetchkaEvent> = {}): PetchkaEvent => ({
  id,
  at: '2026-12-17 13:00',
  atAccuracy: '正確',
  kind: '点火',
  ...overrides,
});

describe('覚えている一覧の読み書き', () => {
  it('何も無ければ空', () => {
    expect(readEventsCache(fakeStore())).toEqual([]);
  });
  it('書いたものがそのまま読める', () => {
    const store = fakeStore();
    writeEventsCache(store, [ev('a')]);
    expect(readEventsCache(store)).toEqual([ev('a')]);
  });
  it('壊れていても落ちない', () => {
    expect(readEventsCache(fakeStore({ 'petchka.eventsCache.v1': '{壊れ' }))).toEqual([]);
  });
});

describe('キューを重ねる', () => {
  it('追加はそのまま足される', () => {
    const merged = mergeWithQueue([ev('a')], [{ key: 'append:b', kind: 'append', event: ev('b'), queuedAt: '' }]);
    expect(merged.map((e) => e.id).sort()).toEqual(['a', 'b']);
  });

  it('更新は上書きする', () => {
    const merged = mergeWithQueue(
      [ev('a', { wallC: 40 })],
      [{ key: 'update:a', kind: 'update', event: ev('a', { wallC: 45 }), queuedAt: '' }],
    );
    expect(merged.find((e) => e.id === 'a')?.wallC).toBe(45);
  });

  it('削除は削除済みにする', () => {
    const merged = mergeWithQueue([ev('a')], [{ key: 'delete:a', kind: 'delete', id: 'a', queuedAt: '' }]);
    expect(merged.find((e) => e.id === 'a')?.deleted).toBe(true);
  });

  it('キューが無ければそのまま', () => {
    expect(mergeWithQueue([ev('a')], [] as QueueItem[])).toEqual([ev('a')]);
  });
});
