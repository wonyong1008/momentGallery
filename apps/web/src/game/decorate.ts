// 전시관 꾸미기 모드의 순수 로직.
// 저장하기 전의 임시 상태(draft)를 만들고·바꾸고, 전시관에 입혀 미리 보여 주고, 서버에 보낼 모양으로 바꾼다.
import { DECOR_KEYS, LIMITS, normalizeDecor, type GalleryDecor, type GalleryLayoutData } from '@gallery-town/shared';
import type { Gallery } from '../data/types';

/** 저장 전 임시 상태: 작품 자리와 꾸미기 항목(액자·벽·바닥). 꾸미기 항목이 없으면 내부 테마의 기본 모습 */
export interface DecorDraft extends GalleryDecor {
  /** 작품 ID → 액자 슬롯 번호 */
  slots: Record<string, number>;
}

/** 꾸미기 모드의 카메라. top = 위에서 내려다보기, free = 방 안을 자유롭게 둘러보기 */
export type DecorView = 'top' | 'free';

const isSlot = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value) && value >= 0 && value < LIMITS.frameSlots;

/** 전시관의 지금(저장된) 모습에서 시작하는 draft */
export function draftOf(gallery: Gallery): DecorDraft {
  return syncDraft({ slots: {}, ...normalizeDecor(gallery.layout) }, gallery);
}

/**
 * draft 를 전시관의 지금 작품 목록에 맞춘다 (꾸미는 사이 작품을 올리거나 내린 경우).
 * draft 에 있는 자리는 그대로 두고, 없는 작품은 버리고, 새 작품은 서버가 정한 자리(겹치면 빈 자리)에 둔다.
 */
export function syncDraft(draft: DecorDraft, gallery: Gallery): DecorDraft {
  const slots: Record<string, number> = {};
  const used = new Set<number>();
  for (const a of gallery.artworks) {
    const slot = Object.hasOwn(draft.slots, a.id) ? draft.slots[a.id] : undefined;
    if (isSlot(slot) && !used.has(slot)) {
      slots[a.id] = slot;
      used.add(slot);
    }
  }
  for (const a of gallery.artworks) {
    if (Object.hasOwn(slots, a.id)) continue;
    let slot = a.slot;
    if (!isSlot(slot) || used.has(slot)) {
      slot = 0;
      while (used.has(slot)) slot++;
    }
    slots[a.id] = slot;
    used.add(slot);
  }
  const same = Object.keys(slots).length === Object.keys(draft.slots).length && Object.keys(slots).every((id) => draft.slots[id] === slots[id]);
  return same ? draft : { ...draft, slots };
}

/** 그 자리에 걸린 작품의 ID. 비어 있으면 null */
export function artworkAt(draft: DecorDraft, slot: number): string | null {
  return Object.keys(draft.slots).find((id) => draft.slots[id] === slot) ?? null;
}

/** 작품을 다른 자리로 옮긴다. 그 자리에 이미 작품이 있으면 서로 자리를 바꾼다. */
export function moveToSlot(draft: DecorDraft, artworkId: string, slot: number): DecorDraft {
  const from = Object.hasOwn(draft.slots, artworkId) ? draft.slots[artworkId] : undefined;
  if (from === undefined || from === slot || !isSlot(slot)) return draft;
  const slots = { ...draft.slots };
  const occupant = artworkAt(draft, slot);
  if (occupant) slots[occupant] = from;
  slots[artworkId] = slot;
  return { ...draft, slots };
}

/** 꾸미기 항목 하나를 바꾼다. null 이면 지워서 내부 테마의 기본 모습으로 되돌린다. */
export function setDecorItem<K extends keyof GalleryDecor>(draft: DecorDraft, key: K, value: GalleryDecor[K] | null): DecorDraft {
  const { [key]: _removed, ...rest } = draft;
  return (value === null || value === undefined ? rest : { ...rest, [key]: value }) as DecorDraft;
}

/** 저장된 모습과 달라진 것이 있는지 */
export function isDirty(draft: DecorDraft, gallery: Gallery): boolean {
  const saved = draftOf(gallery);
  if (DECOR_KEYS.some((key) => draft[key] !== saved[key])) return true;
  return gallery.artworks.some((a) => draft.slots[a.id] !== saved.slots[a.id]);
}

