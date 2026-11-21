import { BUILDING } from '@gallery-town/shared';
import type { Gallery } from '../../data/types';
import type { Bounds, Collider } from '../collision';

export interface Spawn {
  x: number;
  z: number;
  /** 캐릭터가 바라보는 방향. yaw=0 이면 +Z, yaw=π/2 이면 +X 를 본다. */
  yaw: number;
}

/** NPC 이동 그래프의 한 지점. 길을 찾는 데만 쓴다 (머무는 자리는 NpcSpot). */
export interface Waypoint {
  x: number;
  z: number;
  links: number[];
}

/**
 * NPC 가 목적을 갖고 찾아가는 자리.
 * - view: 작품 감상 (전시관 내부). 액자의 한가운데 앞(플레이어의 감상 자리)을 비켜 좌우에 선다
 * - look: 건물·창을 바라보는 자리
 * - rest: 분수 가장자리처럼 서서 쉬는 자리
 * - sit: 벤치. (x, z) 는 벤치 앞의 다가서는 자리, inner 가 앉는 자리
 * - door: 전시관 문. (x, z) 는 문 앞, inner 는 문 안쪽 (걸어 들어가며 사라진다)
 * - gate: 거리 입구·광장으로 가는 문. door 와 같다
 */
export type NpcSpotKind = 'view' | 'look' | 'rest' | 'sit' | 'door' | 'gate';

export interface NpcSpot {
  kind: NpcSpotKind;
  x: number;
  z: number;
  /** 서서 바라보는 곳 (view·look·rest) */
  face?: { x: number; z: number };
  /** 고개를 드는 정도(라디안). 높이 걸린 큰 작품일수록 크다 */
  pitch?: number;
  /** 바라보는 대상의 폭을 눈에서 본 각도의 절반(라디안). 감상하며 고개를 좌우로 옮기는 범위 */
  sweep?: number;
  /** 앉는 자리 또는 문 안쪽 */
  inner?: { x: number; z: number };
  /** 앉았을 때 몸이 향하는 방향과 앉는 면의 높이 */
  yaw?: number;
  seatY?: number;
  /** 같은 대상을 가리키는 자리 묶음 (같은 작품의 좌우 자리, 같은 건물의 문과 바라보는 자리, 같은 벤치) */
  group: string;
  /** 머무는 시간에 곱하는 값 (큰 작품은 오래 본다). 기본 1 */
  dwell?: number;
}

/** NPC 가 멈춰 서지 않는 곳: 안내판 앞, 플레이어가 장면에 들어서는 자리 */
export interface KeepClear {
  x: number;
  z: number;
  r: number;
}

export interface SceneLayout {
  /** 장면의 종류. NPC 의 행동 구성이 달라진다 (마을: 산책·휴식·입장 / 전시관: 감상·퇴장) */
  kind: 'plaza' | 'street' | 'gallery';
  bounds: Bounds;
  colliders: Collider[];
  waypoints: Waypoint[];
  /** NPC 가 찾아가는 자리. 지점 그래프에는 가까운 지점으로 이어 붙인다 (game/npc/nav.ts) */
  spots: NpcSpot[];
  keepClear: KeepClear[];
  defaultSpawn: Spawn;
}

/** 전시관 건물 외관 크기 (광장·거리 공통) */
// 건물의 크기는 packages/shared 의 공간 정의에 있다 (서버의 이동 검증과 같은 값)
export { BUILDING };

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

/**
 * 광장·거리의 건물 앞 충돌체: **세 양식의 소품을 모두 합친 것** (D-170). 같은 부지에 사람마다 다른 전시관(다른 양식)이 서므로,
 * 양식마다 다르게 막으면 다른 사람이 내 화면의 기둥·화분 속에 서 있는 것처럼 보인다. 모두가 같은 곳을 막으면 그런 일이 없다
 * (문 앞 통로 ±1.2m 는 어느 양식도 막지 않는다).
 */
export function sharedFacadeColliders(building: { x: number; z: number; rotY: number }): Collider[] {
  const seen = new Set<string>();
  return (['classic', 'modern', 'cottage'] as const)
    .flatMap((style) => facadeColliders(building, style))
    .filter((c) => {
      const key = c.type === 'circle' ? `${c.x.toFixed(3)},${c.z.toFixed(3)},${c.r}` : JSON.stringify(c);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
}

/** 건물 정면 기준의 방향(rotY)에서 오른쪽(+X 로컬)과 앞(+Z 로컬)의 월드 방향 */
export function axesOf(rotY: number): { right: { x: number; z: number }; forward: { x: number; z: number } } {
  return { right: { x: Math.cos(rotY), z: -Math.sin(rotY) }, forward: { x: Math.sin(rotY), z: Math.cos(rotY) } };
}

/** 야외 벤치(three/Scenery 의 Benches)에 앉는 자리 두 곳. 벤치 앞 0.95m 에서 다가가 뒤로 앉는다 */
export const OUTDOOR_SEAT_Y = 0.525;
export function benchSeats(bench: { x: number; z: number; rotY: number }, group: string): NpcSpot[] {
  const { right, forward } = axesOf(bench.rotY);
  return [-0.5, 0.5].map((lx) => {
    const sx = bench.x + right.x * lx;
    const sz = bench.z + right.z * lx;
    return {
      kind: 'sit' as const,
      x: sx + forward.x * 0.98,
      z: sz + forward.z * 0.98,
      inner: { x: sx + forward.x * 0.02, z: sz + forward.z * 0.02 },
      yaw: bench.rotY,
      seatY: OUTDOOR_SEAT_Y,
      group,
    };
  });
}

/**
 * 전시관 건물 앞의 NPC 자리: 문(걸어 들어가는 곳)과 건물을 바라보는 자리 두 곳.
 * 바라보는 자리는 문 앞 길(폭 2.6m)과 입간판 앞을 비켜 둔다. doorZ 는 문 앞에 서는 거리(정면 벽 기준).
 */
export function facadeSpots(building: { x: number; z: number; rotY: number }, group: string, doorZ: number, lookAt: readonly { x: number; z: number }[]): NpcSpot[] {
  const door = facadeToWorld(building, { x: 0, z: 0 });
  return [
    { kind: 'door', ...facadeToWorld(building, { x: 0, z: doorZ }), inner: facadeToWorld(building, { x: 0, z: -0.55 }), group },
    ...lookAt.map((p) => ({ kind: 'look' as const, ...facadeToWorld(building, p), face: door, pitch: 0.22, sweep: 0.5, group })),
  ];
}

export function link(waypoints: Waypoint[], a: number, b: number): void {
  if (a === b) return;
  if (!waypoints[a].links.includes(b)) waypoints[a].links.push(b);
  if (!waypoints[b].links.includes(a)) waypoints[b].links.push(a);
}
