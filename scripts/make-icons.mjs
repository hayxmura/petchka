// ホーム画面のアイコン（炎マーク）を作る。外部の素材も画像ライブラリも使わない。
// 使い方: node scripts/make-icons.mjs
import { deflateSync } from 'node:zlib';
import { writeFileSync } from 'node:fs';

const BG = [0x1b, 0x1a, 0x18]; // --bg
const FLAME = [0xe8, 0x74, 0x3b]; // --accent

/** 炎の内側なら true。x,y は -1..1、y は上が +1。 */
function inFlame(x, y) {
  // 下はまるく、上は細くすぼまって先がとがる、しずく形の炎。
  const dx = x;
  const dy = y + 0.32;
  if (dx * dx / (0.56 * 0.56) + dy * dy / (0.60 * 0.60) <= 1) return true; // 根もと
  if (y < -0.32) return false;
  const t = (0.95 - y) / 1.27; // 上ほど 0 に近づく
  if (t <= 0) return false;
  const half = 0.56 * Math.pow(t, 0.70); // 指数を上げるほど先がとがる
  const lean = 0.10 * Math.pow(Math.max(0, y + 0.32) / 1.27, 2); // 先を少し右へ
  return Math.abs(x - lean) <= half;
}

function render(size, inset) {
  const data = Buffer.alloc(size * size * 3);
  const ss = 4; // なめらかにするための細かい刻み
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let hits = 0;
      for (let sy = 0; sy < ss; sy++) {
        for (let sx = 0; sx < ss; sx++) {
          const x = ((px + (sx + 0.5) / ss) / size * 2 - 1) / inset;
          const y = (1 - (py + (sy + 0.5) / ss) / size * 2) / inset;
          if (inFlame(x, y)) hits++;
        }
      }
      const a = hits / (ss * ss);
      const o = (py * size + px) * 3;
      for (let c = 0; c < 3; c++) {
        data[o + c] = Math.round(BG[c] * (1 - a) + FLAME[c] * a);
      }
    }
  }
  return data;
}

const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, body) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(body.length);
  const typed = Buffer.concat([Buffer.from(type, 'ascii'), body]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(typed));
  return Buffer.concat([len, typed, crc]);
}

function png(size, rgb) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // 1色8ビット
  ihdr[9] = 2; // RGB
  const raw = Buffer.alloc(size * (size * 3 + 1));
  for (let y = 0; y < size; y++) {
    raw[y * (size * 3 + 1)] = 0; // フィルタなし
    rgb.copy(raw, y * (size * 3 + 1) + 1, y * size * 3, (y + 1) * size * 3);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

// inset を小さくするほど炎が小さく、まわりの余白が広がる。
for (const [file, size, inset] of [
  ['public/icon-192.png', 192, 0.82],
  ['public/icon-512.png', 512, 0.82],
  ['public/icon-512-maskable.png', 512, 0.58], // 丸く切り抜かれても欠けないように
]) {
  writeFileSync(file, png(size, render(size, inset)));
  console.log(file);
}
