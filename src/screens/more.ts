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
import { detectSwitchBotDevice, parseSeedCsv, parseSwitchBotCsv } from '../csvImport';
import { indexedDbOutbox } from '../db';
import { enqueueUpdate } from '../queue';
import {
  buildAppendCalibrationRequest,
  buildAppendLoggerRequest,
  buildAppendMoistureRequest,
  buildDeleteRequest,
  buildListRequest,
  buildUpdateRequest,
  EVENT_COLUMNS,
  LOGGER_DEVICE_LABELS,
  rowToCalibrationRow,
  rowToMoistureRow,
  type CalibrationRow,
  type LoggerDevice,
  type LoggerRow,
  type MoistureRow,
} from '../api';
import { fitCalibration } from '../calibrationModel';
import { rowsToCsv } from '../csvExport';
import { readCachedSettings, refreshSettings, type RemoteSettings } from '../remoteSettings';
import seedCsv from '../../events_seed.csv?raw';

// 壁ロガーの設置がまだでも、SwitchBotと同じ形のCSVが出せれば「壁」として選べる。
const SWITCHBOT_DEVICES: LoggerDevice[] = ['①', '②', '③', '④', '壁'];

export const title = 'その他';

const SEED_IMPORTED_KEY = 'petchka.seedImported.v1';

function nowStamp(d: Date = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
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

type PickedFile = {
  file: File;
  text: string;
  rows: LoggerRow[];
  errors: { line: number; raw: string; reason: string }[];
  device: LoggerDevice | undefined;
};

function readFileAsText(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(reader.error ?? new Error('読み込めませんでした'));
    reader.readAsText(file, 'utf-8');
  });
}

function switchBotImportCard(): HTMLElement {
  let picked: PickedFile[] = [];

  const msg = el('div', { class: 'msg', role: 'status', 'aria-live': 'polite' });
  const say = (text: string, ok: boolean) => {
    msg.className = `msg ${ok ? 'ok' : 'ng'}`;
    msg.textContent = text;
  };

  const fileList = el('div', { style: 'margin-top:12px;display:flex;flex-direction:column;gap:8px' });
  const importButton = el('button', { type: 'button', text: '取り込む', disabled: true });

  function refreshImportButton(): void {
    const ready = picked.length > 0 && picked.every((p) => p.device !== undefined && p.errors.length === 0);
    importButton.disabled = !ready;
  }

  function fileRow(p: PickedFile): HTMLElement {
    const count = el('span', {
      text: p.device ? `${p.rows.length}件（${p.rows[0]?.at ?? ''} 〜 ${p.rows[p.rows.length - 1]?.at ?? ''}）` : '',
      style: 'font-size:13px;color:var(--muted)',
    });

    const select = el('select', {
      style:
        'min-height:var(--tap);padding:6px 8px;font-size:15px;font-family:inherit;color:var(--text);background:var(--bg);border:1px solid var(--border);border-radius:8px',
    }) as HTMLSelectElement;
    select.append(el('option', { value: '', text: p.device ? '（変える）' : '機器を選ぶ' }));
    for (const d of SWITCHBOT_DEVICES) {
      const opt = el('option', { value: d, text: LOGGER_DEVICE_LABELS[d] }) as HTMLOptionElement;
      if (p.device === d) opt.selected = true;
      select.append(opt);
    }
    select.addEventListener('change', () => {
      if (select.value === '') return;
      const device = select.value as LoggerDevice;
      const parsed = parseSwitchBotCsv(p.text, p.file.name, nowStamp(), device);
      p.rows = parsed.rows;
      p.errors = parsed.errors;
      p.device = parsed.device;
      drawFileList();
    });

    const errorLines =
      p.errors.length > 0
        ? el('div', {
            style: 'font-size:13px;color:#ffb4a0',
            text: p.errors.length > 3 ? `読めない行が${p.errors.length}件あります。` : p.errors.map((e) => e.reason).join(' / '),
          })
        : null;

    return el('div', { class: 'card', style: 'padding:10px 12px' }, [
      el('div', { style: 'display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap' }, [
        el('span', { text: p.file.name, style: 'font-size:14px;word-break:break-all' }),
        select,
      ]),
      count,
      errorLines,
    ]);
  }

  function drawFileList(): void {
    while (fileList.firstChild) fileList.firstChild.remove();
    for (const p of picked) fileList.append(fileRow(p));
    refreshImportButton();
  }

  const fileInput = el('input', { type: 'file', accept: '.csv', multiple: true }) as HTMLInputElement;
  fileInput.addEventListener('change', async () => {
    const files = [...(fileInput.files ?? [])];
    if (files.length === 0) return;
    say('読み込んでいます…', true);
    picked = await Promise.all(
      files.map(async (file) => {
        const text = await readFileAsText(file);
        const parsed = parseSwitchBotCsv(text, file.name, nowStamp(), detectSwitchBotDevice(file.name));
        return { file, text, rows: parsed.rows, errors: parsed.errors, device: parsed.device };
      }),
    );
    msg.className = 'msg';
    msg.textContent = '';
    drawFileList();
  });

  importButton.addEventListener('click', async () => {
    const conn = readConn(window.localStorage);
    if (!isConfigured(conn)) {
      say('先に接続設定をすませてください。', false);
      return;
    }
    const rows = picked.flatMap((p) => p.rows);
    if (rows.length === 0) return;

    importButton.disabled = true;
    say(`${rows.length}件を送っています…`, true);
    const result = await send(buildAppendLoggerRequest(conn, rows));
    importButton.disabled = false;

    if (result.ok) {
      say(`${rows.length}件を送りました。重複している分は増えません。`, true);
      picked = [];
      fileInput.value = '';
      drawFileList();
    } else {
      say(`送れませんでした：${result.message}`, false);
    }
  });

  return el('div', { class: 'card' }, [
    el('h2', { text: 'SwitchBotのCSVを取り込む' }),
    el('p', { text: '①〜④のCSVを同じ入口で取り込みます。同じ期間を含むファイルをもう一度入れても増えません。' }),
    el('div', { class: 'row', style: 'margin-top:12px' }, [fileInput]),
    fileList,
    el('div', { class: 'row', style: 'margin-top:12px' }, [importButton]),
    msg,
  ]);
}

