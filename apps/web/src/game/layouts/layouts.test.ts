import { describe, expect, it } from 'vitest';
import { CATEGORIES } from '../../data/categories';
import { listGalleries } from '../../data/galleries';
import { CHAR } from '../characterDims';
import { isBlocked, type Collider } from '../collision';
import { INFO_SIGN, signBoardParts } from '../signboard';
import { facadeColliders, facadeProps, facadeToWorld, type SceneLayout } from './common';
import { BENCH_SIZE, BENCHES, buildGalleryLayout, FRAME, FRAME_SLOTS, PLANTS, ROOM, viewPoint, WINDOW } from './galleryLayout';
import { FOUNTAIN_RADIUS, plazaLayout } from './plazaLayout';
import { buildStreetLayout, findLotOfGallery, STREET } from './streetLayout';

/** NPC 이동 그래프가 유효한지: 모든 지점이 걸을 수 있는 곳에 있고, 서로 연결되어 있다. */
function expectWalkableGraph(layout: SceneLayout) {
  const { waypoints, colliders, bounds } = layout;
  expect(waypoints.length).toBeGreaterThan(0);
  waypoints.forEach((w, i) => {
    expect(isBlocked(w.x, w.z, 0.3, colliders, bounds), `지점 ${i} 가 막혀 있음`).toBe(false);
    expect(w.links.length, `지점 ${i} 가 고립됨`).toBeGreaterThan(0);
    for (const l of w.links) expect(waypoints[l].links).toContain(i);
  });
  // 연결 요소가 하나인지
  const seen = new Set([0]);
  const queue = [0];
  while (queue.length) for (const l of waypoints[queue.pop()!].links) if (!seen.has(l)) (seen.add(l), queue.push(l));
  expect(seen.size).toBe(waypoints.length);
  // 지점 사이 경로가 장애물을 통과하지 않는지 (0.5m 간격 표본)
  waypoints.forEach((w, i) => {
    for (const l of w.links) {
      const o = waypoints[l];
      const n = Math.ceil(Math.hypot(o.x - w.x, o.z - w.z) / 0.5);
      for (let k = 0; k <= n; k++) {
        const t = k / n;
        expect(isBlocked(w.x + (o.x - w.x) * t, w.z + (o.z - w.z) * t, 0.2, colliders, bounds), `경로 ${i}→${l}`).toBe(false);
      }
    }
  });
}

/** 건물 앞 소품(기둥·화분·입간판)이 서로 겹치지 않고, 복귀 위치에서 문까지 걸어가는 길을 막지 않는다 */
function expectClearFrontage(building: { x: number; z: number; rotY: number; door: { x: number; z: number }; spawn: { x: number; z: number } }, exterior: 'cottage' | 'modern' | 'classic', colliders: readonly Collider[], bounds: SceneLayout['bounds']) {
  const props = facadeColliders(building, exterior);
  expect(props.length).toBeGreaterThanOrEqual(3);
  props.forEach((a, i) => {
    if (a.type !== 'circle') throw new Error('원이어야 함');
    for (const b of props.slice(i + 1)) if (b.type === 'circle') expect(Math.hypot(a.x - b.x, a.z - b.z), '소품끼리 겹침').toBeGreaterThan(a.r + b.r);
    // 배치에 실제로 등록되어 있다 (캐릭터가 통과하지 못한다)
    expect(isBlocked(a.x, a.z, 0.1, colliders, bounds)).toBe(true);
  });
  // 문 앞까지 곧게 걸어갈 수 있다 (0.2m 간격 표본). 거리에서는 이동 경계가 문보다 0.5m 앞이라 문 1m 앞까지만 본다.
  const { door, spawn } = building;
  const len = Math.hypot(door.x - spawn.x, door.z - spawn.z);
  for (let d = 0; d <= len - 1; d += 0.2) {
    const t = d / len;
    expect(isBlocked(spawn.x + (door.x - spawn.x) * t, spawn.z + (door.z - spawn.z) * t, CHAR.radius, colliders, bounds), '문 앞 길이 막힘').toBe(false);
  }
  // 입간판은 문 앞 길(폭 2.6m)을 비켜 서 있고, 기둥 뒤에 숨지 않는다
  const place = facadeProps(exterior);
  expect(Math.abs(place.standSign.x) - place.standSign.r).toBeGreaterThan(1.3);
  for (const c of place.columns) expect(place.standSign.z - place.standSign.r).toBeGreaterThan(c.z + c.r);
  // 제목 간판은 기둥보다 앞에 걸린다
  for (const c of place.columns) expect(place.titleSign.z - place.titleSign.depth / 2).toBeGreaterThan(c.z + 0.23);
  // 화분은 기둥과 겹치지 않는다 (잎 덩어리 반지름 0.5 + 기둥 0.23)
  for (const pot of place.pots) for (const c of place.columns) expect(Math.hypot(pot.x - c.x, pot.z - c.z)).toBeGreaterThan(0.73);
  // 좌표 변환: 정면 가운데는 문 위치와 같다
  const front = facadeToWorld(building, { x: 0, z: 0 });
  expect(Math.hypot(front.x - door.x, front.z - door.z)).toBeLessThan(1e-6);
}

