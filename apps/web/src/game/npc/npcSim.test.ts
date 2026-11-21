import { beforeAll, describe, expect, it } from 'vitest';
import { legacyPlacement, wallFeaturesOf, type FramePlacement } from '@gallery-town/shared';
import { getGallery, listGalleries } from '../../data/galleries';
import type { Gallery } from '../../data/types';
import { isBlocked } from '../collision';
import { galleryFrames } from '../decorate';
import type { SceneLayout } from '../layouts/common';
import { buildGalleryLayout, frameSpot, viewPoint } from '../layouts/galleryLayout';
import { FOUNTAIN_RADIUS, plazaLayout } from '../layouts/plazaLayout';
import { buildStreetLayout } from '../layouts/streetLayout';
import { NpcSim, type Npc, type NpcState } from './npcSim';
import { CATEGORIES } from '../../data/categories';
import { showExampleStreet } from '../../data/streets';

// 서버 없이 시험한다: 모든 거리를 예시 구성(번들된 큐레이터 전시관)으로 둔다 (0.17.3 부터 거리 구성은 들어갈 때 받으므로 명시한다)
beforeAll(() => CATEGORIES.forEach((c) => showExampleStreet(c.id)));

const DT = 1 / 30;
const ALL_STATES: NpcState[] = ['IDLE', 'WALK', 'LOOK_AROUND', 'LOOK_AT_ART', 'REST', 'SIT', 'ENTER', 'AWAY', 'EXIT'];
const lookOf = (n: Npc) => [n.bodyType, n.hairStyle, n.shirt, n.pants, n.skin, n.hair, n.shoes].join('|');
const layoutOf = (g: Gallery) => buildGalleryLayout(g.artworks, galleryFrames(g), wallFeaturesOf(g.interiorTheme));
/** 서 있거나 걷는 중(가구에 앉거나 문을 지나는 중이 아님)인지 */
const onFoot = (n: Npc) => !n.hidden && n.sit === 0 && n.state !== 'ENTER' && n.state !== 'EXIT';

/** 시뮬레이션을 돌리며 매 틱 검사한다 */
function run(sim: NpcSim, seconds: number, each?: (tick: number) => void, player?: { x: number; z: number }) {
  for (let i = 0; i < seconds * 30; i++) {
    sim.update(DT, player);
    each?.(i);
  }
}

/** 걸어 다니는 NPC 가 벽·가구·건물 안에 들어가지 않는다 */
function expectOutOfObstacles(sim: NpcSim, layout: SceneLayout) {
  for (const n of sim.npcs) {
    if (!onFoot(n)) continue;
    expect(isBlocked(n.x, n.z, 0.25, layout.colliders, layout.bounds), `${n.name} (${n.state}) 가 ${n.x.toFixed(2)}, ${n.z.toFixed(2)} 에서 장애물과 겹침`).toBe(false);
  }
}

