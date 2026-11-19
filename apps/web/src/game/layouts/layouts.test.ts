import { describe, expect, it } from 'vitest';
import { CATEGORIES } from '../../data/categories';
import { listGalleries } from '../../data/galleries';
import { isBlocked } from '../collision';
import type { SceneLayout } from './common';
import { BENCH_SIZE, BENCHES, buildGalleryLayout, FRAME, FRAME_SLOTS, PLANTS, ROOM, viewPoint, WINDOW } from './galleryLayout';
import { plazaLayout } from './plazaLayout';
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
});

describe('streetLayout', () => {
  it('모든 주제 거리에 그 주제의 전시관이 배치된다', () => {
    for (const c of CATEGORIES) {
      const layout = buildStreetLayout(c.id);
      const placed = layout.lots.filter((l) => l.gallery);
      expect(placed.length).toBe(2);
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