describe('plazaLayout', () => {
  it('주제마다 거리 입구와 대표 전시관이 하나씩 있다', () => {
    expect(plazaLayout.gates.map((g) => g.category.id)).toEqual(CATEGORIES.map((c) => c.id));
    expect(plazaLayout.buildings).toHaveLength(6);
    plazaLayout.buildings.forEach((b, i) => expect(b.gallery.category).toBe(CATEGORIES[i].id));
  });

  it('시작 위치와 복귀 위치는 모두 걸을 수 있는 곳이다', () => {
    const spawns = [plazaLayout.defaultSpawn, ...plazaLayout.gates.map((g) => g.spawn), ...plazaLayout.buildings.map((b) => b.spawn)];
    for (const s of spawns) expect(isBlocked(s.x, s.z, 0.4, plazaLayout.colliders, plazaLayout.bounds)).toBe(false);
  });

  it('건물 문은 그 건물의 복귀 위치에서 상호작용 거리 안에 있다', () => {
    for (const b of plazaLayout.buildings) {
      expect(Math.hypot(b.door.x - b.spawn.x, b.door.z - b.spawn.z)).toBeLessThan(2.8);
    }
  });

  it('NPC 이동 그래프가 유효하다', () => expectWalkableGraph(plazaLayout));

  it('안내 표지판은 분수 옆 통로와 NPC 경로를 막지 않고 시작 지점을 향한다', () => {
    const { infoSign, defaultSpawn, waypoints, colliders, bounds } = plazaLayout;
    const foot = signBoardParts(INFO_SIGN).footprint;
    // 판의 양 끝 (rotY 만큼 돌린 로컬 X 축 방향)
    const ends = [-1, 1].map((s) => ({ x: infoSign.x + s * foot.hw * Math.cos(infoSign.rotY), z: infoSign.z - s * foot.hw * Math.sin(infoSign.rotY) }));
    for (const e of ends) {
      // 분수와 판 끝 사이로 캐릭터가 지나갈 수 있다
      expect(Math.hypot(e.x, e.z) - FOUNTAIN_RADIUS).toBeGreaterThan(CHAR.radius * 2 + 0.3);
      expect(isBlocked(e.x, e.z, 0.05, colliders, bounds), '판 끝이 충돌 범위 밖').toBe(true);
      for (const w of waypoints) expect(Math.hypot(w.x - e.x, w.z - e.z)).toBeGreaterThan(0.9);
    }
    // 시작 지점에서 판의 정면이 30° 안쪽으로 보인다
    const toSpawn = Math.atan2(defaultSpawn.x - infoSign.x, defaultSpawn.z - infoSign.z);
    expect(Math.abs(toSpawn - infoSign.rotY)).toBeLessThan(Math.PI / 6);
  });

  it('건물 앞 기둥·화분·입간판이 서로 겹치지 않고 문 앞 길을 막지 않는다', () => {
    for (const b of plazaLayout.buildings) expectClearFrontage(b, b.gallery.exterior, plazaLayout.colliders, plazaLayout.bounds);
    expect(new Set(plazaLayout.buildings.map((b) => b.gallery.exterior)).size).toBe(3);
  });
});

