// 전시관 내부: 14 x 20 크기의 직사각형 방. 문은 +Z 벽 가운데에 있다.
// 작품은 벽의 액자 배치(FramePlacement: 벽·위치·크기)에 걸린다. 배치 규칙(겹침·문·창)은 packages/shared 의 framing.ts 가 정하고,
// 이전 형식의 전시관은 미리 정해진 액자 슬롯 10곳 중 artwork.slot 이 가리키는 자리에 걸린다.
import {
  FRAME_SIZE_SPECS,
  FRAME_VIEW_DISTANCE,
  FURNITURE_SPECS,
  furnitureRect,
  LEGACY_SLOT_COUNT,
  legacyPlacement,
  rectToWorld,
  ROOM_FIXTURES,
  ROOM_SIZE,
  rotationRad,
  wallSpot,
  type FramePlacement,
  type FrameSize,
  type FurniturePlacement,
  type WallFeatures,
  type WallId,
} from '@gallery-town/shared';
import type { Artwork } from '../../data/types';
import { CHAR } from '../characterDims';
import { isBlocked, type Bounds, type Collider } from '../collision';
import type { NpcSpot, SceneLayout, Waypoint } from './common';

export const ROOM = { halfW: ROOM_SIZE.halfW, halfD: ROOM_SIZE.halfD, height: ROOM_SIZE.height };
/** 보통 크기 액자의 그림 상자와 기본 높이 */
export const FRAME = { maxW: FRAME_SIZE_SPECS.medium.maxW, maxH: FRAME_SIZE_SPECS.medium.maxH, centerY: FRAME_SIZE_SPECS.medium.centerY };
/** 작품을 감상하는 자리가 벽에서 떨어진 거리. 큰 작품은 더 물러나서 본다 (가구의 감상 공간 규칙과 같은 값, packages/shared) */
const VIEW_DISTANCE = FRAME_VIEW_DISTANCE;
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

/** 방 가운데에 나란히 놓인 벤치 두 개 (가구 배치 규칙도 이 값을 피한다: packages/shared 의 ROOM_FIXTURES) */
export const BENCH_SIZE = ROOM_FIXTURES.benchSize;
export const BENCHES = ROOM_FIXTURES.benches;
export const EXIT_DOOR = { x: 0, z: ROOM.halfD - 0.4 };
/** 방 네 모서리의 화분 */
export const PLANTS = ROOM_FIXTURES.plants;
/** 안쪽 벽 가운데의 아치 창 (테마에 따라 있다) */
export const WINDOW = { x: 0, width: 1.9, sill: 0.55, springY: 2.75 };

/** 액자 앞에서 작품을 감상하는 위치 */
export function viewPoint(s: FrameSlot, size: FrameSize = 'medium'): { x: number; z: number } {
  return { x: s.x + s.nx * VIEW_DISTANCE[size], z: s.z + s.nz * VIEW_DISTANCE[size] };
}

/** 실내 벤치(등받이 없는 긴 의자)의 앉는 면 높이 */
export const INDOOR_SEAT_Y = 0.5;
/** NPC 가 드나드는 문 앞 통로. 이 안에는 감상 자리를 두지 않는다 */
const DOOR_LANE = { halfW: 1.5, minZ: 6.9 };
/** NPC 감상 자리가 액자 한가운데에서 옆으로 비켜 서는 거리: 명패 끝에서 이만큼 더 나간다 (명패와 플레이어의 감상 자리를 가리지 않게) */
const VIEW_SIDE_GAP = 0.4;
/** 감상 자리끼리, 감상 자리와 플레이어의 감상 자리 사이에 두는 최소 거리 */
const SPOT_GAP = 0.85;
const PLAYER_VIEW_GAP = 0.95;

/** 명패를 읽는 시선: 액자 앞 2~4m, 한가운데와 좌우 반 걸음에서 명패의 양 끝과 가운데를 본다 */
const READ_DISTANCES = [2, 3, 4];
const READ_SIDES = [-0.5, 0, 0.5];
/** 시선에서 이만큼은 떨어져 서야 한다 (캐릭터의 머리 반지름 + 여유) */
const SIGHT_CLEARANCE = CHAR.headRx + 0.06;

