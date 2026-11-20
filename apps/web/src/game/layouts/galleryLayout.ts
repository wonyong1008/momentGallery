// 전시관 내부: 14 x 20 크기의 직사각형 방. 문은 +Z 벽 가운데에 있다.
// 작품은 벽의 액자 배치(FramePlacement: 벽·위치·크기)에 걸린다. 배치 규칙(겹침·문·창)은 packages/shared 의 framing.ts 가 정하고,
// 이전 형식의 전시관은 미리 정해진 액자 슬롯 10곳 중 artwork.slot 이 가리키는 자리에 걸린다.
import { FRAME_SIZE_SPECS, LEGACY_SLOT_COUNT, legacyPlacement, ROOM_SIZE, wallSpot, type FramePlacement, type FrameSize, type WallId } from '@gallery-town/shared';
import type { Artwork } from '../../data/types';
import { link, type SceneLayout, type Waypoint } from './common';

export const ROOM = { halfW: ROOM_SIZE.halfW, halfD: ROOM_SIZE.halfD, height: ROOM_SIZE.height };
/** 보통 크기 액자의 그림 상자와 기본 높이 */
export const FRAME = { maxW: FRAME_SIZE_SPECS.medium.maxW, maxH: FRAME_SIZE_SPECS.medium.maxH, centerY: FRAME_SIZE_SPECS.medium.centerY };
/** 작품을 감상하는 자리가 벽에서 떨어진 거리. 큰 작품은 더 물러나서 본다 */
const VIEW_DISTANCE: Record<FrameSize, number> = { small: 1.9, medium: 2.4, large: 3, hero: 3.8 };
/** 감상 자리에서 이 거리 안에 있으면 "크게 보기" 안내가 뜬다. 큰 작품은 벽 가까이나 액자 끝 앞에 서 있어도 뜨도록 넓게 잡는다 */
export const VIEW_RADIUS: Record<FrameSize, number> = { small: 2.5, medium: 2.5, large: 3, hero: 3.6 };

export interface FrameSlot {
  x: number;
  z: number;
  /** 액자가 바라보는 방향 (벽의 안쪽 법선) */
  rotY: number;
  nx: number;
  nz: number;
}

/** 배치가 가리키는 벽 위의 자리 (월드 좌표) */
export const frameSpot = (p: FramePlacement): FrameSlot => wallSpot(p.wallId, p.position.x);

/** 이전 형식의 액자 자리 10곳. 슬롯 순서: 안쪽 벽 → 양옆 벽(안쪽부터) → 문 옆 */
export const FRAME_SLOTS: FrameSlot[] = Array.from({ length: LEGACY_SLOT_COUNT }, (_, i) => frameSpot(legacyPlacement(i)!));

export const WALL_NAMES: Record<WallId, string> = { back: '안쪽 벽', left: '왼쪽 벽', right: '오른쪽 벽', front: '문 쪽 벽' };
/** 벽을 따라 옮길 때의 방향 이름: [위치 값이 줄어드는 쪽, 늘어나는 쪽] */
export const WALL_DIRECTIONS: Record<WallId, [string, string]> = {
  back: ['왼쪽 벽 쪽', '오른쪽 벽 쪽'],
  front: ['왼쪽 벽 쪽', '오른쪽 벽 쪽'],
  left: ['안쪽', '문 쪽'],
  right: ['안쪽', '문 쪽'],
};

/** 액자 크기의 이름과, 좁은 곳에 쓰는 한 글자 표시 */
export const FRAME_SIZE_NAMES: Record<FrameSize, { name: string; short: string; summary: string }> = {
  small: { name: '작게', short: '소', summary: '여러 장을 나란히, 위아래 두 줄로도' },
  medium: { name: '보통', short: '중', summary: '기본 크기' },
  large: { name: '크게', short: '대', summary: '눈에 띄는 큰 작품' },
  hero: { name: '메인', short: '메인', summary: '벽 하나를 채우는 대표 작품' },
};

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

/** 액자 앞에서 작품을 감상하는 위치 */
export function viewPoint(s: FrameSlot, size: FrameSize = 'medium'): { x: number; z: number } {
  return { x: s.x + s.nx * VIEW_DISTANCE[size], z: s.z + s.nz * VIEW_DISTANCE[size] };
}

/**
 * 전시관 내부의 충돌체와 NPC 경로. frames(작품 ID → 배치)를 주면 그 자리 앞을, 없으면 이전 형식대로 artwork.slot 의 자리 앞을 지난다.
 */
export function buildGalleryLayout(artworks: readonly Artwork[], frames?: Readonly<Record<string, FramePlacement>>): SceneLayout {
  // NPC 이동 그래프: 문 앞 + 작품 앞 지점을 방 중심 기준 각도순으로 이어 고리를 만든다.
  const nodes: Waypoint[] = [{ x: 0, z: 6.5, links: [] }];
  for (const a of artworks) {
    const placement = frames ? frames[a.id] : legacyPlacement(a.slot);
    if (!placement) continue;
    const s = frameSpot(placement);
    const v = viewPoint(s, placement.size);
    // 위아래로 나란히 건 작은 액자들은 감상 자리가 같다. 같은 자리를 두 번 넣지 않는다
    if (nodes.some((n) => Math.hypot(n.x - v.x, n.z - v.z) < 0.6)) continue;
    nodes.push({ ...v, links: [], look: { x: s.x, z: s.z } });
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