describe('NpcSim — 마을', () => {
  it('요청한 수만큼 NPC 를 만들고 외형·이름을 부여한다', () => {
    const sim = new NpcSim(plazaLayout, 12, 7);
    expect(sim.npcs).toHaveLength(12);
    for (const n of sim.npcs) {
      expect(n.name.length).toBeGreaterThan(0);
      expect(n.shirt).toMatch(/^#/);
      // 실제 접속자와 구분되는 표시
      expect(n.actor).toBe('npc');
    }
    expect(new Set(sim.npcs.map((n) => n.shirt)).size).toBeGreaterThan(2);
    // 한 장면 안에서 이름이 겹치지 않는다
    expect(new Set(sim.npcs.map((n) => n.name)).size).toBe(12);
  });

  it('NPC 마다 체형·헤어스타일·색 조합이 따로 정해지고 서로 섞이지 않는다', () => {
    const sim = new NpcSim(plazaLayout, 14, 11);
    expect(new Set(sim.npcs.map((n) => n.bodyType))).toEqual(new Set(['male', 'female']));
    expect(new Set(sim.npcs.map((n) => n.hairStyle))).toEqual(new Set(['short', 'long']));
    const looks = sim.npcs.map(lookOf);
    // 똑같이 생긴 NPC 가 없고, 상의 색이 고루 퍼진다
    expect(new Set(looks).size).toBe(14);
    expect(new Set(sim.npcs.map((n) => n.shirt)).size).toBeGreaterThanOrEqual(8);
    expect(new Set(sim.npcs.map((n) => n.hair)).size).toBeGreaterThanOrEqual(6);
    // 시뮬레이션을 돌려도 외형은 바뀌지 않는다
    run(sim, 10);
    expect(sim.npcs.map(lookOf)).toEqual(looks);
    for (const n of sim.npcs) {
      for (const c of [n.shirt, n.pants, n.skin, n.hair, n.shoes]) expect(c).toMatch(/^#[0-9a-f]{6}$/);
      expect(n.gait).toBeGreaterThanOrEqual(0);
      expect(n.gait).toBeLessThan(0.3);
    }
  });

  it('걷는 속도와 성격이 NPC 마다 다르다', () => {
    const sim = new NpcSim(plazaLayout, 12, 5);
    expect(new Set(sim.npcs.map((n) => n.speed.toFixed(2))).size).toBeGreaterThan(8);
    expect(new Set(sim.npcs.map((n) => n.traits.patience.toFixed(2))).size).toBeGreaterThan(8);
    for (const n of sim.npcs) {
      expect(n.speed).toBeGreaterThanOrEqual(1.15);
      expect(n.speed).toBeLessThanOrEqual(1.95);
    }
  });

  it('같은 시드면 같은 결과를 낸다', () => {
    const a = new NpcSim(plazaLayout, 8, 3);
    const b = new NpcSim(plazaLayout, 8, 3);
    run(a, 20);
    run(b, 20);
    expect(a.npcs.map((n) => [n.x, n.z, n.state])).toEqual(b.npcs.map((n) => [n.x, n.z, n.state]));
  });

  it('광장에서 6분간: 광장 밖·분수 안·건물과 소품 안으로 들어가지 않고, 모든 행동을 한다', () => {
    const sim = new NpcSim(plazaLayout, 14, 11);
    const start = sim.npcs.map((n) => ({ x: n.x, z: n.z }));
    const seen = new Set<NpcState>();
    const plans = new Set<string>();
    run(sim, 360, (tick) => {
      for (const n of sim.npcs) {
        seen.add(n.state);
        plans.add(n.lastPlan);
        expect(Number.isFinite(n.yaw) && Number.isFinite(n.x) && Number.isFinite(n.z)).toBe(true);
        if (n.hidden) continue;
        const d = Math.hypot(n.x, n.z);
        expect(d).toBeLessThan(30);
        expect(d).toBeGreaterThan(FOUNTAIN_RADIUS + 0.4);
      }
      if (tick % 5 === 0) expectOutOfObstacles(sim, plazaLayout);
    });
    expect(seen).toEqual(new Set(ALL_STATES));
    for (const plan of ['stroll', 'look', 'rest', 'sit', 'enter', 'leave', 'lookAround']) expect(plans, plan).toContain(plan);
    const moved = sim.npcs.filter((n, i) => Math.hypot(n.x - start[i].x, n.z - start[i].z) > 2);
    expect(moved.length).toBeGreaterThan(8);
  });

  it('한 자리에 둘이 서지 않고, 서 있는 NPC 끼리 겹치지 않는다', () => {
    const sim = new NpcSim(plazaLayout, 14, 23);
    let closest = Infinity;
    run(sim, 240, (tick) => {
      if (tick % 6 !== 0) return;
      const goals = sim.npcs.filter((n) => n.goal >= 0).map((n) => n.goal);
      expect(new Set(goals).size, '같은 자리를 둘이 잡음').toBe(goals.length);
      // 자리를 잡고 서 있는 NPC 만 본다 (걷는 중, 문을 지나는 중, 비좁아서 곧 자리를 뜨려는 NPC 는 뺀다)
      const standing = sim.npcs.filter((n) => !n.hidden && n.state !== 'WALK' && n.state !== 'ENTER' && n.state !== 'EXIT' && !n.moveOn);
      for (let a = 0; a < standing.length; a++) {
        for (let b = a + 1; b < standing.length; b++) closest = Math.min(closest, Math.hypot(standing[a].x - standing[b].x, standing[a].z - standing[b].z));
      }
    });
    // 캐릭터의 몸통 지름(0.72m)보다 가깝게 서지 않는다
    expect(closest).toBeGreaterThan(0.72);
  });

  it('모두가 같은 때에 같은 행동을 하지 않는다', () => {
    const sim = new NpcSim(plazaLayout, 14, 31);
    let mostSame = 0;
    let samples = 0;
    let variety = 0;
    run(sim, 180, (tick) => {
      if (tick % 30 !== 0) return;
      const counts = new Map<NpcState, number>();
      for (const n of sim.npcs) counts.set(n.state, (counts.get(n.state) ?? 0) + 1);
      mostSame = Math.max(mostSame, ...counts.values());
      variety += counts.size;
      samples++;
    });
    // 한 가지 상태에 몰려 있는 순간이 없고, 평균적으로 네 가지 이상의 행동이 함께 보인다
    expect(mostSame).toBeLessThan(14);
    expect(variety / samples).toBeGreaterThan(4);
  });

  it('전시관에 들어가면 장면에서 사라졌다가 같은 문으로 걸어 나온다 (동시에 자리를 비우는 수는 제한)', () => {
    const sim = new NpcSim(plazaLayout, 12, 11);
    const doors = plazaLayout.spots.map((s, i) => ({ s, i })).filter((d) => d.s.kind === 'door' || d.s.kind === 'gate');
    let entered = 0;
    let exited = 0;
    const prev = sim.npcs.map((n) => n.state);
    run(sim, 420, () => {
      expect(sim.awayCount).toBeLessThanOrEqual(3);
      sim.npcs.forEach((n, k) => {
        if (n.state !== prev[k]) {
          if (n.state === 'AWAY') {
            entered++;
            // 문 안쪽에서 사라졌다
            const door = plazaLayout.spots[n.door];
            expect(Math.hypot(n.x - door.inner!.x, n.z - door.inner!.z)).toBeLessThan(0.01);
            expect(n.hidden).toBe(true);
            expect(n.fade).toBe(0);
          }
          if (prev[k] === 'AWAY') {
            expect(n.state).toBe('EXIT');
            exited++;
            // 들어간 문의 안쪽에서 나타나 옅은 상태로 시작한다
            const door = plazaLayout.spots[n.goal];
            expect(doors.some((d) => d.i === n.goal)).toBe(true);
            expect(Math.hypot(n.x - door.inner!.x, n.z - door.inner!.z)).toBeLessThan(0.2);
            expect(n.fade).toBeLessThan(0.3);
            expect(n.goal).toBe(n.door);
          }
          if (prev[k] === 'EXIT') expect(n.fade).toBe(1);
          prev[k] = n.state;
        }
        // 걸어 들어가는 동안 옅어지기만 한다
        if (n.state === 'ENTER' || n.state === 'EXIT') {
          expect(n.fade).toBeGreaterThanOrEqual(0);
          expect(n.fade).toBeLessThanOrEqual(1);
        }
      });
    });
    expect(entered).toBeGreaterThan(3);
    expect(exited).toBeGreaterThan(3);
  });

  it('벤치에는 벤치 앞에서 돌아선 뒤 앉고, 앉은 자리는 벤치 위다', () => {
    const sim = new NpcSim(plazaLayout, 14, 11);
    let sat = 0;
    run(sim, 300, () => {
      for (const n of sim.npcs) {
        if (n.state !== 'SIT' || n.sit < 1) continue;
        const spot = plazaLayout.spots[n.goal];
        expect(spot.kind).toBe('sit');
        expect(Math.hypot(n.x - spot.inner!.x, n.z - spot.inner!.z)).toBeLessThan(0.01);
        const diff = Math.atan2(Math.sin(spot.yaw! - n.yaw), Math.cos(spot.yaw! - n.yaw));
        expect(Math.abs(diff)).toBeLessThan(0.1);
        expect(n.seatY).toBeGreaterThan(0.4);
        sat++;
      }
    });
    expect(sat).toBeGreaterThan(0);
  });

  it('플레이어가 서 있는 자리는 고르지 않고, 걸을 때 플레이어를 비켜 간다', () => {
    const sim = new NpcSim(plazaLayout, 14, 11);
    // 분수 앞 쉬는 자리 하나에 플레이어가 서 있다
    const spot = plazaLayout.spots.find((s) => s.kind === 'rest')!;
    const player = { x: spot.x, z: spot.z };
    let nearest = Infinity;
    run(
      sim,
      240,
      (tick) => {
        // 처음 자리를 나눠 줄 때는 플레이어를 모르므로 조금 지난 뒤부터 본다
        if (tick < 30 * 40) return;
        for (const n of sim.npcs) {
          if (n.hidden) continue;
          const d = Math.hypot(n.x - player.x, n.z - player.z);
          if (n.state !== 'WALK') nearest = Math.min(nearest, d);
        }
      },
      player,
    );
    expect(nearest).toBeGreaterThan(0.9);
  });

  it('멀리 있는 NPC 는 드문드문 갱신해도 같은 규칙을 지킨다', () => {
    const layout = buildStreetLayout('photo');
    const sim = new NpcSim(layout, 7, 4);
    const start = sim.npcs.map((n) => ({ x: n.x, z: n.z }));
    for (const n of sim.npcs) n.far = true;
    const seen = new Set<NpcState>();
    run(sim, 300, (tick) => {
      for (const n of sim.npcs) seen.add(n.state);
      if (tick % 5 === 0) expectOutOfObstacles(sim, layout);
    });
    expect(seen.has('WALK') && seen.has('AWAY') && seen.has('SIT')).toBe(true);
    expect(sim.npcs.filter((n, i) => Math.hypot(n.x - start[i].x, n.z - start[i].z) > 2).length).toBeGreaterThan(3);
  });

  it('모든 주제 거리에서 5분간 길 밖이나 건물·소품 안으로 들어가지 않는다', () => {
    for (const category of ['photo', 'illustration', 'travel', 'pets', 'family', 'free'] as const) {
      const layout = buildStreetLayout(category);
      const sim = new NpcSim(layout, 7, 9);
      const seen = new Set<NpcState>();
      run(sim, 300, (tick) => {
        for (const n of sim.npcs) seen.add(n.state);
        if (tick % 5 === 0) expectOutOfObstacles(sim, layout);
      });
      expect(seen.has('ENTER') && seen.has('EXIT') && seen.has('LOOK_AT_ART')).toBe(true);
    }
  });

  it('지점이 없으면 NPC 를 만들지 않는다', () => {
    const sim = new NpcSim({ kind: 'plaza', waypoints: [], spots: [], colliders: [], bounds: { type: 'circle', r: 10 }, keepClear: [] }, 5);
    expect(sim.npcs).toHaveLength(0);
    sim.update(DT);
  });
});

describe('NpcSim — 전시관 내부', () => {
  it('LOOK_AT_ART 상태에서는 감상 자리에 서서 작품의 가운데를 바라본다', () => {
    const gallery = getGallery('world-landscapes')!;
    const layout = layoutOf(gallery);
    const sim = new NpcSim(layout, 3, 5);
    let checked = 0;
    run(sim, 120, () => {
      for (const n of sim.npcs) {
        if (n.state !== 'LOOK_AT_ART' || n.timer > 1) continue;
        const spot = layout.spots[n.goal];
        expect(spot.face).toBeDefined();
        expect(Math.hypot(n.x - spot.x, n.z - spot.z)).toBeLessThan(0.01);
        const want = Math.atan2(spot.face!.x - n.x, spot.face!.z - n.z);
        const diff = Math.atan2(Math.sin(want - n.yaw), Math.cos(want - n.yaw));
        // 감상 시간이 최소 2.6초이므로 끝나기 1초 전에는 이미 작품을 향해 있어야 한다.
        expect(Math.abs(diff)).toBeLessThan(0.05);
        checked++;
      }
    });
    expect(checked).toBeGreaterThan(0);
  });

  it('LOOK_AT_ART 다음에는 IDLE 을 거쳐 WALK 로 간다', () => {
    const gallery = getGallery('city-nights')!;
    const sim = new NpcSim(layoutOf(gallery), 1, 9);
    const npc = sim.npcs[0];
    const transitions: string[] = [];
    let prev = npc.state;
    run(sim, 240, () => {
      if (npc.state !== prev) {
        transitions.push(`${prev}>${npc.state}`);
        prev = npc.state;
      }
    });
    expect(transitions).toContain('WALK>LOOK_AT_ART');
    expect(transitions).toContain('LOOK_AT_ART>IDLE');
    expect(transitions).toContain('IDLE>WALK');
    expect(transitions).not.toContain('LOOK_AT_ART>WALK');
  });

  it('모든 시드 전시관에서 4분간: 벽·벤치·화분을 지나지 않고, 플레이어의 감상 자리(액자 한가운데 앞)를 차지하지 않는다', () => {
    for (const gallery of listGalleries()) {
      const layout = layoutOf(gallery);
      const frames = galleryFrames(gallery);
      const centers = gallery.artworks.map((a) => viewPoint(frameSpot(frames[a.id]), frames[a.id].size));
      const sim = new NpcSim(layout, 4, 13);
      const viewed = new Set<string>();
      run(sim, 240, (tick) => {
        if (tick % 4 !== 0) return;
        expectOutOfObstacles(sim, layout);
        for (const n of sim.npcs) {
          if (n.hidden) continue;
          expect(Math.abs(n.x)).toBeLessThan(7);
          expect(Math.abs(n.z)).toBeLessThan(10);
          if (n.state !== 'LOOK_AT_ART' && n.state !== 'IDLE' && n.state !== 'LOOK_AROUND') continue;
          if (n.state === 'LOOK_AT_ART' && layout.spots[n.goal].kind === 'view') viewed.add(layout.spots[n.goal].group);
          // 멈춰 서 있는 NPC 는 어느 액자의 한가운데 앞에도 서 있지 않다
          for (const c of centers) expect(Math.hypot(c.x - n.x, c.z - n.z), `${gallery.id}: ${n.state}`).toBeGreaterThan(0.7);
        }
      });
      // 여러 작품을 돌아가며 본다
      expect(viewed.size, gallery.id).toBeGreaterThanOrEqual(Math.min(4, new Set(layout.spots.filter((s) => s.kind === 'view').map((s) => s.group)).size));
    }
  });

  it('메인(hero) 작품은 멀찍이 물러나 고개를 들고 본다', () => {
    const gallery = getGallery('impressionist-light')!;
    const layout = layoutOf(gallery);
    const frames = galleryFrames(gallery);
    const hero = Object.values(frames).find((f) => f.size === 'hero')!;
    const wall = frameSpot(hero);
    const heroSpots = layout.spots.filter((s) => s.kind === 'view' && s.face!.x === wall.x && s.face!.z === wall.z);
    expect(heroSpots).toHaveLength(2);
    for (const s of heroSpots) {
      // 벽에서 3.6m 이상, 한가운데에서 1.5m 이상 옆
      expect(Math.abs(s.z - wall.z)).toBeGreaterThan(3.6);
      expect(Math.abs(s.x - wall.x)).toBeGreaterThan(1.5);
      expect(s.pitch).toBeGreaterThan(0.15);
      expect(s.dwell).toBeGreaterThan(1.3);
    }
    const sim = new NpcSim(layout, 4, 2);
    let looked = 0;
    run(sim, 300, () => {
      for (const n of sim.npcs) {
        if (n.state === 'LOOK_AT_ART' && heroSpots.includes(layout.spots[n.goal]) && n.timer < 1) {
          expect(n.headPitch).toBeGreaterThan(0.1);
          looked++;
        }
      }
    });
    expect(looked).toBeGreaterThan(0);
  });

  it('볼 만큼 보면 문으로 나가고, 잠시 뒤 다른 관람객이 문으로 들어온다', () => {
    const gallery = getGallery('ukiyoe-masters')!;
    const layout = layoutOf(gallery);
    const door = layout.spots.findIndex((s) => s.kind === 'door');
    const sim = new NpcSim(layout, 3, 21);
    const firstLooks = new Set(sim.npcs.map(lookOf));
    let left = 0;
    let arrived = 0;
    let newcomers = 0;
    const prev = sim.npcs.map((n) => n.state);
    run(sim, 600, () => {
      // 방이 한꺼번에 비지 않는다
      expect(sim.npcs.filter((n) => n.state === 'AWAY').length).toBeLessThanOrEqual(1);
      sim.npcs.forEach((n, k) => {
        if (n.state === prev[k]) return;
        if (n.state === 'AWAY') {
          left++;
          expect(n.door).toBe(door);
        }
        if (prev[k] === 'AWAY') {
          arrived++;
          expect(n.state).toBe('EXIT');
          // 새로 들어온 사람은 아직 아무것도 보지 않았다
          expect(n.seen).toHaveLength(0);
          if (!firstLooks.has(lookOf(n))) newcomers++;
        }
        prev[k] = n.state;
      });
    });
    expect(left).toBeGreaterThan(1);
    expect(arrived).toBeGreaterThan(1);
    expect(newcomers).toBeGreaterThan(0);
  });

  it('작품이 없는 전시관: 한 명이 방 안을 거닐고 앉았다가 나간다 (벽·가구를 지나지 않음)', () => {
    const layout = buildGalleryLayout([]);
    expect(layout.spots.filter((s) => s.kind === 'view')).toHaveLength(0);
    const sim = new NpcSim(layout, 1, 3);
    const seen = new Set<NpcState>();
    let travelled = 0;
    let last = { x: sim.npcs[0].x, z: sim.npcs[0].z };
    run(sim, 480, (tick) => {
      const n = sim.npcs[0];
      seen.add(n.state);
      expect(Number.isFinite(n.x) && Number.isFinite(n.z)).toBe(true);
      if (tick % 4 === 0) expectOutOfObstacles(sim, layout);
      if (!n.hidden) {
        const d = Math.hypot(n.x - last.x, n.z - last.z);
        // 순간이동하지 않는다 (문으로 다시 들어올 때만 자리가 바뀐다)
        if (n.state !== 'EXIT') expect(d).toBeLessThan(0.2);
        travelled += d;
        last = { x: n.x, z: n.z };
      }
    });
    expect(seen.has('LOOK_AT_ART')).toBe(false);
    for (const s of ['WALK', 'LOOK_AROUND', 'SIT', 'ENTER', 'AWAY', 'EXIT'] as const) expect(seen, s).toContain(s);
    expect(travelled).toBeGreaterThan(30);
  });

  it('액자를 옮기면(배치가 바뀌면) 감상 자리도 새 배치를 따른다', () => {
    const gallery = getGallery('world-landscapes')!;
    const before = layoutOf(gallery);
    const sim = new NpcSim(before, 3, 5);
    run(sim, 30);
    const where = sim.npcs.map((n) => ({ x: n.x, z: n.z }));
    // 모든 작품을 오른쪽 벽으로 옮긴 배치
    const frames: Record<string, FramePlacement> = {};
    gallery.artworks.forEach((a, i) => {
      frames[a.id] = { wallId: 'right', size: i === 0 ? 'large' : 'small', position: { x: -7 + i * 2.6, y: i === 0 ? 2.6 : 2.1 }, rotation: 0 };
    });
    const after = buildGalleryLayout(gallery.artworks, frames);
    sim.setStage(after);
    // 서 있던 곳에서 이어서 움직인다 (자리를 건너뛰지 않는다)
    sim.npcs.forEach((n, i) => {
      if (n.hidden) return;
      expect(Math.hypot(n.x - where[i].x, n.z - where[i].z)).toBeLessThan(1.2);
      expect(n.goal).toBe(-1);
    });
    const views = after.spots.filter((s) => s.kind === 'view');
    expect(views.length).toBeGreaterThan(0);
    for (const s of views) expect(s.face!.x).toBe(7);
    let looked = 0;
    run(sim, 180, (tick) => {
      if (tick % 4 === 0) expectOutOfObstacles(sim, after);
      for (const n of sim.npcs) {
        if (n.state !== 'LOOK_AT_ART') continue;
        const spot = after.spots[n.goal];
        if (spot.kind !== 'view') continue;
        // 이제는 오른쪽 벽의 작품만 본다
        expect(spot.face!.x).toBe(7);
        expect(n.x).toBeGreaterThan(2);
        looked++;
      }
    });
    expect(looked).toBeGreaterThan(0);
  });

  it('플레이어가 감상 중인 자리 곁에는 서지 않는다', () => {
    const gallery = getGallery('shores')!;
    const layout = layoutOf(gallery);
    const frames = galleryFrames(gallery);
    const first = frames[gallery.artworks[0].id] ?? legacyPlacement(0)!;
    // 첫 작품의 한가운데 앞에 플레이어가 서 있다
    const player = viewPoint(frameSpot(first), first.size);
    const sim = new NpcSim(layout, 4, 8);
    let nearest = Infinity;
    run(
      sim,
      300,
      () => {
        for (const n of sim.npcs) {
          if (n.hidden || n.state === 'WALK') continue;
          nearest = Math.min(nearest, Math.hypot(n.x - player.x, n.z - player.z));
        }
      },
      player,
    );
    expect(nearest).toBeGreaterThan(0.9);
  });

  it('같은 전시관의 다른 실제 사용자가 감상 중인 자리 곁에도 서지 않는다 (D-136)', () => {
    const gallery = getGallery('shores')!;
    const layout = layoutOf(gallery);
    const frames = galleryFrames(gallery);
    const first = frames[gallery.artworks[0].id] ?? legacyPlacement(0)!;
    // 내 캐릭터는 문 앞에, 다른 실제 사용자는 첫 작품의 한가운데 앞에 서 있다
    const me = { x: 0, z: 8.5 };
    const other = viewPoint(frameSpot(first), first.size);
    const sim = new NpcSim(layout, 4, 8);
    let nearest = Infinity;
    for (let i = 0; i < 300 / DT; i++) {
      sim.update(DT, me, [other]);
      for (const n of sim.npcs) {
        if (n.hidden || n.state === 'WALK') continue;
        nearest = Math.min(nearest, Math.hypot(n.x - other.x, n.z - other.z));
      }
    }
    expect(nearest).toBeGreaterThan(0.9);
    // NPC 는 그대로 이 브라우저 안의 것이다: 인원이 바뀌지 않고 모두 actor 가 npc 다
    expect(sim.npcs).toHaveLength(4);
    expect(sim.npcs.every((n) => n.actor === 'npc')).toBe(true);
  });
});
