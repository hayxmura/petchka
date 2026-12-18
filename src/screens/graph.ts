import { el, clear } from '../dom';
import { isConfigured, readConn } from '../settings';
import { buildListRequest, LOGGER_DEVICE_LABELS, rowToCalibrationRow, rowToEvent, rowToLoggerRow, send } from '../api';
import type { CalibrationRow, LoggerRow, PetchkaEvent } from '../api';
import { readCachedSettings, refreshSettings, peakWarnC, ignitionWallC, coolingKPerH } from '../remoteSettings';
import { applyCalibration, fitCalibration } from '../calibrationModel';
import { buildGraphSeries, rangeStartAt, summarizeRange, timeValue, type GraphSeries, type RangeDays, type RangeSummary } from '../graphModel';
import { estimateNextIgnition, pastEstimateAccuracy, type IgnitionEstimate, type PastAccuracy } from '../ignitionEstimate';

export const title = 'グラフ';

const SVG_NS = 'http://www.w3.org/2000/svg';
const WIDTH = 328;
const HEIGHT = 200;
const PAD = { left: 34, right: 8, top: 12, bottom: 22 };

const COLOR = {
  wall: '#f3ede4',
  wallLogger: '#f3ede4',
  device1: '#e8743b',
  outside: '#5b9bd5',
  border: '#3a362f',
  muted: '#b9b0a3',
  ignite: '#e8743b',
  burnout: '#b9b0a3',
};

function svgEl<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number> = {}): SVGElementTagNameMap[K] {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  return node;
}

