// 전시관 벽의 액자 배치 규칙 (순수 함수).
// 웹(꾸미기 화면·3D 장면)과 API(저장할 때 검증)가 같은 계산을 쓴다. three.js·DOM·DB 에 기대지 않는다.
//
// 좌표: 방은 가운데가 원점인 14 x 20 m 직사각형이고 문은 +Z 벽(front) 가운데에 있다.
// 액자의 position.x 는 벽을 따라간 위치(m)로, 안쪽 벽·문 쪽 벽에서는 월드 X, 왼쪽·오른쪽 벽에서는 월드 Z 와 같다.
// position.y 는 그림 가운데의 높이(m)다.
import { rectsOverlap, type FloorRect } from './geometry2d';

/** 전시관 내부의 크기 (m). 반폭(X)·반깊이(Z)·천장 높이 */
export const ROOM_SIZE = { halfW: 7, halfD: 10, height: 5 } as const;

export const WALL_IDS = ['back', 'left', 'right', 'front'] as const;
export type WallId = (typeof WALL_IDS)[number];

export const FRAME_SIZES = ['small', 'medium', 'large', 'hero'] as const;
export type FrameSize = (typeof FRAME_SIZES)[number];

/** 액자 테두리 스타일. 값의 모습은 apps/web 의 scenes/galleryThemes.ts 가 정한다 */
export const FRAME_STYLES = ['black', 'wood', 'gold', 'white'] as const;
export type FrameStyle = (typeof FRAME_STYLES)[number];

/** 액자 하나의 배치. gallery_layouts.layout_data.frames 에 작품 ID 를 키로 저장된다 */
export interface FramePlacement {
  wallId: WallId;
  size: FrameSize;
  /** x = 벽을 따라간 위치, y = 그림 가운데의 높이 (m, 5cm 단위) */
  position: { x: number; y: number };
  /** 벽면 위에서 기울인 각도(도). 지금은 0(똑바로)만 쓴다. 액자가 향하는 방향은 벽이 정한다 */
  rotation: 0;
  /** 이 작품만의 액자 스타일. 없으면 전시관의 액자 스타일(없으면 테마 기본) */
  frameStyle?: FrameStyle;
  /** 사진의 가로/세로 비율. 벽에서 차지하는 자리를 사진 모양에 맞춰 잡는 데 쓴다. 없으면 그 크기의 가장 넓은 자리를 잡는다 */
  aspect?: number;
}

export interface FrameSizeSpec {
  /** 그림이 들어가는 가장 큰 상자 (m). 사진은 비율을 지킨 채 이 안에 맞춘다 */
  maxW: number;
  maxH: number;
  /** 테두리 두께·깊이의 배율 (보통 = 1) */
  scale: number;
  /** 작품 명패의 크기와, 액자 아랫변에서 명패 윗변까지의 틈 (m) */
  plaque: { w: number; h: number; gap: number };
  /** 기본 높이와, 끌어서 옮길 때 달라붙는 높이들 */
  centerY: number;
  rows: readonly number[];
  /** 다른 액자와 띄워야 하는 최소 간격 (m). 두 액자 중 큰 값을 쓴다 */
  clearance: number;
}

/**
 * 액자 크기 4종. 벽은 높이 5m 이고 걸레받이(0.26m)와 천장 몰딩·보(4.5m 위) 사이 4.15m 를 쓸 수 있다.
 * - small: 한 벽에 여러 장, 위아래 두 줄로도 걸 수 있다.
 * - medium: 지금까지의 액자와 같은 크기.
 * - hero: 벽 높이를 거의 다 쓰는 메인 작품. 옆 작품과 0.8m 이상 띄운다.
 */
export const FRAME_SIZE_SPECS: Record<FrameSize, FrameSizeSpec> = {
  small: { maxW: 1.2, maxH: 0.9, scale: 0.6, plaque: { w: 1.1, h: 0.2, gap: 0.08 }, centerY: 2.1, rows: [1.4, 2.1, 3.2], clearance: 0.2 },
  medium: { maxW: 2.4, maxH: 1.8, scale: 1, plaque: { w: 1.9, h: 0.36, gap: 0.18 }, centerY: 2.25, rows: [2.25], clearance: 0.25 },
  large: { maxW: 3, maxH: 2.2, scale: 1.15, plaque: { w: 2.2, h: 0.4, gap: 0.2 }, centerY: 2.6, rows: [2.6], clearance: 0.4 },
  hero: { maxW: 4.4, maxH: 2.6, scale: 1.3, plaque: { w: 2.6, h: 0.44, gap: 0.2 }, centerY: 2.75, rows: [2.75], clearance: 0.8 },
};

