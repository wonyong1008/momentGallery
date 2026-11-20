// 전시관 가구·소품의 공통 카탈로그와 배치 규칙 (순수 함수).
// 웹(꾸미기 화면·3D 장면·충돌)과 API(저장할 때 검증)가 같은 계산을 쓴다. three.js·DOM·DB 에 기대지 않는다.
//
// - 카탈로그(FURNITURE_SPECS): 종류마다 이름·분류·점유 영역·높이·색 변형·앉는 자리. 모양은 apps/web 의 three/furnitureModels.ts 가 만든다.
// - 배치(FurniturePlacement): 전시관마다 인스턴스 ID·종류·위치·회전·색만 gallery_layouts.layout_data.furniture 에 저장한다.
// 좌표는 framing.ts 와 같다: 방 가운데가 원점, 문은 +Z 벽 가운데. 가구의 정면은 로컬 +Z (앉는 방향).
import { artZone, legacyPlacement, resolveFrames, ROOM_SIZE, type FramePlacement, type OtherFrames, type WallFeatures } from './framing';
import { distanceToRect, rectInside, rectsOverlap, type FloorRect } from './geometry2d';

// ── 카탈로그 ─────────────────────────────────────────────
export const FURNITURE_TYPES = ['sofa', 'armchair', 'longBench', 'roundTable', 'plantLarge', 'plantSmall', 'floorLamp', 'sculpture'] as const;
export type FurnitureType = (typeof FURNITURE_TYPES)[number];

/** 꾸미기 화면의 묶음: 가구(앉는 것·탁자), 조명, 장식(식물·조각) */
export const FURNITURE_GROUPS = ['furniture', 'light', 'decor'] as const;
export type FurnitureGroup = (typeof FURNITURE_GROUPS)[number];

export interface FurnitureSeat {
  /** 앉는 자리의 로컬 위치 (m). 앉으면 로컬 +Z 를 본다 */
  x: number;
  z: number;
}

export interface FurnitureSpec {
  name: string;
  group: FurnitureGroup;
  /** 바닥에서 차지하는 사각형의 폭(로컬 X)·깊이(로컬 Z)와 높이 (m). 둥근 물건도 감싸는 사각형으로 잡는다 */
  w: number;
  d: number;
  h: number;
  /** 둥근 물건 (캐릭터 충돌을 원으로 한다) */
  round?: boolean;
  /** 눈높이 가까이 올라오는 물건 (카메라가 통과하지 않는다) */
  tall?: boolean;
  /** 고를 수 있는 색 (첫 번째가 기본). 천·갓·화분·조각 등 종류마다 바뀌는 부분의 색이다. 저장된 값이 남으므로 빼지 말고 더하기만 한다 */
  variants: readonly string[];
  /** NPC 가 앉을 수 있는 자리와 앉는 면의 높이 */
  seats?: readonly FurnitureSeat[];
  seatY?: number;
}

const FABRIC = ['#f2b8a2', '#a9c8e8', '#b9d8a8', '#f4d58d', '#d9c2ec', '#ef9fb0', '#6f93bd'] as const;
const WOOD = ['#c8955c', '#e3c79a', '#8a5a3c', '#5e4334'] as const;
const POT = ['#f1e8d8', '#c9785a', '#8d9aa5', '#3a3a40'] as const;

