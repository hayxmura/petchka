import { describe, it, expect } from 'vitest';
import {
  EVENT_COLUMNS,
  buildAppendRequest,
  buildDeleteRequest,
  buildListRequest,
  buildAppendCalibrationRequest,
  buildAppendLoggerRequest,
  buildAppendMoistureRequest,
  buildPingRequest,
  buildSettingsRequest,
  CALIBRATION_COLUMNS,
  calibrationRowToCells,
  eventToRow,
  LOGGER_COLUMNS,
  loggerRowToCells,
  MOISTURE_COLUMNS,
  moistureRowToCells,
  newId,
  rowToCalibrationRow,
  rowToEvent,
  rowToLoggerRow,
  rowToMoistureRow,
  type CalibrationRow,
  type LoggerRow,
  type MoistureRow,
  type PetchkaEvent,
} from './api';

const conn = { url: 'https://script.google.com/macros/s/AAA/exec', token: 'tok-1234', sheetId: 'SHEET-1' };

const ignition: PetchkaEvent = {
  id: 'id-1',
  burnId: 'burn-1',
  at: '2026-12-17 13:24',
  atAccuracy: '正確',
  kind: '点火',
  wallC: 42,
  woodKg: 6,
  woodAccuracy: '正確',
  woodNote: 'カラマツ4・サワラ2',
  air: '全開',
  damper: '全開',
  door: '閉',
  createdAt: '2026-12-17 13:24',
};

describe('events の列順', () => {
  it('列の数と並びがSPEC §4 のとおり', () => {
    expect(EVENT_COLUMNS).toEqual([
      'id', '焚きID', '日時', '時刻の確度', '種別', '壁℃', '薪kg', '薪の確度', '内訳メモ',
      '空気口', 'ダンパー', 'ドア', 'メモ', '音声の元テキスト', '入力日時', '更新日時', '削除',
    ]);
  });

  it('出来事を列順に並べる', () => {
    const row = eventToRow(ignition);
    expect(row).toHaveLength(EVENT_COLUMNS.length);
    expect(row).toEqual([
      'id-1', 'burn-1', '2026-12-17 13:24', '正確', '点火', 42, 6, '正確', 'カラマツ4・サワラ2',
      '全開', '全開', '閉', '', '', '2026-12-17 13:24', '', '',
    ]);
  });

  it('未記録は空欄のままにする（0で埋めない）', () => {
    const row = eventToRow({ id: 'id-2', at: '2026-12-17 20:00', atAccuracy: '未確認', kind: 'メモ' });
    expect(row[EVENT_COLUMNS.indexOf('壁℃')]).toBe('');
    expect(row[EVENT_COLUMNS.indexOf('薪kg')]).toBe('');
    expect(row[EVENT_COLUMNS.indexOf('ダンパー')]).toBe('');
  });

  it('壁0℃は空欄にせず0のまま残す', () => {
    const row = eventToRow({ id: 'id-3', at: '2026-12-17 06:00', atAccuracy: '正確', kind: '壁測定', wallC: 0 });
    expect(row[EVENT_COLUMNS.indexOf('壁℃')]).toBe(0);
  });
});

describe('送る形の組み立て', () => {
  it('追記は POST、text/plain、tabとrowsを持つ', () => {
    const req = buildAppendRequest(conn, [ignition]);
    expect(req.url).toBe(conn.url);
    expect(req.method).toBe('POST');
    expect(req.contentType).toBe('text/plain;charset=utf-8');
    expect(JSON.parse(req.body)).toEqual({
      action: 'append',
      tab: 'events',
      rows: [eventToRow(ignition)],
      token: 'tok-1234',
      sheetId: 'SHEET-1',
    });
  });

  it('削除はidだけを送る', () => {
    expect(JSON.parse(buildDeleteRequest(conn, ['id-1', 'id-2']).body)).toEqual({
      action: 'delete', tab: 'events', ids: ['id-1', 'id-2'], token: 'tok-1234', sheetId: 'SHEET-1',
    });
  });

  it('接続の試しは行を送らない', () => {
    expect(JSON.parse(buildPingRequest(conn).body)).toEqual({
      action: 'ping', token: 'tok-1234', sheetId: 'SHEET-1',
    });
  });

  it('読み出しは GET で、トークンをURLに付ける', () => {
    const list = buildListRequest(conn);
    expect(list.method).toBe('GET');
    const u = new URL(list.url);
    expect(u.searchParams.get('action')).toBe('list');
    expect(u.searchParams.get('tab')).toBe('events');
    expect(u.searchParams.get('token')).toBe('tok-1234');
    expect(u.searchParams.get('sheetId')).toBe('SHEET-1');

    expect(new URL(buildSettingsRequest(conn).url).searchParams.get('action')).toBe('settings');
  });

  it('トークンはURLにもbodyにも、設定された値しか入らない', () => {
    expect(buildAppendRequest(conn, [ignition]).body).not.toContain('undefined');
  });
});

