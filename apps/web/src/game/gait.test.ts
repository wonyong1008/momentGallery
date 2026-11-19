import { describe, expect, it } from 'vitest';
import { AVATAR_BODY_TYPES, AVATAR_HAIR_STYLES, AVATAR_PALETTE, AVATAR_PARTS, DEFAULT_AVATAR, isValidAvatar, normalizeAvatar } from '@gallery-town/shared';
import { SEASON_SETTINGS, SEASONS, TIME_SETTINGS, TIMES_OF_DAY } from './environment';
import { gaitAmount, gaitPhaseRate, reachPerCycle, strideLength, swingAngle } from './gait';

describe('걸음걸이', () => {
  it('빨리 움직일수록 걸음이 빨라지고 커진다', () => {
    const speeds = [0.8, 1.3, 2, 4.6, 7.5];
    for (let i = 1; i < speeds.length; i++) {
      expect(gaitPhaseRate(speeds[i])).toBeGreaterThan(gaitPhaseRate(speeds[i - 1]));
      expect(gaitAmount(speeds[i])).toBeGreaterThanOrEqual(gaitAmount(speeds[i - 1]));
      expect(swingAngle(gaitAmount(speeds[i]))).toBeGreaterThanOrEqual(swingAngle(gaitAmount(speeds[i - 1])));
    }
    expect(gaitAmount(0)).toBe(0);
    expect(gaitAmount(7.5)).toBe(1);
  });

  it('한 주기에 나아간 거리가 보폭과 같다 (위상 2π = strideLength)', () => {
    for (const speed of [1.3, 2, 4.6, 7.5]) {
      const secondsPerCycle = (Math.PI * 2) / gaitPhaseRate(speed);
      expect(speed * secondsPerCycle).toBeCloseTo(strideLength(speed), 6);
    }
  });

  it('NPC 가 걷는 속도에서는 다리로 디딜 수 있는 거리가 보폭과 거의 같아 발이 미끄러지지 않는다', () => {
    for (const speed of [1.3, 1.6, 2]) {
      const slide = strideLength(speed) / reachPerCycle(gaitAmount(speed));
      expect(slide).toBeGreaterThan(0.85);
      expect(slide).toBeLessThan(1.3);
    }
  });
});

describe('캐릭터 외형 값', () => {
  it('기본 외형은 유효하고 부위마다 8색 이상을 고를 수 있다', () => {
    expect(isValidAvatar(DEFAULT_AVATAR)).toBe(true);
    for (const part of AVATAR_PARTS) {
      expect(AVATAR_PALETTE[part].length).toBeGreaterThanOrEqual(8);
      expect(new Set(AVATAR_PALETTE[part]).size).toBe(AVATAR_PALETTE[part].length);
      expect(AVATAR_PALETTE[part]).toContain(DEFAULT_AVATAR[part]);
    }
    expect(AVATAR_BODY_TYPES).toEqual(expect.arrayContaining(['male', 'female']));
    expect(AVATAR_HAIR_STYLES).toEqual(expect.arrayContaining(['short', 'long']));
  });

  it('체형과 헤어스타일은 어떤 조합이든 유효하다', () => {
    for (const bodyType of AVATAR_BODY_TYPES) {
      for (const hairStyle of AVATAR_HAIR_STYLES) expect(isValidAvatar({ ...DEFAULT_AVATAR, bodyType, hairStyle })).toBe(true);
    }
  });

  it('목록에 없는 값은 거부하고, 저장된 값을 읽을 때는 기본값으로 채운다', () => {
    expect(isValidAvatar({ ...DEFAULT_AVATAR, hairColor: '#123456' })).toBe(false);
    expect(isValidAvatar({ ...DEFAULT_AVATAR, bodyType: 'robot' })).toBe(false);
    expect(isValidAvatar({ ...DEFAULT_AVATAR, hairStyle: 'mohawk' })).toBe(false);
    expect(isValidAvatar(null)).toBe(false);
    // 이전 버전이 저장한 값: 체형·헤어스타일이 없고 지금은 없는 색이 들어 있다
    const old = { hairColor: '#4a3426', topColor: AVATAR_PALETTE.topColor[3], pantsColor: 'red', shoesColor: AVATAR_PALETTE.shoesColor[2], extra: 1 };
    expect(normalizeAvatar(old)).toEqual({ ...DEFAULT_AVATAR, topColor: AVATAR_PALETTE.topColor[3], shoesColor: AVATAR_PALETTE.shoesColor[2] });
    expect(normalizeAvatar('nonsense')).toEqual(DEFAULT_AVATAR);
  });
});

describe('시간대·계절 설정', () => {
  const HEX = /^#[0-9a-f]{6}$/i;
  it('모든 시간대에 하늘·안개·햇빛·간접광 값이 있다', () => {
    for (const id of TIMES_OF_DAY) {
      const t = TIME_SETTINGS[id];
      for (const c of [t.sky.top, t.sky.mid, t.sky.horizon, t.fog.color, t.sun.color, t.ambient.sky, t.ambient.ground, t.cloud.color, t.cloud.glow]) expect(c, id).toMatch(HEX);
      expect(t.sun.intensity).toBeGreaterThan(0);
      expect(t.sun.offset[1], `${id}: 광원은 지평선 위에 있어야 그림자가 생긴다`).toBeGreaterThan(5);
      expect(t.fog.far).toBeGreaterThan(t.fog.near);
      expect(t.lampGlow).toBeGreaterThanOrEqual(0);
      expect(t.lampGlow).toBeLessThanOrEqual(1);
    }
  });

  it('모든 계절에 잎·꽃나무·산 색이 있다', () => {
    for (const id of SEASONS) {
      const s = SEASON_SETTINGS[id];
      expect(s.grass, id).toMatch(HEX);
      for (const list of [s.foliage, s.pine, s.blossom, s.mountain.snow, s.mountain.rock, s.mountain.hill]) {
        expect(list.length, id).toBeGreaterThan(0);
        for (const c of list) expect(c, id).toMatch(HEX);
      }
      for (const c of [...s.flowers, ...(s.drift?.color ?? [])]) expect(c, id).toMatch(HEX);
    }
  });
});
