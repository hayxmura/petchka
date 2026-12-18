import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { detectSwitchBotDevice, parseSeedCsv, parseSwitchBotCsv } from './csvImport';

const IMPORTED_AT = '2026-12-17 20:00';

describe('見出し行つきの小さなCSV', () => {
  const csv = [
    '日時,時刻の確度,種別,壁℃,薪kg,薪の確度,空気口,ダンパー,ドア,メモ',
    '2026-12-08 08:00,約,点火,,,未確認,,,,元記録「8:00〜10:50」',
    '2026-12-08 10:50,約,燃え尽き,52,,,,閉,,元記録の続き',
  ].join('\n');

  it('2件に変換される', () => {
    const { events, errors } = parseSeedCsv(csv, IMPORTED_AT);
    expect(errors).toEqual([]);
    expect(events).toHaveLength(2);
  });

  it('idは行番号から決まる固定値', () => {
    const { events } = parseSeedCsv(csv, IMPORTED_AT);
    expect(events.map((e) => e.id)).toEqual(['seed-001', 'seed-002']);
  });

  it('同じCSVを2回変換しても、同じidになる（取り込みは1回分だけ増える）', () => {
    const a = parseSeedCsv(csv, IMPORTED_AT).events;
    const b = parseSeedCsv(csv, IMPORTED_AT).events;
    expect(a.map((e) => e.id)).toEqual(b.map((e) => e.id));
  });

  it('点火と燃え尽きに同じ焚きIDが付く', () => {
    const { events } = parseSeedCsv(csv, IMPORTED_AT);
    expect(events[0]?.burnId).toBeDefined();
    expect(events[0]?.burnId).toBe(events[1]?.burnId);
  });

  it('壁・薪kgは空欄のままにする（0にしない）', () => {
    const { events } = parseSeedCsv(csv, IMPORTED_AT);
    expect(events[0]?.wallC).toBeUndefined();
    expect(events[0]?.woodKg).toBeUndefined();
    expect(events[0]?.woodAccuracy).toBe('未確認');
    expect(events[1]?.wallC).toBe(52);
    expect(events[1]?.damper).toBe('閉');
  });

  it('入力日時は渡した取り込み時刻になる', () => {
    const { events } = parseSeedCsv(csv, IMPORTED_AT);
    expect(events[0]?.createdAt).toBe(IMPORTED_AT);
  });
});

describe('見出し行なしでも読める', () => {
  it('1行目がデータなら、そのまま取り込む', () => {
    const csv = '2026-12-08 08:00,正確,メモ,,,,,,,ひとこと';
    const { events, errors } = parseSeedCsv(csv, IMPORTED_AT);
    expect(errors).toEqual([]);
    expect(events).toHaveLength(1);
  });
});

describe('焚きIDのまとめ方', () => {
  it('追加・壁測定・メモは、開いている焚きに付く', () => {
    const csv = [
      '2026-12-10 21:00,正確,点火,55,4,約,,,,',
      '2026-12-10 21:30,正確,壁測定,58,,,,,,',
      '2026-12-10 22:30,正確,燃え尽き,63,,,,,,',
      '2026-12-11 21:00,正確,メモ,,,,,,,留守開始',
    ].join('\n');
    const { events } = parseSeedCsv(csv, IMPORTED_AT);
    const burnId = events[0]?.burnId;
    expect(burnId).toBeDefined();
    expect(events[1]?.burnId).toBe(burnId);
    expect(events[2]?.burnId).toBe(burnId);
    // 燃え尽きのあとは焚きが閉じているので、次のメモには付かない
    expect(events[3]?.burnId).toBeUndefined();
  });

  it('2つの点火には別々の焚きIDが付く', () => {
    const csv = [
      '2026-12-14 06:30,正確,点火,13,9,正確,,,,',
      '2026-12-14 10:00,正確,燃え尽き,55,,,,,,',
      '2026-12-14 15:50,正確,点火,47,7,約,,,,',
      '2026-12-14 19:10,正確,燃え尽き,61,,,,,,',
    ].join('\n');
    const { events } = parseSeedCsv(csv, IMPORTED_AT);
    expect(events[0]?.burnId).not.toBe(events[2]?.burnId);
  });
});

