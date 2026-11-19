import { describe, expect, it } from 'vitest';
import { buildGalleryLayout } from '../layouts/galleryLayout';
import { plazaLayout } from '../layouts/plazaLayout';
import { getGallery } from '../../data/galleries';
import { NpcSim, type NpcState } from './npcSim';

const DT = 1 / 30;

describe('NpcSim', () => {
  it('요청한 수만큼 NPC 를 만들고 외형·이름을 부여한다', () => {
    const sim = new NpcSim(plazaLayout.waypoints, 12, 7);
    expect(sim.npcs).toHaveLength(12);
    for (const n of sim.npcs) {
      expect(n.name.length).toBeGreaterThan(0);
      expect(n.shirt).toMatch(/^#/);
    }
    expect(new Set(sim.npcs.map((n) => n.shirt)).size).toBeGreaterThan(2);
  });

  it('NPC 마다 체형·헤어스타일·색 조합이 따로 정해지고 서로 섞이지 않는다', () => {
    const sim = new NpcSim(plazaLayout.waypoints, 12, 11);
    expect(new Set(sim.npcs.map((n) => n.bodyType))).toEqual(new Set(['male', 'female']));
    expect(new Set(sim.npcs.map((n) => n.hairStyle))).toEqual(new Set(['short', 'long']));
    const looks = sim.npcs.map((n) => [n.bodyType, n.hairStyle, n.shirt, n.pants, n.skin, n.hair, n.shoes].join('|'));
    expect(new Set(looks).size).toBeGreaterThan(8);
    // 시뮬레이션을 돌려도 외형은 바뀌지 않는다
    for (let i = 0; i < 300; i++) sim.update(DT);
    expect(sim.npcs.map((n) => [n.bodyType, n.hairStyle, n.shirt, n.pants, n.skin, n.hair, n.shoes].join('|'))).toEqual(looks);
    for (const n of sim.npcs) {
      for (const c of [n.shirt, n.pants, n.skin, n.hair, n.shoes]) expect(c).toMatch(/^#[0-9a-f]{6}$/);
      expect(n.gait).toBeGreaterThanOrEqual(0);
      expect(n.gait).toBeLessThan(0.3);
    }
  });

  it('같은 시드면 같은 결과를 낸다', () => {
    const a = new NpcSim(plazaLayout.waypoints, 8, 3);
    const b = new NpcSim(plazaLayout.waypoints, 8, 3);
    for (let i = 0; i < 600; i++) {
      a.update(DT);
      b.update(DT);
    }
    expect(a.npcs.map((n) => [n.x, n.z, n.state])).toEqual(b.npcs.map((n) => [n.x, n.z, n.state]));
  });

  it('광장에서 3분간 걸어도 광장 밖이나 분수 안으로 들어가지 않는다', () => {
    const sim = new NpcSim(plazaLayout.waypoints, 12, 11);
    const start = sim.npcs.map((n) => ({ x: n.x, z: n.z }));
    const seen = new Set<NpcState>();
    for (let i = 0; i < 30 * 180; i++) {
      sim.update(DT);
      for (const n of sim.npcs) {
        seen.add(n.state);
        const d = Math.hypot(n.x, n.z);
        expect(d).toBeLessThan(24);
        expect(d).toBeGreaterThan(5);
        expect(Number.isFinite(n.yaw)).toBe(true);
      }
    }
    // 모든 상태를 거치고, 실제로 이동한다.
    expect(seen).toEqual(new Set<NpcState>(['IDLE', 'WALK', 'LOOK_AT_ART']));
    const moved = sim.npcs.filter((n, i) => Math.hypot(n.x - start[i].x, n.z - start[i].z) > 2);
    expect(moved.length).toBeGreaterThan(8);
  });

  it('LOOK_AT_ART 상태에서는 감상 지점에 서서 작품 쪽을 바라본다', () => {
    const gallery = getGallery('world-landscapes')!;
    const layout = buildGalleryLayout(gallery.artworks);
    const sim = new NpcSim(layout.waypoints, 3, 5);
    let checked = 0;
    for (let i = 0; i < 30 * 120; i++) {
      sim.update(DT);
      for (const n of sim.npcs) {
        if (n.state !== 'LOOK_AT_ART' || n.timer > 1) continue;
        const wp = layout.waypoints[n.to];
        expect(wp.look).toBeDefined();
        const want = Math.atan2(wp.look!.x - n.x, wp.look!.z - n.z);
        const diff = Math.atan2(Math.sin(want - n.yaw), Math.cos(want - n.yaw));
        // 감상 시간이 최소 3초이므로 끝나기 1초 전에는 이미 작품을 향해 있어야 한다.
        expect(Math.abs(diff)).toBeLessThan(0.05);
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(0);
  });

  it('LOOK_AT_ART 다음에는 IDLE 을 거쳐 WALK 로 간다', () => {
    const gallery = getGallery('city-nights')!;
    const sim = new NpcSim(buildGalleryLayout(gallery.artworks).waypoints, 1, 9);
    const npc = sim.npcs[0];
    const transitions: string[] = [];
    let prev = npc.state;
    for (let i = 0; i < 30 * 240; i++) {
      sim.update(DT);
      if (npc.state !== prev) {
        transitions.push(`${prev}>${npc.state}`);
        prev = npc.state;
      }
    }
    expect(transitions).toContain('WALK>LOOK_AT_ART');
    expect(transitions).toContain('LOOK_AT_ART>IDLE');
    expect(transitions).toContain('IDLE>WALK');
    expect(transitions).not.toContain('LOOK_AT_ART>WALK');
  });

  it('지점이 없으면 NPC 를 만들지 않는다', () => {
    const sim = new NpcSim([], 5);
    expect(sim.npcs).toHaveLength(0);
    sim.update(DT);
  });
});