function nowStamp(d: Date = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

function buildChart(series: GraphSeries, start: string, end: string, peak: number | undefined): HTMLElement {
  const hasAny =
    series.wallPoints.length > 0 || series.wallLogger.length > 0 || series.device1.length > 0 || series.outside.length > 0;
  if (!hasAny) {
    return el('div', { class: 'todo', text: 'まだこの期間のデータがありません。' });
  }

  const refLines = [42, peak ?? 60];
  const allValues = [
    ...series.wallPoints.map((p) => p.value),
    ...series.wallLogger.map((p) => p.value),
    ...series.device1.map((p) => p.value),
    ...series.outside.map((p) => p.value),
    ...refLines,
  ];
  const minT = Math.min(...allValues, 0) - 3;
  const maxT = Math.max(...allValues) + 3;

  const startMs = timeValue(start);
  const endMs = timeValue(end);
  const spanMs = Math.max(1, endMs - startMs);
  const plotW = WIDTH - PAD.left - PAD.right;
  const plotH = HEIGHT - PAD.top - PAD.bottom;

  const x = (at: string) => PAD.left + ((timeValue(at) - startMs) / spanMs) * plotW;
  const y = (v: number) => PAD.top + (1 - (v - minT) / (maxT - minT)) * plotH;

  const svg = svgEl('svg', { viewBox: `0 0 ${WIDTH} ${HEIGHT}`, width: '100%', height: HEIGHT, role: 'img' });

  // 枠
  svg.append(
    svgEl('rect', { x: PAD.left, y: PAD.top, width: plotW, height: plotH, fill: 'none', stroke: COLOR.border }),
  );

  // 42℃・ピーク警告の線
  for (const [value, label] of [
    [42, '42℃'],
    [peak ?? 60, peak !== undefined ? `${peak}℃` : '60℃（未取得時の目安）'],
  ] as const) {
    const yy = y(value);
    svg.append(svgEl('line', { x1: PAD.left, x2: WIDTH - PAD.right, y1: yy, y2: yy, stroke: COLOR.border, 'stroke-dasharray': '4,3' }));
    const text = svgEl('text', { x: 2, y: yy + 3, fill: COLOR.muted, 'font-size': 9 });
    text.textContent = label;
    svg.append(text);
  }

  function linePath(points: { at: string; value: number }[], color: string): void {
    if (points.length === 0) return;
    const pts = points.map((p) => `${x(p.at).toFixed(1)},${y(p.value).toFixed(1)}`).join(' ');
    svg.append(svgEl('polyline', { points: pts, fill: 'none', stroke: color, 'stroke-width': 2 }));
  }

  linePath(series.outside, COLOR.outside);
  linePath(series.device1, COLOR.device1);
  linePath(series.wallLogger, COLOR.wallLogger);

  for (const p of series.wallPoints) {
    svg.append(svgEl('circle', { cx: x(p.at), cy: y(p.value), r: 3, fill: COLOR.wall }));
  }

  const baseY = PAD.top + plotH;
  for (const mark of series.ignitions) {
    const xx = x(mark.at);
    const title = svgEl('title');
    title.textContent = `点火 ${mark.at.slice(11)}`;
    const tri = svgEl('polygon', { points: `${xx - 4},${baseY + 6} ${xx + 4},${baseY + 6} ${xx},${baseY}`, fill: COLOR.ignite });
    tri.append(title);
    svg.append(tri);
  }
  for (const mark of series.burnouts) {
    const xx = x(mark.at);
    const title = svgEl('title');
    title.textContent = `燃え尽き ${mark.at.slice(11)}`;
    const tri = svgEl('polygon', { points: `${xx - 4},${baseY} ${xx + 4},${baseY} ${xx},${baseY + 6}`, fill: COLOR.burnout });
    tri.append(title);
    svg.append(tri);
  }

  // 両端の日時
  const startLabel = svgEl('text', { x: PAD.left, y: HEIGHT - 4, fill: COLOR.muted, 'font-size': 10 });
  startLabel.textContent = start.slice(5);
  const endLabel = svgEl('text', { x: WIDTH - PAD.right, y: HEIGHT - 4, fill: COLOR.muted, 'font-size': 10, 'text-anchor': 'end' });
  endLabel.textContent = end.slice(5);
  svg.append(startLabel, endLabel);

  return el('div', { class: 'card' }, [svg]);
}

function legend(series: GraphSeries): HTMLElement {
  function item(color: string, label: string, shape: 'line' | 'dot' = 'line'): HTMLElement {
    const mark = el('span', {
      style: `display:inline-block;width:14px;height:${shape === 'dot' ? '14px' : '3px'};border-radius:${shape === 'dot' ? '7px' : '2px'};background:${color};vertical-align:middle;margin-right:6px`,
    });
    return el('span', { style: 'display:inline-flex;align-items:center;font-size:13px;color:var(--muted);margin-right:14px' }, [mark, label]);
  }
  const items = [item(COLOR.wall, '壁（手測り）', 'dot')];
  if (series.wallLogger.length > 0) items.push(item(COLOR.wallLogger, '壁（ロガー）'));
  items.push(item(COLOR.device1, LOGGER_DEVICE_LABELS['①']), item(COLOR.outside, LOGGER_DEVICE_LABELS['④']));
  return el('div', { style: 'margin-top:8px' }, items);
}

function ignitionEstimateCard(estimate: IgnitionEstimate, pastAccuracy: PastAccuracy[]): HTMLElement {
  const children: (HTMLElement | null)[] = [el('h2', { text: '次の点火の目安' })];

  if (estimate.status === 'no-data') {
    children.push(el('p', { text: estimate.reason, style: 'color:var(--muted)' }));
  } else if (estimate.status === 'already') {
    children.push(
      el('p', { text: `燃え尽き（${estimate.burnoutAt.slice(5)}）後のピーク壁${estimate.peakWallC}℃が、既に点火の合図以下です。` }),
    );
  } else {
    children.push(
      el('p', { text: `${estimate.estimatedAt} ごろ（あくまで目安です）`, style: 'font-size:18px;font-weight:700;color:var(--accent)' }),
      el('p', {
        text: `燃え尽き${estimate.burnoutAt.slice(5)}後のピーク壁${estimate.peakWallC}℃・①${estimate.referenceC}℃から、既定の係数で計算`,
        style: 'font-size:13px;color:var(--muted)',
      }),
    );
  }

  if (pastAccuracy.length > 0) {
    const recent = pastAccuracy.slice(-5).reverse();
    const list = el(
      'ul',
      { style: 'list-style:none;margin:8px 0 0;padding:0;font-size:13px;color:var(--muted)' },
      recent.map((a) => {
        const errorText =
          a.errorHours === undefined
            ? '目安が計算できず'
            : `目安との差 ${a.errorHours >= 0 ? '+' : ''}${a.errorHours.toFixed(1)}h`;
        return el('li', { style: 'padding:4px 0;border-top:1px solid var(--border)' }, [
          `${a.burnoutAt.slice(5)}の燃え尽き → 実際の点火${a.actualIgnitionAt.slice(5)}（${errorText}）`,
        ]);
      }),
    );
    children.push(el('p', { text: '過去の当たり具合（最近5件）', style: 'margin-top:12px;font-size:13px;color:var(--muted)' }), list);
  }

  return el('div', { class: 'card' }, children);
}

function summaryCard(summary: RangeSummary): HTMLElement {
  return el('div', { class: 'card' }, [
    el('h2', { text: '期間のまとめ' }),
    el('p', {
      text: `合計 ${summary.totalApprox ? '約' : ''}${summary.totalKg}kg ・ 点火${summary.ignitions}回 ・ ①の最低 ${summary.device1Min !== undefined ? `${summary.device1Min}℃` : '未取得'}`,
    }),
  ]);
}

export function render(): HTMLElement {
  const conn = readConn(window.localStorage);
  if (!isConfigured(conn)) {
    return el('div', { class: 'body' }, [
      el('div', { class: 'todo' }, [
        el('div', { text: 'まだ接続設定がありません。' }),
        el('div', { text: '「その他」→「接続設定」から設定してください。' }),
      ]),
    ]);
  }

  const container = el('div', { class: 'body' });
  let events: PetchkaEvent[] = [];
  let logger: LoggerRow[] = [];
  let calibration: CalibrationRow[] = [];
  let settings = readCachedSettings(window.localStorage);
  let days: RangeDays = 1;
  let lastError: string | undefined;

  async function load(): Promise<void> {
    const [evRes, logRes, calRes] = await Promise.all([
      send(buildListRequest(conn, 'events')),
      send(buildListRequest(conn, 'logger')),
      send(buildListRequest(conn, 'calibration')),
    ]);

    if (evRes.ok && typeof evRes.data === 'object' && evRes.data !== null) {
      const d = evRes.data as { header?: unknown; rows?: unknown };
      if (Array.isArray(d.header) && Array.isArray(d.rows)) {
        const header = d.header as string[];
        events = (d.rows as (string | number)[][])
          .map((r) => rowToEvent(header, r))
          .filter((e): e is PetchkaEvent => e !== null);
      }
    } else if (!evRes.ok) {
      lastError = evRes.message;
    }

    if (logRes.ok && typeof logRes.data === 'object' && logRes.data !== null) {
      const d = logRes.data as { header?: unknown; rows?: unknown };
      if (Array.isArray(d.header) && Array.isArray(d.rows)) {
        const header = d.header as string[];
        logger = (d.rows as (string | number)[][])
          .map((r) => rowToLoggerRow(header, r))
          .filter((r): r is LoggerRow => r !== null);
      }
    } else if (!logRes.ok) {
      lastError = lastError ?? logRes.message;
    }

    if (calRes.ok && typeof calRes.data === 'object' && calRes.data !== null) {
      const d = calRes.data as { header?: unknown; rows?: unknown };
      if (Array.isArray(d.header) && Array.isArray(d.rows)) {
        const header = d.header as string[];
        calibration = (d.rows as (string | number)[][])
          .map((r) => rowToCalibrationRow(header, r))
          .filter((r): r is CalibrationRow => r !== null);
      }
    }
    // calibrationが取れなくても、壁ロガーは未補正の値で見せればよいので致命的ではない（lastErrorにはしない）。
  }

  function draw(): void {
    clear(container);

    if (lastError) {
      container.append(el('div', { class: 'msg ng', text: `取得できませんでした：${lastError}（前回つながったときの分がある場合はそれを表示します）` }));
    }

    const rangeRow = el('div', { class: 'row' });
    for (const d of [1, 3, 7] as RangeDays[]) {
      const pressed = d === days;
      const btn = el('button', { type: 'button', text: `${d}日`, 'aria-pressed': pressed, class: pressed ? 'primary' : undefined });
      btn.addEventListener('click', () => {
        days = d;
        draw();
      });
      rangeRow.append(btn);
    }
    container.append(rangeRow);

    const end = nowStamp();
    const start = rangeStartAt(end, days);
    const wallFit = fitCalibration(calibration);
    const series = buildGraphSeries(events, logger, start, end, wallFit);
    const summary = summarizeRange(events, logger, start, end);

    // 点火の目安は、表示中の期間に関わらず「直近の燃え尽き」から計算するので、全データを使う。
    const allWallLogger = logger
      .filter((r) => r.device === '壁' && r.tempC !== undefined)
      .map((r) => ({ at: r.at, value: applyCalibration(wallFit, r.tempC as number) }));
    const allDevice1 = logger
      .filter((r) => r.device === '①' && r.tempC !== undefined)
      .map((r) => ({ at: r.at, value: r.tempC as number }));
    const k = coolingKPerH(settings);
    const ignitionC = ignitionWallC(settings);
    const estimate = estimateNextIgnition(events, allWallLogger, allDevice1, k, ignitionC);
    const pastAccuracy = pastEstimateAccuracy(events, allWallLogger, allDevice1, k, ignitionC);

    container.append(buildChart(series, start, end, peakWarnC(settings)));
    container.append(legend(series));
    container.append(summaryCard(summary));
    container.append(ignitionEstimateCard(estimate, pastAccuracy));
  }

  container.append(el('div', { class: 'todo', text: '読み込み中…' }));
  void load().then(draw);
  void refreshSettings(window.localStorage, conn).then((s) => {
    settings = s;
  });

  return container;
}
