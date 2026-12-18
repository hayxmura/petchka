// スプレッドシートの settings タブの値（上限・警告・係数など）を読んで、端末に覚えておく。
// CLAUDE.md の規約：上限値はここから読む。コードに埋め込まない。繋がらない間は前回値を使い、
// 一度も取れていなければ「未取得」のまま（推測で埋めない）。

import { buildSettingsRequest, send } from './api';
import type { Conn } from './settings';

export type RemoteSettings = Record<string, number | string>;

const CACHE_KEY = 'petchka.settings.v1';

export interface Store {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

/** 覚えている設定を読む。無ければ空。 */
export function readCachedSettings(store: Store): RemoteSettings {
  const raw = store.getItem(CACHE_KEY);
  if (!raw) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null) return {};
    return parsed as RemoteSettings;
  } catch {
    return {};
  }
}

function writeCachedSettings(store: Store, settings: RemoteSettings): void {
  store.setItem(CACHE_KEY, JSON.stringify(settings));
}

/** 窓口から取り直して、取れたら端末にも覚えさせる。繋がらなければ前回値のまま返す。 */
export async function refreshSettings(store: Store, conn: Conn): Promise<RemoteSettings> {
  const result = await send(buildSettingsRequest(conn));
  if (result.ok && typeof result.data === 'object' && result.data !== null) {
    const settings = result.data as RemoteSettings;
    writeCachedSettings(store, settings);
    return settings;
  }
  return readCachedSettings(store);
}

function numberOrUndefined(settings: RemoteSettings, key: string): number | undefined {
  const value = settings[key];
  if (typeof value === 'number') return value;
  if (typeof value === 'string' && value.trim() !== '' && !Number.isNaN(Number(value))) return Number(value);
  return undefined;
}

/** 壁の値から、今回の1回の上限(kg)を選ぶ。settingsが無ければ未取得（undefined）。 */
export function loadLimitKg(settings: RemoteSettings, wallC: number | undefined): number | undefined {
  const normal = numberOrUndefined(settings, 'load_max_kg');
  const hot = numberOrUndefined(settings, 'load_max_kg_hot');
  const hotThreshold = numberOrUndefined(settings, 'load_hot_threshold_c');
  if (wallC !== undefined && hot !== undefined && hotThreshold !== undefined && wallC >= hotThreshold) {
    return hot;
  }
  return normal;
}

export function peakWarnC(settings: RemoteSettings): number | undefined {
  return numberOrUndefined(settings, 'peak_warn_c');
}

/** 点火の合図（壁℃）。 */
export function ignitionWallC(settings: RemoteSettings): number | undefined {
  return numberOrUndefined(settings, 'ignition_wall_c');
}

/** 壁の冷え方の係数k（/h）。 */
export function coolingKPerH(settings: RemoteSettings): number | undefined {
  return numberOrUndefined(settings, 'cooling_k_per_h');
}
