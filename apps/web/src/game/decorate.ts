// 전시관 꾸미기 모드의 순수 로직.
// 저장하기 전의 임시 상태(draft)를 만들고·바꾸고, 전시관에 입혀 미리 보여 주고, 서버에 보낼 모양으로 바꾼다.
// 액자를 걸 수 있는 자리인지는 packages/shared 의 framing.ts 가 판단한다 (서버도 같은 규칙으로 다시 확인한다).
import {
  autoPlace,
  checkFurniture,
  checkPlacement,
  FURNITURE_DATA_VERSION,
  FURNITURE_MAX_ITEMS,
  FURNITURE_SPECS,
  findFurnitureSpot,
  normalizeFurniture,
  normalizeRotation,
  clampToWall,
  DECOR_KEYS,
  findSpot,
  FRAME_SIZE_SPECS,
  heightRange,
  LIMITS,
  normalizeDecor,
  POSITION_STEP,
  resolveFrames,
  sameFrame,
  suggestSpots,
  swapPlacements,
  wallFeaturesOf,
  type FramePlacement,
  type FrameSize,
  type FrameStyle,
  type FurnitureContext,
  type FurnitureIssue,
  type FurniturePlacement,
  type FurnitureType,
  type GalleryDecor,
  type GalleryLayoutData,
  type OtherFrames,
  type PlacementIssue,
  type WallFeatures,
  type WallId,
} from '@gallery-town/shared';
import type { Gallery } from '../data/types';

/** 저장 전 임시 상태: 작품 자리와 꾸미기 항목(액자·벽·바닥). 꾸미기 항목이 없으면 내부 테마의 기본 모습 */
export interface DecorDraft extends GalleryDecor {
  /** 작품 ID → 순서 번호 (대표 사진 등). 이전 형식에서는 액자 자리 번호였다 */
  slots: Record<string, number>;
  /** 작품 ID → 액자 배치 (벽·위치·크기). 모든 작품의 것이 들어 있다 */
  frames: Record<string, FramePlacement>;
  /** 놓은 가구·소품 (놓은 순서) */
  furniture: FurniturePlacement[];
}

/** 꾸미기 모드의 카메라. top = 위에서 내려다보기, free = 방 안을 자유롭게 둘러보기 */
export type DecorView = 'top' | 'free';

const isSlot = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value) && value >= 0 && value < LIMITS.frameSlots;

const savedFrames = new WeakMap<Gallery, Record<string, FramePlacement>>();

/**
 * 전시관의 저장된 액자 배치 (작품 ID → 배치). 이전 형식(자리 번호만 있는 것)과 새 형식을 같은 모양으로 풀어 준다.
 * 관람 모드의 3D 장면도 이 값을 그린다.
 */
export function galleryFrames(gallery: Gallery): Record<string, FramePlacement> {
  let frames = savedFrames.get(gallery);
  if (!frames) {
    frames = resolveFrames({
      artworkIds: gallery.artworks.map((a) => a.id),
      slots: Object.fromEntries(gallery.artworks.map((a) => [a.id, a.slot])),
      frames: gallery.layout.frames,
      features: wallFeaturesOf(gallery.interiorTheme),
    });
    savedFrames.set(gallery, frames);
  }
  return frames;
}

const othersOf = (frames: Readonly<Record<string, FramePlacement>>, except: string): OtherFrames => Object.entries(frames).filter(([id]) => id !== except);

/** 전시관의 지금(저장된) 모습에서 시작하는 draft */
export function draftOf(gallery: Gallery): DecorDraft {
  return syncDraft({ slots: {}, frames: galleryFrames(gallery), furniture: normalizeFurniture(gallery.layout.furniture), ...normalizeDecor(gallery.layout) }, gallery);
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
  const sameSlots = Object.keys(slots).length === Object.keys(draft.slots).length && Object.keys(slots).every((id) => draft.slots[id] === slots[id]);

  // 액자: draft 에 있는 것은 그대로, 새 작품은 저장된 자리(이미 찼으면 가까운 빈 자리)에 둔다.
  const frames: Record<string, FramePlacement> = {};
  for (const a of gallery.artworks) if (Object.hasOwn(draft.frames, a.id)) frames[a.id] = draft.frames[a.id];
  const features = wallFeaturesOf(gallery.interiorTheme);
  for (const a of gallery.artworks) {
    if (Object.hasOwn(frames, a.id)) continue;
    const saved = galleryFrames(gallery)[a.id];
    const others = Object.entries(frames);
    frames[a.id] = saved && !checkPlacement(saved, others, features) ? saved : (autoPlace(others, slots[a.id], features) ?? saved);
  }
  const sameFrames = Object.keys(frames).length === Object.keys(draft.frames).length && Object.keys(frames).every((id) => draft.frames[id] === frames[id]);
  return sameSlots && sameFrames ? draft : { ...draft, slots: sameSlots ? draft.slots : slots, frames: sameFrames ? draft.frames : frames };
}