describe('streetLayout', () => {
  it('모든 주제 거리에 그 주제의 전시관이 배치된다', () => {
    for (const c of CATEGORIES) {
      const layout = buildStreetLayout(c.id);
      const placed = layout.lots.filter((l) => l.gallery);
      // 큐레이터 전시 5곳이 앞에서부터 서고, 부지 8곳 가운데 3곳은 회원 전시관의 자리로 남는다
      expect(placed.length).toBe(5);
      expect(layout.lots).toHaveLength(8);
      expect(layout.lots.slice(5).every((l) => l.gallery === null)).toBe(true);
      for (const l of placed) expect(l.gallery!.category).toBe(c.id);
      expectWalkableGraph(layout);
      for (const l of layout.lots) expect(isBlocked(l.spawn.x, l.spawn.z, 0.4, layout.colliders, layout.bounds)).toBe(false);
    }
  });

  it('쉼터 벤치는 길 안쪽에 있고 문 앞과 NPC 이동 지점을 막지 않는다', () => {
    const layout = buildStreetLayout(CATEGORIES[0].id);
    expect(layout.benches.length).toBeGreaterThan(0);
    for (const b of layout.benches) {
      expect(Math.abs(b.x)).toBeLessThan(STREET.halfWidth);
      for (const l of layout.lots) expect(Math.hypot(l.door.x - b.x, l.door.z - b.z)).toBeGreaterThan(4);
      for (const w of layout.waypoints) expect(Math.hypot(w.x - b.x, w.z - b.z)).toBeGreaterThan(1.6);
    }
  });

  it('건물 앞 기둥·화분·입간판이 서로 겹치지 않고 문 앞 길과 NPC 경로, 벤치를 막지 않는다', () => {
    for (const c of CATEGORIES) {
      const layout = buildStreetLayout(c.id);
      for (const l of layout.lots) {
        if (!l.gallery) continue;
        expectClearFrontage(l, l.gallery.exterior, layout.colliders, layout.bounds);
        for (const p of facadeColliders(l, l.gallery.exterior)) {
          if (p.type !== 'circle') continue;
          for (const b of layout.benches) expect(Math.hypot(p.x - b.x, p.z - b.z)).toBeGreaterThan(1.1 + p.r);
        }
      }
    }
  });

  it('모든 전시관은 자기 주제 거리에서 찾을 수 있다', () => {
    for (const g of listGalleries()) expect(findLotOfGallery(g)?.gallery?.id).toBe(g.id);
  });
});

describe('galleryLayout', () => {
  it('액자 슬롯은 10개이고 모두 벽에 붙어 방 안쪽을 본다', () => {
    expect(FRAME_SLOTS).toHaveLength(10);
    for (const s of FRAME_SLOTS) {
      const onWall = Math.abs(Math.abs(s.x) - ROOM.halfW) < 1e-6 || Math.abs(Math.abs(s.z) - ROOM.halfD) < 1e-6;
      expect(onWall).toBe(true);
      const v = viewPoint(s);
      expect(Math.abs(v.x)).toBeLessThan(ROOM.halfW);
      expect(Math.abs(v.z)).toBeLessThan(ROOM.halfD);
    }
  });

  it('벤치·화분·창이 작품 감상 자리와 문 앞을 막지 않는다', () => {
    const layout = buildGalleryLayout([]);
    expect(isBlocked(layout.defaultSpawn.x, layout.defaultSpawn.z, 0.4, layout.colliders, layout.bounds)).toBe(false);
    for (const s of FRAME_SLOTS) {
      const v = viewPoint(s);
      expect(isBlocked(v.x, v.z, 0.4, layout.colliders, layout.bounds)).toBe(false);
      // 안쪽 벽의 액자는 가운데 창과 겹치지 않는다
      if (s.nz === 1) expect(Math.abs(s.x - WINDOW.x) - FRAME.maxW / 2 - 0.4).toBeGreaterThan(WINDOW.width / 2);
    }
    for (const b of BENCHES) expect(Math.abs(b.x) + BENCH_SIZE.hw).toBeLessThan(ROOM.halfW - 3);
    for (const p of PLANTS) expect(Math.abs(p.x)).toBeLessThan(ROOM.halfW);
  });

  it('모든 시드 전시관의 내부 이동 그래프가 유효하다', () => {
    for (const g of listGalleries()) {
      const layout = buildGalleryLayout(g.artworks);
      expect(layout.waypoints.filter((w) => w.look)).toHaveLength(g.artworks.length);
      expectWalkableGraph(layout);
    }
  });

  it('작품이 10개 꽉 차도 이동 그래프가 유효하다', () => {
    const artworks = FRAME_SLOTS.map((_, i) => ({ id: `a${i}`, title: '', description: '', imageUrl: '', slot: i, sortOrder: i }));
    expectWalkableGraph(buildGalleryLayout(artworks));
  });
});
