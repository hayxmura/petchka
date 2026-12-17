// 直近に取れた events の一覧を端末に覚えておく（圏外でも履歴・焚きIDの判定に使えるように）。
// 送信待ちキューの中身も重ねて、まだ窓口に届いていない変更も画面にすぐ反映する。

import type { PetchkaEvent } from './api';
import type { QueueItem } from './queue';

const CACHE_KEY = 'petchka.eventsCache.v1';

export interface Store {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export function readEventsCache(store: Store): PetchkaEvent[] {
  const raw = store.getItem(CACHE_KEY);
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as PetchkaEvent[]) : [];
  } catch {
    return [];
  }
}

export function writeEventsCache(store: Store, events: PetchkaEvent[]): void {
  store.setItem(CACHE_KEY, JSON.stringify(events));
}

/** キューにある未送信の変更を、覚えている一覧に重ねる（楽観的な表示）。 */
export function mergeWithQueue(cached: PetchkaEvent[], queue: QueueItem[]): PetchkaEvent[] {
  const byId = new Map(cached.map((ev) => [ev.id, ev]));
  for (const item of queue) {
    if (item.kind === 'append' || item.kind === 'update') {
      byId.set(item.event.id, item.event);
    } else {
      const existing = byId.get(item.id);
      if (existing) byId.set(item.id, { ...existing, deleted: true });
    }
  }
  return [...byId.values()];
}