/** 꾸미기 항목 하나를 바꾼다. null 이면 지워서 내부 테마의 기본 모습으로 되돌린다. */
export function setDecorItem<K extends keyof GalleryDecor>(draft: DecorDraft, key: K, value: GalleryDecor[K] | null): DecorDraft {
  const { [key]: _removed, ...rest } = draft;
  return (value === null || value === undefined ? rest : { ...rest, [key]: value }) as DecorDraft;
}

// ── 액자 옮기기·크기 바꾸기 ─────────────────────────────
/** 액자를 바꾸려 한 결과. 걸 수 없는 자리면 draft 는 그대로이고 이유(issue)가 온다 */
export type FrameEdit = { draft: DecorDraft; issue: null } | { draft: DecorDraft; issue: PlacementIssue };

/** 그 배치로 걸 수 있으면 draft 에 넣는다 */
function commit(draft: DecorDraft, artworkId: string, next: FramePlacement, features: WallFeatures): FrameEdit {
  const current = draft.frames[artworkId];
  if (!current) return { draft, issue: null };
  const issue = checkPlacement(next, othersOf(draft.frames, artworkId), features);
  if (issue) return { draft, issue };
  if (sameFrame(current, next) && current.aspect === next.aspect) return { draft, issue: null };
  return { draft: { ...draft, frames: { ...draft.frames, [artworkId]: next } }, issue: null };
}

/** 크기를 바꿨을 때의 배치: 같은 벽·같은 위치에서 그 크기의 기본 높이로, 벽 끝을 넘으면 안쪽으로 당긴다 */
export function resizedPlacement(current: FramePlacement, size: FrameSize, aspect?: number): FramePlacement {
  const y = size === current.size ? current.position.y : FRAME_SIZE_SPECS[size].centerY;
  return clampToWall({ ...current, size, aspect: aspect ?? current.aspect, position: { x: current.position.x, y } });
}

/**
 * 액자 크기를 바꾼다. 지금 자리에서 그 크기를 걸 수 없으면(옆 작품과 겹치는 등) 바꾸지 않고 이유를 돌려준다 —
 * 다른 작품을 밀어내거나 덮어쓰지 않는다. 화면은 그 크기를 걸 수 있는 자리를 보여 주고 고르게 한다.
 */
export function resizeFrame(draft: DecorDraft, artworkId: string, size: FrameSize, features: WallFeatures, aspect?: number): FrameEdit {
  const current = draft.frames[artworkId];
  if (!current) return { draft, issue: null };
  return commit(draft, artworkId, resizedPlacement(current, size, aspect), features);
}

/** 옮길 자리 (벽, 벽을 따라간 위치, 높이). 높이를 빼면 지금 높이 */
export interface FrameTarget {
  wallId: WallId;
  x: number;
  y?: number;
}

/**
 * 액자를 그 자리로 옮긴 배치를 계산한다 (저장하지 않는다). 벽 끝과 높이 제한 안으로 당기고,
 * 다른 액자·문·창과 겹치면 snap 거리 안의 가장 가까운 빈 자리에 붙인다. 그래도 걸 수 없으면 이유가 함께 온다.
 */
