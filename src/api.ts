// Apps Script の窓口へ送る「形」を組み立てるところ。
// 組み立て（純粋な関数）と、実際に送る部分（send）を分けて、組み立てだけをテストする。

import type { Conn } from './settings';

/** events タブの列の並び。SPEC §4 のとおり。ここを正本にする。 */
export const EVENT_COLUMNS = [
  'id',
  '焚きID',
  '日時',
  '時刻の確度',
  '種別',
  '壁℃',
  '薪kg',
  '薪の確度',
  '内訳メモ',
  '空気口',
  'ダンパー',
  'ドア',
  'メモ',
  '音声の元テキスト',
  '入力日時',
  '更新日時',
  '削除',
] as const;

export const LOGGER_COLUMNS = ['日時', '機器', '温度℃', '湿度%', '取り込み元ファイル', '取り込み日時'] as const;
export const CALIBRATION_COLUMNS = ['日時', 'ロガーの値', '放射温度計の値', 'メモ'] as const;
export const MOISTURE_COLUMNS = ['日時', '樹種', '含水率%', 'メモ'] as const;
export const SETTINGS_COLUMNS = ['キー', '値', '説明'] as const;

export type TimeAccuracy = '正確' | '約' | '未確認';
export type WoodAccuracy = '正確' | '約' | '以内' | '未確認';
export type EventKind = '点火' | '追加' | '燃え尽き' | '壁測定' | '対策' | '朝チェック' | 'メモ';
export type Opening = '閉' | '少し' | '半分' | 'ほぼ全開' | '全開';
export type DoorState = '閉' | '開';

/** 1件の出来事。分からないものは undefined のままにして、推測で埋めない。 */
export type PetchkaEvent = {
  id: string;
  burnId?: string;
  at: string;              // JST、分まで（例 "2026-12-17 13:24"）
  atAccuracy: TimeAccuracy;
  kind: EventKind;
  wallC?: number;
  woodKg?: number;
  woodAccuracy?: WoodAccuracy;
  woodNote?: string;
  air?: Opening;
  damper?: Opening;
  door?: DoorState;
  memo?: string;
  rawText?: string;
  createdAt?: string;
  updatedAt?: string;
  deleted?: boolean;
};

/** 空欄は空文字で置く（未記録を「0」にしない）。 */
function cell(value: string | number | boolean | undefined): string | number {
  if (value === undefined) return '';
  if (typeof value === 'boolean') return value ? '1' : '';
  return value;
}

/** 出来事を events の列順に並べ替える。 */
export function eventToRow(ev: PetchkaEvent): (string | number)[] {
  return [
    cell(ev.id),
    cell(ev.burnId),
    cell(ev.at),
    cell(ev.atAccuracy),
    cell(ev.kind),
    cell(ev.wallC),
    cell(ev.woodKg),
    cell(ev.woodAccuracy),
    cell(ev.woodNote),
    cell(ev.air),
    cell(ev.damper),
    cell(ev.door),
    cell(ev.memo),
    cell(ev.rawText),
    cell(ev.createdAt),
    cell(ev.updatedAt),
    cell(ev.deleted),
  ];
}

const TIME_ACCURACIES: TimeAccuracy[] = ['正確', '約', '未確認'];
const WOOD_ACCURACIES: WoodAccuracy[] = ['正確', '約', '以内', '未確認'];
const EVENT_KINDS: EventKind[] = ['点火', '追加', '燃え尽き', '壁測定', '対策', '朝チェック', 'メモ'];
const OPENINGS: Opening[] = ['閉', '少し', '半分', 'ほぼ全開', '全開'];
const DOOR_STATES: DoorState[] = ['閉', '開'];

function str(v: unknown): string {
  return v === undefined || v === null ? '' : String(v).trim();
}
function numOrUndefined(v: unknown): number | undefined {
  const s = str(v);
  if (s === '') return undefined;
  const n = Number(s);
  return Number.isNaN(n) ? undefined : n;
}
function oneOf<T extends string>(v: unknown, options: readonly T[]): T | undefined {
  const s = str(v);
  return (options as readonly string[]).includes(s) ? (s as T) : undefined;
}

/**
 * `list`で返ってきた行（見出し名つき）を出来事に戻す。壊れた行・種別が読めない行はnullにして呼び出し側で捨てる。
 * 列の並びは見出し名で引くので、Apps Script側の列順が変わっても壊れない。
 */
