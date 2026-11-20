import { describe, expect, it } from 'vitest';
import type { Collider } from '../collision';
import type { SceneLayout } from '../layouts/common';
import { buildGalleryLayout } from '../layouts/galleryLayout';
import { plazaLayout } from '../layouts/plazaLayout';
import { NavGraph, segmentClear } from './nav';

const room = { type: 'rect' as const, minX: -5, maxX: 5, minZ: -5, maxZ: 5 };
const pillar: Collider = { type: 'circle', x: 0, z: 0, r: 1 };

describe('segmentClear', () => {
  it('장애물을 지나는 선과 경계 밖으로 나가는 선은 막힌 것으로 본다', () => {
    expect(segmentClear(-3, 0, 3, 0, 0.4, [pillar], room)).toBe(false);
    expect(segmentClear(-3, 2, 3, 2, 0.4, [pillar], room)).toBe(true);
    // 장애물에 닿지는 않지만 여유 거리 안으로 스친다
    expect(segmentClear(-3, 1.2, 3, 1.2, 0.4, [pillar], room)).toBe(false);
    expect(segmentClear(-3, 2, 6, 2, 0.4, [], room)).toBe(false);
  });
});

describe('NavGraph', () => {
  // 기둥 둘레의 네 지점 고리 + 기둥 건너편의 자리 둘
  const stage: Pick<SceneLayout, 'kind' | 'waypoints' | 'spots' | 'colliders' | 'bounds'> = {
    kind: 'plaza',
    bounds: room,
    colliders: [pillar],
    waypoints: [
      { x: -3, z: -3, links: [1, 3] },
      { x: 3, z: -3, links: [0, 2] },
      { x: 3, z: 3, links: [1, 3] },
      { x: -3, z: 3, links: [2, 0] },
    ],
    spots: [
      { kind: 'rest', x: -2.2, z: 0, face: { x: 0, z: 0 }, group: 'a' },
      { kind: 'rest', x: 2.2, z: 0, face: { x: 0, z: 0 }, group: 'b' },
    ],
  };

  it('자리는 곧게 갈 수 있는 가까운 지점에 붙고, 기둥을 돌아가는 길을 찾는다', () => {
    const nav = new NavGraph(stage);
    expect(nav.spotBase).toBe(4);
    expect(nav.links[4].sort()).toEqual([0, 3]);
    expect(nav.links[5].sort()).toEqual([1, 2]);
    const route = nav.route(4, 5)!;
    expect(route[0]).toBe(4);
    expect(route[route.length - 1]).toBe(5);
    expect(route).toHaveLength(4);
    const path = nav.walkPath(-2.2, 0, 4, 5)!;
    let from = { x: -2.2, z: 0 };
    for (const p of path) {
      expect(nav.clear(from, p, 0.4)).toBe(true);
      from = p;
    }
    expect(from).toEqual({ x: 2.2, z: 0 });
  });

  it('곧게 갈 수 있으면 중간 지점을 건너뛴다', () => {
    const nav = new NavGraph({ ...stage, colliders: [] });
    // 장애물이 없으면 지점을 거치지 않고 바로 간다
    expect(nav.walkPath(-2.2, 0, 4, 5)).toEqual([{ x: 2.2, z: 0 }]);
  });

  it('오른쪽으로 비켜 걷는다: 중간 점만 옮기고 목적지는 그대로', () => {
    const nav = new NavGraph(stage);
    const straight = nav.walkPath(-2.2, 0, 4, 5, 0)!;
    const shifted = nav.walkPath(-2.2, 0, 4, 5, 0.4)!;
    expect(shifted).toHaveLength(straight.length);
    expect(shifted[shifted.length - 1]).toEqual(straight[straight.length - 1]);
    expect(Math.hypot(shifted[0].x - straight[0].x, shifted[0].z - straight[0].z)).toBeCloseTo(0.4, 5);
  });

  it('가장 가까운 노드는 장애물 너머의 것보다 곧게 갈 수 있는 것을 고른다', () => {
    const nav = new NavGraph(stage);
    expect(nav.nearest(-2.4, 0.2)).toBe(4);
    expect(nav.nearest(3, 2.6, true)).toBe(2);
  });

  it('전시관: 서로 보이는 자리끼리 바로 잇고, 벤치는 돌아간다', () => {
    const layout = buildGalleryLayout([]);
    const nav = new NavGraph(layout);
    // 벤치 양쪽의 통로 지점 (-3.3, -0.3) 과 (3.3, -0.3) 은 사이에 가구가 없어 바로 이어진다
    const left = layout.waypoints.findIndex((w) => w.x === -3.3 && w.z === -0.3);
    const right = layout.waypoints.findIndex((w) => w.x === 3.3 && w.z === -0.3);
    expect(nav.links[left]).toContain(right);
    // 방 가운데 줄의 위아래 지점은 벤치가 가로막아 바로 이어지지 않는다
    const mid = layout.waypoints.findIndex((w) => w.x === 0 && w.z === -0.3);
    const back = layout.waypoints.findIndex((w) => w.x === 0 && w.z === -6.4);
    expect(nav.links[mid]).not.toContain(back);
    expect(nav.route(mid, back)!.length).toBeGreaterThan(2);
  });

  it('광장: 어느 자리에서 어느 자리로든 길이 있다', () => {
    const nav = new NavGraph(plazaLayout);
    for (let i = 0; i < nav.nodes.length; i++) expect(nav.route(i, (i * 13 + 5) % nav.nodes.length)).not.toBeNull();
  });
});
