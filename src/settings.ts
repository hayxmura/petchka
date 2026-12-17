// 接続設定の読み書き。秘密情報は端末のlocalStorageだけに置き、コードにもリポジトリにも書かない。
// 画面に依存しないよう、保存先は外から渡す（テストしやすくするため）。

export type Conn = {
  /** Apps Script のウェブアプリURL（末尾が /exec） */
  url: string;
  /** 共有トークン */
  token: string;
  /** スプレッドシートID */
  sheetId: string;
};

export const EMPTY_CONN: Conn = { url: '', token: '', sheetId: '' };

export const CONN_KEY = 'petchka.conn.v1';

/** localStorage と同じ形。テストでは偽物を渡す。 */
export interface Store {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

function asString(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

/** 保存された接続設定を読む。無い・壊れているときは空で返す（推測で埋めない）。 */
export function readConn(store: Store): Conn {
  const raw = store.getItem(CONN_KEY);
  if (!raw) return { ...EMPTY_CONN };
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null) return { ...EMPTY_CONN };
    const o = parsed as Record<string, unknown>;
    return { url: asString(o['url']), token: asString(o['token']), sheetId: asString(o['sheetId']) };
  } catch {
    return { ...EMPTY_CONN };
  }
}

/** 前後の空白を落として保存し、保存した値を返す。 */
export function saveConn(store: Store, conn: Conn): Conn {
  const clean: Conn = {
    url: asString(conn.url),
    token: asString(conn.token),
    sheetId: asString(conn.sheetId),
  };
  store.setItem(CONN_KEY, JSON.stringify(clean));
  return clean;
}

export function clearConn(store: Store): void {
  store.removeItem(CONN_KEY);
}

/** 3つとも入っているか。 */
export function isConfigured(conn: Conn): boolean {
  return conn.url !== '' && conn.token !== '' && conn.sheetId !== '';
}

/** トークンを画面に出すときの伏せ字。末尾4文字だけ見せる。 */
export function maskToken(token: string): string {
  const t = token.trim();
  if (t === '') return '';
  if (t.length <= 4) return '••••';
  return '••••' + t.slice(-4);
}

/** 入力の問題点を日本語で並べて返す。問題なしなら空の配列。 */
export function checkConn(conn: Conn): string[] {
  const problems: string[] = [];
  const url = asString(conn.url);

  if (url === '') {
    problems.push('Apps ScriptのURLを入れてください。');
  } else if (!url.startsWith('https://')) {
    problems.push('URLは https:// で始まるものを入れてください。');
  } else if (!url.endsWith('/exec')) {
    problems.push('URLの末尾が /exec になっていません。「デプロイ」で出たウェブアプリのURLを貼ってください。');
  }

  if (asString(conn.token) === '') {
    problems.push('共有トークンを入れてください。');
  }
  if (asString(conn.sheetId) === '') {
    problems.push('スプレッドシートIDを入れてください。');
  }
  return problems;
}

/** スプレッドシートのURLを貼られても、IDだけ取り出せるようにする。 */
export function extractSheetId(input: string): string {
  const s = asString(input);
  const m = /\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/.exec(s);
  return m && m[1] ? m[1] : s;
}