/** 가장 두꺼운 액자 테두리의 한쪽 폭 (m, 보통 크기 기준). 자리는 스타일과 관계없이 이 폭으로 잡아 스타일을 바꿔도 겹치지 않는다 */
export const MAX_FRAME_BORDER = 0.32;
/** 위치를 맞추는 단위 (m) */
export const POSITION_STEP = 0.05;
/** 벽 모서리에서 띄우는 거리 (모서리의 화분), 액자·명패가 닿을 수 있는 가장 낮은·높은 높이 */
export const WALL_CORNER_MARGIN = 0.95;
export const WALL_V_MIN = 0.35;
export const WALL_V_MAX = 4.5;
const ASPECT_MIN = 0.3;
const ASPECT_MAX = 3.5;
const EPS = 1e-6;

/** 벽면 위의 사각형. u = 벽을 따라간 위치, v = 높이 */
export interface WallRect {
  u0: number;
  u1: number;
  v0: number;
  v1: number;
}

/** 내부 테마에 따라 달라지는 벽의 구조와, 액자 앞을 막는 바닥의 물건 */
export interface WallFeatures {
  /** 안쪽 벽 가운데의 아치 창 */
  window: boolean;
  /**
   * 주인이 놓은 가구의 점유 영역 (furniture.ts 의 featuresWithFurniture 가 채운다).
   * 액자 앞의 감상 공간(artZone)에 가구가 있으면 그 자리에는 걸 수 없다. 없으면 가구를 보지 않는다 (저장된 배치를 읽을 때)
   */
  floorItems?: readonly FloorRect[];
}

/** 안쪽 벽에 창이 있는 내부 테마 (apps/web 의 galleryThemes 와 같아야 한다 — 테스트가 확인한다) */
export const WINDOW_THEMES: readonly string[] = ['wood', 'sage'];
export const wallFeaturesOf = (interiorTheme: string): WallFeatures => ({ window: WINDOW_THEMES.includes(interiorTheme) });

export type PlacementIssueCode = 'edge' | 'low' | 'high' | 'door' | 'sign' | 'window' | 'overlap' | 'furniture';
/** 그 자리에 걸 수 없는 이유. overlap 이면 겹치는 작품의 ID 가 함께 온다 */
export interface PlacementIssue {
  code: PlacementIssueCode;
  artworkId?: string;
}

/** 사용자에게 보여 주는 이유. overlap 은 겹치는 작품의 제목을 넣는다 */
export function placementIssueText(issue: PlacementIssue, titleOf?: (artworkId: string) => string | undefined): string {
  switch (issue.code) {
    case 'edge':
      return '벽 끝을 벗어납니다. 모서리에서 조금 안쪽에 걸어 주세요.';
    case 'low':
      return '너무 낮습니다. 명패가 바닥 걸레받이에 닿습니다.';
    case 'high':
      return '너무 높습니다. 천장 몰딩에 닿습니다.';
    case 'door':
      return '문을 가리는 자리입니다.';
    case 'sign':
      return '문 위의 전시관 이름표를 가리는 자리입니다.';
    case 'window':
      return '창문을 가리는 자리입니다.';
    case 'furniture':
      return '이 자리 앞에 가구가 놓여 있어 작품과 명패가 가려집니다. 가구를 먼저 옮겨 주세요.';
    case 'overlap': {
      const title = issue.artworkId ? titleOf?.(issue.artworkId) : undefined;
      return title ? `「${title}」 액자와 겹치거나 너무 가깝습니다.` : '다른 액자와 겹치거나 너무 가깝습니다.';
    }
  }
}

const inList = <T extends string>(list: readonly T[], value: unknown): value is T => typeof value === 'string' && (list as readonly string[]).includes(value);
const snap = (value: number): number => Math.round(value / POSITION_STEP) * POSITION_STEP;
const round = (value: number): number => Math.round(snap(value) * 100) / 100;

/** 벽의 길이 (m) */
export const wallLength = (wallId: WallId): number => (wallId === 'back' || wallId === 'front' ? ROOM_SIZE.halfW * 2 : ROOM_SIZE.halfD * 2);

