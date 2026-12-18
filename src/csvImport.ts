// events_seed.csv（12/8〜12/16の記録）を1回だけ取り込むための変換。
// SPEC §9 段階2。純粋な関数にして、テストを書く。

import type { DoorState, EventKind, LoggerDevice, LoggerRow, Opening, PetchkaEvent, TimeAccuracy, WoodAccuracy } from './api';

const SEED_COLUMNS = ['日時', '時刻の確度', '種別', '壁℃', '薪kg', '薪の確度', '空気口', 'ダンパー', 'ドア', 'メモ'] as const;

const TIME_ACCURACIES: TimeAccuracy[] = ['正確', '約', '未確認'];
const WOOD_ACCURACIES: WoodAccuracy[] = ['正確', '約', '以内', '未確認'];
const EVENT_KINDS: EventKind[] = ['点火', '追加', '燃え尽き', '壁測定', '対策', '朝チェック', 'メモ'];
const OPENINGS: Opening[] = ['閉', '少し', '半分', 'ほぼ全開', '全開'];
const DOOR_STATES: DoorState[] = ['閉', '開'];

function oneOf<T extends string>(v: string, options: readonly T[]): T | undefined {
  return (options as readonly string[]).includes(v) ? (v as T) : undefined;
}

/**
 * 素朴なCSV分解。コンマで割って、各欄を囲むダブルクォートがあれば外す
 * （SwitchBotのCSVは、機種によって `"2026-12-10 00:00:48"` のように全欄を
 * クォートで囲む形で書き出されることがある）。欄の中にコンマを含む値は無い前提。
 */
function splitCsvLine(line: string): string[] {
  return line.split(',').map((s) => s.trim().replace(/^"(.*)"$/, '$1'));
}

export type SeedParseError = { line: number; raw: string; reason: string };

export type SeedParseResult = {
  events: PetchkaEvent[];
  errors: SeedParseError[];
};

/**
 * CSVを読んで出来事に変換する。
 * - idは行番号から決まる固定値（seed-001, seed-002, …）。同じCSVを再取り込みしても同じidになるため、
 *   窓口側のid重複防止（段階0で実装済み）で二重に増えない。
 * - 焚きIDは、点火で新規発行。燃え尽きで閉じるまでのあいだの行（追加・壁測定・メモなど）に付ける。
 * - 読み取れない行（種別や確度が規則に無い）は捨てて、errorsに理由を残す（推測で埋めない）。
 */
export function parseSeedCsv(csvText: string, importedAt: string): SeedParseResult {
  const lines = csvText.split(/\r?\n/).filter((l) => l.trim() !== '');
  const events: PetchkaEvent[] = [];
  const errors: SeedParseError[] = [];
  if (lines.length === 0) return { events, errors };

  const header = splitCsvLine(lines[0] as string);
  const isHeader = SEED_COLUMNS.every((name, i) => header[i] === name);
  const dataLines = isHeader ? lines.slice(1) : lines;

  let openBurnId: string | undefined;
  let burnCount = 0;
  let seq = 0;

  for (let i = 0; i < dataLines.length; i++) {
    const raw = dataLines[i] as string;
    const cols = splitCsvLine(raw);
    seq++;
    const id = `seed-${String(seq).padStart(3, '0')}`;

    const at = cols[0] ?? '';
    const atAccuracyRaw = cols[1] ?? '';
    const kindRaw = cols[2] ?? '';

    if (!/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(at)) {
      errors.push({ line: i + (isHeader ? 2 : 1), raw, reason: '日時の形が読めません。' });
      continue;
    }
    const atAccuracy = oneOf(atAccuracyRaw, TIME_ACCURACIES);
    if (atAccuracy === undefined) {
      errors.push({ line: i + (isHeader ? 2 : 1), raw, reason: `時刻の確度が読めません：${atAccuracyRaw}` });
      continue;
    }
    const kind = oneOf(kindRaw, EVENT_KINDS);
    if (kind === undefined) {
      errors.push({ line: i + (isHeader ? 2 : 1), raw, reason: `種別が読めません：${kindRaw}` });
      continue;
    }

    const wallCRaw = cols[3] ?? '';
    const woodKgRaw = cols[4] ?? '';
    let wallC: number | undefined;
    let woodKg: number | undefined;
    if (wallCRaw !== '') {
      wallC = Number(wallCRaw);
      if (Number.isNaN(wallC)) {
        errors.push({ line: i + (isHeader ? 2 : 1), raw, reason: `壁℃が数値として読めません：${wallCRaw}` });
        continue;
      }
    }
    if (woodKgRaw !== '') {
      woodKg = Number(woodKgRaw);
      if (Number.isNaN(woodKg)) {
        errors.push({ line: i + (isHeader ? 2 : 1), raw, reason: `薪kgが数値として読めません：${woodKgRaw}` });
        continue;
      }
    }

    // ここまでの検証をすべて通った行だけ、焚きIDの状態を進める。
    if (kind === '点火') {
      burnCount++;
      openBurnId = `seed-burn-${String(burnCount).padStart(2, '0')}`;
    }
    const burnId = openBurnId;
    if (kind === '燃え尽き') {
      openBurnId = undefined;
    }

    const woodAccuracy = oneOf(cols[5] ?? '', WOOD_ACCURACIES);
    const air = oneOf(cols[6] ?? '', OPENINGS);
    const damper = oneOf(cols[7] ?? '', OPENINGS);
    const door = oneOf(cols[8] ?? '', DOOR_STATES);
    const memo = cols[9] === '' || cols[9] === undefined ? undefined : cols[9];

    events.push({
      id,
      burnId,
      at,
      atAccuracy,
      kind,
      wallC,
      woodKg,
      woodAccuracy,
      air,
      damper,
      door,
      memo,
      createdAt: importedAt,
    });
  }

  return { events, errors };
}