function calibrationCard(): HTMLElement {
  let points: CalibrationRow[] = [];

  const msg = el('div', { class: 'msg', role: 'status', 'aria-live': 'polite' });
  const say = (text: string, ok: boolean) => {
    msg.className = `msg ${ok ? 'ok' : 'ng'}`;
    msg.textContent = text;
  };

  const fitText = el('p', { style: 'margin-top:6px' });
  const pointList = el('div', { style: 'margin-top:12px;display:flex;flex-direction:column;gap:6px' });

  function refreshFit(): void {
    const fit = fitCalibration(points);
    if (!fit) {
      fitText.textContent = `点不足（あと${Math.max(0, 3 - points.length)}点）。補正なしの値を使います。`;
      fitText.style.color = 'var(--muted)';
    } else {
      fitText.textContent = `壁 ≈ ${fit.a.toFixed(2)} + ${fit.b.toFixed(3)} × ロガーの値（${points.length}点から）`;
      fitText.style.color = 'var(--accent)';
    }
  }

  async function reload(): Promise<void> {
    const conn = readConn(window.localStorage);
    if (!isConfigured(conn)) return;
    const result = await send(buildListRequest(conn, 'calibration'));
    if (result.ok && typeof result.data === 'object' && result.data !== null) {
      const d = result.data as { header?: unknown; rows?: unknown };
      if (Array.isArray(d.header) && Array.isArray(d.rows)) {
        const header = d.header as string[];
        points = (d.rows as (string | number)[][])
          .map((r) => rowToCalibrationRow(header, r))
          .filter((r): r is CalibrationRow => r !== null)
          .sort((a, b) => a.at.localeCompare(b.at));
      }
    }
    drawPoints();
    refreshFit();
  }

  function drawPoints(): void {
    while (pointList.firstChild) pointList.firstChild.remove();
    for (const p of points) {
      const delButton = el('button', { class: 'quiet', type: 'button', text: '削除' });
      delButton.addEventListener('click', async () => {
        const conn = readConn(window.localStorage);
        delButton.disabled = true;
        const result = await send(buildDeleteRequest(conn, [p.at], 'calibration'));
        if (result.ok) {
          await reload();
        } else {
          say(`削除できませんでした：${result.message}`, false);
          delButton.disabled = false;
        }
      });
      pointList.append(
        el('div', { style: 'display:flex;justify-content:space-between;align-items:center;gap:8px;font-size:14px' }, [
          el('span', { text: `${p.at}　ロガー${p.loggerValue}℃／放射${p.irValue}℃${p.memo ? `　${p.memo}` : ''}` }),
          delButton,
        ]),
      );
    }
  }

  const loggerInput = el('input', { type: 'number', inputmode: 'decimal', placeholder: 'ロガーの値(℃)' });
  const irInput = el('input', { type: 'number', inputmode: 'decimal', placeholder: '放射温度計の値(℃)' });
  const memoInput = el('input', { type: 'text', placeholder: 'メモ（任意）' });
  const addButton = el('button', { class: 'primary', type: 'button', text: '記録する' });

  addButton.addEventListener('click', async () => {
    const conn = readConn(window.localStorage);
    if (!isConfigured(conn)) {
      say('先に接続設定をすませてください。', false);
      return;
    }
    const loggerValue = Number(loggerInput.value);
    const irValue = Number(irInput.value);
    if (loggerInput.value === '' || irInput.value === '' || Number.isNaN(loggerValue) || Number.isNaN(irValue)) {
      say('ロガーの値と放射温度計の値を両方入れてください。', false);
      return;
    }

    addButton.disabled = true;
    const row: CalibrationRow = { at: nowStamp(), loggerValue, irValue, memo: memoInput.value || undefined };
    const result = await send(buildAppendCalibrationRequest(conn, [row]));
    addButton.disabled = false;

    if (result.ok) {
      loggerInput.value = '';
      irInput.value = '';
      memoInput.value = '';
      say('記録しました。', true);
      await reload();
    } else {
      say(`記録できませんでした：${result.message}`, false);
    }
  });

  void reload();

  return el('div', { class: 'card' }, [
    el('h2', { text: '壁ロガーの補正' }),
    el('p', { text: '同じ瞬間に測った、ロガーの値と放射温度計の値を記録します。点が増えるほど補正式が安定します。' }),
    el('div', { class: 'row', style: 'margin-top:12px' }, [loggerInput, irInput]),
    memoInput,
    el('div', { class: 'row', style: 'margin-top:12px' }, [addButton]),
    fitText,
    pointList,
    msg,
  ]);
}