/** (x, z) 에 선 캐릭터가 이 액자의 명패를 읽는 시선을 막는지 */
export function blocksPlaqueView(x: number, z: number, p: FramePlacement): boolean {
  const wall = frameSpot(p);
  const half = FRAME_SIZE_SPECS[p.size].plaque.w / 2;
  const tx = wall.nz;
  const tz = -wall.nx;
  for (const d of READ_DISTANCES) {
    for (const side of READ_SIDES) {
      const ex = wall.x + wall.nx * d + tx * side;
      const ez = wall.z + wall.nz * d + tz * side;
      for (const end of [-half, 0, half]) {
        const dx = wall.x + tx * end - ex;
        const dz = wall.z + tz * end - ez;
        const t = Math.max(0, Math.min(1, ((x - ex) * dx + (z - ez) * dz) / (dx * dx + dz * dz || 1)));
        if (Math.hypot(ex + dx * t - x, ez + dz * t - z) < SIGHT_CLEARANCE) return true;
      }
    }
  }
  return false;
}

/** 같은 자리에 위아래로 건 액자들은 한 묶음으로 본다 (감상 자리가 같다) */
export const artGroup = (p: FramePlacement) => `art:${p.wallId}:${Math.round(p.position.x * 2) / 2}`;

/**
 * 액자 배치에서 NPC 의 감상 자리를 만든다.
 * 액자 앞 한가운데(크기에 따라 1.9~3.8m 물러난 곳)는 플레이어가 서는 자리이므로 비워 두고, 명패 폭 바깥쪽 좌우에 한 자리씩 둔다.
 * 그 자리에서 작품의 가운데를 바라보므로 몸이 조금 비스듬히 선다. 벽 모서리·가구·문 앞 통로에 걸리는 쪽은 만들지 않고,
 * 양쪽 다 안 되면 한가운데에서 더 물러난 자리를 쓴다.
 */
