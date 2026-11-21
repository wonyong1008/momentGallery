// 주제별 전시 거리: z=0(광장 쪽 입구)에서 +Z 방향으로 뻗은 직선 거리.
// 양옆에 4개씩, 총 8개 부지가 있고 서버가 (주제, 기간)마다 정한 배정대로 전시관이 선다 (D-100, data/streets.ts).
import { STREET_DIMS, STREET_LOT_COUNT, streetBenches, type DiscoveryReason } from '@gallery-town/shared';
import { streetLots, streetPlan } from '../../data/streets';
import type { CategoryId, Gallery } from '../../data/types';
import { benchSeats, BUILDING, facadeSpots, sharedFacadeColliders, link, type NpcSpot, type SceneLayout, type Spawn, type Waypoint } from './common';

// 거리의 치수는 packages/shared 의 공간 정의에 있다 — 서버가 실시간 이동을 검증할 때 같은 값을 쓴다 (D-140)
export const STREET = { halfWidth: STREET_DIMS.halfWidth, minZ: STREET_DIMS.minZ, maxZ: STREET_DIMS.maxZ, lotCount: STREET_LOT_COUNT, lotSpacing: STREET_DIMS.lotSpacing, firstLotZ: STREET_DIMS.firstLotZ };
const BUILDING_FRONT_X = STREET_DIMS.buildingFrontX;
const LANE_X = 3.6;

export interface StreetLot {
  index: number;
  /** -1 = 왼쪽(-X), 1 = 오른쪽(+X) */
  side: -1 | 1;
  x: number;
  z: number;
  rotY: number;
  door: { x: number; z: number };
  spawn: Spawn;
  gallery: Gallery | null;
  /** 이 부지에 선 이유 (추천·새로 공개·새롭게 발견·큐레이터) */
  reason: DiscoveryReason | null;
}

export interface StreetLayout extends SceneLayout {
  /** 실시간 Room 키 (`<주제>:<기간>`, 구성과 무관). 받는 중·예시 구성이면 null */
  room: string | null;
  /** 서버가 준 방문 구성의 ID (받는 중·예시면 null) */
  visitId: string | null;
  lots: StreetLot[];
  /** 광장으로 돌아가는 게이트 위치 */
  exitGate: { x: number; z: number };
  /** 건물 사이의 쉼터: 가로등 아래 벤치 */
  benches: { x: number; z: number; rotY: number }[];
}


export function buildStreetLayout(category: CategoryId): StreetLayout {
  const assigned = streetLots(category);
  const lots: StreetLot[] = [];
  for (let i = 0; i < STREET.lotCount; i++) {
    const side = i % 2 === 0 ? -1 : 1;
    const z = STREET.firstLotZ + Math.floor(i / 2) * STREET.lotSpacing;
    const doorX = side * BUILDING_FRONT_X;
    lots.push({
      index: i,
      side,
      x: side * (BUILDING_FRONT_X + BUILDING.depth / 2),
      z,
      // 건물 정면(+Z 로컬)이 거리 쪽을 보도록
      rotY: side === -1 ? Math.PI / 2 : -Math.PI / 2,
      door: { x: doorX, z },
      spawn: { x: side * (BUILDING_FRONT_X - 2.2), z, yaw: side === -1 ? Math.PI / 2 : -Math.PI / 2 },
      gallery: assigned[i]?.gallery ?? null,
      reason: assigned[i]?.reason ?? null,
    });
  }

  // NPC 이동 그래프: 양쪽 보도에 z 방향으로 늘어선 지점들
  const zs = [5, 12, 19, 26, 33, 40, 47, 54, 61];
  const waypoints: Waypoint[] = [];
  for (const side of [-1, 1]) {
    for (const z of zs) waypoints.push({ x: side * LANE_X, z, links: [] });
  }
  for (let i = 0; i < zs.length; i++) {
    if (i + 1 < zs.length) {
      link(waypoints, i, i + 1);
      link(waypoints, zs.length + i, zs.length + i + 1);
    }
    link(waypoints, i, zs.length + i);
  }
  // 쉼터 벤치: 거리 가장자리에서 길 쪽을 보고 놓는다
  const benches = streetBenches();

  // NPC 가 찾아가는 자리: 벤치, 전시관 문과 건물을 바라보는 자리, 광장으로 나가는 문
  const spots: NpcSpot[] = [];
  benches.forEach((b, i) => spots.push(...benchSeats(b, `bench:${i}`)));
  for (const lot of lots) {
    if (!lot.gallery) continue;
    spots.push(
      ...facadeSpots(lot, `gallery:${lot.gallery.id}`, 1.75, [
        { x: -2.7, z: 2.7 },
        { x: 3.8, z: 3.1 },
      ]),
    );
  }
  // 아치의 오른쪽으로 드나든다 (가운데는 플레이어가 들어서는 자리)
  spots.push({ kind: 'gate', x: 1.4, z: 1.8, inner: { x: 1.4, z: -2.7 }, group: 'gate:plaza' });

  return {
    kind: 'street',
    spots,
    // 거리에 들어서는 자리 앞에는 멈춰 서지 않는다
    keepClear: [{ x: 0, z: 3, r: 2.2 }],
    bounds: {
      type: 'rect',
      minX: -STREET.halfWidth,
      maxX: STREET.halfWidth,
      minZ: STREET.minZ,
      maxZ: STREET.maxZ,
    },
    colliders: [
      { type: 'circle', x: -3.2, z: -2, r: 0.55 },
      { type: 'circle', x: 3.2, z: -2, r: 0.55 },
      // 건물은 이동 경계 밖에 있지만 카메라가 건물 속으로 들어가지 않도록 등록해 둔다.
      ...lots
        .filter((l) => l.gallery)
        .map((l) => ({ type: 'box' as const, x: l.x, z: l.z, hw: BUILDING.width / 2, hd: BUILDING.depth / 2, rot: l.rotY })),
      // 건물 앞의 기둥·화분·입간판: 길 안쪽까지 나와 있으므로 지나가지 못하게 한다.
      // 사람마다 다른 전시관(양식)이 서므로 세 양식의 소품 자리를 모두 막는다 (D-170)
      ...lots.filter((l) => l.gallery).flatMap((l) => sharedFacadeColliders(l)),
      ...benches.map((b) => ({ type: 'box' as const, x: b.x, z: b.z, hw: 1.1, hd: 0.45, rot: b.rotY, low: true })),
    ],
    waypoints,
    defaultSpawn: { x: 0, z: 3, yaw: 0 },
    lots,
    room: streetPlan(category)?.room ?? null,
    visitId: streetPlan(category)?.visitId ?? null,
    exitGate: { x: 0, z: -2 },
    benches,
  };
}

/** 전시관이 놓인 부지를 찾는다 (전시관에서 거리로 나올 때 사용). 지금 배정에 없으면 undefined (거리 입구로 나온다) */
export function findLotOfGallery(gallery: Gallery): StreetLot | undefined {
  return buildStreetLayout(gallery.category).lots.find((l) => l.gallery?.id === gallery.id);
}