export const FURNITURE_SPECS: Record<FurnitureType, FurnitureSpec> = {
  sofa: {
    name: '2인용 소파',
    group: 'furniture',
    w: 1.7,
    d: 0.86,
    h: 0.82,
    variants: FABRIC,
    seats: [
      { x: -0.4, z: 0.06 },
      { x: 0.4, z: 0.06 },
    ],
    seatY: 0.44,
  },
  armchair: {
    name: '안락의자',
    group: 'furniture',
    w: 0.92,
    d: 0.86,
    h: 0.86,
    variants: ['#a9c8e8', ...FABRIC.filter((c) => c !== '#a9c8e8')],
    seats: [{ x: 0, z: 0.06 }],
    seatY: 0.44,
  },
  longBench: {
    name: '긴 벤치',
    group: 'furniture',
    w: 1.8,
    d: 0.5,
    h: 0.46,
    variants: WOOD,
    seats: [
      { x: -0.45, z: 0 },
      { x: 0.45, z: 0 },
    ],
    seatY: 0.46,
  },
  roundTable: {
    name: '원형 테이블',
    group: 'furniture',
    w: 0.8,
    d: 0.8,
    h: 0.72,
    round: true,
    variants: [...WOOD, '#f4efe6'],
  },
  plantLarge: {
    name: '큰 화분',
    group: 'decor',
    w: 0.8,
    d: 0.8,
    h: 1.7,
    round: true,
    tall: true,
    variants: POT,
  },
  plantSmall: {
    name: '작은 화분',
    group: 'decor',
    w: 0.5,
    d: 0.5,
    h: 0.78,
    round: true,
    variants: ['#c9785a', ...POT.filter((c) => c !== '#c9785a')],
  },
  floorLamp: {
    name: '스탠드 조명',
    group: 'light',
    w: 0.5,
    d: 0.5,
    h: 1.65,
    round: true,
    tall: true,
    variants: ['#fff1d6', '#f6c9a8', '#d6ead8', '#f3dba0'],
  },
  sculpture: {
    name: '조각 진열대',
    group: 'decor',
    w: 0.62,
    d: 0.62,
    h: 1.6,
    tall: true,
    variants: ['#f4efe6', '#d8b25a', '#e8a08c', '#8fb8d8'],
  },
};

/** 전시관마다 둘 수 있는 가구 수. 성능 측정(docs/PROGRESS.md 세션 11)과 방 크기에 맞춰 정했다 */
export const FURNITURE_MAX_ITEMS = 15;
/** 위치를 맞추는 단위 (m)와 회전 단위 (도) */
export const FURNITURE_STEP = 0.05;
export const FURNITURE_ROTATION_STEP = 15;
/** 벽에서 띄우는 거리 (벽 기둥·걸레받이·허리 패널이 벽에서 0.2m 까지 나와 있다) */
export const FURNITURE_WALL_INSET = 0.22;
/** 가구끼리, 가구와 기본 벤치·화분 사이의 최소 간격 (m) */
export const FURNITURE_GAP = 0.05;
/** 캐릭터가 지나갈 수 있어야 하는 통로의 반폭 (캐릭터 반지름 0.36 + 여유). 통로 폭 = 2배 */
export const PASSAGE_CLEARANCE = 0.4;

/** 가구 하나의 배치. gallery_layouts.layout_data.furniture.items 에 저장된다 */
export interface FurniturePlacement {
  /** 인스턴스 ID (`f_` + 영문·숫자). 같은 전시관 안에서 겹치지 않는다 */
  id: string;
  type: FurnitureType;
  /** 가운데의 바닥 위치 (m, 5cm 단위) */
  x: number;
  z: number;
  /** 회전 (도, 15° 단위, 0~345). 0 이면 정면(앉는 쪽)이 +Z(문 쪽)를 본다 */
  rotation: number;
  /** 색 변형. 없으면 그 종류의 기본 색 */
  variant?: string;
}

/** layout_data 의 가구 항목. version 은 가구 데이터 형식의 버전이다 (액자 형식의 layout.version 과 따로 간다) */
export interface GalleryFurniture {
  version: 1;
  items: FurniturePlacement[];
}
export const FURNITURE_DATA_VERSION = 1 as const;

export const FURNITURE_ID_PATTERN = /^f_[A-Za-z0-9]{4,24}$/;

const inList = <T extends string>(list: readonly T[], value: unknown): value is T => typeof value === 'string' && (list as readonly string[]).includes(value);
const snapPos = (v: number) => Math.round(Math.round(v / FURNITURE_STEP) * FURNITURE_STEP * 100) / 100;
/** 회전을 0~345 의 15° 단위로 맞춘다 */
export const normalizeRotation = (deg: number): number => {
  const r = Math.round(deg / FURNITURE_ROTATION_STEP) * FURNITURE_ROTATION_STEP;
  return ((r % 360) + 360) % 360;
};
export const rotationRad = (deg: number): number => (deg * Math.PI) / 180;