describe('読めない行は捨てて理由を残す', () => {
  it('日時の形が違う', () => {
    const { events, errors } = parseSeedCsv('2026/12/08 08:00,正確,点火,,,,,,,', IMPORTED_AT);
    expect(events).toHaveLength(0);
    expect(errors[0]?.reason).toContain('日時');
  });

  it('時刻の確度が規則に無い', () => {
    const { errors } = parseSeedCsv('2026-12-08 08:00,だいたい,点火,,,,,,,', IMPORTED_AT);
    expect(errors[0]?.reason).toContain('時刻の確度');
  });

  it('種別が規則に無い', () => {
    const { errors } = parseSeedCsv('2026-12-08 08:00,正確,ふつか酔い,,,,,,,', IMPORTED_AT);
    expect(errors[0]?.reason).toContain('種別');
  });

  it('壁℃が数値でない行は、焚きIDの状態を崩さない', () => {
    const csv = [
      '2026-12-08 08:00,正確,点火,abc,,,,,,',
      '2026-12-08 09:00,正確,燃え尽き,50,,,,,,',
    ].join('\n');
    const { events, errors } = parseSeedCsv(csv, IMPORTED_AT);
    expect(errors).toHaveLength(1);
    expect(events).toHaveLength(1);
    // 1行目は捨てられたので、燃え尽きは「開いている焚き」が無い状態で読まれる
    expect(events[0]?.burnId).toBeUndefined();
  });
});

describe('実物の events_seed.csv', () => {
  const csv = readFileSync(new URL('../events_seed.csv', import.meta.url), 'utf-8');

  it('全行がエラー無く変換できる', () => {
    const { events, errors } = parseSeedCsv(csv, IMPORTED_AT);
    expect(errors).toEqual([]);
    expect(events).toHaveLength(33);
  });

  it('idに重複が無い', () => {
    const { events } = parseSeedCsv(csv, IMPORTED_AT);
    expect(new Set(events.map((e) => e.id)).size).toBe(events.length);
  });

  it('点火が燃え尽きより1つだけ多い（最後の焚きはまだ燃え尽きていない）', () => {
    const { events } = parseSeedCsv(csv, IMPORTED_AT);
    const ignitions = events.filter((e) => e.kind === '点火').length;
    const burnouts = events.filter((e) => e.kind === '燃え尽き').length;
    expect(ignitions - burnouts).toBe(1);
  });

  it('最後の点火の焚きは、まだ開いたまま（燃え尽きが無い）', () => {
    const { events } = parseSeedCsv(csv, IMPORTED_AT);
    const lastIgnition = [...events].reverse().find((e) => e.kind === '点火');
    const sameB = events.filter((e) => e.burnId === lastIgnition?.burnId);
    expect(sameB.every((e) => e.kind !== '燃え尽き')).toBe(true);
  });

  it('最後の行まで読み込む（12/16 20:00 点火）', () => {
    const { events } = parseSeedCsv(csv, IMPORTED_AT);
    const last = events[events.length - 1];
    expect(last?.at).toBe('2026-12-16 20:00');
    expect(last?.kind).toBe('点火');
    expect(last?.woodAccuracy).toBe('以内');
  });
});

