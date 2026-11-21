import { beforeAll, describe, expect, it } from 'vitest';
import { CATEGORIES } from '../../data/categories';
import { listGalleries } from '../../data/galleries';
import { CHAR } from '../characterDims';
import { isBlocked, type Collider } from '../collision';
import { INFO_SIGN, signBoardParts } from '../signboard';
import { facadeColliders, facadeProps, facadeToWorld, type SceneLayout } from './common';
import { FRAME_SIZE_SPECS, wallFeaturesOf, type FramePlacement } from '@gallery-town/shared';
import { galleryFrames } from '../decorate';
import { NavGraph } from '../npc/nav';
import { artGroup, BENCH_SIZE, BENCHES, buildGalleryLayout, FRAME, FRAME_SLOTS, frameSpot, PLANTS, ROOM, viewPoint, WINDOW } from './galleryLayout';
import { FOUNTAIN_RADIUS, plazaLayout } from './plazaLayout';
import { buildStreetLayout, findLotOfGallery, STREET } from './streetLayout';
import { showExampleStreet } from '../../data/streets';

// 서버 없이 시험한다: 모든 거리를 예시 구성(번들된 큐레이터 전시관)으로 둔다 (0.17.3 부터 거리 구성은 들어갈 때 받으므로 명시한다)
beforeAll(() => CATEGORIES.forEach((c) => showExampleStreet(c.id)));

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