/** 받은 값이 가구 배치 하나로 읽히면 정리해서 돌려준다 (위치는 5cm, 회전은 15° 단위로, 모르는 색·필드는 버린다). 아니면 null */
export function normalizeFurnitureItem(value: unknown): FurniturePlacement | null {
  if (typeof value !== 'object' || value === null) return null;
  const v = value as Record<string, unknown>;
  if (typeof v.id !== 'string' || !FURNITURE_ID_PATTERN.test(v.id) || !inList(FURNITURE_TYPES, v.type)) return null;
  for (const k of ['x', 'z', 'rotation'] as const) if (typeof v[k] !== 'number' || !Number.isFinite(v[k])) return null;
  const x = v.x as number;
  const z = v.z as number;
  if (Math.abs(x) > ROOM_SIZE.halfW || Math.abs(z) > ROOM_SIZE.halfD) return null;
  const out: FurniturePlacement = {
    id: v.id,
    type: v.type,
    x: snapPos(x),
    z: snapPos(z),
    rotation: normalizeRotation(v.rotation as number),
  };
  if (inList(FURNITURE_SPECS[v.type].variants, v.variant) && v.variant !== FURNITURE_SPECS[v.type].variants[0]) out.variant = v.variant;
  return out;
}

/** 저장된 가구 항목에서 읽을 수 있는 배치만 골라 낸다 (ID 가 겹치면 앞의 것, 최대 개수까지). 가구가 없는 이전 전시관은 빈 목록 */
export function normalizeFurniture(value: unknown): FurniturePlacement[] {
  const raw = typeof value === 'object' && value !== null ? (value as { items?: unknown }).items : undefined;
  if (!Array.isArray(raw)) return [];
  const out: FurniturePlacement[] = [];
  const seen = new Set<string>();
  for (const entry of raw) {
    const item = normalizeFurnitureItem(entry);
    if (!item || seen.has(item.id)) continue;
    seen.add(item.id);
    out.push(item);
    if (out.length >= FURNITURE_MAX_ITEMS) break;
  }
  return out;
}

/** 그 가구의 색 (변형이 없으면 기본 색) */
export const furnitureColor = (item: Pick<FurniturePlacement, 'type' | 'variant'>): string => item.variant ?? FURNITURE_SPECS[item.type].variants[0]!;

/** 가구가 바닥에서 차지하는 사각형 */
export function furnitureRect(item: Pick<FurniturePlacement, 'type' | 'x' | 'z' | 'rotation'>): FloorRect {
  const spec = FURNITURE_SPECS[item.type];
  return {
    x: item.x,
    z: item.z,
    hw: spec.w / 2,
    hd: spec.d / 2,
    rot: rotationRad(item.rotation),
  };
}

/** 액자 규칙(framing.ts)에 가구를 알려 준다: 가구가 놓인 감상 공간 앞에는 액자를 걸 수 없게 된다 */
export function featuresWithFurniture(features: WallFeatures, items: readonly FurniturePlacement[]): WallFeatures {
  return {
    window: features.window,
    ...(items.length ? { floorItems: items.map(furnitureRect) } : {}),
  };
}

// ── 방에 원래 있는 것 ─────────────────────────────────────
/** 방 가운데에 나란히 놓인 기본 원목 벤치 두 개와 네 모서리의 화분. 웹의 장면·충돌체도 이 값을 쓴다 */
export const ROOM_FIXTURES = {
  benchSize: { hw: 1.4, hd: 0.5 },
  benches: [
    { x: 0, z: -3.2 },
    { x: 0, z: 2.6 },
  ],
  plantRadius: 0.5,
  plants: [
    { x: -ROOM_SIZE.halfW + 0.8, z: -ROOM_SIZE.halfD + 0.8 },
    { x: ROOM_SIZE.halfW - 0.8, z: -ROOM_SIZE.halfD + 0.8 },
    { x: -ROOM_SIZE.halfW + 0.8, z: ROOM_SIZE.halfD - 0.8 },
    { x: ROOM_SIZE.halfW - 0.8, z: ROOM_SIZE.halfD - 0.8 },
  ],
} as const;

/** 입장한 캐릭터가 서는 자리와 문 */
export const ROOM_SPAWN = { x: 0, z: 5.2 } as const;
export const ROOM_DOOR_POINT = { x: 0, z: 8.4 } as const;
/** 문에서 입장 자리까지의 통로. 가구를 둘 수 없다 */
export const DOOR_ZONE: FloorRect = {
  x: 0,
  z: (4.3 + ROOM_SIZE.halfD) / 2,
  hw: 1.6,
  hd: (ROOM_SIZE.halfD - 4.3) / 2,
  rot: 0,
};