export function rowToEvent(header: string[], row: (string | number)[]): PetchkaEvent | null {
  const at = (name: string): string | number | undefined => {
    const i = header.indexOf(name);
    return i === -1 ? undefined : row[i];
  };

  const id = str(at('id'));
  const atStr = str(at('日時'));
  const kind = oneOf(at('種別'), EVENT_KINDS);
  if (id === '' || atStr === '' || kind === undefined) return null;

  const burnIdRaw = str(at('焚きID'));
  const atAccuracy = oneOf(at('時刻の確度'), TIME_ACCURACIES) ?? '未確認';
  const woodAccuracy = oneOf(at('薪の確度'), WOOD_ACCURACIES);
  const woodNote = str(at('内訳メモ'));
  const air = oneOf(at('空気口'), OPENINGS);
  const damper = oneOf(at('ダンパー'), OPENINGS);
  const door = oneOf(at('ドア'), DOOR_STATES);
  const memo = str(at('メモ'));
  const rawText = str(at('音声の元テキスト'));
  const createdAt = str(at('入力日時'));
  const updatedAt = str(at('更新日時'));
  const deleted = str(at('削除')) !== '';

  return {
    id,
    burnId: burnIdRaw === '' ? undefined : burnIdRaw,
    at: atStr,
    atAccuracy,
    kind,
    wallC: numOrUndefined(at('壁℃')),
    woodKg: numOrUndefined(at('薪kg')),
    woodAccuracy,
    woodNote: woodNote === '' ? undefined : woodNote,
    air,
    damper,
    door,
    memo: memo === '' ? undefined : memo,
    rawText: rawText === '' ? undefined : rawText,
    createdAt: createdAt === '' ? undefined : createdAt,
    updatedAt: updatedAt === '' ? undefined : updatedAt,
    deleted,
  };
}

/** logger タブの「機器」。壁は当面は手測り（events の壁測定／点火／燃え尽き）から拾う。 */
export type LoggerDevice = '壁' | '①' | '②' | '③' | '④';
const LOGGER_DEVICES: LoggerDevice[] = ['壁', '①', '②', '③', '④'];

/** 画面に出す名前（SPEC §3のとおり）。スプレッドシートに書く値は①〜④・壁のまま変えない。 */
export const LOGGER_DEVICE_LABELS: Record<LoggerDevice, string> = {
  壁: '壁',
  '①': '①ソファー裏',
  '②': '②パントリー',
  '③': '③天井',
  '④': '④屋外日陰',
};

export type LoggerRow = {
  at: string; // JST「2026-12-05 00:00」
  device: LoggerDevice;
  tempC?: number;
  humidity?: number;
  sourceFile?: string;
  importedAt?: string;
};

export function loggerRowToCells(row: LoggerRow): (string | number)[] {
  return [
    cell(row.at),
    cell(row.device),
    cell(row.tempC),
    cell(row.humidity),
    cell(row.sourceFile),
    cell(row.importedAt),
  ];
}

export function rowToLoggerRow(header: string[], cells: (string | number)[]): LoggerRow | null {
  const at = (name: string): string | number | undefined => {
    const i = header.indexOf(name);
    return i === -1 ? undefined : cells[i];
  };
  const atStr = str(at('日時'));
  const device = oneOf(at('機器'), LOGGER_DEVICES);
  if (atStr === '' || device === undefined) return null;

  const sourceFile = str(at('取り込み元ファイル'));
  const importedAt = str(at('取り込み日時'));
  return {
    at: atStr,
    device,
    tempC: numOrUndefined(at('温度℃')),
    humidity: numOrUndefined(at('湿度%')),
    sourceFile: sourceFile === '' ? undefined : sourceFile,
    importedAt: importedAt === '' ? undefined : importedAt,
  };
}

export type CalibrationRow = {
  at: string; // JST「2026-12-18 08:00」。1分に1点の前提（重複除去もここで見る）
  loggerValue: number;
  irValue: number;
  memo?: string;
};

export function calibrationRowToCells(row: CalibrationRow): (string | number)[] {
  return [cell(row.at), cell(row.loggerValue), cell(row.irValue), cell(row.memo)];
}

export function rowToCalibrationRow(header: string[], cells: (string | number)[]): CalibrationRow | null {
  const at = (name: string): string | number | undefined => {
    const i = header.indexOf(name);
    return i === -1 ? undefined : cells[i];
  };
  const atStr = str(at('日時'));
  const loggerValue = numOrUndefined(at('ロガーの値'));
  const irValue = numOrUndefined(at('放射温度計の値'));
  if (atStr === '' || loggerValue === undefined || irValue === undefined) return null;

  const memo = str(at('メモ'));
  return { at: atStr, loggerValue, irValue, memo: memo === '' ? undefined : memo };
}

export type MoistureRow = {
  at: string; // JST「2026-12-18 08:00」
  species: string;
  moisturePct: number;
  memo?: string;
};

export function moistureRowToCells(row: MoistureRow): (string | number)[] {
  return [cell(row.at), cell(row.species), cell(row.moisturePct), cell(row.memo)];
}

export function rowToMoistureRow(header: string[], cells: (string | number)[]): MoistureRow | null {
  const at = (name: string): string | number | undefined => {
    const i = header.indexOf(name);
    return i === -1 ? undefined : cells[i];
  };
  const atStr = str(at('日時'));
  const species = str(at('樹種'));
  const moisturePct = numOrUndefined(at('含水率%'));
  if (atStr === '' || species === '' || moisturePct === undefined) return null;

  const memo = str(at('メモ'));
  return { at: atStr, species, moisturePct, memo: memo === '' ? undefined : memo };
}

