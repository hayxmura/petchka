import { describe, it, expect, vi } from 'vitest';
import { enqueueAppend, enqueueDelete, enqueueUpdate, flushQueue, type Outbox, type QueueItem } from './queue';
import type { ApiResult, PetchkaEvent } from './api';

function fakeOutbox(): Outbox & { size(): number } {
  const map = new Map<string, QueueItem>();
  return {
    async all() {
      return [...map.values()];
    },
    async put(item) {
      map.set(item.key, item);
    },
    async remove(key) {
      map.delete(key);
    },
    size: () => map.size,
  };
}

const conn = { url: 'https://script.google.com/macros/s/AAA/exec', token: 'tok', sheetId: 'SHEET' };

let tick = 0;
function now(): string {
  tick += 1;
  return `2026-12-17 00:00:${String(tick).padStart(2, '0')}`;
}

const ev = (id: string, overrides: Partial<PetchkaEvent> = {}): PetchkaEvent => ({
  id,
  at: '2026-12-17 13:00',
  atAccuracy: '正確',
  kind: '点火',
  ...overrides,
});

describe('キューに積む', () => {
  it('追加はそのまま積まれる', async () => {
    const outbox = fakeOutbox();
    await enqueueAppend(outbox, ev('a'), now);
    const items = await outbox.all();
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ kind: 'append', event: { id: 'a' } });
  });

  it('未送信の追加を書き換えると、追加の中身ごと直る（updateは積まない）', async () => {
    const outbox = fakeOutbox();
    await enqueueAppend(outbox, ev('a', { wallC: 42 }), now);
    await enqueueUpdate(outbox, ev('a', { wallC: 45 }), now);
    const items = await outbox.all();
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ kind: 'append', event: { wallC: 45 } });
  });

  it('送信済みの出来事を書き換えると、updateが積まれる', async () => {
    const outbox = fakeOutbox();
    await enqueueUpdate(outbox, ev('a', { wallC: 45 }), now);
    const items = await outbox.all();
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ kind: 'update', event: { wallC: 45 } });
  });

  it('未送信の追加を削除すると、キューから消えるだけ（deleteは積まない）', async () => {
    const outbox = fakeOutbox();
    await enqueueAppend(outbox, ev('a'), now);
    await enqueueDelete(outbox, 'a', now);
    expect(await outbox.all()).toHaveLength(0);
  });

  it('未送信のupdateを削除すると、updateは消えてdeleteが積まれる', async () => {
    const outbox = fakeOutbox();
    await enqueueUpdate(outbox, ev('a'), now);
    await enqueueDelete(outbox, 'a', now);
    const items = await outbox.all();
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ kind: 'delete', id: 'a' });
  });

  it('送信済みの出来事を削除すると、deleteが積まれる', async () => {
    const outbox = fakeOutbox();
    await enqueueDelete(outbox, 'a', now);
    const items = await outbox.all();
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ kind: 'delete', id: 'a' });
  });
});

describe('flushQueue', () => {
  it('全部送れたら、キューは空になる', async () => {
    const outbox = fakeOutbox();
    await enqueueAppend(outbox, ev('a'), now);
    await enqueueAppend(outbox, ev('b'), now);
    const send = vi.fn(async (): Promise<ApiResult> => ({ ok: true }));

    const result = await flushQueue(outbox, conn, send);

    expect(result).toEqual({ sent: 2, remaining: 0 });
    expect(await outbox.all()).toHaveLength(0);
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('古い順に送る', async () => {
    const outbox = fakeOutbox();
    await enqueueAppend(outbox, ev('first'), now);
    await enqueueAppend(outbox, ev('second'), now);
    const seen: string[] = [];
    const send = vi.fn(async (req): Promise<ApiResult> => {
      seen.push(JSON.parse(req.body).rows[0][0]);
      return { ok: true };
    });

    await flushQueue(outbox, conn, send);

    expect(seen).toEqual(['first', 'second']);
  });

  it('失敗したら、そこで止めて残りはキューに残す', async () => {
    const outbox = fakeOutbox();
    await enqueueAppend(outbox, ev('a'), now);
    await enqueueAppend(outbox, ev('b'), now);
    const send = vi.fn(async (): Promise<ApiResult> => ({ ok: false, message: 'つながりませんでした。' }));

    const result = await flushQueue(outbox, conn, send);

    expect(result.sent).toBe(0);
    expect(result.remaining).toBe(2);
    expect(result.lastError).toBe('つながりませんでした。');
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('1件目が成功、2件目が失敗なら、1件目だけ消える', async () => {
    const outbox = fakeOutbox();
    await enqueueAppend(outbox, ev('a'), now);
    await enqueueAppend(outbox, ev('b'), now);
    let call = 0;
    const send = vi.fn(async (): Promise<ApiResult> => {
      call++;
      return call === 1 ? { ok: true } : { ok: false, message: '失敗' };
    });

    const result = await flushQueue(outbox, conn, send);

    expect(result).toEqual({ sent: 1, remaining: 1, lastError: '失敗' });
  });

  it('何も無ければ何もしない', async () => {
    const outbox = fakeOutbox();
    const send = vi.fn(async (): Promise<ApiResult> => ({ ok: true }));
    expect(await flushQueue(outbox, conn, send)).toEqual({ sent: 0, remaining: 0 });
    expect(send).not.toHaveBeenCalled();
  });

  it('更新・削除も正しい形で送る', async () => {
    const outbox = fakeOutbox();
    await enqueueUpdate(outbox, ev('a', { wallC: 50 }), now);
    await enqueueDelete(outbox, 'b', now);
    const bodies: unknown[] = [];
    const send = vi.fn(async (req): Promise<ApiResult> => {
      bodies.push(JSON.parse(req.body));
      return { ok: true };
    });

    await flushQueue(outbox, conn, send);

    expect(bodies).toEqual([
      expect.objectContaining({ action: 'update' }),
      expect.objectContaining({ action: 'delete', ids: ['b'] }),
    ]);
  });
});