describe('ID', () => {
  it('呼ぶたびに違う', () => {
    const ids = new Set(Array.from({ length: 100 }, () => newId()));
    expect(ids.size).toBe(100);
  });
});

describe('rowToEvent（list の読み出し結果を戻す）', () => {
  it('eventToRowの行を戻すと、元の出来事に一致する', () => {
    const row = eventToRow(ignition);
    expect(rowToEvent([...EVENT_COLUMNS], row)).toEqual({ ...ignition, deleted: false });
  });

  it('列の並びが違っても、見出し名で正しく読む', () => {
    const header = ['削除', '種別', 'id', '日時', '時刻の確度'];
    const row = ['', '点火', 'id-9', '2026-12-17 13:24', '約'];
    expect(rowToEvent(header, row)).toEqual({
      id: 'id-9',
      burnId: undefined,
      at: '2026-12-17 13:24',
      atAccuracy: '約',
      kind: '点火',
      wallC: undefined,
      woodKg: undefined,
      woodAccuracy: undefined,
      woodNote: undefined,
      air: undefined,
      damper: undefined,
      door: undefined,
      memo: undefined,
      rawText: undefined,
      createdAt: undefined,
      updatedAt: undefined,
      deleted: false,
    });
  });

  it('idが無い、日時が無い、種別が読めない行はnull', () => {
    const header = [...EVENT_COLUMNS];
    expect(rowToEvent(header, eventToRow({ ...ignition, id: '' }))).toBeNull();
    expect(rowToEvent(header, eventToRow({ ...ignition, at: '' }))).toBeNull();
    const badKindRow = eventToRow(ignition).map((v, i) => (header[i] === '種別' ? 'よくわからない' : v));
    expect(rowToEvent(header, badKindRow)).toBeNull();
  });

  it('削除列に何か入っていれば削除済み', () => {
    const header = [...EVENT_COLUMNS];
    const row = eventToRow(ignition).map((v, i) => (header[i] === '削除' ? '1' : v));
    expect(rowToEvent(header, row)?.deleted).toBe(true);
  });

  it('時刻の確度が読めなければ未確認扱い', () => {
    const header = ['id', '日時', '種別'];
    expect(rowToEvent(header, ['id-1', '2026-12-17 13:24', 'メモ'])?.atAccuracy).toBe('未確認');
  });
});

describe('logger（SwitchBot）', () => {
  const row: LoggerRow = {
    at: '2026-12-05 00:00',
    device: '①',
    tempC: 18.3,
    humidity: 46,
    sourceFile: 'ソファー裏_7b0143910417e57f_20261204_20261215.csv',
    importedAt: '2026-12-18 07:00',
  };

  it('列順はLOGGER_COLUMNSのとおり', () => {
    expect(LOGGER_COLUMNS).toEqual(['日時', '機器', '温度℃', '湿度%', '取り込み元ファイル', '取り込み日時']);
    expect(loggerRowToCells(row)).toEqual([
      '2026-12-05 00:00',
      '①',
      18.3,
      46,
      'ソファー裏_7b0143910417e57f_20261204_20261215.csv',
      '2026-12-18 07:00',
    ]);
  });

  it('往復できる', () => {
    expect(rowToLoggerRow([...LOGGER_COLUMNS], loggerRowToCells(row))).toEqual(row);
  });

  it('日時か機器が読めない行はnull', () => {
    const header = [...LOGGER_COLUMNS];
    expect(rowToLoggerRow(header, loggerRowToCells({ ...row, at: '' }))).toBeNull();
    const badDevice = loggerRowToCells(row).map((v, i) => (header[i] === '機器' ? '⑤' : v));
    expect(rowToLoggerRow(header, badDevice)).toBeNull();
  });

  it('append は logger タブを指定する', () => {
    const req = buildAppendLoggerRequest(conn, [row]);
    expect(JSON.parse(req.body)).toMatchObject({ action: 'append', tab: 'logger' });
  });
});

