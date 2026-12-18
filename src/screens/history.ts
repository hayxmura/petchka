import { el, clear } from '../dom';
import { isConfigured, readConn } from '../settings';
import { readCachedSettings, refreshSettings, peakWarnC } from '../remoteSettings';
import { readEventsCache, writeEventsCache, mergeWithQueue } from '../eventsCache';
import { indexedDbOutbox } from '../db';
import { flushQueue, type Outbox } from '../queue';
import { buildListRequest, rowToCalibrationRow, rowToEvent, rowToLoggerRow, send } from '../api';
import type { CalibrationRow, LoggerRow, PetchkaEvent } from '../api';
import { applyCalibration, fitCalibration } from '../calibrationModel';
import { accuracyBadge, burnRunningTotal, groupByDay, isOverPeak, type DayGroup } from '../historyModel';
import { checkDailyTotal, checkPass, dayOutsideAvg } from '../warnings';
import { renderEventEditor } from './eventEditor';

export const title = '履歴';

const KIND_STYLE: Record<string, string> = {
  点火: 'background:var(--accent-dim);color:var(--accent)',
  追加: 'background:var(--accent-dim);color:var(--accent)',
};

function kindChip(kind: string): HTMLElement {
  return el('span', {
    text: kind,
    style: `font-size:13px;font-weight:700;padding:2px 8px;border-radius:6px;${KIND_STYLE[kind] ?? 'background:var(--border);color:var(--text)'}`,
  });
}

function badge(text: string, warn = false): HTMLElement {
  return el('span', {
    text,
    style: warn
      ? 'font-size:12px;padding:2px 6px;border-radius:6px;border:1px solid #f0b04a;color:#f0b04a'
      : 'font-size:12px;padding:2px 6px;border-radius:6px;border:1px solid var(--muted);color:var(--muted)',
  });
}

function summaryText(ev: PetchkaEvent): string {
  const parts: string[] = [];
  if (ev.wallC !== undefined) parts.push(`壁${ev.wallC}`);
  if (ev.woodKg !== undefined) {
    const suffix = ev.woodAccuracy === '以内' ? 'kg以内' : ev.woodAccuracy === '約' ? 'kg（約）' : 'kg';
    parts.push(`薪 ${ev.woodKg}${suffix}`);
  }
  if (ev.damper !== undefined) parts.push(`ダンパー${ev.damper}`);
  if (ev.air !== undefined) parts.push(`空気口${ev.air}`);
  if (ev.door !== undefined) parts.push(`ドア${ev.door}`);
  return parts.join(' ・ ');
}

