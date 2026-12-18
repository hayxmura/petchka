// 書き出し（SPEC §5「その他」）。見出しと行から、CSVの文字列を組み立てるだけの純粋な関数。
// ダウンロードそのもの（Blob・アンカー操作）はUI側（more.ts）でやる。

function csvCell(value: string | number): string {
  const s = String(value);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function rowsToCsv(header: string[], rows: (string | number)[][]): string {
  return [header, ...rows].map((row) => row.map(csvCell).join(',')).join('\r\n');
}
