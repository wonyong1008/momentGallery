// 전시관 내부: 14 x 20 크기의 직사각형 방. 문은 +Z 벽 가운데에 있다.
// 작품은 미리 정해진 액자 슬롯 10곳 중 artwork.slot 이 가리키는 자리에 걸린다.
import type { Artwork } from '../../data/types';
import { link, type SceneLayout, type Waypoint } from './common';

export const ROOM = { halfW: 7, halfD: 10, height: 5 };
export const FRAME = { maxW: 2.4, maxH: 1.8, centerY: 2.25 };
const VIEW_DISTANCE = 2.4;

export interface FrameSlot {
  x: number;
  z: number;
  /** 액자가 바라보는 방향 (벽의 안쪽 법선) */
  rotY: number;
  nx: number;
  nz: number;
}

const slot = (x: number, z: number, nx: number, nz: number): FrameSlot => ({
  x,
  z,
  nx,
  nz,
  rotY: Math.atan2(nx, nz),
});

/** 슬롯 순서: 안쪽 벽 → 양옆 벽(안쪽부터) → 문 옆 */
export const FRAME_SLOTS: FrameSlot[] = [
  slot(-3.5, -ROOM.halfD, 0, 1),
  slot(3.5, -ROOM.halfD, 0, 1),
  slot(-ROOM.halfW, -6, 1, 0),
  slot(ROOM.halfW, -6, -1, 0),
  slot(-ROOM.halfW, 0, 1, 0),
  slot(ROOM.halfW, 0, -1, 0),
  slot(-ROOM.halfW, 6, 1, 0),
  slot(ROOM.halfW, 6, -1, 0),
  slot(-4.5, ROOM.halfD, 0, -1),
  slot(4.5, ROOM.halfD, 0, -1),
];

/** 액자 슬롯의 이름 (FRAME_SLOTS 와 같은 순서). 자리를 고르는 화면에 쓴다 */
export const SLOT_NAMES = ['안쪽 벽 왼쪽', '안쪽 벽 오른쪽', '왼쪽 벽 안쪽', '오른쪽 벽 안쪽', '왼쪽 벽 가운데', '오른쪽 벽 가운데', '왼쪽 벽 문 쪽', '오른쪽 벽 문 쪽', '문 옆 왼쪽', '문 옆 오른쪽'];

/** 방 가운데에 나란히 놓인 벤치 두 개 */
export const BENCH_SIZE = { hw: 1.4, hd: 0.5 };
export const BENCHES = [
  { x: 0, z: -3.2 },
  { x: 0, z: 2.6 },
];
export const EXIT_DOOR = { x: 0, z: ROOM.halfD - 0.4 };
/** 방 네 모서리의 화분 */
export const PLANTS = [
  { x: -ROOM.halfW + 0.8, z: -ROOM.halfD + 0.8 },
  { x: ROOM.halfW - 0.8, z: -ROOM.halfD + 0.8 },
  { x: -ROOM.halfW + 0.8, z: ROOM.halfD - 0.8 },
  { x: ROOM.halfW - 0.8, z: ROOM.halfD - 0.8 },
];
/** 안쪽 벽 가운데의 아치 창 (테마에 따라 있다) */
export const WINDOW = { x: 0, width: 1.9, sill: 0.55, springY: 2.75 };

/** 슬롯 앞에서 작품을 감상하는 위치 */
export function viewPoint(s: FrameSlot): { x: number; z: number } {
  return { x: s.x + s.nx * VIEW_DISTANCE, z: s.z + s.nz * VIEW_DISTANCE };
}

export function buildGalleryLayout(artworks: readonly Artwork[]): SceneLayout {
  // NPC 이동 그래프: 문 앞 + 작품 앞 지점을 방 중심 기준 각도순으로 이어 고리를 만든다.
  const nodes: Waypoint[] = [{ x: 0, z: 6.5, links: [] }];
  for (const a of artworks) {
    const s = FRAME_SLOTS[a.slot];
    if (!s) continue;
    nodes.push({ ...viewPoint(s), links: [], look: { x: s.x, z: s.z } });
  }
  const order = nodes.map((_, i) => i).sort((a, b) => Math.atan2(nodes[a].x, nodes[a].z) - Math.atan2(nodes[b].x, nodes[b].z));
  for (let i = 0; i < order.length; i++) link(nodes, order[i], order[(i + 1) % order.length]);

  return {
    bounds: { type: 'rect', minX: -ROOM.halfW, maxX: ROOM.halfW, minZ: -ROOM.halfD, maxZ: ROOM.halfD },
    colliders: [
      ...BENCHES.map((b) => ({ type: 'box' as const, x: b.x, z: b.z, hw: BENCH_SIZE.hw, hd: BENCH_SIZE.hd, rot: 0, low: true })),
      ...PLANTS.map((p) => ({ type: 'circle' as const, x: p.x, z: p.z, r: 0.5, low: true })),
    ],
    waypoints: nodes,
    // 문에서 조금 들어온 자리: 뒤쪽 벽과 카메라 사이에 여유가 생긴다.
    defaultSpawn: { x: 0, z: 5.2, yaw: Math.PI },
  };
}