function moistureCard(): HTMLElement {
  let points: MoistureRow[] = [];

  const msg = el('div', { class: 'msg', role: 'status', 'aria-live': 'polite' });
  const say = (text: string, ok: boolean) => {
    msg.className = `msg ${ok ? 'ok' : 'ng'}`;
    msg.textContent = text;
  };

  const pointList = el('div', { style: 'margin-top:12px;display:flex;flex-direction:column;gap:6px' });

  async function reload(): Promise<void> {
    const conn = readConn(window.localStorage);
    if (!isConfigured(conn)) return;
    const result = await send(buildListRequest(conn, 'moisture'));
    if (result.ok && typeof result.data === 'object' && result.data !== null) {
      const d = result.data as { header?: unknown; rows?: unknown };
      if (Array.isArray(d.header) && Array.isArray(d.rows)) {
        const header = d.header as string[];
        points = (d.rows as (string | number)[][])
          .map((r) => rowToMoistureRow(header, r))
          .filter((r): r is MoistureRow => r !== null)
          .sort((a, b) => b.at.localeCompare(a.at));
      }
    }
    drawPoints();
  }

  function drawPoints(): void {
    while (pointList.firstChild) pointList.firstChild.remove();
    for (const p of points) {
      const delButton = el('button', { class: 'quiet', type: 'button', text: '削除' });
      delButton.addEventListener('click', async () => {
        const conn = readConn(window.localStorage);
        delButton.disabled = true;
        const result = await send(buildDeleteRequest(conn, [p.at], 'moisture'));
        if (result.ok) {
          await reload();
        } else {
          say(`削除できませんでした：${result.message}`, false);
          delButton.disabled = false;
        }
      });
      pointList.append(
        el('div', { style: 'display:flex;justify-content:space-between;align-items:center;gap:8px;font-size:14px' }, [
          el('span', { text: `${p.at}　${p.species}　${p.moisturePct}%${p.memo ? `　${p.memo}` : ''}` }),
          delButton,
        ]),
      );
    }
  }

  const speciesInput = el('input', { type: 'text', placeholder: '樹種' });
  const pctInput = el('input', { type: 'number', inputmode: 'decimal', placeholder: '含水率%' });
  const memoInput = el('input', { type: 'text', placeholder: 'メモ（任意）' });
  const addButton = el('button', { class: 'primary', type: 'button', text: '記録する' });

  addButton.addEventListener('click', async () => {
    const conn = readConn(window.localStorage);
    if (!isConfigured(conn)) {
      say('先に接続設定をすませてください。', false);
      return;
    }
    const moisturePct = Number(pctInput.value);
    if (speciesInput.value.trim() === '' || pctInput.value === '' || Number.isNaN(moisturePct)) {
      say('樹種と含水率%を両方入れてください。', false);
      return;
    }

    addButton.disabled = true;
    const row: MoistureRow = {
      at: nowStamp(),
      species: speciesInput.value.trim(),
      moisturePct,
      memo: memoInput.value || undefined,
    };
    const result = await send(buildAppendMoistureRequest(conn, [row]));
    addButton.disabled = false;

    if (result.ok) {
      speciesInput.value = '';
      pctInput.value = '';
      memoInput.value = '';
      say('記録しました。', true);
      await reload();
    } else {
      say(`記録できませんでした：${result.message}`, false);
    }
  });

  void reload();

  return el('div', { class: 'card' }, [
    el('h2', { text: '含水率を記録' }),
    el('p', { text: '含水率計（ピン式）で割った断面の中央を測り、樹種とあわせて記録します（20%以下が目安）。' }),
    el('div', { class: 'row', style: 'margin-top:12px' }, [speciesInput, pctInput]),
    memoInput,
    el('div', { class: 'row', style: 'margin-top:12px' }, [addButton]),
    pointList,
    msg,
  ]);
}

