import { el } from '../dom';
import { isConfigured, readConn } from '../settings';
import { readCachedSettings, refreshSettings } from '../remoteSettings';
import { readEventsCache, mergeWithQueue } from '../eventsCache';
import { indexedDbOutbox } from '../db';
import { flushQueue, type Outbox } from '../queue';
import { newId, send } from '../api';
import type { PetchkaEvent } from '../api';
import { renderEventEditor, type EventEditorHandle } from './eventEditor';

export const title = '記録';

function freshEvent(): PetchkaEvent {
  const now = new Date();
  const pad2 = (n: number) => String(n).padStart(2, '0');
  return {
    id: newId(),
    at: `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())} ${pad2(now.getHours())}:${pad2(now.getMinutes())}`,
    atAccuracy: '正確',
    kind: '点火',
  };
}

export function render(): HTMLElement {
  const conn = readConn(window.localStorage);
  if (!isConfigured(conn)) {
    return el('div', { class: 'body' }, [
      el('div', { class: 'todo' }, [
        el('div', { text: 'まだ接続設定がありません。' }),
        el('div', { text: '「その他」→「接続設定」から、Apps ScriptのURL・共有トークン・スプレッドシートIDを入れてください。' }),
      ]),
    ]);
  }

  const outbox: Outbox = indexedDbOutbox();
  const container = el('div');

  function mountNewEditor(): EventEditorHandle {
    const handle = renderEventEditor({
      mode: 'new',
      initial: freshEvent(),
      conn,
      settings: readCachedSettings(window.localStorage),
      allEvents: readEventsCache(window.localStorage),
      outbox,
      onSaved: () => {
        // 保存できた知らせを少し見せてから、次の入力のために入れ替える。
        setTimeout(() => {
          while (container.firstChild) container.firstChild.remove();
          container.append(mountNewEditor().element);
        }, 1200);
      },
    });
    return handle;
  }

  const handle = mountNewEditor();
  container.append(handle.element);

  // 裏で取り直した分は、今動いている編集画面を壊さずに反映する（保存処理と競合しないように）。
  void outbox.all().then((items) => {
    handle.setContext(readCachedSettings(window.localStorage), mergeWithQueue(readEventsCache(window.localStorage), items));
  });
  void refreshSettings(window.localStorage, conn).then((s) => {
    handle.setContext(s, readEventsCache(window.localStorage));
  });
  // 送信待ちが残っていれば、画面を開いたときにも再送を試みる。
  void flushQueue(outbox, conn, (req) => send(req));

  return container;
}
