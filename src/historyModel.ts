// 履歴画面のための集計。見た目を持たない、純粋な関数だけ。

import type { EventKind, PetchkaEvent } from './api';

const WEEKDAY = ['日', '月', '火', '水', '木', '金', '土'];

/** 「2026-12-17 13:24」→「2026-12-17」。JSTで保存している前提（SPEC §4）。 */
export function dateOf(at: string): string {
  return at.slice(0, 10);
}

/** 「2026-12-17」→「12/17（木）」。dateはすでにJSTの暦日なので、曜日はこの暦日自体から出す（時差を足さない）。 */
export function dayLabel(date: string): string {
  const [y, m, d] = date.split('-').map(Number);
  const w = WEEKDAY[new Date(Date.UTC(y ?? 1970, (m ?? 1) - 1, d ?? 1)).getUTCDay()] ?? '';
  return `${m}/${d}（${w}）`;
}

export type DayGroup = {
  date: string;
  label: string;
  totalKg: number;
  totalApprox: boolean;
  ignitions: number;
  items: PetchkaEvent[];
};

function isDeleted(ev: PetchkaEvent): boolean {
  return ev.deleted === true;
}

const KG_KINDS: EventKind[] = ['点火', '追加'];

/** 日ごとにまとめる。新しい日・新しい時刻が先に来る。 */
export function groupByDay(events: PetchkaEvent[]): DayGroup[] {
  const byDate = new Map<string, PetchkaEvent[]>();
  for (const ev of events) {
    if (isDeleted(ev)) continue;
    const date = dateOf(ev.at);
    const list = byDate.get(date) ?? [];
    list.push(ev);
    byDate.set(date, list);
  }

  const days: DayGroup[] = [];
  for (const [date, items] of byDate) {
    const sorted = [...items].sort((a, b) => b.at.localeCompare(a.at));
    let totalKg = 0;
    let totalApprox = false;
    let ignitions = 0;
    for (const ev of sorted) {
      if (ev.kind === '点火') ignitions++;
      if (KG_KINDS.includes(ev.kind) && ev.woodKg !== undefined) {
        totalKg += ev.woodKg;
        if (ev.woodAccuracy !== undefined && ev.woodAccuracy !== '正確') totalApprox = true;
      }
    }
    days.push({ date, label: dayLabel(date), totalKg, totalApprox, ignitions, items: sorted });
  }

  return days.sort((a, b) => b.date.localeCompare(a.date));
}

/** 「追加」の行に添える、その焚きでのここまでの合計kg。 */
export function burnRunningTotal(events: PetchkaEvent[], target: PetchkaEvent): number | undefined {
  if (target.burnId === undefined) return undefined;
  let total = 0;
  let any = false;
  for (const ev of events) {
    if (isDeleted(ev)) continue;
    if (ev.burnId !== target.burnId) continue;
    if (!KG_KINDS.includes(ev.kind) || ev.woodKg === undefined) continue;
    if (ev.at > target.at) continue;
    total += ev.woodKg;
    any = true;
  }
  return any ? total : undefined;
}

export type AccuracyBadge = '未確認' | '約' | '以内';

/** 時刻の確度・薪の確度のうち、一番気になるものだけバッジで見せる。 */
export function accuracyBadge(ev: PetchkaEvent): AccuracyBadge | undefined {
  const candidates = [ev.atAccuracy, ev.woodAccuracy].filter((v): v is NonNullable<typeof v> => v !== undefined);
  if (candidates.includes('未確認')) return '未確認';
  if (candidates.includes('約')) return '約';
  if (candidates.includes('以内')) return '以内';
  return undefined;
}

/** 壁がピーク警告（settingsのpeak_warn_c）を超えているか。settings未取得なら判定しない。 */
export function isOverPeak(ev: PetchkaEvent, peakWarnC: number | undefined): boolean {
  if (peakWarnC === undefined || ev.wallC === undefined) return false;
  return ev.wallC > peakWarnC;
}

/** 点火がまだ燃え尽きで閉じられていない「今の焚き」を探す。無ければundefined。 */
export function openBurnId(events: PetchkaEvent[]): string | undefined {
  const sorted = [...events].filter((e) => !isDeleted(e)).sort((a, b) => a.at.localeCompare(b.at));
  let open: string | undefined;
  for (const ev of sorted) {
    if (ev.kind === '点火') open = ev.burnId ?? ev.id;
    else if (ev.kind === '燃え尽き' && ev.burnId !== undefined && ev.burnId === open) open = undefined;
  }
  return open;
}
