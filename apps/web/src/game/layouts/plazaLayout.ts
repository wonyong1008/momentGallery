// 메인 광장: 원형 광장 둘레에 12개 자리가 30° 간격으로 있다.
// 짝수 자리 = 주제별 전시 거리 입구(게이트), 홀수 자리 = 그 주제의 대표 전시관 건물.
import { PLAZA } from '@gallery-town/shared';
import { CATEGORIES } from '../../data/categories';
import { plazaGallery } from '../../data/galleries';
import type { Category, Gallery } from '../../data/types';
import { isBlocked, type Collider } from '../collision';
import { INFO_SIGN, signBoardParts } from '../signboard';
import { benchSeats, BUILDING, facadeSpots, sharedFacadeColliders, link, type KeepClear, type NpcSpot, type SceneLayout, type Spawn, type Waypoint } from './common';

// 광장의 치수는 packages/shared 의 공간 정의에 있다 — 서버가 실시간 이동을 검증할 때 같은 값을 쓴다 (D-140)
export const PLAZA_RADIUS = PLAZA.radius;
export const FOUNTAIN_RADIUS = PLAZA.fountainRadius;
const GATE_RADIUS = PLAZA.gateRadius;
const BUILDING_FRONT_RADIUS = PLAZA.buildingFrontRadius;
const SLOT_COUNT = PLAZA.slotCount;

export interface PlazaGate {
  category: Category;
  x: number;
  z: number;
  rotY: number;
  /** 거리에서 돌아왔을 때 서는 자리 */
  spawn: Spawn;
}

export interface PlazaBuilding {
  gallery: Gallery;
  x: number;
  z: number;
  rotY: number;
  door: { x: number; z: number };
  /** 전시관에서 나왔을 때 서는 자리 */
  spawn: Spawn;
}

export interface PlazaProp {
  x: number;
  z: number;
  rotY: number;
}

const slotAngle = (i: number) => (i * Math.PI * 2) / SLOT_COUNT;
const polar = (angle: number, r: number) => ({ x: Math.sin(angle) * r, z: Math.cos(angle) * r });
/** 광장 중심을 바라보는 방향 */
const facingCenter = (angle: number) => angle + Math.PI;

export interface PlazaLayout extends SceneLayout {
  gates: PlazaGate[];
  buildings: PlazaBuilding[];
  lamps: PlazaProp[];
  benches: PlazaProp[];
  /** 시작 지점 옆의 안내 표지판 */
  infoSign: PlazaProp;
  /** 건물과 게이트 사이의 돌 화단 (나무가 한 그루씩 서 있다) */
  planters: PlazaProp[];
}

