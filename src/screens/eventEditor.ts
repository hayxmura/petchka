// 記録（新規）と履歴（修正）の両方で使う、出来事1件の編集フォーム。
// SPEC §5 の画面案（Main.dc.html／Burnout.dc.html）に沿う。

import type { Conn } from '../settings';
import type { DoorState, EventKind, Opening, PetchkaEvent, TimeAccuracy, WoodAccuracy } from '../api';
import { newId, send } from '../api';
import { el } from '../dom';
import { parseVoice } from '../voice';
import { enqueueAppend, enqueueDelete, enqueueUpdate, flushQueue, type Outbox } from '../queue';
import { burnRunningTotal, openBurnId } from '../historyModel';
import { loadLimitKg, type RemoteSettings } from '../remoteSettings';

const KIND_CHIPS: EventKind[] = ['点火', '追加', '燃え尽き', '壁測定', '対策', 'メモ'];
const OPENINGS: Opening[] = ['閉', '少し', '半分', 'ほぼ全開', '全開'];
const TIME_ACCURACIES: TimeAccuracy[] = ['正確', '約', '未確認'];
const WOOD_ACCURACIES: WoodAccuracy[] = ['正確', '約', '以内', '未確認'];
const DOOR_STATES: DoorState[] = ['閉', '開'];

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

