// 주제별 전시 거리: z=0(광장 쪽 입구)에서 +Z 방향으로 뻗은 직선 거리.
// 양옆에 4개씩, 총 8개 부지가 있고 해당 주제의 전시관이 앞에서부터 채워진다 (큐레이터 전시 5곳 + 회원 전시 자리).
import { listGalleriesByCategory } from '../../data/galleries';
import type { CategoryId, Gallery } from '../../data/types';
import { BUILDING, facadeColliders, link, type SceneLayout, type Spawn, type Waypoint } from './common';

export const STREET = { halfWidth: 7, minZ: -3, maxZ: 68, lotCount: 8, lotSpacing: 14, firstLotZ: 12 };
const BUILDING_FRONT_X = 7.5;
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
}

export interface StreetLayout extends SceneLayout {
  lots: StreetLot[];
  /** 광장으로 돌아가는 게이트 위치 */
  exitGate: { x: number; z: number };
  /** 건물 사이의 쉼터: 가로등 아래 벤치 */
  benches: { x: number; z: number; rotY: number }[];
}

/** 벤치가 놓이는 자리 (건물과 건물 사이) */
const BENCH_Z = [19, 33, 47];
const BENCH_X = 6.15;

export function buildStreetLayout(category: CategoryId): StreetLayout {
  const galleries = listGalleriesByCategory(category);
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
      gallery: galleries[i] ?? null,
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
  for (const lot of lots) {
    if (!lot.gallery) continue;
    const zi = zs.indexOf(lot.z);
    if (zi < 0) continue;
    waypoints[(lot.side === -1 ? 0 : zs.length) + zi].look = { x: lot.x, z: lot.z };
  }

  // 쉼터 벤치: 거리 가장자리에서 길 쪽을 보고 놓는다
  const benches = BENCH_Z.flatMap((z) => [-1, 1].map((side) => ({ x: side * BENCH_X, z, rotY: side === -1 ? Math.PI / 2 : -Math.PI / 2 })));

  return {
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
      ...lots.filter((l) => l.gallery).flatMap((l) => facadeColliders(l, l.gallery!.exterior)),
      ...benches.map((b) => ({ type: 'box' as const, x: b.x, z: b.z, hw: 1.1, hd: 0.45, rot: b.rotY, low: true })),
    ],
    waypoints,
    defaultSpawn: { x: 0, z: 3, yaw: 0 },
    lots,
    exitGate: { x: 0, z: -2 },
    benches,
  };
}

/** 전시관이 놓인 부지를 찾는다 (전시관에서 거리로 나올 때 사용) */
export function findLotOfGallery(gallery: Gallery): StreetLot | undefined {
  return buildStreetLayout(gallery.category).lots.find((l) => l.gallery?.id === gallery.id);
}
