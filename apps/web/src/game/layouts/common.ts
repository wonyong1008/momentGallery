import type { Gallery } from '../../data/types';
import type { Bounds, Collider } from '../collision';

export interface Spawn {
  x: number;
  z: number;
  /** 캐릭터가 바라보는 방향. yaw=0 이면 +Z, yaw=π/2 이면 +X 를 본다. */
  yaw: number;
}

/** NPC 이동 그래프의 한 지점. look 이 있으면 그 방향을 보며 감상하는 지점이다. */
export interface Waypoint {
  x: number;
  z: number;
  links: number[];
  look?: { x: number; z: number };
}

export interface SceneLayout {
  bounds: Bounds;
  colliders: Collider[];
  waypoints: Waypoint[];
  defaultSpawn: Spawn;
}

/** 전시관 건물 외관 크기 (광장·거리 공통) */
export const BUILDING = { width: 9, depth: 7, height: 4.6 };

/**
 * 건물 정면 앞에 놓이는 것들의 자리 (건물 로컬 좌표: x = 정면을 볼 때 오른쪽, z = 정면 벽에서 앞으로 나온 거리).
 * 모양(three/GalleryBuilding)과 충돌체(광장·거리 배치)가 같은 값을 쓴다.
 *
 * 클래식 양식은 벽 앞에 현관 기둥 네 개가 서 있다. 기둥 뒤에 두면 가려지는 것(제목 간판, 입간판)은 기둥 줄 앞으로 내고,
 * 기둥과 겹치는 화분은 안쪽으로 옮긴다.
 */
export interface FacadeProps {
  /** 현관 기둥 (클래식만) */
  columns: { x: number; z: number; r: number }[];
  /** 문 양옆의 큰 화분 */
  pots: { x: number; z: number; r: number }[];
  /** 입간판(주제·작품 수). rotY 는 건물 정면 기준 */
  standSign: { x: number; z: number; rotY: number; r: number };
  /** 제목 간판 받침의 가운데가 벽에서 나온 거리와 두께 */
  titleSign: { z: number; depth: number };
}

const COLUMN_Z = 1.15;
const COLUMN_X = [-4.25, -1.5, 1.5, 4.25];

export function facadeProps(exterior: Gallery['exterior']): FacadeProps {
  const classic = exterior === 'classic';
  return {
    columns: classic ? COLUMN_X.map((x) => ({ x, z: COLUMN_Z, r: 0.3 })) : [],
    pots: [-1, 1].map((side) => ({ x: side * (classic ? 3.6 : 4.05), z: 0.6, r: 0.42 })),
    standSign: { x: 2.3, z: classic ? 2.05 : 1.5, rotY: -0.35, r: 0.5 },
    // 클래식: 기둥머리 앞, 처마 바로 아래에 건다 (벽에 붙이면 기둥이 글자를 가린다).
    titleSign: classic ? { z: COLUMN_Z + 0.33, depth: 0.1 } : { z: 0.04, depth: 0.1 },
  };
}

/** 건물 정면 기준 좌표를 월드 좌표로 바꾼다 (building.rotY 는 three.js 의 rotation.y 와 같다) */
export function facadeToWorld(building: { x: number; z: number; rotY: number }, local: { x: number; z: number }): { x: number; z: number } {
  const lz = BUILDING.depth / 2 + local.z;
  const cos = Math.cos(building.rotY);
  const sin = Math.sin(building.rotY);
  return { x: building.x + local.x * cos + lz * sin, z: building.z - local.x * sin + lz * cos };
}

/** 건물 앞 기둥·화분·입간판의 충돌체. 낮은 장애물이라 이동만 막고 카메라는 가리지 않는다. */
export function facadeColliders(building: { x: number; z: number; rotY: number }, exterior: Gallery['exterior']): Collider[] {
  const props = facadeProps(exterior);
  return [...props.columns, ...props.pots, props.standSign].map((p) => ({ type: 'circle' as const, ...facadeToWorld(building, p), r: p.r, low: true }));
}

export function link(waypoints: Waypoint[], a: number, b: number): void {
  if (a === b) return;
  if (!waypoints[a].links.includes(b)) waypoints[a].links.push(b);
  if (!waypoints[b].links.includes(a)) waypoints[b].links.push(a);
}
