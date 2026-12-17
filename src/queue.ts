// 圏外保存の送信待ちキュー。つながったら順に送って、idで重複しないようにする。
// IndexedDBそのものはテストしにくいので、薄い Outbox インターフェースの向こうに置く（src/db.ts）。
// ここに置くのは、キューの組み立てとflush（順番に送る）のロジックだけ。純粋にテストできる。

import type { ApiResult, PetchkaEvent, PostRequest } from './api';
import { buildAppendRequest, buildDeleteRequest, buildUpdateRequest } from './api';
import type { Conn } from './settings';

export type QueueItem =
  | { key: string; kind: 'append'; event: PetchkaEvent; queuedAt: string }
  | { key: string; kind: 'update'; event: PetchkaEvent; queuedAt: string }
  | { key: string; kind: 'delete'; id: string; queuedAt: string };

/** IndexedDBでもテスト用の偽物でも、この形であればよい。 */
export interface Outbox {
  all(): Promise<QueueItem[]>;
  put(item: QueueItem): Promise<void>;
  remove(key: string): Promise<void>;
}

function appendKey(id: string): string {
  return `append:${id}`;
}
function updateKey(id: string): string {
  return `update:${id}`;
}
function deleteKey(id: string): string {
  return `delete:${id}`;
}

/** 新しく作った出来事をキューに積む。 */
export async function enqueueAppend(outbox: Outbox, event: PetchkaEvent, now: () => string): Promise<void> {
  await outbox.put({ key: appendKey(event.id), kind: 'append', event, queuedAt: now() });
}

/**
 * 既存の出来事の書き換えをキューに積む。
 * まだ送っていない追加（append）がキューに残っているなら、送る前にその中身を直接書き換える
 * （窓口にはまだ無い行なので、updateではなくappendの中身を直す）。
 */
export async function enqueueUpdate(outbox: Outbox, event: PetchkaEvent, now: () => string): Promise<void> {
  const pendingAppend = appendKey(event.id);
  const items = await outbox.all();
  const stillPendingAppend = items.some((i) => i.key === pendingAppend);
  if (stillPendingAppend) {
    await outbox.put({ key: pendingAppend, kind: 'append', event, queuedAt: now() });
    return;
  }
  await outbox.put({ key: updateKey(event.id), kind: 'update', event, queuedAt: now() });
}

/**
 * 削除をキューに積む。
 * まだ送っていない追加があるなら、そもそも窓口に届いていないのでキューから消すだけでよい。
 */
export async function enqueueDelete(outbox: Outbox, id: string, now: () => string): Promise<void> {
  const pendingAppend = appendKey(id);
  const items = await outbox.all();
  if (items.some((i) => i.key === pendingAppend)) {
    await outbox.remove(pendingAppend);
    return;
  }
  const pendingUpdate = updateKey(id);
  if (items.some((i) => i.key === pendingUpdate)) {
    await outbox.remove(pendingUpdate);
  }
  await outbox.put({ key: deleteKey(id), kind: 'delete', id, queuedAt: now() });
}

export type FlushResult = {
  sent: number;
  remaining: number;
  lastError?: string;
};

/**
 * キューを古い順に送る。送れたものはキューから消す。
 * 送れなかったら、そこで止める（圏外や設定ミスの間、同じ失敗を繰り返さないため）。
 */
export async function flushQueue(
  outbox: Outbox,
  conn: Conn,
  send: (req: PostRequest) => Promise<ApiResult>,
): Promise<FlushResult> {
  const items = [...(await outbox.all())].sort((a, b) => a.queuedAt.localeCompare(b.queuedAt));
  let sent = 0;
  let lastError: string | undefined;

  for (const item of items) {
    const req =
      item.kind === 'append'
        ? buildAppendRequest(conn, [item.event])
        : item.kind === 'update'
          ? buildUpdateRequest(conn, [item.event])
          : buildDeleteRequest(conn, [item.id]);

    const result = await send(req);
    if (!result.ok) {
      lastError = result.message;
      break;
    }
    await outbox.remove(item.key);
    sent++;
  }

  const remaining = (await outbox.all()).length;
  return { sent, remaining, lastError };
}
