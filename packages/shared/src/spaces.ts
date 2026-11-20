// 장면의 공간 정의 (D-140): 걸어 다닐 수 있는 범위와, 자료(전시관 목록)와 무관하게 늘 그 자리에 있는 큰 장애물.
// 웹의 배치(apps/web/src/game/layouts/*)와 서버의 실시간 이동 검증(apps/api/src/realtime)이 같은 치수·같은 충돌 함수를 쓴다 —
// 웹은 여기의 값으로 장면을 놓고, 서버는 여기의 공간으로 "방 밖·장애물 속" 위치를 고친다.
// 건물 앞 소품(기둥·화분·입간판)·안내판처럼 작은 것과 NPC 는 서버가 모른다 (각자의 브라우저가 막는다).
import { isBlocked, resolveMovement, type Bounds, type Collider, type Point } from './collision';
import { ROOM_SIZE } from './framing';
import { FURNITURE_SPECS, ROOM_DOOR_POINT, ROOM_FIXTURES, rotationRad, type FurniturePlacement } from './furniture';

/** 전시관 건물의 크기 (광장·거리) */
export const BUILDING = { width: 9, depth: 7, height: 4.6 } as const;

/** 메인 광장: 원형, 둘레의 12 자리(30° 간격)에 거리 입구(짝수)와 대표 전시관(홀수)이 번갈아 선다 */
export const PLAZA = {
  radius: 30,
  fountainRadius: 3.6,
  gateRadius: 26.5,
  buildingFrontRadius: 24,
  slotCount: 12,
  /** 가로등·벤치가 놓이는 고리 */
  propRadius: 12.5,
  /** 돌 화단이 놓이는 고리 */
  planterRadius: 22,
} as const;

/** 전시 거리: z=0(광장 쪽)에서 +Z 로 뻗는다. 건물은 걸어 다니는 범위(halfWidth) 밖에 선다 */
export const STREET_DIMS = {
  halfWidth: 7,
  minZ: -3,
  maxZ: 68,
  lotSpacing: 14,
  firstLotZ: 12,
  buildingFrontX: 7.5,
  benchX: 6.15,
  benchZ: [19, 33, 47],
} as const;

export type SceneKind = 'plaza' | 'street' | 'gallery';

export interface SceneSpace {
  kind: SceneKind;
  bounds: Bounds;
  colliders: Collider[];
  /** 드나드는 길목. 입장 자리를 옮길 때 이 안에는 세우지 않는다 */
  clear: { x: number; z: number; r: number }[];
}

export const plazaSlotAngle = (i: number): number => (i * Math.PI * 2) / PLAZA.slotCount;
export const plazaPolar = (angle: number, r: number): Point => ({ x: Math.sin(angle) * r, z: Math.cos(angle) * r });

/** 광장: 분수, 거리 입구의 기둥, 대표 전시관 건물(자리 여섯 곳), 가로등·벤치, 돌 화단 */
export function plazaSpace(): SceneSpace {
  const colliders: Collider[] = [{ type: 'circle', x: 0, z: 0, r: PLAZA.fountainRadius }];
  for (let k = 0; k < PLAZA.slotCount / 2; k++) {
    const ga = plazaSlotAngle(k * 2);
    const gp = plazaPolar(ga, PLAZA.gateRadius);
    for (const side of [-1, 1]) colliders.push({ type: 'circle', x: gp.x + Math.cos(ga) * side * 3.2, z: gp.z - Math.sin(ga) * side * 3.2, r: 0.55 });
    const ba = plazaSlotAngle(k * 2 + 1);
    colliders.push({ type: 'box', ...plazaPolar(ba, PLAZA.buildingFrontRadius + BUILDING.depth / 2), hw: BUILDING.width / 2, hd: BUILDING.depth / 2, rot: ba + Math.PI });
  }
  for (let i = 0; i < PLAZA.slotCount; i++) {
    const a = plazaSlotAngle(i) + Math.PI / PLAZA.slotCount;
    const p = plazaPolar(a, PLAZA.propRadius);
    if (i % 2 === 0) colliders.push({ type: 'circle', ...p, r: 1.05, low: true });
    else colliders.push({ type: 'box', ...p, hw: 1.1, hd: 0.45, rot: a + Math.PI, low: true });
    colliders.push({ type: 'circle', ...plazaPolar(a, PLAZA.planterRadius), r: 1.7, low: true });
  }
  return { kind: 'plaza', bounds: { type: 'circle', r: PLAZA.radius }, colliders, clear: [] };
}