/** 벽 위의 한 점이 놓이는 월드 좌표와, 방 안쪽을 향한 법선·회전 */
export function wallSpot(wallId: WallId, along: number): { x: number; z: number; nx: number; nz: number; rotY: number } {
  switch (wallId) {
    case 'back':
      return { x: along, z: -ROOM_SIZE.halfD, nx: 0, nz: 1, rotY: 0 };
    case 'front':
      return { x: along, z: ROOM_SIZE.halfD, nx: 0, nz: -1, rotY: Math.PI };
    case 'left':
      return { x: -ROOM_SIZE.halfW, z: along, nx: 1, nz: 0, rotY: Math.PI / 2 };
    case 'right':
      return { x: ROOM_SIZE.halfW, z: along, nx: -1, nz: 0, rotY: -Math.PI / 2 };
  }
}

/** 이전 형식(version 1)의 액자 자리 10곳. 슬롯 번호 → 벽과 위치. 크기는 모두 보통이다 */
const LEGACY_SLOTS: readonly { wallId: WallId; x: number }[] = [
  { wallId: 'back', x: -3.5 },
  { wallId: 'back', x: 3.5 },
  { wallId: 'left', x: -6 },
  { wallId: 'right', x: -6 },
  { wallId: 'left', x: 0 },
  { wallId: 'right', x: 0 },
  { wallId: 'left', x: 6 },
  { wallId: 'right', x: 6 },
  { wallId: 'front', x: -4.5 },
  { wallId: 'front', x: 4.5 },
];
export const LEGACY_SLOT_COUNT = LEGACY_SLOTS.length;

/** 슬롯 번호가 가리키던 자리의 배치 (보통 크기). 범위 밖이면 null */
export function legacyPlacement(slot: unknown): FramePlacement | null {
  const s = typeof slot === 'number' ? LEGACY_SLOTS[slot] : undefined;
  return s ? { wallId: s.wallId, size: 'medium', position: { x: s.x, y: FRAME_SIZE_SPECS.medium.centerY }, rotation: 0 } : null;
}

const clampAspect = (aspect: unknown): number | undefined =>
  typeof aspect === 'number' && Number.isFinite(aspect) && aspect > 0 ? Math.round(Math.max(ASPECT_MIN, Math.min(ASPECT_MAX, aspect)) * 1000) / 1000 : undefined;

/** 그 크기의 상자에 사진을 비율대로 맞춘 그림 크기 (m). 비율을 모르면 상자 전체 */
export function frameImageSize(size: FrameSize, aspect?: number): { w: number; h: number } {
  const spec = FRAME_SIZE_SPECS[size];
  const a = clampAspect(aspect) ?? spec.maxW / spec.maxH;
  const w = Math.min(spec.maxW, spec.maxH * a);
  return { w, h: w / a };
}

/**
 * 실제로 그릴 그림 크기. 배치가 잡아 둔 자리(저장된 비율 기준) 안에서 실제 사진 비율로 맞춘다.
 * 저장된 비율이 실제와 달라도 잡아 둔 자리를 넘지 않는다.
 */
export function fitImage(placement: Pick<FramePlacement, 'size' | 'aspect'>, realAspect?: number): { w: number; h: number } {
  const box = frameImageSize(placement.size, placement.aspect);
  const a = clampAspect(realAspect);
  if (!a) return box;
  const w = Math.min(box.w, box.h * a);
  return { w, h: w / a };
}

/** 그 크기에서 자리를 잡는 테두리 폭 (m) */
export const reservedBorder = (size: FrameSize): number => MAX_FRAME_BORDER * FRAME_SIZE_SPECS[size].scale;

/** 액자(테두리 포함)와 그 아래 명패가 벽에서 차지하는 사각형 */
export function frameRect(p: FramePlacement): WallRect {
  const spec = FRAME_SIZE_SPECS[p.size];
  const { w, h } = frameImageSize(p.size, p.aspect);
  const b = reservedBorder(p.size);
  const half = Math.max(w / 2 + b, spec.plaque.w / 2);
  return { u0: p.position.x - half, u1: p.position.x + half, v0: p.position.y - h / 2 - b - spec.plaque.gap - spec.plaque.h, v1: p.position.y + h / 2 + b };
}