// ---- SwitchBotのCSV取り込み（SPEC §9 段階3） ----

/**
 * SwitchBotアプリが書き出すファイル名「<場所>_<機器ID>_<開始日>_<終了日>.csv」の
 * 機器IDから、①〜④のどれかを決める。ここに無いIDは、画面で選んでもらう（推測しない）。
 */
const SWITCHBOT_DEVICE_IDS: Record<string, LoggerDevice> = {
  '7b0143910417e57f': '①', // ソファー裏
  c6363556f0e0e855: '②', // Pantry
  '97dfaaadd16da7b3': '③', // 天井
  c371c806476972e5: '④', // 伊那屋外日陰（外気）
};

export function detectSwitchBotDevice(filename: string): LoggerDevice | undefined {
  for (const id of Object.keys(SWITCHBOT_DEVICE_IDS)) {
    if (filename.includes(id)) return SWITCHBOT_DEVICE_IDS[id];
  }
  return undefined;
}

export type SwitchBotParseResult = {
  rows: LoggerRow[];
  errors: SeedParseError[];
  device: LoggerDevice | undefined;
};

/**
 * timestamp,temperature(℃),humidity(%),dpt(℃),vpd(kPa),absoluteHumidity(g/m³) の形。
 * 使うのは timestamp・temperature・humidity だけ（他は使わない）。
 * 機器はファイル名から決まらなければ errors に積んで、呼び出し側（画面）で選んでもらう。
 */
export function parseSwitchBotCsv(
  csvText: string,
  filename: string,
  importedAt: string,
  deviceOverride?: LoggerDevice,
): SwitchBotParseResult {
  const device = deviceOverride ?? detectSwitchBotDevice(filename);
  const rows: LoggerRow[] = [];
  const errors: SeedParseError[] = [];

  if (device === undefined) {
    errors.push({ line: 0, raw: filename, reason: 'ファイル名から機器（①〜④）が分かりませんでした。選んでください。' });
    return { rows, errors, device };
  }

  const lines = csvText.split(/\r?\n/).filter((l) => l.trim() !== '');
  if (lines.length === 0) return { rows, errors, device };

  const header = splitCsvLine(lines[0] as string);
  const isHeader = header[0]?.toLowerCase() === 'timestamp';
  const dataLines = isHeader ? lines.slice(1) : lines;

  for (let i = 0; i < dataLines.length; i++) {
    const raw = dataLines[i] as string;
    const cols = splitCsvLine(raw);
    const lineNo = i + (isHeader ? 2 : 1);

    const ts = cols[0] ?? '';
    if (!/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(ts)) {
      errors.push({ line: lineNo, raw, reason: '日時の形が読めません。' });
      continue;
    }
    const at = ts.slice(0, 16); // 秒を切って分までにする

    const tempRaw = cols[1] ?? '';
    const humRaw = cols[2] ?? '';
    let tempC: number | undefined;
    let humidity: number | undefined;
    if (tempRaw !== '') {
      tempC = Number(tempRaw);
      if (Number.isNaN(tempC)) {
        errors.push({ line: lineNo, raw, reason: `温度が数値として読めません：${tempRaw}` });
        continue;
      }
    }
    if (humRaw !== '') {
      humidity = Number(humRaw);
      if (Number.isNaN(humidity)) {
        errors.push({ line: lineNo, raw, reason: `湿度が数値として読めません：${humRaw}` });
        continue;
      }
    }

    rows.push({ at, device, tempC, humidity, sourceFile: filename, importedAt });
  }

  return { rows, errors, device };
}