export function artViewSpots(placements: readonly FramePlacement[], colliders: readonly Collider[], bounds: Bounds): NpcSpot[] {
  const spots: NpcSpot[] = [];
  const centers = placements.map((p) => viewPoint(frameSpot(p), p.size));
  const usable = (x: number, z: number, own: number) =>
    !isBlocked(x, z, 0.55, colliders, bounds) &&
    !(Math.abs(x) < DOOR_LANE.halfW && z > DOOR_LANE.minZ) &&
    centers.every((c, i) => i === own || Math.hypot(c.x - x, c.z - z) >= PLAYER_VIEW_GAP) &&
    spots.every((s) => Math.hypot(s.x - x, s.z - z) >= SPOT_GAP) &&
    // 모서리 근처에서는 옆 벽 작품의 명패 앞에 서게 될 수 있다: 어느 작품의 명패를 읽는 시선도 막지 않는 자리만 쓴다
    placements.every((q) => !blocksPlaqueView(x, z, q));

  placements.forEach((p, index) => {
    const group = artGroup(p);
    // 위아래로 건 액자: 먼저 만든 자리를 같이 쓴다
    if (spots.some((s) => s.group === group)) return;
    const spec = FRAME_SIZE_SPECS[p.size];
    const s = frameSpot(p);
    const dist = VIEW_DISTANCE[p.size];
    const side = spec.plaque.w / 2 + VIEW_SIDE_GAP;
    // 벽을 따라가는 방향 (법선을 90° 돌린 것)
    const tx = s.nz;
    const tz = -s.nx;
    // 같은 묶음의 액자들 가운데 높이의 평균을 바라본다
    const stack = placements.filter((q) => artGroup(q) === group);
    const lookY = stack.reduce((sum, q) => sum + q.position.y, 0) / stack.length;
    const make = (x: number, z: number): NpcSpot => {
      const d = Math.hypot(s.x - x, s.z - z);
      return {
        kind: 'view',
        x,
        z,
        face: { x: s.x, z: s.z },
        pitch: Math.max(0, Math.min(0.34, Math.atan2(lookY - CHAR.eyeY, d) * 0.62)),
        sweep: Math.atan2(spec.maxW / 2, d) * 0.55,
        group,
        dwell: { small: 0.75, medium: 1, large: 1.25, hero: 1.6 }[p.size],
      };
    };
    let made = 0;
    for (const dir of [1, -1]) {
      // 양쪽이 똑같은 거리에 나란히 서지 않게 조금 어긋나게 둔다
      const d = dist + (dir > 0 ? 0.12 : -0.14);
      const x = s.x + s.nx * d + tx * side * dir;
      const z = s.z + s.nz * d + tz * side * dir;
      if (!usable(x, z, index)) continue;
      spots.push(make(x, z));
      made++;
    }
    if (made === 0) {
      // 좌우가 모두 막힘: 한가운데에서 한 걸음 더 물러난 자리 (플레이어의 자리 뒤)
      // 4m 보다 멀리 물러나면 명패를 읽는 자리(2~4m)의 뒤라 시선을 막지 않는다
      for (const back of [Math.max(1.1, 4.5 - dist), Math.max(1.6, 5 - dist)]) {
        const x = s.x + s.nx * (dist + back);
        const z = s.z + s.nz * (dist + back);
        if (!usable(x, z, index)) continue;
        spots.push(make(x, z));
        break;
      }
    }
  });
  return spots;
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

/** 가구 둘레를 도는 길의 지점: 가구의 네 모서리에서 대각선으로 비켜 선 곳 (길 찾기 그래프가 가구를 돌아가게 한다) */
const FURNITURE_CORNER_GAP = 0.6;

/** 가구에 앉는 자리 (소파·안락의자·벤치). 정면 앞 0.5m 에서 다가가 뒤로 앉는다 */
export function furnitureSeats(items: readonly FurniturePlacement[]): NpcSpot[] {
  return items.flatMap((item) => {
    const spec = FURNITURE_SPECS[item.type];
    if (!spec.seats || spec.seatY === undefined) return [];
    const rect = furnitureRect(item);
    return spec.seats.map((seat) => ({
      kind: 'sit' as const,
      ...rectToWorld(rect, seat.x, spec.d / 2 + 0.5),
      inner: rectToWorld(rect, seat.x, seat.z),
      yaw: rect.rot,
      seatY: spec.seatY!,
      group: `furniture:${item.id}`,
    }));
  });
}

/**
 * 전시관 내부의 충돌체와 NPC 경로·자리. frames(작품 ID → 배치)를 주면 그 배치를, 없으면 이전 형식대로 artwork.slot 의 자리를 쓴다.
 * 감상 자리는 지금의 액자 배치에서 계산하므로 주인이 액자를 옮겨 저장하면 관람객이 서는 자리도 따라 바뀐다.
 */
export function buildGalleryLayout(
  artworks: readonly Artwork[],
  frames?: Readonly<Record<string, FramePlacement>>,
  features: WallFeatures = { window: false },
  furniture: readonly FurniturePlacement[] = [],
): SceneLayout {
  const bounds: Bounds = { type: 'rect', minX: -ROOM.halfW, maxX: ROOM.halfW, minZ: -ROOM.halfD, maxZ: ROOM.halfD };
  const colliders: Collider[] = [
    ...BENCHES.map((b) => ({ type: 'box' as const, x: b.x, z: b.z, hw: BENCH_SIZE.hw, hd: BENCH_SIZE.hd, rot: 0, low: true })),
    ...PLANTS.map((p) => ({ type: 'circle' as const, x: p.x, z: p.z, r: ROOM_FIXTURES.plantRadius, low: true })),
    ...furnitureColliders(furniture),
  ];
  /** 캐릭터가 서 있을 수 없는 곳 (가구를 놓은 뒤 자리·지점을 거를 때) */
  const blocked = (x: number, z: number, margin = 0.3) => isBlocked(x, z, margin, colliders, bounds);
  // 길을 잇는 지점: 벤치 양옆 통로와 방 가운데 줄. 자리들과는 서로 보이는 것끼리 이어진다 (game/npc/nav.ts 의 dense).
  const waypoints: Waypoint[] = [
    [0, 5.6],
    [-3.3, 5.4],
    [3.3, 5.4],
    [-3.3, -0.3],
    [3.3, -0.3],
    [0, -0.3],
    [-3.3, -6.2],
    [3.3, -6.2],
    [0, -6.4],
  ]
    // 가구가 놓인 지점은 빼고, 가구 둘레에 돌아가는 지점을 더한다
    .concat(
      furniture.flatMap((item) => {
        const spec = FURNITURE_SPECS[item.type];
        const rect = furnitureRect(item);
        return [-1, 1].flatMap((sx) => [-1, 1].map((sz) => rectToWorld(rect, sx * (spec.w / 2 + FURNITURE_CORNER_GAP), sz * (spec.d / 2 + FURNITURE_CORNER_GAP)))).map((p) => [p.x, p.z]);
      }),
    )
    .filter(([x, z]) => !blocked(x, z, 0.45))
    .map(([x, z]) => ({ x, z, links: [] }));

  const placements = artworks.map((a) => (frames ? frames[a.id] : legacyPlacement(a.slot))).filter((p): p is FramePlacement => Boolean(p));
  const spots: NpcSpot[] = [
    // 문: 문 앞에서 돌아서 걸어 나가며 사라지고, 새 관람객은 여기서 걸어 들어온다
    { kind: 'door', x: 0, z: 7.5, inner: { x: 0, z: ROOM.halfD - 0.3 }, group: 'door' },
    ...artViewSpots(placements, colliders, bounds),
  ];
  // 벤치: 안쪽 벽을 보고 앉는다. 벤치마다 두 자리
  BENCHES.forEach((b, i) => {
    for (const lx of [-0.7, 0.7]) {
      // 다가서는 자리에 가구가 놓였으면 그 자리는 쓰지 않는다
      if (blocked(b.x + lx, b.z - BENCH_SIZE.hd - 0.5)) continue;
      spots.push({ kind: 'sit', x: b.x + lx, z: b.z - BENCH_SIZE.hd - 0.5, inner: { x: b.x + lx, z: b.z - 0.14 }, yaw: Math.PI, seatY: INDOOR_SEAT_Y, group: `bench:${i}` });
    }
  });
  // 주인이 놓은 소파·의자·벤치: 정면 앞이 막히지 않은 자리만
  for (const seat of furnitureSeats(furniture)) if (!blocked(seat.x, seat.z)) spots.push(seat);
  // 창이 있는 테마: 창밖을 내다보는 자리 (감상 자리와 겹치면 두지 않는다)
  if (features.window) {
    for (const x of [-0.75, 0.8]) {
      const z = -ROOM.halfD + 1.7;
      if (!blocked(x, z) && spots.every((s) => Math.hypot(s.x - x, s.z - z) >= SPOT_GAP) && placements.every((q) => !blocksPlaqueView(x, z, q))) {
        spots.push({ kind: 'look', x, z, face: { x: WINDOW.x, z: -ROOM.halfD }, pitch: 0.1, sweep: 0.35, group: 'window' });
        break;
      }
    }
  }

  return {
    kind: 'gallery',
    bounds,
    colliders,
    waypoints,
    spots,
    // 입장한 플레이어가 서는 자리와, 작품마다 한가운데 앞(플레이어의 감상 자리)에는 관람객이 멈춰 서지 않는다
    keepClear: [{ x: 0, z: 5.2, r: 1.5 }, ...placements.map((p) => ({ ...viewPoint(frameSpot(p), p.size), r: 1.05 }))],
    // 문에서 조금 들어온 자리: 뒤쪽 벽과 카메라 사이에 여유가 생긴다.
    defaultSpawn: { x: 0, z: 5.2, yaw: Math.PI },
  };
}