/** 거리의 쉼터 벤치 자리 */
export const streetBenches = (): { x: number; z: number; rotY: number }[] =>
  STREET_DIMS.benchZ.flatMap((z) => [-1, 1].map((side) => ({ x: side * STREET_DIMS.benchX, z, rotY: side === -1 ? Math.PI / 2 : -Math.PI / 2 })));

/** 전시 거리: 걸어 다니는 띠(건물은 그 밖이다), 광장 쪽 아치의 기둥, 쉼터 벤치 */
export function streetSpace(): SceneSpace {
  return {
    kind: 'street',
    bounds: { type: 'rect', minX: -STREET_DIMS.halfWidth, maxX: STREET_DIMS.halfWidth, minZ: STREET_DIMS.minZ, maxZ: STREET_DIMS.maxZ },
    colliders: [
      { type: 'circle', x: -3.2, z: -2, r: 0.55 },
      { type: 'circle', x: 3.2, z: -2, r: 0.55 },
      ...streetBenches().map((b) => ({ type: 'box' as const, x: b.x, z: b.z, hw: 1.1, hd: 0.45, rot: b.rotY, low: true })),
    ],
    // 광장으로 나가는 아치 앞
    clear: [{ x: 0, z: -1.5, r: 2 }],
  };
}

/**
 * 가구의 충돌체. 둥근 물건은 원, 나머지는 회전된 사각형. 낮은 가구는 이동만 막고 카메라는 그 위로 지나가며,
 * 눈높이까지 올라오는 것(큰 화분·스탠드 조명·조각)은 카메라도 통과하지 않는다.
 */
export function furnitureColliders(items: readonly FurniturePlacement[]): Collider[] {
  return items.map((item) => {
    const spec = FURNITURE_SPECS[item.type];
    if (spec.round) return { type: 'circle' as const, x: item.x, z: item.z, r: (spec.w / 2) * 0.92, low: !spec.tall };
    return { type: 'box' as const, x: item.x, z: item.z, hw: spec.w / 2, hd: spec.d / 2, rot: rotationRad(item.rotation), low: !spec.tall };
  });
}

/** 전시관 내부: 방, 가운데 벤치 둘과 모서리 화분, 그리고 주인이 놓은 가구 */
export function gallerySpace(furniture: readonly FurniturePlacement[] = []): SceneSpace {
  return {
    kind: 'gallery',
    bounds: { type: 'rect', minX: -ROOM_SIZE.halfW, maxX: ROOM_SIZE.halfW, minZ: -ROOM_SIZE.halfD, maxZ: ROOM_SIZE.halfD },
    colliders: [
      ...ROOM_FIXTURES.benches.map((b) => ({ type: 'box' as const, x: b.x, z: b.z, hw: ROOM_FIXTURES.benchSize.hw, hd: ROOM_FIXTURES.benchSize.hd, rot: 0, low: true })),
      ...ROOM_FIXTURES.plants.map((p) => ({ type: 'circle' as const, x: p.x, z: p.z, r: ROOM_FIXTURES.plantRadius, low: true })),
      ...furnitureColliders(furniture),
    ],
    // 나가는 문 앞
    clear: [{ x: ROOM_DOOR_POINT.x, z: ROOM_DOOR_POINT.z, r: 1.7 }],
  };
}

// ── 서버의 위치 검증 ─────────────────────────────────────
/**
 * 서버가 캐릭터를 보는 반지름 (m). 브라우저의 캐릭터(0.36)보다 작게 잡아, 정상적인 브라우저가 벽·가구에 붙어 선 자리를
 * 서버가 고치는 일이 없게 한다 — 고쳐지는 것은 장애물 속으로 깊이 들어간 위치뿐이다.
 */
export const SERVER_BODY_RADIUS = 0.2;

