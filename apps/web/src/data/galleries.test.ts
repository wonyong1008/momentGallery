import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { artworkImageUrl, hasImageVariants, INTERIOR_THEMES, resolveFrames, validateFrames, wallFeaturesOf } from '@gallery-town/shared';
import { describe, expect, it } from 'vitest';
import { FRAME_SLOTS } from '../game/layouts/galleryLayout';
import { GALLERY_THEMES } from '../scenes/galleryThemes';
import { CATEGORIES } from './categories';
import { getGallery, listGalleries, listGalleriesByCategory, recommendGalleries, removeGalleriesOf, removeGallery, upsertGallery } from './galleries';
import { useGame } from '../store';

const publicDir = join(dirname(fileURLToPath(import.meta.url)), '../../public');

describe('운영자 시드 전시관', () => {
  it('30개가 있고 ID 와 제목이 중복되지 않는다', () => {
    const all = listGalleries();
    expect(all).toHaveLength(30);
    expect(new Set(all.map((g) => g.id)).size).toBe(30);
    expect(new Set(all.map((g) => g.title)).size).toBe(30);
    expect(new Set(all.map((g) => g.description)).size).toBe(30);
    for (const g of all) expect(g.id).toMatch(/^[a-z0-9-]+$/);
  });

  it('주제마다 5개씩 있다 (거리의 부지 8곳 가운데 3곳은 회원 전시관 자리로 남는다)', () => {
    for (const c of CATEGORIES) expect(listGalleriesByCategory(c.id)).toHaveLength(5);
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
        expect(existsSync(join(publicDir, a.imageUrl)), `${a.imageUrl} 없음 (npm run seed:photos)`).toBe(true);
        // 사진은 크게 보기용·액자 텍스처용·목록용 세 가지 크기가 모두 있어야 한다
        for (const variant of ['thumb', 'texture', 'full'] as const) {
          const url = artworkImageUrl(a.imageUrl, variant);
          expect(existsSync(join(publicDir, url)), `${url} 없음 (npm run seed:photos)`).toBe(true);
        }
      }
      expect(existsSync(join(publicDir, g.coverImageUrl ?? ''))).toBe(true);
    }
  });

  it('액자를 배치한 전시관은 회원의 꾸미기와 같은 규칙을 통과한다 (겹침·문·창·벽 끝)', () => {
    // 큐레이터 전시관 30곳이 모두 사진·그림과 액자 배치를 갖는다 (직접 그린 SVG 는 없다)
    const placed = listGalleries().filter((g) => g.layout.version === 2);
    expect(placed.length).toBe(listGalleries().length);
    for (const g of placed) {
      const frames = g.layout.frames!;
      expect(Object.keys(frames), g.id).toEqual(g.artworks.map((a) => a.id));
      expect(validateFrames(frames, wallFeaturesOf(g.interiorTheme)), g.id).toBeNull();
      // 읽을 때 자리를 고쳐 쓰지 않아도 되는 배치다 (저장된 그대로 걸린다)
      expect(resolveFrames({ artworkIds: g.artworks.map((a) => a.id), slots: g.layout.slots, frames, features: wallFeaturesOf(g.interiorTheme) }), g.id).toEqual(frames);
      for (const a of g.artworks) {
        expect(hasImageVariants(a.imageUrl), a.imageUrl).toBe(true);
        // 사진 비율이 적혀 있어 벽에서 차지하는 자리를 사진 모양대로 잡는다
        expect(frames[a.id].aspect, a.id).toBeGreaterThan(0.3);
        // 만든 이나 소장처를 설명에 밝힌다 (라이선스 기록은 docs/ASSET_LICENSES.md 에 둔다)
        expect(a.description, a.id).toMatch(/사진: |클리블랜드 미술관 소장/);
      }
    }
  });

  it('배치 형태가 고르게 섞여 있다 (메인 작품 중심, 작은 액자 여럿, 크기 혼합)', () => {
    const placed = listGalleries().filter((g) => g.layout.version === 2);
    const sizesOf = (g: (typeof placed)[number]) => Object.values(g.layout.frames!).map((f) => f.size);
    expect(placed.filter((g) => sizesOf(g).includes('hero')).length).toBeGreaterThanOrEqual(5);
    expect(placed.filter((g) => sizesOf(g).filter((s) => s === 'small').length >= 4).length).toBeGreaterThanOrEqual(3);
    expect(placed.filter((g) => new Set(sizesOf(g)).size >= 3).length).toBeGreaterThanOrEqual(4);
    // 같은 틀을 되풀이하지 않는다: 내부 테마와 벽 색·액자의 조합이 여러 가지다
    expect(new Set(placed.map((g) => `${g.interiorTheme}/${g.layout.wallColor ?? ''}/${g.layout.frameStyle ?? ''}`)).size).toBeGreaterThanOrEqual(12);
  });

  it('여섯 가지 내부 테마가 모두 쓰이고 테마마다 정의가 있다', () => {
    expect(new Set(listGalleries().map((g) => g.interiorTheme))).toEqual(new Set(INTERIOR_THEMES));
    for (const t of INTERIOR_THEMES) expect(GALLERY_THEMES[t].name).toBeTruthy();
  });

  it('크기별 이미지 주소: 큐레이터 전시의 사진만 크기별 파일을 쓰고, 그 밖의 이미지는 원래 주소 그대로다', () => {
    expect(artworkImageUrl('/seed/ukiyoe-masters/1.webp', 'thumb')).toBe('/seed/ukiyoe-masters/1.thumb.webp');
    expect(artworkImageUrl('/seed/ukiyoe-masters/1.webp', 'texture')).toBe('/seed/ukiyoe-masters/1.tex.webp');
    expect(artworkImageUrl('/seed/ukiyoe-masters/1.webp', 'full')).toBe('/seed/ukiyoe-masters/1.webp');
    // 직접 그린 SVG, 회원이 올린 사진(파일이 하나뿐), 이미 크기가 붙은 주소
    for (const url of ['/seed/city-nights/1.svg', '/api/files/galleries/g_abc/0123456789abcdef.webp', '/seed/ukiyoe-masters/1.thumb.webp', 'https://example.com/seed/x/1.webp']) {
      expect(hasImageVariants(url), url).toBe(false);
      for (const variant of ['thumb', 'texture', 'full'] as const) expect(artworkImageUrl(url, variant)).toBe(url);
    }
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

describe('회원 탈퇴 뒤 받아 둔 목록 정리 (D-173)', () => {
  it('removeGalleriesOf 는 그 주인의 전시관만 빼고 장면을 다시 그리게 한다', () => {
    const base = getGallery('city-nights')!;
    const mine = { ...base, id: 'g_withdrawn01', ownerKey: 'owner-key-of-withdrawn', isOperator: false };
    upsertGallery(mine);
    expect(getGallery('g_withdrawn01')).toBeDefined();
    const before = useGame.getState().dataVersion;
    removeGalleriesOf('owner-key-of-withdrawn');
    expect(getGallery('g_withdrawn01')).toBeUndefined();
    expect(getGallery('city-nights')).toBeDefined();
    expect(useGame.getState().dataVersion).toBe(before + 1);
    // 없는 주인이면 바꾸지 않는다
    removeGalleriesOf('nobody');
    expect(useGame.getState().dataVersion).toBe(before + 1);
    removeGallery('g_withdrawn01');
  });
});