export function render(): HTMLElement {
  const conn = readConn(window.localStorage);
  if (!isConfigured(conn)) {
    return el('div', { class: 'body' }, [
      el('div', { class: 'todo' }, [
        el('div', { text: 'まだ接続設定がありません。' }),
        el('div', { text: '「その他」→「接続設定」から設定してください。' }),
      ]),
    ]);
  }

  const outbox: Outbox = indexedDbOutbox();
  const container = el('div', { class: 'body' });
  let settings = readCachedSettings(window.localStorage);
  let allEvents: PetchkaEvent[] = [];
  let wallLogger: { at: string; value: number }[] = []; // 補正済み
  let outsideLogger: LoggerRow[] = [];
  let lastSyncError: string | undefined;

  async function loadEvents(): Promise<void> {
    const queueItems = await outbox.all();
    const cached = readEventsCache(window.localStorage);
    allEvents = mergeWithQueue(cached, queueItems);

    const result = await send(buildListRequest(conn));
    if (!result.ok) {
      lastSyncError = result.message;
      return;
    }
    if (typeof result.data !== 'object' || result.data === null) {
      lastSyncError = '窓口からの返事の形が読めませんでした。';
      return;
    }
    const data = result.data as { header?: unknown; rows?: unknown };
    if (!Array.isArray(data.header) || !Array.isArray(data.rows)) {
      lastSyncError = '窓口からの返事の形が読めませんでした。';
      return;
    }
    const header = data.header as string[];
    const rows = data.rows as (string | number)[][];
    const fetched = rows.map((r) => rowToEvent(header, r)).filter((e): e is PetchkaEvent => e !== null);
    writeEventsCache(window.localStorage, fetched);
    allEvents = mergeWithQueue(fetched, await outbox.all());
    lastSyncError = undefined;
  }

  /** 日の合計の警告、燃え尽きの合格判定に使う。取れなくても履歴自体は表示できるので、失敗は致命的にしない。 */
  async function loadLoggerAndCalibration(): Promise<void> {
    const [logRes, calRes] = await Promise.all([
      send(buildListRequest(conn, 'logger')),
      send(buildListRequest(conn, 'calibration')),
    ]);

    let logger: LoggerRow[] = [];
    if (logRes.ok && typeof logRes.data === 'object' && logRes.data !== null) {
      const d = logRes.data as { header?: unknown; rows?: unknown };
      if (Array.isArray(d.header) && Array.isArray(d.rows)) {
        const header = d.header as string[];
        logger = (d.rows as (string | number)[][])
          .map((r) => rowToLoggerRow(header, r))
          .filter((r): r is LoggerRow => r !== null);
      }
    }

    let calibration: CalibrationRow[] = [];
    if (calRes.ok && typeof calRes.data === 'object' && calRes.data !== null) {
      const d = calRes.data as { header?: unknown; rows?: unknown };
      if (Array.isArray(d.header) && Array.isArray(d.rows)) {
        const header = d.header as string[];
        calibration = (d.rows as (string | number)[][])
          .map((r) => rowToCalibrationRow(header, r))
          .filter((r): r is CalibrationRow => r !== null);
      }
    }

    const fit = fitCalibration(calibration);
    wallLogger = logger
      .filter((r) => r.device === '壁' && r.tempC !== undefined)
      .map((r) => ({ at: r.at, value: applyCalibration(fit, r.tempC as number) }));
    outsideLogger = logger.filter((r) => r.device === '④');
  }

  function dayCard(group: DayGroup): HTMLElement {
    const totalLabel = `合計 ${group.totalApprox ? '約' : ''}${group.totalKg}kg ・ 点火${group.ignitions}回`;
    const dailyCheck = checkDailyTotal(group.totalKg, dayOutsideAvg(outsideLogger, group.date), settings);

    const list = el('ul', { style: 'list-style:none;margin:8px 0 0;padding:0' });
    for (const ev of group.items) {
      const badges: HTMLElement[] = [];
      const acc = accuracyBadge(ev);
      if (acc) badges.push(badge(acc));
      if (isOverPeak(ev, peakWarnC(settings))) badges.push(badge('壁60℃超', true));
      if (ev.kind === '燃え尽き') {
        const pass = checkPass(ev.at, allEvents, wallLogger, settings);
        if (pass === 'pass') badges.push(badge('合格'));
        else if (pass === 'fail') badges.push(badge('不合格', true));
      }

      const time = ev.at.slice(11);
      const li = el(
        'li',
        {
          tabindex: '0',
          role: 'button',
          style:
            'display:flex;gap:12px;min-height:56px;padding:8px 0;border-top:1px solid var(--border);align-items:flex-start;cursor:pointer',
        },
        [
          el('div', {
            text: time,
            style:
              'flex:none;width:56px;font-size:15px;font-weight:700;padding-top:2px;overflow:hidden;white-space:nowrap;text-overflow:ellipsis',
          }),
          el('div', { style: 'flex:1;min-width:0' }, [
            el('div', { style: 'display:flex;gap:8px;align-items:center;flex-wrap:wrap' }, [
              kindChip(ev.kind),
              el('span', { text: summaryText(ev), style: 'font-size:15px' }),
              ...badges,
            ]),
            ev.kind === '追加' && burnRunningTotal(allEvents, ev) !== undefined
              ? el('div', { style: 'margin-top:2px;font-size:13px;color:var(--muted)', text: `この回は計${burnRunningTotal(allEvents, ev)}kg` })
              : null,
            ev.memo ? el('div', { style: 'margin-top:2px;font-size:13px;color:var(--muted)', text: `メモ：${ev.memo}` }) : null,
          ]),
        ],
      );
      li.addEventListener('click', () => drawEdit(ev));
      li.addEventListener('keydown', (e) => {
        if ((e as KeyboardEvent).key === 'Enter') drawEdit(ev);
      });
      list.append(li);
    }

    return el('section', {}, [
      el('div', { style: 'display:flex;justify-content:space-between;align-items:baseline;flex-wrap:wrap;gap:6px' }, [
        el('h2', { text: group.label, style: 'margin:0;font-size:16px' }),
        el('span', { style: 'display:flex;align-items:center;gap:6px' }, [
          el('span', { text: totalLabel, style: 'font-size:13px;color:var(--muted)' }),
          dailyCheck.status === 'warn' ? badge('日の合計 超過', true) : null,
        ]),
      ]),
      dailyCheck.status === 'warn' ? el('p', { text: dailyCheck.reason, style: 'margin:2px 0 0;font-size:12px;color:#f0b04a' }) : null,
      list,
    ]);
  }

  // 裏で取れた分（logger・calibration）は、履歴の一覧を見ているときだけ描き直す。
  // 編集画面を開いているときに勝手に戻さないため。
  let currentView: 'list' | 'edit' = 'list';

  function drawList(): void {
    currentView = 'list';
    clear(container);
    if (lastSyncError) {
      container.append(
        el('div', {
          class: 'msg ng',
          text: `最新の記録を取得できませんでした：${lastSyncError}（表示は前回つながったときの分です）`,
        }),
      );
    }
    const groups = groupByDay(allEvents);
    if (groups.length === 0) {
      container.append(el('div', { class: 'todo', text: 'まだ記録がありません。' }));
      return;
    }
    for (const g of groups) container.append(dayCard(g));
  }

  function drawEdit(ev: PetchkaEvent): void {
    currentView = 'edit';
    clear(container);
    const backButton = el('button', { class: 'quiet', type: 'button', text: '← 履歴に戻る' });
    backButton.addEventListener('click', () => drawList());
    const handle = renderEventEditor({
      mode: 'edit',
      initial: ev,
      conn,
      settings,
      allEvents: allEvents.filter((e) => e.id !== ev.id),
      outbox,
      onSaved: async () => {
        await loadEvents();
        drawList();
      },
      onDeleted: async () => {
        await loadEvents();
        drawList();
      },
    });
    container.append(backButton, handle.element);
  }

  container.append(el('div', { class: 'todo', text: '読み込み中…' }));
  void loadEvents().then(drawList);
  void loadLoggerAndCalibration().then(() => {
    if (currentView === 'list') drawList();
  });
  void refreshSettings(window.localStorage, conn).then((s) => {
    settings = s;
    if (currentView === 'list') drawList();
  });
  void flushQueue(outbox, conn, (req) => send(req));

  return container;
}