function settingsViewCard(): HTMLElement {
  const list = el('div', { style: 'margin-top:12px;display:flex;flex-direction:column;gap:4px;font-size:14px' });

  function draw(settings: RemoteSettings): void {
    while (list.firstChild) list.firstChild.remove();
    const keys = Object.keys(settings).sort();
    if (keys.length === 0) {
      list.append(el('p', { text: '未取得です。接続設定をすませてから開き直してください。', style: 'color:var(--muted)' }));
      return;
    }
    for (const key of keys) {
      list.append(
        el('div', { style: 'display:flex;justify-content:space-between;gap:8px;border-top:1px solid var(--border);padding:4px 0' }, [
          el('span', { text: key, style: 'color:var(--muted)' }),
          el('span', { text: String(settings[key]) }),
        ]),
      );
    }
  }

  draw(readCachedSettings(window.localStorage));
  const conn = readConn(window.localStorage);
  if (isConfigured(conn)) {
    void refreshSettings(window.localStorage, conn).then(draw);
  }

  return el('div', { class: 'card' }, [
    el('h2', { text: 'ルール' }),
    el('p', { text: '1回の上限、壁の警告、点火の合図など。値はスプレッドシートの settings タブから読みます。このアプリからは変更できません。変えるときはスプレッドシートを直接編集してください。' }),
    list,
  ]);
}

function exportCard(): HTMLElement {
  const msg = el('div', { class: 'msg', role: 'status', 'aria-live': 'polite' });
  const say = (text: string, ok: boolean) => {
    msg.className = `msg ${ok ? 'ok' : 'ng'}`;
    msg.textContent = text;
  };

  const exportButton = el('button', { type: 'button', text: 'CSVで保存' });

  exportButton.addEventListener('click', async () => {
    const conn = readConn(window.localStorage);
    if (!isConfigured(conn)) {
      say('先に接続設定をすませてください。', false);
      return;
    }

    exportButton.disabled = true;
    say('読み込んでいます…', true);
    const result = await send(buildListRequest(conn, 'events'));
    exportButton.disabled = false;

    if (!result.ok || typeof result.data !== 'object' || result.data === null) {
      say(result.ok ? '窓口からの返事の形が読めませんでした。' : result.message, false);
      return;
    }
    const d = result.data as { header?: unknown; rows?: unknown };
    const header = Array.isArray(d.header) && d.header.length > 0 ? (d.header as string[]) : [...EVENT_COLUMNS];
    const rows = Array.isArray(d.rows) ? (d.rows as (string | number)[][]) : [];

    const csv = `﻿${rowsToCsv(header, rows)}`;
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = el('a', { href: url, download: `ペチカ_events_${nowStamp().replace(/[-: ]/g, '')}.csv` }) as HTMLAnchorElement;
    document.body.append(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);

    say(`${rows.length}件を書き出しました。`, true);
  });

  return el('div', { class: 'card' }, [
    el('h2', { text: '書き出し' }),
    el('p', { text: '出来事（events）の全件を、スプレッドシートにある通りの形でCSVに保存します。削除済みの行も含みます。' }),
    el('div', { class: 'row', style: 'margin-top:12px' }, [exportButton]),
    msg,
  ]);
}

export function render(): HTMLElement {
  return el('div', { class: 'body' }, [
    connForm(),
    seedImportCard(),
    switchBotImportCard(),
    calibrationCard(),
    moistureCard(),
    settingsViewCard(),
    exportCard(),
    el('p', { class: 'safety', text: 'このアプリは記録と判断の補助です。安全装置ではありません。ダンパーを閉めてよいかは、炎がないこと・熾火をかき混ぜても青い炎が出ないことを、必ず自分の目で確かめてください。' }),
  ]);
}
