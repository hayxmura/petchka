import { describe, it, expect } from 'vitest';
import { rowsToCsv } from './csvExport';

describe('CSVの組み立て', () => {
  it('見出しと行をカンマ区切りで並べる', () => {
    expect(rowsToCsv(['id', '種別'], [['e1', '点火']])).toBe('id,種別\r\ne1,点火');
  });

  it('行が無くても見出しだけ出す', () => {
    expect(rowsToCsv(['id', '種別'], [])).toBe('id,種別');
  });

  it('カンマ・引用符・改行を含む値はダブルクォートで囲み、引用符は二重にする', () => {
    expect(rowsToCsv(['メモ'], [['a,b']])).toBe('メモ\r\n"a,b"');
    expect(rowsToCsv(['メモ'], [['a"b']])).toBe('メモ\r\n"a""b"');
    expect(rowsToCsv(['メモ'], [['a\nb']])).toBe('メモ\r\n"a\nb"');
  });

  it('空欄や数値もそのまま出す', () => {
    expect(rowsToCsv(['壁℃', 'メモ'], [[42, '']])).toBe('壁℃,メモ\r\n42,');
  });
});
