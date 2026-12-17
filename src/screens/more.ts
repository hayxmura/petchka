import { el } from '../dom';
import { buildPingRequest, send } from '../api';
import {
  checkConn,
  clearConn,
  extractSheetId,
  isConfigured,
  maskToken,
  readConn,
  saveConn,
  type Conn,
} from '../settings';
import { parseSeedCsv } from '../csvImport';
import { indexedDbOutbox } from '../db';
import { enqueueUpdate } from '../queue';
import { buildUpdateRequest } from '../api';
import seedCsv from '../../events_seed.csv?raw';

export const title = 'その他';

const SEED_IMPORTED_KEY = 'petchka.seedImported.v1';

function nowStamp(d: Date = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** 段階Nで作る行（画面案のとおり並べておく）。 */
function laterRow(name: string, detail: string, stage: string): HTMLElement {
  return el('div', { class: 'card' }, [
    el('h2', { text: name }),
    el('p', { text: detail }),
    el('p', { text: stage, style: 'margin-top:6px;color:var(--accent)' }),
  ]);
}

function connForm(): HTMLElement {
  const saved = readConn(window.localStorage);

  const urlInput = el('input', {
    type: 'url',
    inputmode: 'url',
    autocapitalize: 'off',
    autocorrect: 'off',
    spellcheck: 'false',
    placeholder: 'https://script.google.com/macros/s/.../exec',
    value: saved.url,
  });
  const tokenInput = el('input', {
    type: 'password',
    autocapitalize: 'off',
    autocorrect: 'off',
    spellcheck: 'false',
    placeholder: saved.token ? maskToken(saved.token) : '（Apps Scriptで決めた文字列）',
  });
  const sheetInput = el('input', {
    type: 'text',
    autocapitalize: 'off',
    autocorrect: 'off',
    spellcheck: 'false',
    placeholder: 'スプレッドシートID（URLを貼ってもOK）',
    value: saved.sheetId,
  });

  const msg = el('div', { class: 'msg', role: 'status', 'aria-live': 'polite' });
  const say = (text: string, ok: boolean) => {
    msg.className = `msg ${ok ? 'ok' : 'ng'}`;
    msg.textContent = text;
  };

  // トークンは、入力が空なら「前に保存したものをそのまま使う」。画面に実物は出さない。
  const current = (): Conn => ({
    url: urlInput.value,
    token: tokenInput.value.trim() === '' ? readConn(window.localStorage).token : tokenInput.value,
    sheetId: extractSheetId(sheetInput.value),
  });

  const saveButton = el('button', { class: 'primary', type: 'button', text: '保存' });
  const testButton = el('button', { type: 'button', text: '接続を試す' });
  const clearButton = el('button', { class: 'quiet', type: 'button', text: '消す' });

  const refreshTestButton = () => {
    testButton.disabled = !isConfigured(readConn(window.localStorage));
  };
  refreshTestButton();

  saveButton.addEventListener('click', () => {
    const conn = current();
    const problems = checkConn(conn);
    if (problems.length > 0) {
      say(problems.join('\n'), false);
      refreshTestButton();
      return;
    }
    const stored = saveConn(window.localStorage, conn);
    tokenInput.value = '';
    tokenInput.placeholder = maskToken(stored.token);
    sheetInput.value = stored.sheetId;
    say('保存しました。この端末の中だけに保存されます。', true);
    refreshTestButton();
  });

  testButton.addEventListener('click', async () => {
    const conn = readConn(window.localStorage);
    testButton.disabled = true;
    say('試しています…', true);
    const result = await send(buildPingRequest(conn));
    if (result.ok) {
      say('つながりました。スプレッドシートに書いて、すぐ消しました。', true);
    } else {
      say(result.message, false);
    }
    refreshTestButton();
  });

  clearButton.addEventListener('click', () => {
    clearConn(window.localStorage);
    urlInput.value = '';
    tokenInput.value = '';
    tokenInput.placeholder = '（Apps Scriptで決めた文字列）';
    sheetInput.value = '';
    say('この端末から消しました。', true);
    refreshTestButton();
  });

  return el('div', { class: 'card' }, [
    el('h2', { text: '接続設定' }),
    el('p', { text: 'Apps Scriptの窓口とスプレッドシートのつなぎ先。入れた値はこの端末の中だけに保存され、どこにも送られません。' }),
    el('div', { style: 'margin-top:12px' }, [
      el('label', { class: 'field' }, [el('span', { class: 'name', text: 'Apps ScriptのURL' }), urlInput]),
      el('label', { class: 'field' }, [
        el('span', { class: 'name', text: saved.token ? '共有トークン（変えるときだけ入れる）' : '共有トークン' }),
        tokenInput,
      ]),
      el('label', { class: 'field' }, [el('span', { class: 'name', text: 'スプレッドシートID' }), sheetInput]),
    ]),
    el('div', { class: 'row', style: 'margin-top:14px' }, [saveButton, testButton]),
    el('div', { class: 'row', style: 'margin-top:8px' }, [clearButton]),
    msg,
  ]);
}

function seedImportCard(): HTMLElement {
  const importedAt = window.localStorage.getItem(SEED_IMPORTED_KEY);

  const msg = el('div', { class: 'msg', role: 'status', 'aria-live': 'polite' });
  const say = (text: string, ok: boolean) => {
    msg.className = `msg ${ok ? 'ok' : 'ng'}`;
    msg.textContent = text;
  };

  const status = el('p', {
    text: importedAt ? `取り込み済み（${importedAt}）` : '未実施',
    style: `margin-top:6px;color:${importedAt ? 'var(--accent)' : 'var(--muted)'}`,
  });

  const importButton = el('button', { type: 'button', text: importedAt ? 'もう一度取り込む' : '取り込む' });

  importButton.addEventListener('click', async () => {
    const conn = readConn(window.localStorage);
    if (!isConfigured(conn)) {
      say('先に接続設定をすませてください。', false);
      return;
    }

    importButton.disabled = true;
    say('読み込んでいます…', true);

    const { events, errors } = parseSeedCsv(seedCsv, nowStamp());
    if (errors.length > 0) {
      say(`読めない行が${errors.length}件ありました：\n${errors.map((e) => `${e.line}行目 ${e.reason}`).join('\n')}`, false);
      importButton.disabled = false;
      return;
    }

    const stamp = nowStamp();

    // updateにすると、既にある行（idが同じ）は中身ごと上書きされる。
    // 初回の取り込みが壊れていても、もう一度押せば正しい値に直せるようにするため。
    say(`${events.length}件を送っています…`, true);
    const result = await send(buildUpdateRequest(conn, events));

    window.localStorage.setItem(SEED_IMPORTED_KEY, stamp);
    status.textContent = `取り込み済み（${stamp}）`;
    status.style.color = 'var(--accent)';
    importButton.textContent = 'もう一度取り込む';

    if (result.ok) {
      say(`${events.length}件を送りました。履歴タブで確認してください。`, true);
    } else {
      // 送れなかった分は、端末の送信待ちキューに積んでおく（次につながったときに自動で再送される）。
      const outbox = indexedDbOutbox();
      for (const ev of events) {
        await enqueueUpdate(outbox, ev, () => new Date().toISOString());
      }
      say(`端末には保存しました（${result.message}）。つながったら自動で送ります。`, true);
    }
    importButton.disabled = false;
  });

  return el('div', { class: 'card' }, [
    el('h2', { text: '過去の記録を取り込む（12/8〜12/16）' }),
    el('p', { text: 'events_seed.csv の記録を events に1回だけ取り込みます。もう一度押しても増えません。' }),
    status,
    el('div', { class: 'row', style: 'margin-top:12px' }, [importButton]),
    msg,
  ]);
}

export function render(): HTMLElement {
  return el('div', { class: 'body' }, [
    connForm(),
    seedImportCard(),
    laterRow('SwitchBotのCSVを取り込む', '①〜④と壁のロガーを同じ入口で。', '段階3で作ります'),
    laterRow('含水率を記録', '樹種・％・メモ。割った断面の中央で測る（20%以下が目安）。', '段階6で作ります'),
    laterRow('壁ロガーの補正', 'ロガーの値と放射温度計の値を並べて、補正式を作る。', '段階4で作ります'),
    laterRow('ルール', '1回の上限、壁の警告、点火の合図など。値はスプレッドシートの settings から読む。', '段階6で作ります'),
    laterRow('書き出し', '出来事をCSVで保存。', '段階6で作ります'),
    el('p', { class: 'safety', text: 'このアプリは記録と判断の補助です。安全装置ではありません。ダンパーを閉めてよいかは、炎がないこと・熾火をかき混ぜても青い炎が出ないことを、必ず自分の目で確かめてください。' }),
  ]);
}