export type ApiAction = 'ping' | 'append' | 'update' | 'delete' | 'list' | 'settings';

export type PostRequest = {
  url: string;
  method: 'POST';
  /** Apps Script は事前確認（preflight）に答えないので、text/plain で送る。 */
  contentType: 'text/plain;charset=utf-8';
  body: string;
};

export type GetRequest = {
  url: string;
  method: 'GET';
};

type PostPayload = {
  action: ApiAction;
  token: string;
  sheetId: string;
  tab?: string;
  rows?: (string | number)[][];
  ids?: string[];
};

function buildPost(conn: Conn, payload: Omit<PostPayload, 'token' | 'sheetId'>): PostRequest {
  const body: PostPayload = {
    ...payload,
    token: conn.token,
    sheetId: conn.sheetId,
  };
  return {
    url: conn.url,
    method: 'POST',
    contentType: 'text/plain;charset=utf-8',
    body: JSON.stringify(body),
  };
}

/** つながるかどうかだけを試す。窓口の側でテスト行を書いて、すぐ消す。 */
export function buildPingRequest(conn: Conn): PostRequest {
  return buildPost(conn, { action: 'ping' });
}

export function buildAppendRequest(conn: Conn, events: PetchkaEvent[]): PostRequest {
  return buildPost(conn, { action: 'append', tab: 'events', rows: events.map(eventToRow) });
}

export function buildUpdateRequest(conn: Conn, events: PetchkaEvent[]): PostRequest {
  return buildPost(conn, { action: 'update', tab: 'events', rows: events.map(eventToRow) });
}

export function buildDeleteRequest(conn: Conn, ids: string[], tab: 'events' | 'calibration' | 'moisture' = 'events'): PostRequest {
  return buildPost(conn, { action: 'delete', tab, ids });
}

/** SwitchBotのCSVをlogger に流し込む。重複除去（日時＋機器）は窓口側で行う。 */
export function buildAppendLoggerRequest(conn: Conn, rows: LoggerRow[]): PostRequest {
  return buildPost(conn, { action: 'append', tab: 'logger', rows: rows.map(loggerRowToCells) });
}

/** 補正の点を1つ記録する。日時が同じ点は窓口側で重複除去される。 */
export function buildAppendCalibrationRequest(conn: Conn, rows: CalibrationRow[]): PostRequest {
  return buildPost(conn, { action: 'append', tab: 'calibration', rows: rows.map(calibrationRowToCells) });
}

/** 含水率の点を1つ記録する。日時が同じ点は窓口側で重複除去される。 */
export function buildAppendMoistureRequest(conn: Conn, rows: MoistureRow[]): PostRequest {
  return buildPost(conn, { action: 'append', tab: 'moisture', rows: rows.map(moistureRowToCells) });
}

function buildGet(conn: Conn, action: ApiAction, extra: Record<string, string> = {}): GetRequest {
  const q = new URLSearchParams({ action, token: conn.token, sheetId: conn.sheetId, ...extra });
  return { url: `${conn.url}?${q.toString()}`, method: 'GET' };
}

export function buildListRequest(
  conn: Conn,
  tab: 'events' | 'logger' | 'calibration' | 'moisture' = 'events',
): GetRequest {
  return buildGet(conn, 'list', { tab });
}

export function buildSettingsRequest(conn: Conn): GetRequest {
  return buildGet(conn, 'settings');
}

export type ApiResult =
  | { ok: true; data?: unknown }
  | { ok: false; message: string };

/** 端末で作る一意のID。再送しても重複しないように、作るのは1回だけ。 */
export function newId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/** 実際に送る。失敗の理由は日本語にして返す。 */
export async function send(req: PostRequest | GetRequest): Promise<ApiResult> {
  let res: Response;
  try {
    res =
      req.method === 'POST'
        ? await fetch(req.url, {
            method: 'POST',
            headers: { 'Content-Type': req.contentType },
            body: req.body,
            redirect: 'follow',
          })
        : await fetch(req.url, { method: 'GET', redirect: 'follow' });
  } catch {
    return { ok: false, message: 'つながりませんでした。圏外か、URLが違うかもしれません。' };
  }

  if (!res.ok) {
    return { ok: false, message: `窓口から ${res.status} が返りました。URLを確かめてください。` };
  }

  const text = await res.text();
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return {
      ok: false,
      message: 'つながりましたが、返事が読めませんでした。デプロイの設定（アクセスできるユーザー＝全員）を確かめてください。',
    };
  }

  const o = parsed as Record<string, unknown>;
  if (o['ok'] === true) return { ok: true, data: o['data'] };
  const message = typeof o['message'] === 'string' ? o['message'] : '窓口が受け付けませんでした。';
  return { ok: false, message };
}