/** 그 크기·비율의 액자를 걸 수 있는 높이(그림 가운데)의 범위 */
export function heightRange(size: FrameSize, aspect?: number): { min: number; max: number } {
  const spec = FRAME_SIZE_SPECS[size];
  const { h } = frameImageSize(size, aspect);
  const b = reservedBorder(size);
  const min = Math.ceil((WALL_V_MIN + spec.plaque.h + spec.plaque.gap + b + h / 2 - EPS) / POSITION_STEP) * POSITION_STEP;
  const max = Math.floor((WALL_V_MAX - b - h / 2 + EPS) / POSITION_STEP) * POSITION_STEP;
  return { min: round(min), max: round(Math.max(min, max)) };
}

/** 그 크기·비율의 액자를 걸 수 있는 위치(벽을 따라간 값)의 범위. 벽보다 넓으면 null */
export function alongRange(wallId: WallId, size: FrameSize, aspect?: number): { min: number; max: number } | null {
  const rect = frameRect({ wallId, size, aspect, position: { x: 0, y: 0 }, rotation: 0 });
  const limit = wallLength(wallId) / 2 - WALL_CORNER_MARGIN;
  const max = Math.floor((limit - rect.u1 + EPS) / POSITION_STEP) * POSITION_STEP;
  return max < 0 ? null : { min: round(-max), max: round(max) };
}

interface Obstacle extends WallRect {
  code: PlacementIssueCode;
}

/** 벽에서 액자를 걸 수 없는 곳: 문과 그 위의 이름표, 창 */
export function wallObstacles(wallId: WallId, features: WallFeatures): Obstacle[] {
  if (wallId === 'front') {
    return [
      // 문틀(폭 2.2m)과 그 위의 "나가는 문" 표지
      { code: 'door', u0: -1.3, u1: 1.3, v0: 0, v1: 3.45 },
      // 전시관 이름표 (6 x 1 m, 가운데 높이 3.98m)
      { code: 'sign', u0: -3, u1: 3, v0: 3.48, v1: ROOM_SIZE.height },
    ];
  }
  // 아치 창(폭 1.9m)과 창턱. 창 위·아래에도 걸지 않는다
  if (wallId === 'back' && features.window) return [{ code: 'window', u0: -1.35, u1: 1.35, v0: 0, v1: ROOM_SIZE.height }];
  return [];
}

/** 작품을 감상하는 자리가 벽에서 떨어진 거리 (플레이어가 서는 자리). 큰 작품은 더 물러나서 본다 */
export const FRAME_VIEW_DISTANCE: Record<FrameSize, number> = { small: 1.9, medium: 2.4, large: 3, hero: 3.8 };
/** 감상 공간이 액자(명패 포함) 양옆으로 더 넓은 폭, 감상 자리 뒤로 더 깊은 거리 (m) */
const ART_ZONE_SIDE = 0.1;
const ART_ZONE_BEHIND = 0.4;

/**
 * 액자 앞의 감상 공간 (바닥 위의 사각형): 액자와 명패의 폭, 벽에서 감상 자리 뒤까지.
 * 여기에 가구를 두면 플레이어의 감상 자리와 작품 사이를 막거나 아래쪽 명패를 가린다.
 */
export function artZone(p: FramePlacement): FloorRect {
  const rect = frameRect(p);
  const along = (rect.u0 + rect.u1) / 2;
  const halfAlong = (rect.u1 - rect.u0) / 2 + ART_ZONE_SIDE;
  const depth = FRAME_VIEW_DISTANCE[p.size] + ART_ZONE_BEHIND;
  const s = wallSpot(p.wallId, along);
  const x = s.x + (s.nx * depth) / 2;
  const z = s.z + (s.nz * depth) / 2;
  return p.wallId === 'back' || p.wallId === 'front' ? { x, z, hw: halfAlong, hd: depth / 2, rot: 0 } : { x, z, hw: depth / 2, hd: halfAlong, rot: 0 };
}

const overlaps = (a: WallRect, b: WallRect, gap: number): boolean => a.u0 < b.u1 + gap - EPS && a.u1 > b.u0 - gap + EPS && a.v0 < b.v1 + gap - EPS && a.v1 > b.v0 - gap + EPS;

/** 다른 액자들: [작품 ID, 배치] */
export type OtherFrames = readonly (readonly [string, FramePlacement])[];