/** 그 자리가 걸어 다닐 수 있는 곳이 아니면 가장 가까운 바깥으로 민다 */
export function settleInSpace(space: SceneSpace, x: number, z: number, radius = SERVER_BODY_RADIUS): { x: number; z: number; moved: boolean } {
  if (!isBlocked(x, z, radius, space.colliders, space.bounds)) return { x, z, moved: false };
  const p = resolveMovement(x, z, radius, space.colliders, space.bounds);
  return { x: p.x, z: p.z, moved: true };
}

// ── 입장 자리 ───────────────────────────────────────────
/** 입장할 때 다른 사람과 떨어져 서는 거리 (m) */
export const SPAWN_GAP = 0.95;
/** 서려던 자리에서 옮겨 볼 거리들 (m): 가까운 고리부터 */
const SPAWN_RINGS = [1.15, 2.0, 2.85, 3.7, 4.6];
const SPAWN_BODY = 0.42;

/**
 * 입장 자리를 고른다 (D-138). 서려던 자리(wanted)에 이미 누가 있으면 그 둘레의 고리에서 가까운 순서로 빈 자리를 찾는다.
 * 빈 자리 = 걸어 다닐 수 있고(벽·분수·가구·벤치 밖), 다른 사람과 SPAWN_GAP 이상 떨어져 있고, 드나드는 길목(clear)이 아닌 곳.
 * 같은 거리의 자리 중에서는 서려던 방향(yaw)의 뒤쪽·옆쪽을 먼저 본다 — 걸어 들어갈 앞길을 비워 둔다.
 * 둘레에서 찾지 못하면 장면 전체에서 가장 가까운 빈 자리를 고르고, 그것도 없으면(빈 곳이 전혀 없음) 서려던 자리에 그대로 선다 —
 * 겹치더라도 벽 속이나 길목에 세우지는 않는다.
 */
export function pickSpawn(space: SceneSpace, wanted: { x: number; z: number; yaw: number }, occupied: readonly Point[]): Point {
  const base = settleInSpace(space, wanted.x, wanted.z, SPAWN_BODY);
  const free = (p: Point) => occupied.every((o) => Math.hypot(o.x - p.x, o.z - p.z) >= SPAWN_GAP);
  // 서려던 자리가 걸어 다닐 수 없는 곳이었고 밀어내도 모서리의 물건에 걸려 있으면 그 둘레에서 찾는다
  const standable = !isBlocked(base.x, base.z, SPAWN_BODY - 0.02, space.colliders, space.bounds);
  if (standable && free(base)) return { x: base.x, z: base.z };
  for (const r of SPAWN_RINGS) {
    // 뒤(π)에서 시작해 좌우로 번갈아 앞쪽으로: π, π±45°, π±90°, π±135°, 0
    for (const off of [Math.PI, Math.PI - 0.785, Math.PI + 0.785, Math.PI / 2, -Math.PI / 2, 0.785, -0.785, 0]) {
      const a = wanted.yaw + off;
      const p = { x: base.x + Math.sin(a) * r, z: base.z + Math.cos(a) * r };
      if (isBlocked(p.x, p.z, SPAWN_BODY, space.colliders, space.bounds)) continue;
      if (space.clear.some((c) => Math.hypot(c.x - p.x, c.z - p.z) < c.r)) continue;
      if (free(p)) return p;
    }
  }
  // 둘레가 모두 찼으면(사람이 많은 Room) 장면 전체에서 가장 가까운 빈 자리를 찾는다
  const box = space.bounds.type === 'circle' ? { minX: -space.bounds.r, maxX: space.bounds.r, minZ: -space.bounds.r, maxZ: space.bounds.r } : space.bounds;
  let best: Point | null = null;
  let bestD = Infinity;
  for (let x = Math.ceil(box.minX); x <= box.maxX; x += 1) {
    for (let z = Math.ceil(box.minZ); z <= box.maxZ; z += 1) {
      const d = Math.hypot(x - base.x, z - base.z);
      if (d >= bestD || d > 40) continue;
      const p = { x, z };
      if (isBlocked(x, z, SPAWN_BODY, space.colliders, space.bounds)) continue;
      if (space.clear.some((c) => Math.hypot(c.x - x, c.z - z) < c.r)) continue;
      if (!free(p)) continue;
      best = p;
      bestD = d;
    }
  }
  return best ?? { x: base.x, z: base.z };
}