/** NPC 자리가 유효한지: 서는 곳이 걸을 수 있는 곳이고, 지점 그래프에 곧은 길로 이어져 있고, 어느 자리에서든 다른 모든 자리로 갈 수 있다. */
function expectReachableSpots(layout: SceneLayout) {
  const { spots, colliders, bounds } = layout;
  const nav = new NavGraph(layout);
  spots.forEach((s, i) => {
    expect(isBlocked(s.x, s.z, 0.3, colliders, bounds), `자리 ${i}(${s.kind} ${s.group}) 가 막혀 있음`).toBe(false);
    const node = nav.spotBase + i;
    expect(nav.links[node].length, `자리 ${i}(${s.kind}) 가 고립됨`).toBeGreaterThan(0);
    // 이어진 길이 장애물을 지나지 않는다
    for (const l of nav.links[node]) expect(nav.clear(nav.nodes[node], nav.nodes[l], 0.3), `자리 ${i}(${s.kind}) → ${l}`).toBe(true);
    if (s.kind === 'sit' || s.kind === 'door' || s.kind === 'gate') expect(s.inner, `자리 ${i}(${s.kind})`).toBeDefined();
    if (s.kind === 'view' || s.kind === 'look' || s.kind === 'rest') expect(s.face, `자리 ${i}(${s.kind})`).toBeDefined();
  });
  // 자리끼리 겹치지 않는다 (두 NPC 가 붙어 서지 않게)
  spots.forEach((a, i) => {
    for (const b of spots.slice(i + 1)) expect(Math.hypot(a.x - b.x, a.z - b.z), `${a.kind} ${a.group} / ${b.kind} ${b.group}`).toBeGreaterThan(0.8);
  });
  for (let i = 1; i < nav.nodes.length; i++) expect(nav.route(0, i), `노드 0 → ${i}`).not.toBeNull();
  // 걸어가는 길의 모든 구간이 장애물을 지나지 않는다 (자리마다 다른 자리 몇 곳으로)
  for (let i = 0; i < spots.length; i++) {
    for (const j of [(i + 1) % spots.length, (i * 7 + 3) % spots.length]) {
      if (i === j) continue;
      const path = nav.walkPath(spots[i].x, spots[i].z, nav.spotBase + i, nav.spotBase + j, 0.4);
      expect(path).not.toBeNull();
      let from = { x: spots[i].x, z: spots[i].z };
      for (const p of path!) {
        expect(nav.clear(from, p, 0.28), `자리 ${i} → ${j} 의 길`).toBe(true);
        from = p;
      }
      expect(from.x).toBe(spots[j].x);
      expect(from.z).toBe(spots[j].z);
    }
  }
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

  it('NPC 자리(분수·벤치·문·거리 입구)가 유효하고 서로 이어져 있다', () => {
    expectReachableSpots(plazaLayout);
    const kinds = (kind: string) => plazaLayout.spots.filter((s) => s.kind === kind);
    expect(kinds('rest').length).toBeGreaterThanOrEqual(6);
    expect(kinds('sit')).toHaveLength(plazaLayout.benches.length * 2);
    expect(kinds('door')).toHaveLength(plazaLayout.buildings.length);
    expect(kinds('look')).toHaveLength(plazaLayout.buildings.length * 2);
    expect(kinds('gate')).toHaveLength(plazaLayout.gates.length);
    // 분수 앞 자리는 물 쪽을 보고, 안내판 둘레와 시작 지점에는 없다
    for (const s of kinds('rest')) {
      expect(Math.hypot(s.x, s.z)).toBeGreaterThan(FOUNTAIN_RADIUS + 0.8);
      for (const k of plazaLayout.keepClear) expect(Math.hypot(s.x - k.x, s.z - k.z)).toBeGreaterThanOrEqual(k.r);
    }
    // 앉는 자리는 벤치 위, 다가서는 자리는 벤치 밖
    for (const s of kinds('sit')) {
      expect(isBlocked(s.inner!.x, s.inner!.z, 0, plazaLayout.colliders, plazaLayout.bounds)).toBe(true);
      expect(isBlocked(s.x, s.z, CHAR.radius, plazaLayout.colliders, plazaLayout.bounds)).toBe(false);
    }
    // 건물을 바라보는 자리는 문 앞 길(폭 2.6m)과 입간판 앞을 비켜 선다
    for (const b of plazaLayout.buildings) {
      const sign = facadeToWorld(b, facadeProps(b.gallery.exterior).standSign);
      const looks = plazaLayout.spots.filter((s) => s.kind === 'look' && s.group === `gallery:${b.gallery.id}`);
      expect(looks).toHaveLength(2);
      for (const s of looks) {
        expect(Math.hypot(s.x - sign.x, s.z - sign.z)).toBeGreaterThan(2);
        // 문과 복귀 위치를 잇는 선에서 1.3m 넘게 떨어져 있다
        const ux = (b.spawn.x - b.door.x) / Math.hypot(b.spawn.x - b.door.x, b.spawn.z - b.door.z);
        const uz = (b.spawn.z - b.door.z) / Math.hypot(b.spawn.x - b.door.x, b.spawn.z - b.door.z);
        expect(Math.abs((s.x - b.door.x) * uz - (s.z - b.door.z) * ux)).toBeGreaterThan(1.3);
      }
    }
  });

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
      expectReachableSpots(layout);
      expect(layout.spots.filter((s) => s.kind === 'door')).toHaveLength(5);
      expect(layout.spots.filter((s) => s.kind === 'sit')).toHaveLength(layout.benches.length * 2);
      expect(layout.spots.filter((s) => s.kind === 'gate')).toHaveLength(1);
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

  it('모든 시드 전시관의 내부 이동 그래프와 감상 자리가 유효하다', () => {
    for (const g of listGalleries()) {
      const frames = galleryFrames(g);
      const layout = buildGalleryLayout(g.artworks, frames, wallFeaturesOf(g.interiorTheme));
      expectReachableSpots(layout);
      const views = layout.spots.filter((s) => s.kind === 'view');
      for (const a of g.artworks) {
        const p = frames[a.id];
        const wall = frameSpot(p);
        // 모든 작품에 감상 자리가 하나 이상 있다 (위아래로 건 액자는 자리를 같이 쓴다)
        const mine = views.filter((s) => s.group === artGroup(p));
        expect(mine.length, `${g.id} ${a.id}`).toBeGreaterThanOrEqual(1);
        const center = viewPoint(wall, p.size);
        for (const s of mine) {
          // 위아래로 건 액자 묶음은 먼저 건 액자를 기준으로 선다 (벽 위의 자리가 5cm 안팎 다를 수 있다)
          if (s.face!.x !== wall.x || s.face!.z !== wall.z) continue;
          const fromWall = Math.abs((s.x - wall.x) * wall.nx + (s.z - wall.z) * wall.nz);
          const want = Math.hypot(center.x - wall.x, center.z - wall.z);
          const side = Math.abs((s.x - wall.x) * wall.nz - (s.z - wall.z) * wall.nx);
          if (side > 0.01) {
            // 좌우 자리: 벽에서 떨어진 거리는 크기를 따르고(그 크기의 감상 거리 언저리), 명패 폭 바깥에 선다
            expect(fromWall, `${g.id} ${a.id}`).toBeGreaterThan(want - 0.3);
            expect(fromWall, `${g.id} ${a.id}`).toBeLessThan(want + 0.3);
            expect(side).toBeGreaterThan(FRAME_SIZE_SPECS[p.size].plaque.w / 2 + 0.3);
          } else {
            // 좌우에 설 수 없는 작품(모서리·문 옆): 명패를 읽는 자리(2~4m)보다 뒤로 물러나 본다
            expect(fromWall, `${g.id} ${a.id}`).toBeGreaterThan(4.3);
            expect(fromWall, `${g.id} ${a.id}`).toBeLessThan(5.6);
          }
        }
      }
      // 어느 감상 자리도 플레이어가 서는 자리(다른 작품의 한가운데 앞 포함)와 겹치지 않고, 문 앞 통로를 막지 않는다
      for (const s of views) {
        for (const a of g.artworks) {
          const c = viewPoint(frameSpot(frames[a.id]), frames[a.id].size);
          expect(Math.hypot(c.x - s.x, c.z - s.z), `${g.id}`).toBeGreaterThan(0.9);
        }
        expect(Math.abs(s.x) < 1.5 && s.z > 6.9, `${g.id}: 문 앞`).toBe(false);
        expect(Math.hypot(s.x - layout.defaultSpawn.x, s.z - layout.defaultSpawn.z)).toBeGreaterThan(1.2);
      }
    }
  });

  it('감상 거리(벽에서 4m 이내)에서 정면으로 볼 때, 관람객이 머무는 자리는 작품 명패로 가는 시선을 막지 않는다', () => {
    /** 점 p 에서 선분 a-b 까지의 거리 */
    const distToSegment = (p: { x: number; z: number }, a: { x: number; z: number }, b: { x: number; z: number }) => {
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.z - a.z) * dz) / (dx * dx + dz * dz || 1)));
      return Math.hypot(a.x + dx * t - p.x, a.z + dz * t - p.z);
    };
    for (const g of listGalleries()) {
      const frames = galleryFrames(g);
      const layout = buildGalleryLayout(g.artworks, frames, wallFeaturesOf(g.interiorTheme));
      // NPC 가 머무는 곳: 감상 자리, 창 앞, 벤치에 앉은 자리 (문은 지나가기만 한다)
      const stands = layout.spots.filter((s) => s.kind !== 'door').map((s) => (s.kind === 'sit' ? s.inner! : { x: s.x, z: s.z }));
      for (const a of g.artworks) {
        const p = frames[a.id];
        const wall = frameSpot(p);
        const half = FRAME_SIZE_SPECS[p.size].plaque.w / 2;
        // 벽을 따라가는 방향
        const tx = wall.nz;
        const tz = -wall.nx;
        for (const d of [2, 3, 4]) {
          for (const side of [-0.5, 0, 0.5]) {
            const eye = { x: wall.x + wall.nx * d + tx * side, z: wall.z + wall.nz * d + tz * side };
            for (const end of [-half, 0, half]) {
              const target = { x: wall.x + tx * end, z: wall.z + tz * end };
              // 캐릭터의 머리 반지름(0.36m)만큼 시선에서 떨어져 있어야 한다
              for (const st of stands) expect(distToSegment(st, eye, target), `${g.id} ${a.id}: (${st.x.toFixed(1)}, ${st.z.toFixed(1)}) 가 ${d}m 앞의 시선을 막음`).toBeGreaterThan(CHAR.headRx);
            }
          }
        }
      }
    }
  });

  it('작품이 10개 꽉 차도, 작품이 하나도 없어도 이동 그래프가 유효하다', () => {
    const artworks = FRAME_SLOTS.map((_, i) => ({ id: `a${i}`, title: '', description: '', kind: 'photo' as const, imageUrl: '', slot: i, sortOrder: i }));
    const full = buildGalleryLayout(artworks);
    expectWalkableGraph({ ...full, waypoints: full.waypoints.map((w, i) => ({ ...w, links: new NavGraph(full).links[i].filter((l) => l < full.waypoints.length) })) });
    expectReachableSpots(full);
    expect(new Set(full.spots.filter((s) => s.kind === 'view').map((s) => s.group)).size).toBe(10);
    const empty = buildGalleryLayout([]);
    expectReachableSpots(empty);
    expect(empty.spots.filter((s) => s.kind === 'view')).toHaveLength(0);
    expect(empty.spots.filter((s) => s.kind === 'sit')).toHaveLength(BENCHES.length * 2);
    expect(empty.spots.filter((s) => s.kind === 'door')).toHaveLength(1);
  });

  it('창이 있는 테마에는 창밖을 보는 자리가 있다', () => {
    expect(buildGalleryLayout([], undefined, { window: true }).spots.filter((s) => s.kind === 'look')).toHaveLength(1);
    expect(buildGalleryLayout([], undefined, { window: false }).spots.filter((s) => s.kind === 'look')).toHaveLength(0);
  });

  it('감상 자리는 액자 크기와 위치를 따른다: 큰 작품일수록 멀리, 위아래로 건 액자는 한 자리, 벽 끝·문 옆에서는 설 수 있는 쪽만', () => {
    const at = (frames: FramePlacement[]) => {
      const artworks = frames.map((_, i) => ({ id: `a${i}`, title: '', description: '', kind: 'photo' as const, imageUrl: '', slot: i, sortOrder: i }));
      return buildGalleryLayout(artworks, Object.fromEntries(frames.map((f, i) => [`a${i}`, f]))).spots.filter((s) => s.kind === 'view');
    };
    const one = (size: FramePlacement['size'], wallId: FramePlacement['wallId'] = 'left', x = 0): FramePlacement => ({ wallId, size, position: { x, y: FRAME_SIZE_SPECS[size].centerY }, rotation: 0 });
    // 왼쪽 벽 가운데에 하나씩: 크기가 클수록 벽에서 멀다
    const dist = (['small', 'medium', 'large', 'hero'] as const).map((size) => {
      const spots = at([one(size)]);
      expect(spots, size).toHaveLength(2);
      // 좌우 자리는 서로 반대편에 있다
      expect(Math.sign(spots[0].z) * Math.sign(spots[1].z)).toBe(-1);
      return Math.min(...spots.map((s) => s.x + 7));
    });
    expect(dist[0]).toBeLessThan(dist[1]);
    expect(dist[1]).toBeLessThan(dist[2]);
    expect(dist[2]).toBeLessThan(dist[3]);
    expect(dist[0]).toBeGreaterThan(1.6);
    expect(dist[3]).toBeGreaterThan(3.5);
    // 작은 액자를 위아래로: 자리는 한 묶음
    const stacked = at([
      { ...one('small'), position: { x: 0, y: 1.4 } },
      { ...one('small'), position: { x: 0, y: 3.2 } },
    ]);
    expect(new Set(stacked.map((s) => s.group)).size).toBe(1);
    expect(stacked).toHaveLength(2);
    // 문 옆(문 쪽 벽)의 액자: 문 앞 통로 쪽으로는 서지 않는다
    const byDoor = at([one('small', 'front', 2.4), one('medium', 'front', -4.2)]);
    expect(byDoor.length).toBeGreaterThanOrEqual(2);
    for (const s of byDoor) expect(Math.abs(s.x)).toBeGreaterThan(1.5);
    // 벽 끝(모서리 화분 옆)의 액자도 자리가 있다
    const corner = at([one('medium', 'left', -7.8), one('medium', 'back', 5)]);
    expect(new Set(corner.map((s) => s.group)).size).toBe(2);
  });
});