export function placementAt(
  draft: DecorDraft,
  artworkId: string,
  target: FrameTarget,
  features: WallFeatures,
  opts: { size?: FrameSize; aspect?: number; snap?: number } = {},
): { placement: FramePlacement; issue: PlacementIssue | null } | null {
  const current = draft.frames[artworkId];
  if (!current) return null;
  const size = opts.size ?? current.size;
  const range = heightRange(size, opts.aspect ?? current.aspect);
  // 다른 크기로 가는 길이면 지금 높이가 그 크기에 맞지 않을 수 있다
  const y = target.y ?? (size === current.size ? current.position.y : FRAME_SIZE_SPECS[size].centerY);
  const wanted = clampToWall({ ...current, size, aspect: opts.aspect ?? current.aspect, wallId: target.wallId, position: { x: target.x, y: Math.max(range.min, Math.min(range.max, y)) } });
  const others = othersOf(draft.frames, artworkId);
  const issue = checkPlacement(wanted, others, features);
  if (!issue) return { placement: wanted, issue: null };
  const near = opts.snap ? findSpot(wanted, others, features, opts.snap) : null;
  return near ? { placement: near, issue: null } : { placement: wanted, issue };
}

/** 액자를 그 자리로 옮긴다 (필요하면 크기도 함께 바꾼다) */
export function moveFrame(draft: DecorDraft, artworkId: string, target: FrameTarget, features: WallFeatures, opts: { size?: FrameSize; aspect?: number; snap?: number } = {}): FrameEdit {
  const at = placementAt(draft, artworkId, target, features, opts);
  if (!at) return { draft, issue: null };
  return at.issue ? { draft, issue: at.issue } : commit(draft, artworkId, at.placement, features);
}

/** 액자를 다른 벽으로 옮긴다: 그 벽의 가운데에서 가장 가까운 빈 자리. 걸 곳이 없으면 이유를 돌려준다 */
export function moveFrameToWall(draft: DecorDraft, artworkId: string, wallId: WallId, features: WallFeatures, aspect?: number): FrameEdit {
  const current = draft.frames[artworkId];
  if (!current) return { draft, issue: null };
  const wanted = { ...current, aspect: aspect ?? current.aspect, wallId, position: { x: 0, y: current.position.y } };
  const others = othersOf(draft.frames, artworkId);
  const found = findSpot(wanted, others, features);
  if (found) return commit(draft, artworkId, found, features);
  return { draft, issue: checkPlacement(clampToWall(wanted), others, features) ?? { code: 'edge' } };
}

/** 액자를 조금 옮긴다 (du = 벽을 따라, dv = 위아래, m). 막히면 옮기지 않고 이유를 돌려준다 */
export function nudgeFrame(draft: DecorDraft, artworkId: string, du: number, dv: number, features: WallFeatures, aspect?: number): FrameEdit {
  const current = draft.frames[artworkId];
  if (!current) return { draft, issue: null };
  const next = { ...current, aspect: aspect ?? current.aspect, position: { x: current.position.x + du, y: current.position.y + dv } };
  const clamped = clampToWall(next);
  // 벽 끝·높이 제한에 닿아 더 갈 수 없으면 그 이유를 알려 준다
  if (sameFrame(clamped, current)) return { draft, issue: checkPlacement(snapped(next), othersOf(draft.frames, artworkId), features) };
  return commit(draft, artworkId, clamped, features);
}

const snapped = (p: FramePlacement): FramePlacement => ({ ...p, position: { x: Math.round(p.position.x / POSITION_STEP) * POSITION_STEP, y: Math.round(p.position.y / POSITION_STEP) * POSITION_STEP } });

/** 두 작품의 자리를 서로 바꾼다 (크기는 작품을 따라간다). 바꾼 자리에 걸 수 없으면 이유와 걸리는 작품을 돌려준다 */
export function swapFrames(draft: DecorDraft, a: string, b: string, features: WallFeatures): FrameEdit & { blocked?: string } {
  const result = swapPlacements(draft.frames, a, b, features);
  if (result.issue) return { draft, issue: result.issue, blocked: result.artworkId };
  return { draft: { ...draft, frames: result.frames }, issue: null };
}

/** 이 작품만의 액자 스타일을 정한다. null 이면 전시관의 액자 스타일을 따른다 */
export function setFrameStyleOf(draft: DecorDraft, artworkId: string, style: FrameStyle | null): DecorDraft {
  const current = draft.frames[artworkId];
  if (!current || (current.frameStyle ?? null) === style) return draft;
  const { frameStyle: _removed, ...rest } = current;
  return { ...draft, frames: { ...draft.frames, [artworkId]: style ? { ...rest, frameStyle: style } : rest } };
}