/** 광장 배치. 대표 전시관은 서버가 정한 것(주제마다 지금 거리 배정의 첫 부지), 받기 전에는 예시의 첫 전시관이다 */
export function buildPlazaLayout(): PlazaLayout {
  const gates: PlazaGate[] = [];
  const buildings: PlazaBuilding[] = [];
  const colliders: Collider[] = [{ type: 'circle', x: 0, z: 0, r: FOUNTAIN_RADIUS }];

  CATEGORIES.forEach((category, k) => {
    const ga = slotAngle(k * 2);
    const gp = polar(ga, GATE_RADIUS);
    const gs = polar(ga, GATE_RADIUS - 5);
    gates.push({ category, ...gp, rotY: facingCenter(ga), spawn: { ...gs, yaw: facingCenter(ga) } });
    // 게이트 기둥 두 개
    for (const side of [-1, 1]) {
      colliders.push({
        type: 'circle',
        x: gp.x + Math.cos(ga) * side * 3.2,
        z: gp.z - Math.sin(ga) * side * 3.2,
        r: 0.55,
      });
    }

    const gallery = plazaGallery(category.id);
    if (!gallery) return;
    const ba = slotAngle(k * 2 + 1);
    const center = polar(ba, BUILDING_FRONT_RADIUS + BUILDING.depth / 2);
    const door = polar(ba, BUILDING_FRONT_RADIUS);
    const stand = polar(ba, BUILDING_FRONT_RADIUS - 2.2);
    buildings.push({
      gallery,
      ...center,
      rotY: facingCenter(ba),
      door,
      spawn: { ...stand, yaw: facingCenter(ba) },
    });
    colliders.push({
      type: 'box',
      ...center,
      hw: BUILDING.width / 2,
      hd: BUILDING.depth / 2,
      rot: facingCenter(ba),
    });
    // 사람마다 다른 대표 전시관(양식)이 서므로 세 양식의 소품 자리를 모두 막는다 (D-170)
    colliders.push(...sharedFacadeColliders({ ...center, rotY: facingCenter(ba) }));
  });

  // 가로등과 벤치: 자리 사이(15° 어긋난 각도)에 번갈아 둔다.
  const lamps: PlazaProp[] = [];
  const benches: PlazaProp[] = [];
  for (let i = 0; i < SLOT_COUNT; i++) {
    const a = slotAngle(i) + Math.PI / SLOT_COUNT;
    const p = polar(a, PLAZA.propRadius);
    if (i % 2 === 0) {
      lamps.push({ ...p, rotY: a });
      // 가로등 둘레의 화단까지 포함한 크기
      colliders.push({ type: 'circle', ...p, r: 1.05, low: true });
    } else {
      benches.push({ ...p, rotY: facingCenter(a) });
      colliders.push({ type: 'box', ...p, hw: 1.1, hd: 0.45, rot: facingCenter(a), low: true });
    }
  }

  // 돌 화단: 건물과 게이트 사이(15° 어긋난 각도), 건물 앞줄보다 조금 안쪽
  const planters: PlazaProp[] = [];
  for (let i = 0; i < SLOT_COUNT; i++) {
    const a = slotAngle(i) + Math.PI / SLOT_COUNT;
    const p = polar(a, PLAZA.planterRadius);
    planters.push({ ...p, rotY: a });
    colliders.push({ type: 'circle', ...p, r: 1.7, low: true });
  }

  // 안내 표지판: 분수와 안쪽 산책로(NPC 가 도는 r=8 고리) 사이, 시작 지점에서 정면 왼쪽에 보인다.
  // 판이 길어서(약 3.8m) 양 끝이 분수 쪽 통로와 NPC 경로를 막지 않도록 고리와 거의 나란히 놓는다.
  const infoSign: PlazaProp = { ...polar(-0.42, 6.1), rotY: -0.08 };
  const signFoot = signBoardParts(INFO_SIGN).footprint;
  colliders.push({ type: 'box', x: infoSign.x, z: infoSign.z, hw: signFoot.hw, hd: signFoot.hd + 0.04, rot: infoSign.rotY, low: true });

  // NPC 이동 그래프: 안쪽 링(분수 주변) / 중간 링 / 바깥 지점(건물·게이트 앞)
  const waypoints: Waypoint[] = [];
  for (const r of [8, 17, 21.3]) {
    for (let i = 0; i < SLOT_COUNT; i++) waypoints.push({ ...polar(slotAngle(i), r), links: [] });
  }
  for (let i = 0; i < SLOT_COUNT; i++) {
    const next = (i + 1) % SLOT_COUNT;
    link(waypoints, i, next);
    link(waypoints, SLOT_COUNT + i, SLOT_COUNT + next);
    link(waypoints, i, SLOT_COUNT + i);
    link(waypoints, SLOT_COUNT + i, SLOT_COUNT * 2 + i);
  }

  // NPC 가 찾아가는 자리
  const bounds = { type: 'circle' as const, r: PLAZA_RADIUS };
  const signFront = { x: infoSign.x + Math.sin(infoSign.rotY) * 1.6, z: infoSign.z + Math.cos(infoSign.rotY) * 1.6 };
  const keepClear: KeepClear[] = [
    // 시작 지점과 안내판 앞: 처음 온 사람이 안내판을 읽는 자리라 관람객이 멈춰 서지 않는다
    { x: 0, z: 13, r: 2.4 },
    { ...signFront, r: 3.4 },
    { x: infoSign.x, z: infoSign.z, r: 3.2 },
  ];
  const spots: NpcSpot[] = [];
  // 분수 가장자리에 서서 물을 바라보는 자리 (안내판 둘레는 뺀다)
  for (let i = 0; i < 10; i++) {
    const p = polar((i + 0.5) * ((Math.PI * 2) / 10), FOUNTAIN_RADIUS + 1.05);
    if (keepClear.some((k) => Math.hypot(p.x - k.x, p.z - k.z) < k.r)) continue;
    if (isBlocked(p.x, p.z, 0.45, colliders, bounds)) continue;
    spots.push({ kind: 'rest', ...p, face: { x: 0, z: 0 }, pitch: 0.12, sweep: 0.45, group: `fountain:${i}` });
  }
  benches.forEach((b, i) => spots.push(...benchSeats(b, `bench:${i}`)));
  // 전시관 건물: 문과, 건물을 올려다보는 자리 (문 앞 길과 입간판 앞은 비켜 선다)
  for (const b of buildings) {
    spots.push(
      ...facadeSpots(b, `gallery:${b.gallery.id}`, 2.5, [
        { x: -2.7, z: 3.7 },
        { x: 3.7, z: 4.3 },
      ]),
    );
  }
  // 거리 입구: 아치를 지나 걸어 나가며 사라진다
  for (const g of gates) {
    const a = Math.atan2(g.x, g.z);
    spots.push({ kind: 'gate', ...polar(a, GATE_RADIUS - 2.4), inner: polar(a, GATE_RADIUS + 2.2), group: `gate:${g.category.id}` });
  }

  return {
    kind: 'plaza',
    bounds,
    colliders,
    waypoints,
    spots,
    keepClear,
    defaultSpawn: { x: 0, z: 13, yaw: Math.PI },
    gates,
    buildings,
    lamps,
    benches,
    infoSign,
    planters,
  };
}

/** 처음 배치 (예시 전시관). 광장 장면은 서버 데이터가 오면 buildPlazaLayout() 으로 다시 만든다 */
export const plazaLayout = buildPlazaLayout();