/** 기본 벤치·화분의 점유 영역 */
export const FIXTURE_RECTS: readonly FloorRect[] = [
  ...ROOM_FIXTURES.benches.map((b) => ({
    x: b.x,
    z: b.z,
    hw: ROOM_FIXTURES.benchSize.hw,
    hd: ROOM_FIXTURES.benchSize.hd,
    rot: 0,
  })),
  ...ROOM_FIXTURES.plants.map((p) => ({
    x: p.x,
    z: p.z,
    hw: ROOM_FIXTURES.plantRadius,
    hd: ROOM_FIXTURES.plantRadius,
    rot: 0,
  })),
];

// ── 배치 규칙 ─────────────────────────────────────────────
export type FurnitureIssueCode = 'limit' | 'wall' | 'fixture' | 'door' | 'artwork' | 'overlap' | 'path';
/** 그 자리에 둘 수 없는 이유. artwork 면 가리는 작품, overlap 이면 겹치는 가구의 ID 가 함께 온다 */
export interface FurnitureIssue {
  code: FurnitureIssueCode;
  artworkId?: string;
  furnitureId?: string;
}

/** 사용자에게 보여 주는 이유 */
export function furnitureIssueText(
  issue: FurnitureIssue,
  names: {
    artwork?: (id: string) => string | undefined;
    furniture?: (id: string) => string | undefined;
  } = {},
): string {
  switch (issue.code) {
    case 'limit':
      return `가구는 전시관마다 ${FURNITURE_MAX_ITEMS}개까지 둘 수 있습니다.`;
    case 'wall':
      return '벽에 너무 붙었거나 방 밖으로 나갑니다. 조금 안쪽으로 옮겨 주세요.';
    case 'fixture':
      return '방 가운데의 기본 벤치나 모서리 화분과 겹칩니다.';
    case 'door':
      return '출입구와 들어오는 길을 막는 자리입니다.';
    case 'artwork': {
      const title = issue.artworkId ? names.artwork?.(issue.artworkId) : undefined;
      return `${title ? `「${title}」` : '작품'} 앞의 감상 공간입니다. 작품과 명패를 가리지 않게 옆으로 옮겨 주세요.`;
    }
    case 'overlap': {
      const name = issue.furnitureId ? names.furniture?.(issue.furnitureId) : undefined;
      return `${name ? `${name}와(과)` : '다른 가구와'} 겹치거나 너무 가깝습니다.`;
    }
    case 'path':
      return `이 자리에 두면 캐릭터가 지나갈 길이 막힙니다. 문에서 모든 작품 앞까지 ${PASSAGE_CLEARANCE * 2}m 폭의 길이 남아야 합니다.`;
  }
}

/** 배치를 검사할 때의 방 상태: 지금의 액자 배치(작품 ID, 배치) */
export interface FurnitureContext {
  frames: OtherFrames;
}

const ROOM_LIMIT = {
  minX: -ROOM_SIZE.halfW + FURNITURE_WALL_INSET,
  maxX: ROOM_SIZE.halfW - FURNITURE_WALL_INSET,
  minZ: -ROOM_SIZE.halfD + FURNITURE_WALL_INSET,
  maxZ: ROOM_SIZE.halfD - FURNITURE_WALL_INSET,
};

/** 다른 가구와 무관하게 그 자리 자체에 둘 수 있는지 (벽·기본 가구·출입구·작품 앞) */
function checkSpot(item: FurniturePlacement, ctx: FurnitureContext): FurnitureIssue | null {
  const rect = furnitureRect(item);
  if (!rectInside(rect, ROOM_LIMIT.minX, ROOM_LIMIT.maxX, ROOM_LIMIT.minZ, ROOM_LIMIT.maxZ)) return { code: 'wall' };
  if (FIXTURE_RECTS.some((f) => rectsOverlap(rect, f, FURNITURE_GAP))) return { code: 'fixture' };
  if (rectsOverlap(rect, DOOR_ZONE)) return { code: 'door' };
  for (const [artworkId, frame] of ctx.frames) if (rectsOverlap(rect, artZone(frame))) return { code: 'artwork', artworkId };
  return null;
}

