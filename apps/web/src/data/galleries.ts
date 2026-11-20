// 전시관 데이터 접근 지점.
// 시작할 때는 번들에 포함된 운영자 시드로 채워 두고, API 서버에 닿으면 서버 데이터로 바꾼다.
// (API 서버 없이 프론트엔드만 띄워도 광장과 운영자 전시관은 볼 수 있다.)
import { normalizeDecor, seedArtworkId, seedFrames, seedImagePath, type SeedGallery } from '@gallery-town/shared';
import { api } from '../api/client';
import { useGame } from '../store';
import seed from './seed/galleries.json';
import type { CategoryId, ExteriorStyle, Gallery, InteriorTheme } from './types';

const OPERATOR_ID = '00000000-0000-4000-8000-000000000001';
const SEED_TIME = '2026-11-18T00:00:00.000Z';

export const OPERATOR_NAME = 'Gallery Town 운영팀';

/** 번들에 들어 있는 운영자 전시관. 서버(DB 시드)와 같은 규칙으로 푼다 (packages/shared 의 seed.ts) */
const SEED_GALLERIES: Gallery[] = (seed as SeedGallery[]).map((g) => {
  const artworks = g.artworks.map((a, i) => ({
    id: seedArtworkId(g.id, i),
    title: a.title,
    description: a.description,
    imageUrl: seedImagePath(g.id, i, a),
    slot: i,
    sortOrder: i,
  }));
  const frames = seedFrames(g);
  const slots = Object.fromEntries(artworks.map((a) => [a.id, a.slot]));
  const { frames: _frames, ...decor } = g.layout ?? { frames: [] };
  return {
    id: g.id,
    title: g.title,
    category: g.category as CategoryId,
    description: g.description,
    ownerId: OPERATOR_ID,
    ownerName: OPERATOR_NAME,
    exterior: g.exterior as ExteriorStyle,
    exteriorColor: g.exteriorColor,
    interiorTheme: g.interiorTheme as InteriorTheme,
    isPublic: true,
    isOperator: true,
    coverImageUrl: artworks[0]?.imageUrl ?? null,
    artworks,
    layout: frames ? { version: 2, slots, frames, ...normalizeDecor(decor) } : { version: 1, slots },
    createdAt: SEED_TIME,
    updatedAt: SEED_TIME,
  };
});

/** 지금 알고 있는 전시관들. 공개 전시관 전체 + (로그인했다면) 내 비공개 전시관 */
let GALLERIES: Gallery[] = SEED_GALLERIES;

export function listGalleries(): Gallery[] {
  return GALLERIES;
}

/** 거리·탐색 목록에 나오는 전시관 (공개된 것만) */
export function listGalleriesByCategory(category: CategoryId): Gallery[] {
  return GALLERIES.filter((g) => g.category === category && g.isPublic);
}

export function getGallery(id: string): Gallery | undefined {
  return GALLERIES.find((g) => g.id === id);
}

function changed(): void {
  useGame.getState().bumpData();
}

/**
 * 서버의 공개 전시관 목록으로 바꾼다. 실패하면 지금 보여 주던 것(처음에는 번들된 예시)을 그대로 둔다.
 * 예시를 보여 주는 동안에는 store 의 gallerySource 가 'example' 이라 화면에 안내가 뜬다.
 */
export async function loadGalleriesFromApi(): Promise<boolean> {
  try {
    const list = await api.galleries();
    if (list.length === 0) return false;
    // 목록에 없는 것(내 비공개 전시관 등 따로 받아 둔 것)은 유지한다. 예시 전시관은 모두 공개라 여기서 빠진다.
    const ids = new Set(list.map((g) => g.id));
    GALLERIES = [...list, ...GALLERIES.filter((g) => !ids.has(g.id) && !g.isPublic)];
    useGame.getState().setGallerySource('server');
    changed();
    return true;
  } catch {
    return false;
  }
}

/** 한 전시관을 서버에서 받아 목록에 넣는다 (공유 링크로 들어온 경우, 내 비공개 전시관). 없으면 null */
export async function fetchGallery(id: string): Promise<Gallery | null> {
  try {
    const g = await api.gallery(id);
    upsertGallery(g);
    return g;
  } catch {
    return null;
  }
}

/** 만들거나 고친 전시관을 목록에 반영한다. 3D 장면도 이 변경을 따라 다시 그려진다. */
export function upsertGallery(gallery: Gallery): void {
  const i = GALLERIES.findIndex((g) => g.id === gallery.id);
  GALLERIES = i >= 0 ? GALLERIES.map((g) => (g.id === gallery.id ? gallery : g)) : [...GALLERIES, gallery];
  changed();
}

export function removeGallery(id: string): void {
  GALLERIES = GALLERIES.filter((g) => g.id !== id);
  changed();
}

/** 다른 전시관 추천: 같은 주제 우선, 나머지는 목록 순서대로 채운다. */
export function recommendGalleries(current: Gallery, count = 3): Gallery[] {
  const others = GALLERIES.filter((g) => g.id !== current.id && g.isPublic);
  const same = others.filter((g) => g.category === current.category);
  const rest = others.filter((g) => g.category !== current.category);
  // 전시관마다 다른 추천이 나오도록 현재 전시관 위치만큼 회전시킨다.
  const offset = GALLERIES.findIndex((g) => g.id === current.id) % Math.max(rest.length, 1);
  const rotated = [...rest.slice(offset), ...rest.slice(0, offset)];
  return [...same, ...rotated].slice(0, count);
}