/** 이 배치로 걸 수 있는지 확인한다. 걸 수 있으면 null, 아니면 첫 번째 이유 */
export function checkPlacement(p: FramePlacement, others: OtherFrames, features: WallFeatures): PlacementIssue | null {
  const rect = frameRect(p);
  const limit = wallLength(p.wallId) / 2 - WALL_CORNER_MARGIN;
  if (rect.u0 < -limit - EPS || rect.u1 > limit + EPS) return { code: 'edge' };
  if (rect.v0 < WALL_V_MIN - EPS) return { code: 'low' };
  if (rect.v1 > WALL_V_MAX + EPS) return { code: 'high' };
  for (const o of wallObstacles(p.wallId, features)) if (overlaps(rect, o, 0)) return { code: o.code };
  if (features.floorItems?.length) {
    const zone = artZone(p);
    if (features.floorItems.some((item) => rectsOverlap(item, zone))) return { code: 'furniture' };
  }
  for (const [artworkId, other] of others) {
    if (other.wallId !== p.wallId) continue;
    const gap = Math.max(FRAME_SIZE_SPECS[p.size].clearance, FRAME_SIZE_SPECS[other.size].clearance);
    if (overlaps(rect, frameRect(other), gap)) return { code: 'overlap', artworkId };
  }
  return null;
}

/** 받은 값이 배치 하나로 읽히면 정리해서 돌려준다 (위치는 5cm 단위로, 모르는 필드는 버린다). 아니면 null */
export function normalizeFrame(value: unknown): FramePlacement | null {
  if (typeof value !== 'object' || value === null) return null;
  const v = value as Record<string, unknown>;
  const pos = (typeof v.position === 'object' && v.position !== null ? v.position : {}) as Record<string, unknown>;
  if (!inList(WALL_IDS, v.wallId) || !inList(FRAME_SIZES, v.size)) return null;
  if (typeof pos.x !== 'number' || typeof pos.y !== 'number' || !Number.isFinite(pos.x) || !Number.isFinite(pos.y)) return null;
  if (Math.abs(pos.x) > ROOM_SIZE.halfD || pos.y < 0 || pos.y > ROOM_SIZE.height) return null;
  const out: FramePlacement = { wallId: v.wallId, size: v.size, position: { x: round(pos.x), y: round(pos.y) }, rotation: 0 };
  if (inList(FRAME_STYLES, v.frameStyle)) out.frameStyle = v.frameStyle;
  const aspect = clampAspect(v.aspect);
  if (aspect) out.aspect = aspect;
  return out;
}

/** 저장된 frames 에서 읽을 수 있는 배치만 골라 낸다 */
export function normalizeFrames(value: unknown): Record<string, FramePlacement> {
  const out: Record<string, FramePlacement> = {};
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return out;
  for (const [id, raw] of Object.entries(value)) {
    const frame = normalizeFrame(raw);
    if (frame) out[id] = frame;
  }
  return out;
}

/** 두 배치가 같은 모습인지 (자리 계산에만 쓰는 aspect 는 보지 않는다) */
export function sameFrame(a: FramePlacement | undefined, b: FramePlacement | undefined): boolean {
  if (!a || !b) return a === b;
  return a.wallId === b.wallId && a.size === b.size && a.frameStyle === b.frameStyle && Math.abs(a.position.x - b.position.x) < EPS && Math.abs(a.position.y - b.position.y) < EPS;
}

const clamp = (value: number, min: number, max: number): number => Math.max(min, Math.min(max, value));

/** 배치를 벽 안으로 끌어들인다 (좌우는 벽 끝, 위아래는 걸 수 있는 높이). 벽보다 넓은 크기는 그대로 둔다 */
export function clampToWall(p: FramePlacement): FramePlacement {
  const along = alongRange(p.wallId, p.size, p.aspect);
  const height = heightRange(p.size, p.aspect);
  return { ...p, position: { x: round(along ? clamp(p.position.x, along.min, along.max) : p.position.x), y: round(clamp(p.position.y, height.min, height.max)) } };
}

/**
 * 원하는 자리에서 가장 가까운, 걸 수 있는 자리를 찾는다. 같은 높이에서 벽을 따라 좌우로 넓혀 가며 본다.
 * maxDistance 를 주면 그 거리 안에서만 찾는다 (끌어다 놓을 때 옆 액자에 붙여 주는 용도).
 */