// 통로 검사: 방을 0.2m 격자로 나눠, 캐릭터가 문에서 걸어서 닿을 수 있는 곳을 채워 나간다.
const CELL = 0.2;
const COLS = Math.round((ROOM_SIZE.halfW * 2) / CELL);
const ROWS = Math.round((ROOM_SIZE.halfD * 2) / CELL);
const cellX = (c: number) => -ROOM_SIZE.halfW + (c + 0.5) * CELL;
const cellZ = (r: number) => -ROOM_SIZE.halfD + (r + 0.5) * CELL;
/** 닿아야 하는 곳에서 이 거리 안의 칸에 닿으면 닿은 것으로 본다 */
const TARGET_REACH = 0.6;

const NEIGHBORS: readonly (readonly [number, number])[] = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
];

/** 문(입장 자리)에서 걸어서 닿는 칸들 */
function reachableCells(obstacles: readonly FloorRect[]): Uint8Array {
  const open = new Uint8Array(COLS * ROWS);
  for (let r = 0; r < ROWS; r++) {
    const z = cellZ(r);
    if (Math.abs(z) > ROOM_SIZE.halfD - PASSAGE_CLEARANCE) continue;
    for (let c = 0; c < COLS; c++) {
      const x = cellX(c);
      if (Math.abs(x) > ROOM_SIZE.halfW - PASSAGE_CLEARANCE) continue;
      if (obstacles.every((o) => distanceToRect(o, x, z) >= PASSAGE_CLEARANCE)) open[r * COLS + c] = 1;
    }
  }
  const reached = new Uint8Array(COLS * ROWS);
  const start = Math.floor((ROOM_SPAWN.z + ROOM_SIZE.halfD) / CELL) * COLS + Math.floor((ROOM_SPAWN.x + ROOM_SIZE.halfW) / CELL);
  if (!open[start]) return reached;
  const queue = [start];
  reached[start] = 1;
  while (queue.length) {
    const i = queue.pop()!;
    const c = i % COLS;
    const r = (i - c) / COLS;
    for (const [dc, dr] of NEIGHBORS) {
      const nc = c + dc;
      const nr = r + dr;
      if (nc < 0 || nr < 0 || nc >= COLS || nr >= ROWS) continue;
      const j = nr * COLS + nc;
      if (open[j] && !reached[j]) {
        reached[j] = 1;
        queue.push(j);
      }
    }
  }
  return reached;
}

function reaches(reached: Uint8Array, p: { x: number; z: number }): boolean {
  const c0 = Math.max(0, Math.floor((p.x - TARGET_REACH + ROOM_SIZE.halfW) / CELL));
  const c1 = Math.min(COLS - 1, Math.floor((p.x + TARGET_REACH + ROOM_SIZE.halfW) / CELL));
  const r0 = Math.max(0, Math.floor((p.z - TARGET_REACH + ROOM_SIZE.halfD) / CELL));
  const r1 = Math.min(ROWS - 1, Math.floor((p.z + TARGET_REACH + ROOM_SIZE.halfD) / CELL));
  for (let r = r0; r <= r1; r++) {
    for (let c = c0; c <= c1; c++) if (reached[r * COLS + c] && Math.hypot(cellX(c) - p.x, cellZ(r) - p.z) <= TARGET_REACH) return true;
  }
  return false;
}

/** 캐릭터가 닿아야 하는 곳: 문 앞과 작품마다 감상 자리 */
function walkTargets(ctx: FurnitureContext): { x: number; z: number }[] {
  return [
    ROOM_DOOR_POINT,
    ...ctx.frames.map(([, frame]) => {
      const zone = artZone(frame);
      // 감상 공간의 벽에서 먼 쪽 끝 근처가 플레이어의 감상 자리다
      const nx = frame.wallId === 'left' ? 1 : frame.wallId === 'right' ? -1 : 0;
      const nz = frame.wallId === 'back' ? 1 : frame.wallId === 'front' ? -1 : 0;
      const depth = (nx !== 0 ? zone.hw : zone.hd) * 2;
      return {
        x: zone.x + (nx * depth) / 2 - nx * 0.4,
        z: zone.z + (nz * depth) / 2 - nz * 0.4,
      };
    }),
  ];
}

/** 가구들을 모두 두었을 때 캐릭터가 문에서 닿아야 하는 곳에 모두 닿는지. 가구가 없어도 닿지 않는 곳은 보지 않는다 */
export function furniturePassable(items: readonly FurniturePlacement[], ctx: FurnitureContext): boolean {
  if (items.length === 0) return true;
  const targets = walkTargets(ctx);
  const base = reachableCells(FIXTURE_RECTS);
  const now = reachableCells([...FIXTURE_RECTS, ...items.map(furnitureRect)]);
  return targets.every((t) => !reaches(base, t) || reaches(now, t));
}

