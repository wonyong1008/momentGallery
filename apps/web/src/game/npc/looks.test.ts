import { describe, expect, it } from 'vitest';
import { AVATAR_PALETTE } from '@gallery-town/shared';
import { makeRng } from '../rng';
import { lookSimilarity, makeLook, makeName, NPC_NAMES, type NpcLook } from './looks';
import { galleryVisitorCount, NPC_BASE_COUNT, npcCount } from './population';

describe('NPC 외형', () => {
  it('플레이어가 고를 수 있는 색(팔레트)에서만 고르고 상의와 바지 색이 같지 않다', () => {
    const rng = makeRng(1);
    const looks: NpcLook[] = [];
    for (let i = 0; i < 200; i++) looks.push(makeLook(rng, looks.slice(-14)));
    for (const l of looks) {
      expect(AVATAR_PALETTE.topColor).toContain(l.shirt);
      expect(AVATAR_PALETTE.pantsColor).toContain(l.pants);
      expect(AVATAR_PALETTE.hairColor).toContain(l.hair);
      expect(AVATAR_PALETTE.shoesColor).toContain(l.shoes);
      expect(l.shirt).not.toBe(l.pants);
    }
    // 체형과 헤어스타일은 따로 정해진다: 네 가지 조합이 모두 나온다
    expect(new Set(looks.map((l) => `${l.bodyType}/${l.hairStyle}`)).size).toBe(4);
  });

  it('이미 있는 NPC 와 덜 닮은 조합을 고른다: 15명이면 상의 색이 거의 겹치지 않는다', () => {
    for (const seed of [1, 2, 3, 4, 5]) {
      const rng = makeRng(seed);
      const looks: NpcLook[] = [];
      for (let i = 0; i < 15; i++) looks.push(makeLook(rng, looks));
      // 상의 12색 가운데 10색 이상이 쓰이고, 아무 생각 없이 뽑을 때(평균 9색 안팎)보다 고르다
      expect(new Set(looks.map((l) => l.shirt)).size).toBeGreaterThanOrEqual(10);
      // 상의·머리색·머리 모양이 모두 같은 쌍(멀리서 같은 사람으로 보임)이 없다
      looks.forEach((a, i) => {
        for (const b of looks.slice(i + 1)) expect(lookSimilarity(a, b)).toBeLessThan(6);
      });
    }
  });

  it('장면에 없는 이름을 고른다', () => {
    const rng = makeRng(9);
    const names: string[] = [];
    for (let i = 0; i < NPC_NAMES.length; i++) names.push(makeName(rng, names));
    expect(new Set(names).size).toBe(NPC_NAMES.length);
    // 이름이 다 쓰였으면 겹치더라도 하나를 준다
    expect(NPC_NAMES).toContain(makeName(rng, names));
  });
});

describe('NPC 인원', () => {
  it('장면별 인원이 목표 범위 안이다 (광장 8~15, 거리 4~8, 전시관 1~4) — 품질 낮음(0.6)·보통(0.85)·높음(1)', () => {
    for (const scale of [0.6, 0.85, 1]) {
      const plaza = npcCount(NPC_BASE_COUNT.plaza, scale);
      const street = npcCount(NPC_BASE_COUNT.street, scale);
      expect(plaza).toBeGreaterThanOrEqual(8);
      expect(plaza).toBeLessThanOrEqual(15);
      expect(street).toBeGreaterThanOrEqual(4);
      expect(street).toBeLessThanOrEqual(8);
      for (const artworks of [0, 1, 3, 6, 10]) {
        const inside = npcCount(galleryVisitorCount(artworks), scale);
        expect(inside).toBeGreaterThanOrEqual(1);
        expect(inside).toBeLessThanOrEqual(4);
      }
    }
    // 낮은 품질에서는 줄어든다
    expect(npcCount(NPC_BASE_COUNT.plaza, 0.6)).toBeLessThan(npcCount(NPC_BASE_COUNT.plaza, 1));
    expect(npcCount(galleryVisitorCount(10), 0.6)).toBeLessThan(npcCount(galleryVisitorCount(10), 1));
    // 작품이 없으면 한 명, 많을수록 늘어난다
    expect(galleryVisitorCount(0)).toBe(1);
    expect(galleryVisitorCount(10)).toBe(4);
  });
});
