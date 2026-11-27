// 전시관 데이터 접근 지점.
// 시작할 때는 번들에 포함된 운영자 시드로 채워 두고, API 서버에 닿으면 서버가 정한 것(광장의 대표 전시관, 거리 배정,
// 들어간 전시관)만 받아 이 목록에 더한다. 모든 공개 전시관을 한꺼번에 받지 않는다 (D-102).
// (API 서버 없이 프론트엔드만 띄워도 광장과 운영자 전시관은 볼 수 있다.)
import { normalizeDecor, seedArtworkId, seedFrames, seedImagePath, type SeedGallery } from '@gallery-town/shared';
import { ApiError, api } from '../api/client';
import { useGame } from '../store';
import seed from './seed/galleries.json';
import type { CategoryId, ExteriorStyle, Gallery, InteriorTheme } from './types';

/** 번들 시드(서버에 닿지 않을 때의 예시) 큐레이터 전시관의 주인 가명. 어떤 회원의 ownerKey 와도 같지 않다 */
const OPERATOR_KEY = 'operator';
const SEED_TIME = '2026-11-18T00:00:00.000Z';

export const OPERATOR_NAME = '아뜰 운영팀';

/** 번들에 들어 있는 운영자 전시관. 서버(DB 시드)와 같은 규칙으로 푼다 (packages/shared 의 seed.ts) */
const SEED_GALLERIES: Gallery[] = (seed as SeedGallery[]).map((g) => {
  const artworks = g.artworks.map((a, i) => ({
    id: seedArtworkId(g.id, i),
    title: a.title,
    description: a.description,
    kind: 'photo' as const,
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
    ownerKey: OPERATOR_KEY,
    ownerName: OPERATOR_NAME,
    exterior: g.exterior as ExteriorStyle,
    exteriorColor: g.exteriorColor,
    interiorTheme: g.interiorTheme as InteriorTheme,
    isPublic: true,
    visibility: 'public' as const,
    isOperator: true,
    publishedAt: SEED_TIME,
    coverImageUrl: artworks[0]?.imageUrl ?? null,
    artworks,
    layout: frames ? { version: 2, slots, frames, ...normalizeDecor(decor) } : { version: 1, slots },
    commentsEnabled: true,
    guestbookEnabled: true,
    createdAt: SEED_TIME,
    updatedAt: SEED_TIME,
  };
});

/** 지금 알고 있는 전시관들: 번들 예시 + 서버에서 받은 것(광장·거리·탐색에서 고른 것, 내 전시관) */
let GALLERIES: Gallery[] = SEED_GALLERIES;
/** 서버가 정한 광장의 대표 전시관 (주제 → 전시관 ID). 받기 전이면 비어 있다 */
let PLAZA: Partial<Record<CategoryId, string>> = {};

/** 번들에 들어 있는 예시(큐레이터) 전시관. 서버에 닿지 않을 때의 거리·목록에 쓴다 */
export function exampleGalleries(): Gallery[] {
  return SEED_GALLERIES;
}

export function listGalleries(): Gallery[] {
  return GALLERIES;
}

/** 이 브라우저가 알고 있는 공개 전시관 중 그 주제의 것 (예시 데이터일 때의 목록) */
export function listGalleriesByCategory(category: CategoryId): Gallery[] {
  return GALLERIES.filter((g) => g.category === category && g.visibility === 'public');
}

export function getGallery(id: string): Gallery | undefined {
  return GALLERIES.find((g) => g.id === id);
}

/** 광장에 세울 그 주제의 대표 전시관: 서버가 정한 것, 없으면 예시의 첫 전시관 */
export function plazaGallery(category: CategoryId): Gallery | undefined {
  const id = PLAZA[category];
  return (id ? getGallery(id) : undefined) ?? SEED_GALLERIES.find((g) => g.category === category);
}

function changed(): void {
  useGame.getState().bumpData();
}

/** 여러 전시관을 한 번에 목록에 넣는다 (화면은 한 번만 다시 그린다) */
export function upsertGalleries(list: readonly Gallery[]): void {
  if (list.length === 0) return;
  const byId = new Map(list.map((g) => [g.id, g]));
  GALLERIES = [...GALLERIES.filter((g) => !byId.has(g.id)), ...list];
  changed();
}

/**
 * 서버에서 광장의 대표 전시관을 받는다 (서버 연결 확인도 겸한다). 실패하면 지금 보여 주던 것(처음에는 번들된 예시)을 그대로 둔다.
 * 예시를 보여 주는 동안에는 store 의 gallerySource 가 'example' 이라 화면에 안내가 뜬다.
 * 대표 전시관은 사람마다·요청마다 서버가 새로 고른다 (D-170) — 광장에 서 있는 동안 바뀌지 않게, 로그인·저장 뒤처럼 연결 확인만 할 때는
 * `reselect: false` 로 지금 고른 것을 그대로 둔다 (지금 것이 없는 주제만 채운다).
 */
export async function loadGalleriesFromApi(opts: { reselect?: boolean } = {}): Promise<boolean> {
  try {
    return await loadPlaza(opts);
  } finally {
    // 받았든 못 받았든 광장에 세울 것이 정해졌다 (못 받았으면 번들 예시) — 첫 로딩이 이것을 기다린다
    if (!plazaDecided) {
      plazaDecided = true;
      changed();
    }
  }
}

let plazaDecided = false;
/** 광장의 대표 전시관이 정해졌는지: 서버의 답을 받았거나, 서버에 닿지 않아 예시로 가기로 했다 */
export function plazaSettled(): boolean {
  return plazaDecided;
}

async function loadPlaza(opts: { reselect?: boolean }): Promise<boolean> {
  try {
    const list = await api.plaza();
    const picked = Object.fromEntries(list.map((g) => [g.category, g.id]));
    PLAZA = opts.reselect === false ? { ...picked, ...PLAZA } : picked;
    // 공개 범위가 바뀌었을 수 있는 것(내 전시관 등)은 서버 값으로 바뀐다
    upsertGalleries(list);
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

/** 그 주인의 전시관을 받아 둔 목록에서 뺀다 (회원 탈퇴 뒤 — 서버에는 이미 없다) */
export function removeGalleriesOf(ownerKey: string): void {
  const next = GALLERIES.filter((g) => g.ownerKey !== ownerKey);
  if (next.length === GALLERIES.length) return;
  GALLERIES = next;
  changed();
}

const SEED_IDS: ReadonlySet<string> = new Set(SEED_GALLERIES.map((g) => g.id));

/**
 * 서버가 "더는 볼 수 없다"고 한 전시관을 이 브라우저에서 치운다 (D-144): 주인이 비공개로 바꿨거나 지웠다.
 * 목록에서 빼고, 그 전시관의 확대 보기(영상 플레이어 포함)·방명록·안내를 닫고, "볼 수 없는 전시관"으로 표시해
 * 3D 장면이 내려가게 한다. 다시 받으려는 요청은 서버가 막는다(전시관 404, 이미지 404, Room 입장 거절) — 여기서는 화면만 정리한다.
 * 이미 받아 화면에 그렸던 것까지 되돌릴 수는 없다.
 * 번들에 들어 있는 큐레이터 전시관은 치우지 않는다 (누구에게나 공개된 예시이고 앱에 들어 있다). 치웠으면 true.
 */
export function revokeGallery(id: string): boolean {
  if (SEED_IDS.has(id)) return false;
  GALLERIES = GALLERIES.filter((g) => g.id !== id);
  for (const category of Object.keys(PLAZA) as CategoryId[]) if (PLAZA[category] === id) delete PLAZA[category];
  useGame.getState().galleryLost(id);
  return true;
}

const rechecking = new Map<string, { again: boolean }>();

/**
 * 들어와 있는 전시관을 서버에서 다시 받는다 (D-144): 작품이 숨겨지거나 지워졌다는 알림을 받았을 때.
 * 응답은 보는 사람의 권한에 맞춘 것이라, 숨겨진 작품은 목록에서 빠져 벽에서 내려가고 그 작품의 확대 보기는 닫힌다.
 * 볼 수 없는 전시관(404)이 됐으면 치운다. 서버에 닿지 않으면 그대로 둔다. 알림이 몰려와도 요청은 하나씩만 한다.
 */
export async function recheckGallery(id: string): Promise<void> {
  const running = rechecking.get(id);
  if (running) {
    running.again = true;
    return;
  }
  const state = { again: false };
  rechecking.set(id, state);
  try {
    do {
      state.again = false;
      try {
        const g = await api.gallery(id);
        upsertGallery(g);
        useGame.getState().syncLightbox(g);
      } catch (err) {
        if (err instanceof ApiError && err.status === 404) revokeGallery(id);
        return;
      }
    } while (state.again);
  } finally {
    rechecking.delete(id);
  }
}

/** 다른 전시관 추천 (예시 데이터일 때만 — 서버에 닿으면 GET /galleries/:id/related): 같은 주제 우선, 나머지는 목록 순서대로 채운다. */
export function recommendGalleries(current: Gallery, count = 3): Gallery[] {
  const others = GALLERIES.filter((g) => g.id !== current.id && g.visibility === 'public');
  const same = others.filter((g) => g.category === current.category);
  const rest = others.filter((g) => g.category !== current.category);
  // 전시관마다 다른 추천이 나오도록 현재 전시관 위치만큼 회전시킨다.
  const offset = GALLERIES.findIndex((g) => g.id === current.id) % Math.max(rest.length, 1);
  const rotated = [...rest.slice(offset), ...rest.slice(0, offset)];
  return [...same, ...rotated].slice(0, count);
}