/** draft 를 입힌 전시관. 저장하기 전에 3D 화면에 미리 보여 줄 때 쓴다. */
export function applyDraft(gallery: Gallery, draft: DecorDraft): Gallery {
  const { slots } = syncDraft(draft, gallery);
  const layout: GalleryLayoutData = { version: 1, slots, ...normalizeDecor(draft) };
  return { ...gallery, artworks: gallery.artworks.map((a) => (a.slot === slots[a.id] ? a : { ...a, slot: slots[a.id] })), layout };
}

/** 서버에 보낼 꾸미기 저장 요청 (PUT /galleries/:id/layout). 고르지 않은 항목은 null 로 보내 테마 기본으로 되돌린다. */
export function layoutRequestOf(draft: DecorDraft, gallery: Gallery): { slots: Record<string, number>; frameStyle: GalleryDecor['frameStyle'] | null; wallColor: string | null; floorStyle: GalleryDecor['floorStyle'] | null } {
  const decor = normalizeDecor(draft);
  return {
    slots: syncDraft(draft, gallery).slots,
    frameStyle: decor.frameStyle ?? null,
    wallColor: decor.wallColor ?? null,
    floorStyle: decor.floorStyle ?? null,
  };
}

// ── 위에서 보기 카메라 ───────────────────────────────────
/** 화면에서 패널·상단 바가 가리는 비율 (0~1). 방은 가려지지 않는 영역의 가운데에 놓인다. */
export interface ViewInsets {
  top: number;
  right: number;
  bottom: number;
}

export const TOP_ZOOM_MIN = 1;
export const TOP_ZOOM_MAX = 3.2;

/**
 * 위에서 내려다보는 카메라의 높이와, 화면 한가운데가 가리키는 바닥 위치를 계산한다.
 * zoom = 1 이면 방 전체(벽 윗단까지)가 가려지지 않는 영역에 들어온다. 화면의 위쪽이 방의 안쪽 벽(-Z), 오른쪽이 +X 이다.
 */
export function topViewCamera(o: {
  /** 방의 반폭·반깊이·높이 (m) */
  halfW: number;
  halfD: number;
  height: number;
  /** 세로 시야각(도)과 화면의 가로/세로 비율 */
  fov: number;
  aspect: number;
  insets: ViewInsets;
  zoom: number;
  /** 화면 이동: 가려지지 않는 영역의 가운데가 가리키는 바닥 위치 */
  panX: number;
  panZ: number;
}): { x: number; y: number; z: number } {
  const t = Math.tan((o.fov * Math.PI) / 360);
  const freeV = Math.max(0.2, 1 - o.insets.top - o.insets.bottom);
  const freeH = Math.max(0.2, 1 - o.insets.right);
  const margin = 1.2;
  // 벽 윗단 높이에서 방이 화면에 들어오도록 맞춘다 (원근 때문에 벽은 바닥보다 바깥으로 벌어져 보인다).
  const fit = Math.max((o.halfD * 2 + margin) / (2 * t * freeV), (o.halfW * 2 + margin) / (2 * t * o.aspect * freeH));
  const zoom = Math.max(TOP_ZOOM_MIN, Math.min(TOP_ZOOM_MAX, o.zoom));
  const depth = fit / zoom;
  // 가려지지 않는 영역의 가운데는 화면 가운데에서 (왼쪽으로 right/2, 위로 (bottom-top)/2) 만큼 떨어져 있다.
  // 벽 윗단 높이를 기준으로 옮겨야 벽까지 그 영역 안에 들어온다.
  const viewV = 2 * depth * t;
  return { x: o.panX + (o.insets.right / 2) * viewV * o.aspect, y: o.height + depth, z: o.panZ + ((o.insets.bottom - o.insets.top) / 2) * viewV };
}

/** 화면에서 끈 거리(픽셀)를 바닥 위의 이동 거리(m)로 바꾼다. 화면을 오른쪽으로 끌면 방이 오른쪽으로 따라온다. */
export function topViewPan(dxPixels: number, dyPixels: number, cameraY: number, fov: number, viewportHeight: number): { x: number; z: number } {
  const metersPerPixel = (2 * cameraY * Math.tan((fov * Math.PI) / 360)) / Math.max(1, viewportHeight);
  return { x: -dxPixels * metersPerPixel, z: -dyPixels * metersPerPixel };
}
