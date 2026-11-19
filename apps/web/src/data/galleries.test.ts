import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { INTERIOR_THEMES } from '@gallery-town/shared';
import { describe, expect, it } from 'vitest';
import { FRAME_SLOTS } from '../game/layouts/galleryLayout';
import { GALLERY_THEMES } from '../scenes/galleryThemes';
import { CATEGORIES } from './categories';
import { getGallery, listGalleries, listGalleriesByCategory, recommendGalleries } from './galleries';

const publicDir = join(dirname(fileURLToPath(import.meta.url)), '../../public');

describe('운영자 시드 전시관', () => {
  it('12개가 있고 ID 가 중복되지 않는다', () => {
    const all = listGalleries();
    expect(all).toHaveLength(12);
    expect(new Set(all.map((g) => g.id)).size).toBe(12);
    for (const g of all) expect(g.id).toMatch(/^[a-z0-9-]+$/);
  });

  it('주제마다 2개씩 있다', () => {
    for (const c of CATEGORIES) expect(listGalleriesByCategory(c.id)).toHaveLength(2);
  });

  it('모두 공개된 운영자 전시관이며 필수 정보가 채워져 있다', () => {
    for (const g of listGalleries()) {
      expect(g.isOperator).toBe(true);
      expect(g.isPublic).toBe(true);
      expect(g.title).toBeTruthy();
      expect(g.description).toBeTruthy();
      expect(INTERIOR_THEMES).toContain(g.interiorTheme);
      expect(['classic', 'modern', 'cottage']).toContain(g.exterior);
    }
  });

  it('작품은 최대 10개이고 슬롯이 겹치지 않으며 이미지 파일이 실제로 있다', () => {
    for (const g of listGalleries()) {
      expect(g.artworks.length).toBeGreaterThan(0);
      expect(g.artworks.length).toBeLessThanOrEqual(10);
      expect(new Set(g.artworks.map((a) => a.slot)).size).toBe(g.artworks.length);
      for (const a of g.artworks) {
        expect(a.slot).toBeGreaterThanOrEqual(0);
        expect(a.slot).toBeLessThan(FRAME_SLOTS.length);
        expect(existsSync(join(publicDir, a.imageUrl)), `${a.imageUrl} 없음 (npm run seed:art)`).toBe(true);
      }
      expect(existsSync(join(publicDir, g.coverImageUrl ?? ''))).toBe(true);
    }
  });

  it('여섯 가지 내부 테마가 모두 쓰이고 테마마다 정의가 있다', () => {
    expect(new Set(listGalleries().map((g) => g.interiorTheme))).toEqual(new Set(INTERIOR_THEMES));
    for (const t of INTERIOR_THEMES) expect(GALLERY_THEMES[t].name).toBeTruthy();
  });

  it('ID 로 조회할 수 있고 없는 ID 는 undefined 다', () => {
    expect(getGallery('city-nights')?.title).toBe('도시의 야경');
    expect(getGallery('nope')).toBeUndefined();
  });

  it('추천 목록은 자기 자신을 빼고 같은 주제를 먼저 보여준다', () => {
    for (const g of listGalleries()) {
      const rec = recommendGalleries(g, 3);
      expect(rec).toHaveLength(3);
      expect(rec.some((r) => r.id === g.id)).toBe(false);
      expect(rec[0].category).toBe(g.category);
      expect(new Set(rec.map((r) => r.id)).size).toBe(3);
    }
  });
});