/** 이 작품을 (그 크기로) 걸 수 있는 자리들. 꾸미기 화면의 "여기에 걸기" 표시 */
export function spotsFor(draft: DecorDraft, artworkId: string, features: WallFeatures, opts: { size?: FrameSize; aspect?: number } = {}): FramePlacement[] {
  const current = draft.frames[artworkId];
  if (!current) return [];
  const size = opts.size ?? current.size;
  const template = { ...current, size, aspect: opts.aspect ?? current.aspect, position: { x: 0, y: size === current.size ? current.position.y : FRAME_SIZE_SPECS[size].centerY } };
  return suggestSpots(template, othersOf(draft.frames, artworkId), features).filter((spot) => !sameFrame(spot, current));
}

/** 저장된 모습과 달라진 것이 있는지 */
export function isDirty(draft: DecorDraft, gallery: Gallery): boolean {
  const saved = draftOf(gallery);
  if (DECOR_KEYS.some((key) => draft[key] !== saved[key])) return true;
  return gallery.artworks.some((a) => draft.slots[a.id] !== saved.slots[a.id]) || framesChanged(draft, gallery) || furnitureChanged(draft, gallery);
}

/** 가구 배치가 저장된 것과 다른지 (순서는 보지 않는다) */
export function furnitureChanged(draft: DecorDraft, gallery: Gallery): boolean {
  const saved = normalizeFurniture(gallery.layout.furniture);
  if (saved.length !== draft.furniture.length) return true;
  return draft.furniture.some((item) => {
    const s = saved.find((x) => x.id === item.id);
    return !s || !sameFurniture(s, item);
  });
}

export const sameFurniture = (a: FurniturePlacement, b: FurniturePlacement): boolean =>
  a.id === b.id && a.type === b.type && a.x === b.x && a.z === b.z && a.rotation === b.rotation && (a.variant ?? null) === (b.variant ?? null);

/** 액자 배치(벽·위치·크기·작품별 스타일)가 저장된 것과 다른지 */
export function framesChanged(draft: DecorDraft, gallery: Gallery): boolean {
  const saved = galleryFrames(gallery);
  return gallery.artworks.some((a) => !sameFrame(draft.frames[a.id], saved[a.id]));
}

/** draft 를 입힌 전시관. 저장하기 전에 3D 화면에 미리 보여 줄 때 쓴다. */
export function applyDraft(gallery: Gallery, draft: DecorDraft): Gallery {
  const { slots, frames } = syncDraft(draft, gallery);
  const layout: GalleryLayoutData = {
    version: 2,
    slots,
    frames,
    ...normalizeDecor(draft),
    ...(draft.furniture.length ? { furniture: { version: FURNITURE_DATA_VERSION, items: draft.furniture } } : {}),
  };
  return { ...gallery, artworks: gallery.artworks.map((a) => (a.slot === slots[a.id] ? a : { ...a, slot: slots[a.id] })), layout };
}

/**
 * 서버에 보낼 꾸미기 저장 요청 (PUT /galleries/:id/layout). 고르지 않은 항목은 null 로 보내 테마 기본으로 되돌린다.
 * 액자 배치(frames)는 바꿨거나 이미 새 형식으로 저장된 전시관일 때만 보낸다 — 벽 색만 바꾼 이전 형식 전시관은 그대로 이전 형식으로 남는다.
 */
export function layoutRequestOf(
  draft: DecorDraft,
  gallery: Gallery,
): {
  slots: Record<string, number>;
  frames?: Record<string, FramePlacement>;
  furniture?: FurniturePlacement[] | null;
  frameStyle: GalleryDecor['frameStyle'] | null;
  wallColor: string | null;
  floorStyle: GalleryDecor['floorStyle'] | null;
} {
  const decor = normalizeDecor(draft);
  const synced = syncDraft(draft, gallery);
  return {
    slots: synced.slots,
    ...(gallery.layout.version === 2 || framesChanged(synced, gallery) ? { frames: synced.frames } : {}),
    // 가구는 바꿨을 때만 보낸다 (액자·벽 색만 바꾼 저장이 가구 목록을 건드리지 않게). 모두 치웠으면 null
    ...(furnitureChanged(synced, gallery) ? { furniture: synced.furniture.length ? synced.furniture : null } : {}),
    frameStyle: decor.frameStyle ?? null,
    wallColor: decor.wallColor ?? null,
    floorStyle: decor.floorStyle ?? null,
  };
}