describe('SwitchBotのCSV', () => {
  const FILENAME = 'ソファー裏_7b0143910417e57f_20261204_20261215.csv';
  const CSV = [
    'timestamp,temperature(℃),humidity(%),dpt(℃),vpd(kPa),absoluteHumidity(g/m³)',
    '2026-12-05 00:00:00,18.3,46,6.5,1.14,7.19',
    '2026-12-05 00:15:00,18.3,46,6.4,1.13,7.18',
  ].join('\n');

  it('ファイル名から機器を判別する', () => {
    expect(detectSwitchBotDevice(FILENAME)).toBe('①');
    expect(detectSwitchBotDevice('Pantry_c6363556f0e0e855_20261204_20261215.csv')).toBe('②');
    expect(detectSwitchBotDevice('天井_97dfaaadd16da7b3_20261204_20261215.csv')).toBe('③');
    expect(detectSwitchBotDevice('伊那屋外日陰_c371c806476972e5_20261204_20261215.csv')).toBe('④');
    expect(detectSwitchBotDevice('よくわからないファイル.csv')).toBeUndefined();
  });

  it('timestamp・temperature・humidityだけを使い、秒は切り落とす', () => {
    const { rows, errors, device } = parseSwitchBotCsv(CSV, FILENAME, IMPORTED_AT);
    expect(errors).toEqual([]);
    expect(device).toBe('①');
    expect(rows).toEqual([
      { at: '2026-12-05 00:00', device: '①', tempC: 18.3, humidity: 46, sourceFile: FILENAME, importedAt: IMPORTED_AT },
      { at: '2026-12-05 00:15', device: '①', tempC: 18.3, humidity: 46, sourceFile: FILENAME, importedAt: IMPORTED_AT },
    ]);
  });

  it('機器が分からないときはerrorsに積んで、行は作らない', () => {
    const { rows, errors, device } = parseSwitchBotCsv(CSV, 'よくわからないファイル.csv', IMPORTED_AT);
    expect(rows).toEqual([]);
    expect(device).toBeUndefined();
    expect(errors[0]?.reason).toContain('機器');
  });

  it('画面で選んだ機器を優先する', () => {
    const { rows, device } = parseSwitchBotCsv(CSV, 'よくわからないファイル.csv', IMPORTED_AT, '④');
    expect(device).toBe('④');
    expect(rows[0]?.device).toBe('④');
  });

  it('見出し行が無くても読める', () => {
    const { rows, errors } = parseSwitchBotCsv('2026-12-05 00:00:00,18.3,46,6.5,1.14,7.19', FILENAME, IMPORTED_AT);
    expect(errors).toEqual([]);
    expect(rows).toHaveLength(1);
  });

  it('日時や数値が読めない行は捨てて理由を残す', () => {
    const bad = [
      'timestamp,temperature(℃),humidity(%),dpt(℃),vpd(kPa),absoluteHumidity(g/m³)',
      '2026/12/05 00:00:00,18.3,46,,,',
      '2026-12-05 00:15:00,abc,46,,,',
    ].join('\n');
    const { rows, errors } = parseSwitchBotCsv(bad, FILENAME, IMPORTED_AT);
    expect(rows).toEqual([]);
    expect(errors).toHaveLength(2);
    expect(errors[0]?.reason).toContain('日時');
    expect(errors[1]?.reason).toContain('温度');
  });

  it('全欄がダブルクォートで囲まれた形式（壁ロガーの機種）も読める', () => {
    const quoted = [
      '"Timestamp","Temperature_Celsius(°C)","Relative_Humidity(%)","Absolute_Humidity(g/m³)","DPT_Celsius(°C)","VPD(kPa)"',
      '"2026-12-10 00:00:48","27.0","36","9.3","10.7","2.28"',
      '"2026-12-10 00:15:48","26.8","36","9.2","10.5","2.26"',
    ].join('\n');
    const { rows, errors } = parseSwitchBotCsv(quoted, '蓄熱壁_data.csv', IMPORTED_AT, '壁');
    expect(errors).toEqual([]);
    expect(rows).toEqual([
      { at: '2026-12-10 00:00', device: '壁', tempC: 27.0, humidity: 36, sourceFile: '蓄熱壁_data.csv', importedAt: IMPORTED_AT },
      { at: '2026-12-10 00:15', device: '壁', tempC: 26.8, humidity: 36, sourceFile: '蓄熱壁_data.csv', importedAt: IMPORTED_AT },
    ]);
  });
});
