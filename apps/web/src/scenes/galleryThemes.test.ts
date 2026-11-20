import { describe, expect, it } from 'vitest';
import { FLOOR_STYLES, FRAME_STYLES, INTERIOR_THEMES, MAX_FRAME_BORDER, WALL_COLORS, normalizeDecor, wallFeaturesOf } from '@gallery-town/shared';
import { applyDecor, FLOOR_STYLE_SETTINGS, FRAME_STYLE_SETTINGS, GALLERY_THEMES } from './galleryThemes';

describe('전시관 꾸미기 설정', () => {
  it('공용 목록의 모든 액자·바닥 스타일에 모습이 정의되어 있다', () => {
    expect(Object.keys(FRAME_STYLE_SETTINGS).sort()).toEqual([...FRAME_STYLES].sort());
    expect(Object.keys(FLOOR_STYLE_SETTINGS).sort()).toEqual([...FLOOR_STYLES].sort());
    for (const id of FRAME_STYLES) expect(FRAME_STYLE_SETTINGS[id].name).not.toBe('');
    for (const id of FLOOR_STYLES) expect(FLOOR_STYLE_SETTINGS[id].swatch).toMatch(/^#[0-9a-f]{6}$/);
  });

  it('액자 자리 계산이 쓰는 값이 테마의 실제 모습과 맞는다', () => {
    for (const id of INTERIOR_THEMES) {
      // 창이 있는 테마: 안쪽 벽 가운데에는 액자를 걸 수 없다 (packages/shared 의 WINDOW_THEMES)
      expect(wallFeaturesOf(id).window, id).toBe(Boolean(GALLERY_THEMES[id].window));
      // 자리는 가장 두꺼운 테두리 기준으로 잡는다. 그보다 두꺼운 액자가 있으면 옆 액자와 겹칠 수 있다
      expect(GALLERY_THEMES[id].frame.border ?? 0.21, id).toBeLessThanOrEqual(MAX_FRAME_BORDER);
    }
    for (const id of FRAME_STYLES) expect(FRAME_STYLE_SETTINGS[id].frame.border ?? 0.21, id).toBeLessThanOrEqual(MAX_FRAME_BORDER);
  });

  it('벽 색 목록은 겹치지 않는 6자리 색이다', () => {
    expect(WALL_COLORS.length).toBeGreaterThanOrEqual(10);
    expect(new Set(WALL_COLORS).size).toBe(WALL_COLORS.length);
    for (const c of WALL_COLORS) expect(c).toMatch(/^#[0-9a-f]{6}$/);
  });

  it('고른 것이 없으면 테마를 그대로 돌려준다', () => {
    for (const id of INTERIOR_THEMES) expect(applyDecor(GALLERY_THEMES[id], {})).toBe(GALLERY_THEMES[id]);
  });

  it('고른 항목만 바꾸고 나머지와 원래 테마는 그대로 둔다', () => {
    for (const id of INTERIOR_THEMES) {
      const theme = GALLERY_THEMES[id];
      const before = JSON.stringify(theme);

      const walled = applyDecor(theme, { wallColor: '#2f3a5f' });
      expect(walled.wall.color).toBe('#2f3a5f');
      // 벽돌·회벽 사진 재질은 칠한 벽으로 바뀐다 (사진 위에 색이 곱해져 엉뚱한 색이 되지 않게)
      expect(walled.wall.surface.photo).toBeUndefined();
      expect(walled.floor).toBe(theme.floor);
      expect(walled.frame).toBe(theme.frame);

      const framed = applyDecor(theme, { frameStyle: 'gold' });
      expect(framed.frame).toBe(FRAME_STYLE_SETTINGS.gold.frame);
      expect(framed.wall).toBe(theme.wall);

      const floored = applyDecor(theme, { floorStyle: 'oak' });
      expect(floored.floor.surface).toBe(FLOOR_STYLE_SETTINGS.oak.floor.surface);
      // 어두운 테마일수록 바닥을 덜 띄운다
      expect(floored.floor.glow).toBeLessThanOrEqual(FLOOR_STYLE_SETTINGS.oak.floor.glow ?? 0);
      expect(floored.lightColor).toBe(theme.lightColor);

      expect(JSON.stringify(theme)).toBe(before);
    }
    expect(applyDecor(GALLERY_THEMES.dark, { floorStyle: 'oak' }).floor.glow).toBeLessThan(applyDecor(GALLERY_THEMES.wood, { floorStyle: 'oak' }).floor.glow ?? 0);
  });

  it('저장된 꾸미기 값은 목록에 있는 것만 읽는다', () => {
    expect(normalizeDecor({ frameStyle: 'gold', wallColor: WALL_COLORS[3], floorStyle: 'carpet', slots: {}, version: 1 })).toEqual({ frameStyle: 'gold', wallColor: WALL_COLORS[3], floorStyle: 'carpet' });
    expect(normalizeDecor({ frameStyle: 'neon', wallColor: '#000000', floorStyle: 5 })).toEqual({});
    expect(normalizeDecor(null)).toEqual({});
    expect(normalizeDecor('gold')).toEqual({});
  });
});
