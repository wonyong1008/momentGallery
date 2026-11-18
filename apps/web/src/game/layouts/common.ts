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

export function link(waypoints: Waypoint[], a: number, b: number): void {
  if (a === b) return;
  if (!waypoints[a].links.includes(b)) waypoints[a].links.push(b);
  if (!waypoints[b].links.includes(a)) waypoints[b].links.push(a);
}
