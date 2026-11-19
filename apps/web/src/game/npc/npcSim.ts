// NPC 관람객 시뮬레이션 (브라우저에서만 실행, 서버 비용 0).
// 유한 상태 머신: IDLE → WALK → (감상 지점이면) LOOK_AT_ART → IDLE → WALK ...
// three.js / React 에 의존하지 않는 순수 로직이라 단위 테스트가 가능하고,
// 나중에 "AI 도슨트" 같은 다른 행동 모델로 교체하거나 서버 시뮬레이션으로 옮기기 쉽다.
import type { Waypoint } from '../layouts/common';
import { makeRng } from '../rng';

export type NpcState = 'IDLE' | 'WALK' | 'LOOK_AT_ART';

export interface Npc {
  id: number;
  /** 표시 이름. 실제 접속자와 구분되도록 항상 "NPC" 표기를 붙여 보여준다. */
  name: string;
  x: number;
  z: number;
  yaw: number;
  state: NpcState;
  /** 현재 상태가 끝날 때까지 남은 시간(초). WALK 에서는 쓰지 않는다. */
  timer: number;
  /** 직전에 있던 지점 / 향하고 있는 지점 */
  from: number;
  to: number;
  /** 지점 중심에서 살짝 비켜난 실제 목표 좌표 (서로 겹쳐 걷지 않도록) */
  tx: number;
  tz: number;
  speed: number;
  /** 걷기 애니메이션 위상과 세기(0~1) */
  phase: number;
  stride: number;
  shirt: string;
  pants: string;
  skin: string;
  hair: string;
  shoes: string;
}

const NAMES = ['미나', '준호', '소리', '태오', '하린', '도윤', '유나', '지후', '보라', '현우', '다온', '서준', '나래', '은호', '채아', '로이'];
const SHIRTS = ['#e76f51', '#2a9d8f', '#e9c46a', '#457b9d', '#9d4edd', '#f28482', '#84a59d', '#577590', '#f4a261', '#43aa8b'];
const PANTS = ['#264653', '#3d405b', '#6d597a', '#4a4e69', '#5c4033', '#2f3e46'];
const SKINS = ['#ffd9b3', '#f2c6a0', '#e0ac82', '#c68e63'];
const HAIRS = ['#2b2118', '#4a3728', '#1b1b1b', '#7a5230', '#b08d57', '#5e5e6e'];
const SHOES = ['#f4efe6', '#1f2430', '#8a5a3c', '#e4572e', '#3a86c8'];

const ARRIVE_DISTANCE = 0.15;
const TURN_SPEED = 5;

function angleDelta(from: number, to: number): number {
  let d = (to - from) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
}

export class NpcSim {
  readonly npcs: Npc[] = [];
  private readonly rng: () => number;

  constructor(
    private readonly waypoints: readonly Waypoint[],
    count: number,
    seed = 1,
  ) {
    this.rng = makeRng(seed);
    if (waypoints.length === 0) return;
    const pick = <T>(arr: readonly T[]) => arr[Math.floor(this.rng() * arr.length)];
    for (let i = 0; i < count; i++) {
      const start = Math.floor(this.rng() * waypoints.length);
      const wp = waypoints[start];
      const npc: Npc = {
        id: i,
        name: NAMES[(i + Math.floor(seed)) % NAMES.length],
        x: wp.x,
        z: wp.z,
        yaw: this.rng() * Math.PI * 2,
        state: 'IDLE',
        timer: this.rng() * 2.5,
        from: start,
        to: start,
        tx: wp.x,
        tz: wp.z,
        speed: 1.3 + this.rng() * 0.7,
        phase: this.rng() * Math.PI * 2,
        stride: 0,
        shirt: pick(SHIRTS),
        pants: pick(PANTS),
        skin: pick(SKINS),
        hair: pick(HAIRS),
        shoes: pick(SHOES),
      };
      this.npcs.push(npc);
    }
  }

  update(dt: number): void {
    for (const npc of this.npcs) this.step(npc, dt);
  }

  private range(min: number, max: number): number {
    return min + this.rng() * (max - min);
  }

  private startWalk(npc: Npc): void {
    const here = this.waypoints[npc.to];
    let options = here.links;
    // 방금 온 길로 바로 되돌아가는 것은 다른 선택지가 없을 때만 허용
    if (options.length > 1) options = options.filter((l) => l !== npc.from);
    if (options.length === 0) {
      npc.state = 'IDLE';
      npc.timer = this.range(1, 3);
      return;
    }
    const next = options[Math.floor(this.rng() * options.length)];
    const wp = this.waypoints[next];
    npc.from = npc.to;
    npc.to = next;
    // 감상 지점은 정확히 서고, 그 외에는 조금씩 흩어져 걷는다.
    const spread = wp.look ? 0.35 : 0.9;
    npc.tx = wp.x + this.range(-spread, spread);
    npc.tz = wp.z + this.range(-spread, spread);
    npc.state = 'WALK';
  }

  private step(npc: Npc, dt: number): void {
    let targetYaw = npc.yaw;
    let moving = false;

    switch (npc.state) {
      case 'IDLE': {
        npc.timer -= dt;
        if (npc.timer <= 0) this.startWalk(npc);
        break;
      }
      case 'WALK': {
        const dx = npc.tx - npc.x;
        const dz = npc.tz - npc.z;
        const dist = Math.hypot(dx, dz);
        const stepLen = npc.speed * dt;
        if (dist <= Math.max(ARRIVE_DISTANCE, stepLen)) {
          npc.x = npc.tx;
          npc.z = npc.tz;
          const wp = this.waypoints[npc.to];
          const roll = this.rng();
          if (wp.look && roll < 0.75) {
            npc.state = 'LOOK_AT_ART';
            npc.timer = this.range(3, 8);
          } else if (roll < 0.25) {
            npc.state = 'IDLE';
            npc.timer = this.range(1, 3.5);
          } else {
            this.startWalk(npc);
          }
        } else {
          npc.x += (dx / dist) * stepLen;
          npc.z += (dz / dist) * stepLen;
          targetYaw = Math.atan2(dx, dz);
          moving = true;
        }
        break;
      }
      case 'LOOK_AT_ART': {
        const look = this.waypoints[npc.to].look;
        if (look) targetYaw = Math.atan2(look.x - npc.x, look.z - npc.z);
        npc.timer -= dt;
        if (npc.timer <= 0) {
          npc.state = 'IDLE';
          npc.timer = this.range(0.4, 1.5);
        }
        break;
      }
    }

    // 방향과 걸음 세기를 부드럽게 전환해 상태가 바뀔 때 튀지 않게 한다.
    const d = angleDelta(npc.yaw, targetYaw);
    const maxTurn = TURN_SPEED * dt;
    npc.yaw += Math.max(-maxTurn, Math.min(maxTurn, d));
    const blend = Math.min(1, dt * 8);
    npc.stride += ((moving ? 1 : 0) - npc.stride) * blend;
    if (moving) npc.phase += dt * npc.speed * 4.2;
  }
}