describe('calibration（壁ロガーの補正）', () => {
  const row: CalibrationRow = {
    at: '2026-12-18 08:00',
    loggerValue: 44.5,
    irValue: 45.0,
    memo: '目地の台座',
  };

  it('列順はCALIBRATION_COLUMNSのとおり', () => {
    expect(CALIBRATION_COLUMNS).toEqual(['日時', 'ロガーの値', '放射温度計の値', 'メモ']);
    expect(calibrationRowToCells(row)).toEqual(['2026-12-18 08:00', 44.5, 45.0, '目地の台座']);
  });

  it('往復できる', () => {
    expect(rowToCalibrationRow([...CALIBRATION_COLUMNS], calibrationRowToCells(row))).toEqual(row);
  });

  it('日時・値が読めない行はnull', () => {
    const header = [...CALIBRATION_COLUMNS];
    expect(rowToCalibrationRow(header, calibrationRowToCells({ ...row, at: '' }))).toBeNull();
    const badLogger = calibrationRowToCells(row).map((v, i) => (header[i] === 'ロガーの値' ? 'abc' : v));
    expect(rowToCalibrationRow(header, badLogger)).toBeNull();
  });

  it('append は calibration タブを指定する', () => {
    const req = buildAppendCalibrationRequest(conn, [row]);
    expect(JSON.parse(req.body)).toMatchObject({ action: 'append', tab: 'calibration' });
  });

  it('delete はタブを指定できる（既定はevents）', () => {
    expect(JSON.parse(buildDeleteRequest(conn, ['x']).body)).toMatchObject({ tab: 'events' });
    expect(JSON.parse(buildDeleteRequest(conn, ['2026-12-18 08:00'], 'calibration').body)).toMatchObject({ tab: 'calibration' });
  });
});

describe('moisture（含水率）', () => {
  const row: MoistureRow = {
    at: '2026-12-18 08:00',
    species: '楢',
    moisturePct: 18.5,
    memo: '割った断面の中央',
  };

  it('列順はMOISTURE_COLUMNSのとおり', () => {
    expect(MOISTURE_COLUMNS).toEqual(['日時', '樹種', '含水率%', 'メモ']);
    expect(moistureRowToCells(row)).toEqual(['2026-12-18 08:00', '楢', 18.5, '割った断面の中央']);
  });

  it('往復できる', () => {
    expect(rowToMoistureRow([...MOISTURE_COLUMNS], moistureRowToCells(row))).toEqual(row);
  });

  it('日時・樹種・含水率が読めない行はnull', () => {
    const header = [...MOISTURE_COLUMNS];
    expect(rowToMoistureRow(header, moistureRowToCells({ ...row, at: '' }))).toBeNull();
    expect(rowToMoistureRow(header, moistureRowToCells({ ...row, species: '' }))).toBeNull();
    const badPct = moistureRowToCells(row).map((v, i) => (header[i] === '含水率%' ? 'abc' : v));
    expect(rowToMoistureRow(header, badPct)).toBeNull();
  });

  it('append は moisture タブを指定する', () => {
    const req = buildAppendMoistureRequest(conn, [row]);
    expect(JSON.parse(req.body)).toMatchObject({ action: 'append', tab: 'moisture' });
  });

  it('delete・list も moisture タブを指定できる', () => {
    expect(JSON.parse(buildDeleteRequest(conn, ['2026-12-18 08:00'], 'moisture').body)).toMatchObject({ tab: 'moisture' });
    expect(buildListRequest(conn, 'moisture').url).toContain('tab=moisture');
  });
});
