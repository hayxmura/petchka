import { describe, it, expect } from 'vitest';
import {
  CONN_KEY,
  checkConn,
  clearConn,
  extractSheetId,
  isConfigured,
  maskToken,
  readConn,
  saveConn,
  type Store,
} from './settings';

/** localStorage の代わり。 */
function fakeStore(initial: Record<string, string> = {}): Store & { map: Map<string, string> } {
  const map = new Map(Object.entries(initial));
  return {
    map,
    getItem: (k) => (map.has(k) ? (map.get(k) as string) : null),
    setItem: (k, v) => void map.set(k, v),
    removeItem: (k) => void map.delete(k),
  };
}

const full = { url: 'https://script.google.com/macros/s/AAA/exec', token: 'abcd1234', sheetId: 'SHEET' };

describe('接続設定の保存と読み出し', () => {
  it('何も保存していなければ空で返る', () => {
    expect(readConn(fakeStore())).toEqual({ url: '', token: '', sheetId: '' });
  });

  it('保存したものがそのまま読める', () => {
    const store = fakeStore();
    saveConn(store, full);
    expect(readConn(store)).toEqual(full);
  });

  it('前後の空白は落とす', () => {
    const store = fakeStore();
    const saved = saveConn(store, { url: '  https://x/exec ', token: ' tok ', sheetId: ' id\n' });
    expect(saved).toEqual({ url: 'https://x/exec', token: 'tok', sheetId: 'id' });
    expect(readConn(store)).toEqual(saved);
  });

  it('中身が壊れていても落ちず、空で返る', () => {
    expect(readConn(fakeStore({ [CONN_KEY]: '{壊れている' }))).toEqual({ url: '', token: '', sheetId: '' });
    expect(readConn(fakeStore({ [CONN_KEY]: 'null' }))).toEqual({ url: '', token: '', sheetId: '' });
    expect(readConn(fakeStore({ [CONN_KEY]: '{"url":42}' }))).toEqual({ url: '', token: '', sheetId: '' });
  });

  it('消すと空に戻る', () => {
    const store = fakeStore();
    saveConn(store, full);
    clearConn(store);
    expect(readConn(store)).toEqual({ url: '', token: '', sheetId: '' });
  });

  it('3つそろって初めて「設定済み」', () => {
    expect(isConfigured(full)).toBe(true);
    expect(isConfigured({ ...full, token: '' })).toBe(false);
    expect(isConfigured({ ...full, sheetId: '' })).toBe(false);
  });
});

describe('トークンの伏せ字', () => {
  it('末尾4文字だけ見せる', () => {
    expect(maskToken('abcdefgh1234')).toBe('••••1234');
  });
  it('短いときは全部伏せる', () => {
    expect(maskToken('abcd')).toBe('••••');
    expect(maskToken('a')).toBe('••••');
  });
  it('空なら空', () => {
    expect(maskToken('')).toBe('');
    expect(maskToken('   ')).toBe('');
  });
});

describe('入力の点検', () => {
  it('そろっていれば問題なし', () => {
    expect(checkConn(full)).toEqual([]);
  });
  it('空欄はそれぞれ指摘する', () => {
    expect(checkConn({ url: '', token: '', sheetId: '' })).toHaveLength(3);
  });
  it('httpsでないURLを指摘する', () => {
    expect(checkConn({ ...full, url: 'http://script.google.com/macros/s/AAA/exec' }).join()).toContain('https://');
  });
  it('末尾が /exec でないURLを指摘する', () => {
    expect(checkConn({ ...full, url: 'https://script.google.com/macros/s/AAA/dev' }).join()).toContain('/exec');
  });
});

describe('スプレッドシートIDの取り出し', () => {
  it('URLを貼られてもIDだけ取る', () => {
    expect(extractSheetId('https://docs.google.com/spreadsheets/d/1AbC-_dEf/edit#gid=0')).toBe('1AbC-_dEf');
  });
  it('IDをそのまま貼られたらそのまま', () => {
    expect(extractSheetId('1AbC-_dEf')).toBe('1AbC-_dEf');
  });
});