/** 今の時刻を「2026-12-17 13:24」の形で。 */
function nowStamp(d: Date = new Date()): string {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

function splitStamp(stamp: string): { date: string; time: string } {
  const [date, time] = stamp.split(' ');
  return { date: date ?? nowStamp().slice(0, 10), time: time ?? '00:00' };
}

function joinStamp(date: string, time: string): string {
  return `${date} ${time}`;
}

export type EventEditorOptions = {
  mode: 'new' | 'edit';
  initial: PetchkaEvent;
  conn: Conn;
  settings: RemoteSettings;
  allEvents: PetchkaEvent[];
  outbox: Outbox;
  onSaved: () => void;
  onDeleted?: () => void;
};

export type EventEditorHandle = {
  element: HTMLElement;
  /** 裏で取り直した設定・出来事一覧を反映する。入力中のDOMは壊さない（保存処理と競合しないように）。 */
  setContext(settings: RemoteSettings, allEvents: PetchkaEvent[]): void;
};

export function renderEventEditor(opts: EventEditorOptions): EventEditorHandle {
  const draft: PetchkaEvent = { ...opts.initial };
  let settings = opts.settings;
  let others = opts.allEvents.filter((e) => e.id !== draft.id);

  if (opts.mode === 'new' && draft.kind === '点火') {
    draft.burnId = newId();
  } else if (opts.mode === 'new') {
    draft.burnId = openBurnId(others);
  }

  const root = el('div', { class: 'body' });

  // ---- 種別チップ ----
  const kindRow = el('div', { class: 'row', role: 'group', 'aria-label': '種別' });
  function refreshKindRow(): void {
    while (kindRow.firstChild) kindRow.firstChild.remove();
    for (const k of KIND_CHIPS) {
      const pressed = draft.kind === k;
      const btn = el('button', {
        type: 'button',
        text: k,
        'aria-pressed': pressed,
        class: pressed ? 'primary' : undefined,
      });
      btn.addEventListener('click', () => {
        draft.kind = k;
        if (opts.mode === 'new') {
          draft.burnId = k === '点火' ? newId() : openBurnId(others);
        }
        refreshKindRow();
        refreshBurnoutSection();
        refreshLimitBar();
      });
      kindRow.append(btn);
    }
  }

  // ---- 時刻・確度 ----
  const { date: initDate, time: initTime } = splitStamp(draft.at);
  const dateInput = el('input', { type: 'date', value: initDate });
  const timeInput = el('input', { type: 'time', value: initTime });
  dateInput.addEventListener('change', () => (draft.at = joinStamp(dateInput.value, timeInput.value)));
  timeInput.addEventListener('change', () => (draft.at = joinStamp(dateInput.value, timeInput.value)));

  const accuracyRow = el('div', { role: 'group', 'aria-label': '時刻の確度', class: 'row' });
  for (const a of TIME_ACCURACIES) {
    const pressed = draft.atAccuracy === a;
    const btn = el('button', { type: 'button', text: a, 'aria-pressed': pressed, class: pressed ? 'primary' : undefined });
    btn.addEventListener('click', () => {
      draft.atAccuracy = a;
      for (const sib of [...accuracyRow.children]) {
        sib.setAttribute('aria-pressed', String(sib === btn));
        sib.classList.toggle('primary', sib === btn);
      }
    });
    accuracyRow.append(btn);
  }

  const timeCard = el('div', { class: 'card' }, [
    el('h2', { text: '時刻' }),
    el('div', { class: 'row' }, [dateInput, timeInput]),
    accuracyRow,
  ]);

  // ---- 音声入力（iPhoneキーボードの音声入力をそのまま使う） ----
  const voiceInput = el('textarea', {
    rows: '2',
    placeholder: 'ここをタップして、キーボードのマイクで話す（例：点火、壁42、薪6キロ、空気口全開）',
    style: 'width:100%;min-height:44px;padding:10px 12px;font-size:16px;font-family:inherit;color:var(--text);background:var(--bg);border:1px solid var(--border);border-radius:8px;resize:vertical',
  }) as HTMLTextAreaElement;
  if (draft.rawText) voiceInput.value = draft.rawText;

  // ---- 確認チップ ----
  const wallInput = el('input', { type: 'number', inputmode: 'decimal', placeholder: '壁℃' });
  if (draft.wallC !== undefined) wallInput.value = String(draft.wallC);

  const woodInput = el('input', { type: 'number', inputmode: 'decimal', placeholder: '薪kg', step: '0.5' });
  if (draft.woodKg !== undefined) woodInput.value = String(draft.woodKg);

  const woodAccRow = el('div', { role: 'group', 'aria-label': '薪の確度', class: 'row' });
  function refreshWoodAccRow(): void {
    while (woodAccRow.firstChild) woodAccRow.firstChild.remove();
    for (const a of WOOD_ACCURACIES) {
      const pressed = draft.woodAccuracy === a;
      const btn = el('button', { type: 'button', text: a, 'aria-pressed': pressed, class: pressed ? 'primary' : undefined });
      btn.addEventListener('click', () => {
        draft.woodAccuracy = draft.woodAccuracy === a ? undefined : a;
        refreshWoodAccRow();
      });
      woodAccRow.append(btn);
    }
  }

  function openingRow(
    label: string,
    get: () => Opening | undefined,
    set: (v: Opening | undefined) => void,
  ): { element: HTMLElement; refresh: () => void } {
    const group = el('div', { role: 'group', 'aria-label': label, class: 'row' });
    function refresh(): void {
      while (group.firstChild) group.firstChild.remove();
      for (const o of OPENINGS) {
        const pressed = get() === o;
        const btn = el('button', { type: 'button', text: o, 'aria-pressed': pressed, class: pressed ? 'primary' : undefined });
        btn.addEventListener('click', () => {
          set(get() === o ? undefined : o);
          refresh();
          refreshBurnoutSection();
        });
        group.append(btn);
      }
    }
    refresh();
    return { element: group, refresh };
  }

  const air = openingRow('空気口', () => draft.air, (v) => (draft.air = v));
  const damper = openingRow('ダンパー', () => draft.damper, (v) => (draft.damper = v));

  const doorRow = el('div', { role: 'group', 'aria-label': 'ドア', class: 'row' });
  function refreshDoorRow(): void {
    while (doorRow.firstChild) doorRow.firstChild.remove();
    for (const d of DOOR_STATES) {
      const pressed = draft.door === d;
      const btn = el('button', { type: 'button', text: d, 'aria-pressed': pressed, class: pressed ? 'primary' : undefined });
      btn.addEventListener('click', () => {
        draft.door = draft.door === d ? undefined : d;
        refreshDoorRow();
      });
      doorRow.append(btn);
    }
  }

  const noteInput = el('input', { type: 'text', placeholder: '内訳メモ（例：カラマツ4・サワラ2）' });
  if (draft.woodNote) noteInput.value = draft.woodNote;

  const memoInput = el('input', { type: 'text', placeholder: 'メモ' });
  if (draft.memo) memoInput.value = draft.memo;

  wallInput.addEventListener('input', () => {
    draft.wallC = wallInput.value === '' ? undefined : Number(wallInput.value);
    refreshLimitBar();
  });
  woodInput.addEventListener('input', () => {
    draft.woodKg = woodInput.value === '' ? undefined : Number(woodInput.value);
    refreshLimitBar();
  });
  noteInput.addEventListener('input', () => (draft.woodNote = noteInput.value || undefined));
  memoInput.addEventListener('input', () => (draft.memo = memoInput.value || undefined));

  function applyParsed(): void {
    const parsed = parseVoice(voiceInput.value);
    draft.rawText = voiceInput.value || undefined;
    if (parsed.kind) draft.kind = parsed.kind;
    if (parsed.wallC !== undefined) draft.wallC = parsed.wallC;
    if (parsed.woodKg !== undefined) draft.woodKg = parsed.woodKg;
    if (parsed.woodAccuracy !== undefined) draft.woodAccuracy = parsed.woodAccuracy;
    if (parsed.air !== undefined) draft.air = parsed.air;
    if (parsed.damper !== undefined) draft.damper = parsed.damper;
    if (parsed.door !== undefined) draft.door = parsed.door;
    if (parsed.woodNote !== undefined) draft.woodNote = parsed.woodNote;

    refreshKindRow();
    wallInput.value = draft.wallC === undefined ? '' : String(draft.wallC);
    woodInput.value = draft.woodKg === undefined ? '' : String(draft.woodKg);
    refreshWoodAccRow();
    air.refresh();
    damper.refresh();
    refreshDoorRow();
    noteInput.value = draft.woodNote ?? '';
    refreshBurnoutSection();
    refreshLimitBar();
  }
  voiceInput.addEventListener('change', applyParsed);

  // ---- 薪の量と上限表示（§2・§5）----
  const limitBar = el('div', { class: 'card' });
  function refreshLimitBar(): void {
    while (limitBar.firstChild) limitBar.firstChild.remove();
    const sessionSoFar = draft.burnId === undefined ? 0 : (burnRunningTotal(others, draft) ?? 0);
    const current = draft.woodKg ?? 0;
    const total = sessionSoFar + current;
    const limit = loadLimitKg(settings, draft.wallC);

    if (total <= 0 && limit === undefined) return;

    const label = el('div', { style: 'display:flex;justify-content:space-between;font-size:13px;color:var(--muted)' }, [
      el('span', { text: limit === undefined ? `今回の焚き ${total}kg` : `今回の焚き ${total}kg ／ 1回の上限 ${limit}kg` }),
    ]);
    limitBar.append(label);
    if (limit !== undefined) {
      const over = total > limit;
      const pct = Math.min(100, Math.round((total / limit) * 100));
      limitBar.append(
        el('div', { style: 'margin-top:6px;height:8px;border-radius:4px;background:var(--border)' }, [
          el('div', {
            style: `width:${pct}%;height:8px;border-radius:4px;background:${over ? '#ff6b5a' : 'var(--accent)'}`,
          }),
        ]),
      );
      if (over) {
        limitBar.append(el('div', { class: 'msg ng', text: `上限(${limit}kg)を超えています。` }));
      }
    }
  }

  // ---- 燃え尽き：ダンパーを閉める前の確認（安全。閉めてよいとは断定しない） ----
  const burnoutSection = el('div');
  let noFlame = false;
  let noBlueFlame = false;
  function refreshBurnoutSection(): void {
    while (burnoutSection.firstChild) burnoutSection.firstChild.remove();
    if (draft.kind !== '燃え尽き') return;

    const confirmNote = el('p', { text: '' });
    function refreshConfirmNote(): void {
      confirmNote.textContent =
        noFlame && noBlueFlame
          ? '確認済み：炎なし・青い炎なし。'
          : 'どちらかが未確認のときは、ダンパーを開けたままにします。';
    }

    const flameCb = el('input', { type: 'checkbox' }) as HTMLInputElement;
    flameCb.checked = noFlame;
    flameCb.addEventListener('change', () => {
      noFlame = flameCb.checked;
      refreshConfirmNote();
    });

    const blueCb = el('input', { type: 'checkbox' }) as HTMLInputElement;
    blueCb.checked = noBlueFlame;
    blueCb.addEventListener('change', () => {
      noBlueFlame = blueCb.checked;
      refreshConfirmNote();
    });
    refreshConfirmNote();

    burnoutSection.append(
      el('div', { class: 'card' }, [
        el('h2', { text: 'ダンパーを閉める前の確認' }),
        el('label', { style: 'display:flex;align-items:center;gap:12px;min-height:44px;font-size:15px' }, [
          flameCb,
          document.createTextNode('炎が見えない'),
        ]),
        el('label', { style: 'display:flex;align-items:center;gap:12px;min-height:44px;font-size:15px' }, [
          blueCb,
          document.createTextNode('熾火をかき混ぜても青い炎が出ない'),
        ]),
        confirmNote,
      ]),
    );
  }

  // ---- 保存・削除 ----
  const msg = el('div', { class: 'msg', role: 'status', 'aria-live': 'polite' });
  const saveButton = el('button', { class: 'primary', type: 'button', text: '保存' });
  const buttonsRow = el('div', { class: 'row' });
  buttonsRow.append(saveButton);

  if (opts.mode === 'edit' && opts.onDeleted) {
    // ネイティブのconfirm()はiPhoneのPWAで画面が固まって見えることがあるため、画面内で確認する。
    const deleteButton = el('button', { class: 'quiet', type: 'button', text: '削除' });
    const confirmButton = el('button', { type: 'button', text: '本当に削除する', style: 'background:#ff6b5a;border-color:#ff6b5a;color:#1b1a18' });
    const cancelButton = el('button', { class: 'quiet', type: 'button', text: 'やめる' });

    function showConfirm(): void {
      deleteButton.replaceWith(confirmButton, cancelButton);
    }
    function hideConfirm(): void {
      confirmButton.replaceWith(deleteButton);
      cancelButton.remove();
    }

    deleteButton.addEventListener('click', showConfirm);
    cancelButton.addEventListener('click', hideConfirm);
    confirmButton.addEventListener('click', async () => {
      confirmButton.disabled = true;
      await enqueueDelete(opts.outbox, draft.id, () => new Date().toISOString());
      await flushQueue(opts.outbox, opts.conn, (req) => send(req)).catch(() => undefined);
      opts.onDeleted?.();
    });

    buttonsRow.append(deleteButton);
  }

  saveButton.addEventListener('click', async () => {
    applyParsed();
    const now = nowStamp();
    if (opts.mode === 'new') {
      draft.createdAt = now;
    } else {
      draft.updatedAt = now;
    }

    saveButton.disabled = true;
    msg.className = 'msg';
    msg.textContent = '保存しています…';
    try {
      if (opts.mode === 'new') {
        await enqueueAppend(opts.outbox, draft, () => new Date().toISOString());
      } else {
        await enqueueUpdate(opts.outbox, draft, () => new Date().toISOString());
      }
      const flush = await flushQueue(opts.outbox, opts.conn, (req) => send(req));
      if (flush.remaining === 0) {
        msg.className = 'msg ok';
        msg.textContent = '保存しました。';
      } else {
        msg.className = 'msg';
        msg.textContent = `端末に保存しました（圏外のため未送信：あと${flush.remaining}件。つながったら自動で送ります）。`;
      }
      opts.onSaved();
    } catch {
      msg.className = 'msg ng';
      msg.textContent = '端末への保存に失敗しました。もう一度お試しください。';
    } finally {
      saveButton.disabled = false;
    }
  });

  refreshKindRow();
  refreshWoodAccRow();
  refreshDoorRow();
  refreshBurnoutSection();
  refreshLimitBar();

  root.append(
    kindRow,
    timeCard,
    el('div', { class: 'card' }, [el('h2', { text: '認識結果（タップで修正）' }), voiceInput]),
    el('div', { class: 'card' }, [
      el('h2', { text: '壁・薪の量' }),
      el('div', { class: 'row' }, [wallInput, woodInput]),
      woodAccRow,
    ]),
    el('div', { class: 'card' }, [el('h2', { text: '空気口' }), air.element]),
    el('div', { class: 'card' }, [el('h2', { text: 'ダンパー' }), damper.element]),
    el('div', { class: 'card' }, [el('h2', { text: 'ドア' }), doorRow]),
    el('div', { class: 'card' }, [el('h2', { text: '内訳・メモ' }), noteInput, memoInput]),
    limitBar,
    burnoutSection,
    buttonsRow,
    msg,
  );

  return {
    element: root,
    setContext(newSettings, allEvents) {
      settings = newSettings;
      others = allEvents.filter((e) => e.id !== draft.id);
      if (opts.mode === 'new' && draft.kind !== '点火') {
        draft.burnId = openBurnId(others);
      }
      refreshLimitBar();
    },
  };
}