/**
 * 이 가구를 그 자리에 둘 수 있는지. others 는 이 가구를 뺀 나머지 가구들.
 * 걸 수 있으면 null, 아니면 첫 번째 이유 (자리 → 다른 가구와 겹침 → 통로 순으로 본다)
 */
export function checkFurniture(item: FurniturePlacement, others: readonly FurniturePlacement[], ctx: FurnitureContext): FurnitureIssue | null {
  const spot = checkSpot(item, ctx);
  if (spot) return spot;
  const rect = furnitureRect(item);
  for (const other of others) if (other.id !== item.id && rectsOverlap(rect, furnitureRect(other), FURNITURE_GAP)) return { code: 'overlap', furnitureId: other.id };
  if (!furniturePassable([...others.filter((o) => o.id !== item.id), item], ctx)) return { code: 'path' };
  return null;
}

/** 모든 가구가 규칙에 맞는지 (개수·ID·자리·겹침·통로). 처음 걸리는 가구와 이유를 돌려준다 */
export function validateFurniture(items: readonly FurniturePlacement[], ctx: FurnitureContext): { furnitureId: string; issue: FurnitureIssue } | null {
  if (items.length > FURNITURE_MAX_ITEMS)
    return {
      furnitureId: items[FURNITURE_MAX_ITEMS]!.id,
      issue: { code: 'limit' },
    };
  for (let i = 0; i < items.length; i++) {
    const item = items[i]!;
    const spot = checkSpot(item, ctx);
    if (spot) return { furnitureId: item.id, issue: spot };
    const rect = furnitureRect(item);
    for (let j = 0; j < i; j++)
      if (rectsOverlap(rect, furnitureRect(items[j]!), FURNITURE_GAP))
        return {
          furnitureId: item.id,
          issue: { code: 'overlap', furnitureId: items[j]!.id },
        };
  }
  if (!furniturePassable(items, ctx))
    return {
      furnitureId: items[items.length - 1]!.id,
      issue: { code: 'path' },
    };
  return null;
}

/**
 * 원하는 자리에서 가장 가까운, 둘 수 있는 자리를 찾는다 (새 가구를 처음 놓을 때). 0.25m 간격으로 넓혀 가며 본다. 없으면 null
 */
export function findFurnitureSpot(item: FurniturePlacement, others: readonly FurniturePlacement[], ctx: FurnitureContext, maxDistance = 9): FurniturePlacement | null {
  const step = 0.25;
  const candidates: { x: number; z: number; d: number }[] = [];
  for (let dx = -maxDistance; dx <= maxDistance + 1e-6; dx += step) {
    for (let dz = -maxDistance; dz <= maxDistance + 1e-6; dz += step) {
      const d = Math.hypot(dx, dz);
      if (d <= maxDistance) candidates.push({ x: item.x + dx, z: item.z + dz, d });
    }
  }
  candidates.sort((a, b) => a.d - b.d);
  for (const c of candidates) {
    if (Math.abs(c.x) > ROOM_SIZE.halfW || Math.abs(c.z) > ROOM_SIZE.halfD) continue;
    const at = { ...item, x: snapPos(c.x), z: snapPos(c.z) };
    // 자리부터 보고(가벼움), 통과하면 겹침·통로까지 본다
    if (checkSpot(at, ctx)) continue;
    if (!checkFurniture(at, others, ctx)) return at;
  }
  return null;
}

/**
 * 가구 검사에 쓸 액자 배치. 액자를 따로 배치한 전시관(frames)은 그대로, 이전 형식은 슬롯 번호의 자리 10곳이다.
 * 웹과 API 가 같은 방식으로 감상 공간을 계산하게 한다.
 */
export function framesForFurniture(input: { artworkIds: readonly string[]; slots: Readonly<Record<string, unknown>>; frames?: unknown; features: WallFeatures }): OtherFrames {
  if (input.frames) return Object.entries(resolveFrames({ ...input, features: { window: input.features.window } }));
  return input.artworkIds.flatMap((id) => {
    const p = legacyPlacement(Object.hasOwn(input.slots, id) ? input.slots[id] : undefined);
    return p ? [[id, p] as [string, FramePlacement]] : [];
  });
}
