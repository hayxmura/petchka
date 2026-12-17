import { describe, it, expect } from 'vitest';
import { parseVoice } from './voice';

describe('声の解析（SPEC §6 のテスト例）', () => {
  it('点火、壁42、薪6キロ、空気口全開、ダンパー全開', () => {
    expect(parseVoice('点火、壁42、薪6キロ、空気口全開、ダンパー全開')).toEqual({
      kind: '点火',
      wallC: 42,
      woodKg: 6,
      woodAccuracy: '正確',
      air: '全開',
      damper: '全開',
    });
  });

  it('燃え尽き、壁50、ダンパー閉', () => {
    expect(parseVoice('燃え尽き、壁50、ダンパー閉')).toEqual({
      kind: '燃え尽き',
      wallC: 50,
      damper: '閉',
    });
  });

  it('薪約八キロ', () => {
    expect(parseVoice('薪約八キロ')).toEqual({
      woodKg: 8,
      woodAccuracy: '約',
    });
  });

  it('数値が無い、聞き取れない語は空欄', () => {
    expect(parseVoice('よくわからないことを言った')).toEqual({});
  });

  it('空文字は空のまま', () => {
    expect(parseVoice('')).toEqual({});
    expect(parseVoice('   ')).toEqual({});
  });
});

describe('種別の判定', () => {
  it('先頭語で判定する', () => {
    expect(parseVoice('追加、薪4キロ').kind).toBe('追加');
    expect(parseVoice('壁測定、壁45').kind).toBe('壁測定');
    expect(parseVoice('対策、玄関の隙間にタオル').kind).toBe('対策');
    expect(parseVoice('メモ、薪が湿っている').kind).toBe('メモ');
  });

  it('先頭になければ判定しない（選択中のチップのまま、は画面側の責任）', () => {
    expect(parseVoice('壁42、薪6キロ').kind).toBeUndefined();
  });
});

describe('壁の読み取り', () => {
  it('半角数字', () => {
    expect(parseVoice('壁42度').wallC).toBe(42);
    expect(parseVoice('壁42℃').wallC).toBe(42);
    expect(parseVoice('壁42').wallC).toBe(42);
  });
  it('全角数字', () => {
    expect(parseVoice('壁４２').wallC).toBe(42);
  });
  it('漢数字', () => {
    expect(parseVoice('壁は四十二度').wallC).toBe(42);
    expect(parseVoice('壁五十').wallC).toBe(50);
    expect(parseVoice('壁六').wallC).toBe(6);
  });
  it('数字が無ければ空欄', () => {
    expect(parseVoice('壁を測った').wallC).toBeUndefined();
  });
});

describe('薪の量と確度', () => {
  it('正確', () => {
    const r = parseVoice('薪6キロ');
    expect(r.woodKg).toBe(6);
    expect(r.woodAccuracy).toBe('正確');
  });
  it('約', () => {
    const r = parseVoice('薪は約6キロ');
    expect(r.woodKg).toBe(6);
    expect(r.woodAccuracy).toBe('約');
  });
  it('以内', () => {
    const r = parseVoice('薪は6キロ以内');
    expect(r.woodKg).toBe(6);
    expect(r.woodAccuracy).toBe('以内');
  });
});

describe('空気口・ダンパー', () => {
  it('5段階', () => {
    expect(parseVoice('空気口閉').air).toBe('閉');
    expect(parseVoice('空気口少し').air).toBe('少し');
    expect(parseVoice('空気口半分').air).toBe('半分');
    expect(parseVoice('空気口ほぼ全開').air).toBe('ほぼ全開');
    expect(parseVoice('空気口全開').air).toBe('全開');
  });
  it('言い換え（開けた・閉めた）', () => {
    expect(parseVoice('ダンパーを開けた').damper).toBe('全開');
    expect(parseVoice('ダンパーを閉めた').damper).toBe('閉');
  });
  it('空気口とダンパーは独立して読み取る', () => {
    const r = parseVoice('空気口全開、ダンパー半分');
    expect(r.air).toBe('全開');
    expect(r.damper).toBe('半分');
  });
});

describe('ドア', () => {
  it('閉・開', () => {
    expect(parseVoice('ドア閉').door).toBe('閉');
    expect(parseVoice('ドア開').door).toBe('開');
  });
});

describe('内訳（樹種）', () => {
  it('言ったままの文字を残す', () => {
    expect(parseVoice('カラマツ4・サワラ2').woodNote).toBe('カラマツ4・サワラ2');
  });
  it('太い・細いも拾う', () => {
    expect(parseVoice('太いのを2本').woodNote).toBe('太いのを2本');
  });
  it('樹種も太さも無ければ空欄', () => {
    expect(parseVoice('薪6キロ').woodNote).toBeUndefined();
  });
});
