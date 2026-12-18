import { describe, it, expect } from 'vitest';
import { coolingKPerH, ignitionWallC, loadLimitKg, peakWarnC, readCachedSettings, type Store } from './remoteSettings';

function fakeStore(initial: Record<string, string> = {}): Store {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (k) => (map.has(k) ? (map.get(k) as string) : null),
    setItem: (k, v) => void map.set(k, v),
  };
}

describe('覚えている設定の読み出し', () => {
  it('何も無ければ空', () => {
    expect(readCachedSettings(fakeStore())).toEqual({});
  });
  it('壊れていても落ちない', () => {
    expect(readCachedSettings(fakeStore({ 'petchka.settings.v1': '{壊れ' }))).toEqual({});
  });
});

describe('1回の上限(kg)の切り替え', () => {
  const settings = { load_max_kg: 8, load_max_kg_hot: 6, load_hot_threshold_c: 47 };

  it('壁が47℃以上なら6kg', () => {
    expect(loadLimitKg(settings, 47)).toBe(6);
    expect(loadLimitKg(settings, 50)).toBe(6);
  });
  it('壁が47℃未満なら8kg', () => {
    expect(loadLimitKg(settings, 42)).toBe(8);
  });
  it('壁が未記録なら通常の上限', () => {
    expect(loadLimitKg(settings, undefined)).toBe(8);
  });
  it('設定が無ければ未取得（undefined）。0や8を勝手に仮定しない', () => {
    expect(loadLimitKg({}, 42)).toBeUndefined();
  });
});

describe('壁のピーク警告値', () => {
  it('settingsから読む', () => {
    expect(peakWarnC({ peak_warn_c: 60 })).toBe(60);
  });
  it('文字列で来ても数値にする', () => {
    expect(peakWarnC({ peak_warn_c: '60' })).toBe(60);
  });
  it('無ければ未取得', () => {
    expect(peakWarnC({})).toBeUndefined();
  });
});

describe('点火の合図・冷え方の係数', () => {
  it('settingsから読む', () => {
    expect(ignitionWallC({ ignition_wall_c: 42 })).toBe(42);
    expect(coolingKPerH({ cooling_k_per_h: 0.0737 })).toBe(0.0737);
  });
  it('無ければ未取得', () => {
    expect(ignitionWallC({})).toBeUndefined();
    expect(coolingKPerH({})).toBeUndefined();
  });
});
