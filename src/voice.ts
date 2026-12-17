// iPhoneキーボードの音声入力で文字にしたものを分解する。SPEC §6 の規則どおり。
// 読み取れない項目は空欄のまま残す（推測で埋めない）。確認チップで直してもらう。

import type { DoorState, EventKind, Opening, WoodAccuracy } from './api';

export type ParsedVoice = {
  kind?: EventKind;
  wallC?: number;
  woodKg?: number;
  woodAccuracy?: WoodAccuracy;
  air?: Opening;
  damper?: Opening;
  door?: DoorState;
  woodNote?: string;
};

const KIND_WORDS: [string, EventKind][] = [
  ['点火', '点火'],
  ['追加', '追加'],
  ['燃え尽き', '燃え尽き'],
  ['壁測定', '壁測定'],
  ['対策', '対策'],
  ['メモ', 'メモ'],
];

const KANJI_DIGITS: Record<string, number> = {
  〇: 0, 零: 0, 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9,
};

const ZENKAKU_DIGITS = '０１２３４５６７８９';

function toHankaku(s: string): string {
  return s.replace(/[０-９]/g, (c) => String(ZENKAKU_DIGITS.indexOf(c)));
}

/** 「四十二」のような漢数字（0〜99程度）を数字にする。 */
function kanjiToNumber(s: string): number | undefined {
  if (s === '') return undefined;
  if (/^[0-9]+$/.test(s)) return Number(s);

  let total = 0;
  let matched = false;
  const tenIndex = s.indexOf('十');
  if (tenIndex >= 0) {
    matched = true;
    const before = s.slice(0, tenIndex);
    const after = s.slice(tenIndex + 1);
    const tens = before === '' ? 1 : KANJI_DIGITS[before];
    const onesRaw = after === '' ? 0 : KANJI_DIGITS[after];
    if (tens === undefined || onesRaw === undefined) return undefined;
    total = tens * 10 + onesRaw;
  } else if (s.length === 1 && s in KANJI_DIGITS) {
    matched = true;
    total = KANJI_DIGITS[s] as number;
  }
  return matched ? total : undefined;
}

/** 数字（半角・全角・漢数字）の並びを数値にする。 */
function parseNumberToken(token: string): number | undefined {
  const hankaku = toHankaku(token);
  if (/^[0-9]+(\.[0-9]+)?$/.test(hankaku)) return Number(hankaku);
  return kanjiToNumber(hankaku);
}

/** 文中から「<数字語>」+後ろの語 を探す。数字語は半角/全角数字の連続、または漢数字。 */
function findNumberAfter(text: string, keyword: RegExp): { value: number; matchEnd: number } | undefined {
  const m = keyword.exec(text);
  if (!m) return undefined;
  const rest = text.slice(m.index + m[0].length);
  const numMatch = /^\s*([0-9０-９]+|[〇零一二三四五六七八九十]+)/.exec(rest);
  if (!numMatch || numMatch[1] === undefined) return undefined;
  const value = parseNumberToken(numMatch[1]);
  if (value === undefined) return undefined;
  return { value, matchEnd: m.index + m[0].length + numMatch[0].length };
}

function parseKind(text: string): EventKind | undefined {
  for (const [word, kind] of KIND_WORDS) {
    if (text.startsWith(word)) return kind;
  }
  return undefined;
}

function parseWall(text: string): number | undefined {
  // 「壁42」「壁は四十二度」。「度」「℃」は付いていてもいなくても拾う。
  const found = findNumberAfter(text, /壁\s*(は)?/);
  return found?.value;
}

// 「ほぼ全開」は「全開」より先に判定しないと誤判定するので、順序付きで探索する。
function parseOpeningFor(text: string, label: RegExp): Opening | undefined {
  const m = label.exec(text);
  if (!m) return undefined;
  const windowText = text.slice(m.index, m.index + 12);
  if (/ほぼ全開/.test(windowText)) return 'ほぼ全開';
  if (/全開|開けた|開いた/.test(windowText)) return '全開';
  if (/半分/.test(windowText)) return '半分';
  if (/少し/.test(windowText)) return '少し';
  if (/閉じた|閉めた|閉/.test(windowText)) return '閉';
  return undefined;
}

function parseDoor(text: string): DoorState | undefined {
  const m = /ドア/.exec(text);
  if (!m) return undefined;
  const windowText = text.slice(m.index, m.index + 6);
  if (/閉/.test(windowText)) return '閉';
  if (/開/.test(windowText)) return '開';
  return undefined;
}

const WOOD_SPECIES = ['カラマツ', '唐松', '落葉松', 'サワラ', '椹', 'アカマツ', '赤松', '雑木'];

function parseWoodNote(text: string): string | undefined {
  // 樹種名か「太い」「細い」が含まれる文だけ、内訳として言ったままの文字を残す。
  const hasSpecies = WOOD_SPECIES.some((w) => text.includes(w));
  const hasThickness = /太い|細い/.test(text);
  if (!hasSpecies && !hasThickness) return undefined;
  return text;
}

export function parseVoice(rawText: string): ParsedVoice {
  const text = rawText.trim();
  const result: ParsedVoice = {};
  if (text === '') return result;

  const kind = parseKind(text);
  if (kind) result.kind = kind;

  const wall = parseWall(text);
  if (wall !== undefined) result.wallC = wall;

  const wood = findNumberAfter(text, /薪\s*(は)?\s*(約|以内)?/);
  if (wood) {
    result.woodKg = wood.value;
    // 「約」は数字の前（薪約8キロ）、「以内」は数字の後ろ（薪は6キロ以内）に付くことが多い。両方を見る。
    const before = text.slice(Math.max(0, text.indexOf('薪')), wood.matchEnd);
    const after = text.slice(wood.matchEnd, wood.matchEnd + 4);
    if (/以内/.test(before) || /以内/.test(after)) result.woodAccuracy = '以内';
    else if (/約/.test(before)) result.woodAccuracy = '約';
    else result.woodAccuracy = '正確';
  }

  const air = parseOpeningFor(text, /空気口/);
  if (air) result.air = air;

  const damper = parseOpeningFor(text, /ダンパー/);
  if (damper) result.damper = damper;

  const door = parseDoor(text);
  if (door) result.door = door;

  const woodNote = parseWoodNote(text);
  if (woodNote !== undefined) result.woodNote = woodNote;

  return result;
}