export function findSpot(desired: FramePlacement, others: OtherFrames, features: WallFeatures, maxDistance = Infinity): FramePlacement | null {
  const along = alongRange(desired.wallId, desired.size, desired.aspect);
  if (!along) return null;
  const start = clampToWall(desired);
  const reach = Math.min(maxDistance, along.max - along.min);
  for (let d = 0; d <= reach + EPS; d += POSITION_STEP) {
    for (const x of d === 0 ? [start.position.x] : [start.position.x - d, start.position.x + d]) {
      if (x < along.min - EPS || x > along.max + EPS) continue;
      const candidate = { ...start, position: { x: round(x), y: start.position.y } };
      if (!checkPlacement(candidate, others, features)) return candidate;
    }
  }
  return null;
}

/**
 * 이 액자를 걸 수 있는 자리를 벽마다 골라 준다 (꾸미기 화면의 "여기에 걸기").
 * 같은 높이에서 걸 수 있는 구간을 찾고, 구간마다 액자가 들어가는 만큼 고르게 나눈다. 벽 가운데가 비어 있으면 가운데를 먼저 잡는다.
 */
export function suggestSpots(template: FramePlacement, others: OtherFrames, features: WallFeatures): FramePlacement[] {
  const out: FramePlacement[] = [];
  const spec = FRAME_SIZE_SPECS[template.size];
  const height = heightRange(template.size, template.aspect);
  const y = round(clamp(template.position.y, height.min, height.max));
  for (const wallId of WALL_IDS) {
    const along = alongRange(wallId, template.size, template.aspect);
    if (!along) continue;
    const at = (x: number): FramePlacement => ({ ...template, wallId, position: { x: round(x), y } });
    const rect = frameRect(at(0));
    const pitch = rect.u1 - rect.u0 + spec.clearance;
    // 걸 수 있는 위치가 이어지는 구간들
    const runs: [number, number][] = [];
    let open: number | null = null;
    for (let x = along.min; x <= along.max + EPS; x += POSITION_STEP) {
      const ok = !checkPlacement(at(x), others, features);
      if (ok && open === null) open = x;
      if (!ok && open !== null) {
        runs.push([open, x - POSITION_STEP]);
        open = null;
      }
    }
    if (open !== null) runs.push([open, along.max]);
    for (const [a, b] of runs) {
      const xs: number[] = [];
      if (a <= EPS && b >= -EPS) {
        // 벽 가운데가 들어 있는 구간: 가운데에서 양옆으로
        xs.push(0);
        for (let k = 1; k * pitch <= Math.max(-a, b) + EPS; k++) {
          if (-k * pitch >= a - EPS) xs.push(-k * pitch);
          if (k * pitch <= b + EPS) xs.push(k * pitch);
        }
      } else {
        const n = Math.floor((b - a + EPS) / pitch) + 1;
        const first = a + (b - a - (n - 1) * pitch) / 2;
        for (let k = 0; k < n; k++) xs.push(first + k * pitch);
      }
      for (const x of xs) {
        const candidate = at(x);
        if (!checkPlacement(candidate, others, features)) out.push(candidate);
      }
    }
  }
  return out;
}

/**
 * 새로 건 작품의 자리를 정한다: 슬롯 번호가 가리키던 자리(보통 크기) → 비어 있는 다른 자리(보통) → 작은 액자.
 * 어디에도 걸 수 없으면 null.
 */
export function autoPlace(others: OtherFrames, slot: unknown, features: WallFeatures): FramePlacement | null {
  const legacy = legacyPlacement(slot);
  if (legacy && !checkPlacement(legacy, others, features)) return legacy;
  const walls: WallId[] = legacy ? [legacy.wallId, ...WALL_IDS.filter((w) => w !== legacy.wallId)] : [...WALL_IDS];
  for (const size of ['medium', 'small'] as const) {
    for (const wallId of walls) {
      const x = legacy && legacy.wallId === wallId ? legacy.position.x : 0;
      const found = findSpot({ wallId, size, position: { x, y: FRAME_SIZE_SPECS[size].centerY }, rotation: 0 }, others, features);
      if (found) return found;
    }
  }
  return null;
}