// ── 가구·소품 ───────────────────────────────────────────
/** 가구를 바꾸려 한 결과. 둘 수 없는 자리면 draft 는 그대로이고 이유(issue)가 온다 */
export type FurnitureEdit = { draft: DecorDraft; issue: FurnitureIssue | null };

/** 가구 규칙에 쓰는 방 상태: draft 의 액자 배치 (작품 앞 감상 공간) */
export const furnitureContextOf = (draft: DecorDraft): FurnitureContext => ({ frames: Object.entries(draft.frames) });

/** 새 가구의 인스턴스 ID (`f_` + 영문·숫자 10자) */
export function newFurnitureId(random: () => number = Math.random): string {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  let id = 'f_';
  for (let i = 0; i < 10; i++) id += chars[Math.floor(random() * chars.length)];
  return id;
}

/** 이 가구를 그 배치로 둘 수 있는지 (자기 자신은 빼고 본다). 둘 수 있으면 null */
export function furnitureIssueAt(draft: DecorDraft, item: FurniturePlacement): FurnitureIssue | null {
  if (!draft.furniture.some((f) => f.id === item.id) && draft.furniture.length >= FURNITURE_MAX_ITEMS) return { code: 'limit' };
  return checkFurniture(item, draft.furniture, furnitureContextOf(draft));
}

/**
 * 새로 놓을 가구의 처음 자리: near(지금 화면 가운데가 가리키는 바닥)에서 가장 가까운, 둘 수 있는 자리.
 * 빈 자리가 없으면 near 에 두고 이유를 함께 돌려준다 (화면에 붉게 보인다).
 */
export function newFurnitureAt(
  draft: DecorDraft,
  type: FurnitureType,
  near: { x: number; z: number },
  opts: { rotation?: number; variant?: string; id?: string } = {},
): { item: FurniturePlacement; issue: FurnitureIssue | null } {
  const variant = opts.variant && opts.variant !== FURNITURE_SPECS[type].variants[0] ? opts.variant : undefined;
  const base: FurniturePlacement = { id: opts.id ?? newFurnitureId(), type, x: near.x, z: near.z, rotation: normalizeRotation(opts.rotation ?? 0), ...(variant ? { variant } : {}) };
  if (draft.furniture.length >= FURNITURE_MAX_ITEMS) return { item: base, issue: { code: 'limit' } };
  const found = findFurnitureSpot(base, draft.furniture, furnitureContextOf(draft));
  return found ? { item: found, issue: null } : { item: base, issue: furnitureIssueAt(draft, base) };
}

/** 가구를 놓는다 (새 가구는 더하고, 있던 가구는 바꾼다). 둘 수 없으면 바꾸지 않고 이유를 돌려준다 */
export function putFurniture(draft: DecorDraft, item: FurniturePlacement): FurnitureEdit {
  const issue = furnitureIssueAt(draft, item);
  if (issue) return { draft, issue };
  const at = draft.furniture.findIndex((f) => f.id === item.id);
  if (at >= 0 && sameFurniture(draft.furniture[at]!, item)) return { draft, issue: null };
  const furniture = at >= 0 ? draft.furniture.map((f, i) => (i === at ? item : f)) : [...draft.furniture, item];
  return { draft: { ...draft, furniture }, issue: null };
}

/** 가구를 치운다 */
export function removeFurniture(draft: DecorDraft, id: string): DecorDraft {
  return draft.furniture.some((f) => f.id === id) ? { ...draft, furniture: draft.furniture.filter((f) => f.id !== id) } : draft;
}

/** 가구를 돌린 배치 (도 단위, 15° 단위로 맞춘다) */
export const rotatedFurniture = (item: FurniturePlacement, delta: number): FurniturePlacement => ({ ...item, rotation: normalizeRotation(item.rotation + delta) });

/** 가구를 옮긴 배치 (5cm 단위로 맞춘다) */
export const movedFurniture = (item: FurniturePlacement, x: number, z: number): FurniturePlacement => ({ ...item, x: Math.round(x * 20) / 20, z: Math.round(z * 20) / 20 });

/** 색을 바꾼 배치. 기본 색이면 variant 를 지운다 */
export function recoloredFurniture(item: FurniturePlacement, variant: string): FurniturePlacement {
  const { variant: _old, ...rest } = item;
  return variant === FURNITURE_SPECS[item.type].variants[0] ? rest : { ...rest, variant };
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