/**
 * 저장된 배치를 지금의 작품 목록과 벽 구조에 맞춰 모든 작품의 배치로 풀어 준다.
 * - 저장된 배치가 지금도 걸 수 있는 자리면 그대로 쓴다 (작품 순서가 앞선 것이 우선).
 * - 배치가 없는 작품(이전 형식, 새로 올린 작품)과 더는 걸 수 없는 배치(테마를 바꿔 창이 생긴 경우 등)는
 *   슬롯 번호가 가리키던 자리나 가까운 빈 자리로 옮긴다.
 * 이전 형식(frames 없음)이면 슬롯 번호의 자리 10곳이 그대로 나온다.
 */
export function resolveFrames(input: { artworkIds: readonly string[]; slots: Readonly<Record<string, unknown>>; frames?: unknown; features: WallFeatures }): Record<string, FramePlacement> {
  const stored = normalizeFrames(input.frames);
  const placed: [string, FramePlacement][] = [];
  const pending: string[] = [];
  for (const id of input.artworkIds) {
    const frame = Object.hasOwn(stored, id) ? stored[id] : undefined;
    if (frame && !checkPlacement(frame, placed, input.features)) placed.push([id, frame]);
    else pending.push(id);
  }
  const slotOf = (id: string): unknown => (Object.hasOwn(input.slots, id) ? input.slots[id] : undefined);
  // 배치가 없는 작품 가운데 번호의 자리가 비어 있는 것부터 건다 (다른 작품을 옮기다가 그 자리를 차지하지 않게)
  const searching: string[] = [];
  for (const id of pending) {
    const legacy = Object.hasOwn(stored, id) ? null : legacyPlacement(slotOf(id));
    if (legacy && !checkPlacement(legacy, placed, input.features)) placed.push([id, legacy]);
    else searching.push(id);
  }
  for (const id of searching) {
    const kept = Object.hasOwn(stored, id) ? stored[id] : undefined;
    // 걸 수 없게 된 배치는 크기와 스타일을 지킨 채 같은 벽의 가까운 자리를 먼저 찾는다
    const moved = kept ? findSpot(kept, placed, input.features) : null;
    const auto = moved ?? autoPlace(placed, slotOf(id), input.features);
    // 어디에도 걸 수 없으면 (벽이 꽉 찬 경우) 겹치더라도 보이게는 한다
    const frame = auto ?? legacyPlacement(slotOf(id)) ?? legacyPlacement(0)!;
    placed.push([id, kept?.frameStyle && !frame.frameStyle ? { ...frame, frameStyle: kept.frameStyle } : frame]);
  }
  const out: Record<string, FramePlacement> = {};
  // 작품 순서대로 담는다
  for (const id of input.artworkIds) out[id] = placed.find(([pid]) => pid === id)![1];
  return out;
}

/** 모든 배치가 서로, 그리고 벽과 어긋나지 않는지 확인한다. 처음 걸리는 작품과 이유를 돌려준다 */
export function validateFrames(frames: Readonly<Record<string, FramePlacement>>, features: WallFeatures): { artworkId: string; issue: PlacementIssue } | null {
  const entries = Object.entries(frames);
  for (const [id, frame] of entries) {
    const issue = checkPlacement(
      frame,
      entries.filter(([other]) => other !== id),
      features,
    );
    if (issue) return { artworkId: id, issue };
  }
  return null;
}

/** 두 작품의 자리(벽·위치)를 서로 바꾼다. 크기와 스타일은 작품을 따라간다. 바꾼 자리에 걸 수 없으면 이유를 돌려준다 */
export function swapPlacements(
  frames: Readonly<Record<string, FramePlacement>>,
  a: string,
  b: string,
  features: WallFeatures,
): { frames: Record<string, FramePlacement>; issue: null } | { frames: null; issue: PlacementIssue; artworkId: string } {
  const fa = frames[a];
  const fb = frames[b];
  if (!fa || !fb || a === b) return { frames: { ...frames }, issue: null };
  const na = clampToWall({ ...fa, wallId: fb.wallId, position: { ...fb.position } });
  const nb = clampToWall({ ...fb, wallId: fa.wallId, position: { ...fa.position } });
  const rest = Object.entries(frames).filter(([id]) => id !== a && id !== b);
  const issueA = checkPlacement(na, [...rest, [b, nb]], features);
  if (issueA) return { frames: null, issue: issueA, artworkId: a };
  const issueB = checkPlacement(nb, [...rest, [a, na]], features);
  if (issueB) return { frames: null, issue: issueB, artworkId: b };
  return { frames: { ...frames, [a]: na, [b]: nb }, issue: null };
}
