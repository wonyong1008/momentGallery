// NPC 관람객 시뮬레이션 (브라우저에서만 실행, 서버 비용 0, LLM 없음).
// 유한 상태 머신 + 목적지 계획: NPC 는 "어디로 가서 무엇을 할지"를 정하고(plan) 길을 찾아 걸어가(WALK) 그 자리의 행동을 한다.
//   마을(광장·거리): 산책 → 둘러보기 / 분수 앞에서 쉬기 / 벤치에 앉기 / 건물 바라보기 → 문으로 들어가기(ENTER → AWAY → EXIT)
//   전시관: 문으로 들어옴(EXIT) → 작품 감상(LOOK_AT_ART)을 몇 점 → 가끔 벤치·둘러보기 → 문으로 나감(ENTER → AWAY) → 새 관람객
// three.js / React 에 의존하지 않는 순수 로직이라 단위 테스트가 가능하다. 지금 보고 있는 장면의 NPC 만 돌린다.
import { isBlocked, resolveMovement, type Point } from '../collision';
import { gaitAmount, gaitPhaseRate } from '../gait';
import type { NpcSpot, NpcSpotKind, SceneLayout } from '../layouts/common';
import { makeRng } from '../rng';
import { makeLook, makeName, type NpcLook } from './looks';
import { NavGraph } from './nav';

export type NpcState =
  /** 잠깐 서 있음. 끝나면 다음 계획을 세운다 */
  | 'IDLE'
  /** 목적지로 걸어가는 중 */
  | 'WALK'
  /** 멈춰 서서 주변을 둘러봄 */
  | 'LOOK_AROUND'
  /** 작품(전시관) 또는 건물(마을)을 바라봄 */
  | 'LOOK_AT_ART'
  /** 분수 가장자리에서 쉼 */
  | 'REST'
  /** 벤치에 앉음 (앉기 → 머물기 → 일어서기) */
  | 'SIT'
  /** 문·거리 입구로 걸어 들어가며 사라지는 중 */
  | 'ENTER'
  /** 이 장면에 없음 (전시관 안이나 다른 거리에 있는 것으로 친다) */
  | 'AWAY'
  /** 문에서 걸어 나오며 나타나는 중 */
  | 'EXIT';

export type NpcStage = Pick<SceneLayout, 'kind' | 'waypoints' | 'spots' | 'colliders' | 'bounds' | 'keepClear'>;

export interface NpcTraits {
  /** 한 자리에 머무는 시간에 곱하는 값 */
  patience: number;
  /** 건물을 구경하고 전시관에 들어가려는 정도 */
  curiosity: number;
  /** 벤치·분수에서 쉬려는 정도 */
  restful: number;
  /** 멀리 돌아다니려는 정도 */
  wander: number;
  /** 길의 오른쪽으로 비켜 걷는 거리(m) */
  lane: number;
}

export interface Npc extends NpcLook {
  id: number;
  /** 실제 접속자와 섞이지 않게 하는 구분값. 접속자 수를 세는 곳에서는 'npc' 를 세지 않는다 (D-089) */
  actor: 'npc';
  /** 식별용 이름. 화면에는 보이지 않는다 (개발용 이름표에서만 "· NPC" 를 붙여 보인다, D-119). 회원의 별명·공개 ID 와 섞어 쓰지 않는다 */
  name: string;
  x: number;
  z: number;
  yaw: number;
  state: NpcState;
  /** 현재 상태가 끝날 때까지 남은 시간(초). WALK·ENTER·EXIT 에서는 쓰지 않는다. */
  timer: number;
  /** 마지막으로 서 있던 길 찾기 노드 */
  node: number;
  /** 향하고 있거나 머물고 있는 자리(stage.spots 의 번호). 산책 중이면 -1 */
  goal: number;
  /** 산책의 목적지 노드 (goal 이 -1 일 때) */
  destNode: number;
  path: Point[];
  pathIndex: number;
  speed: number;
  /** 걷기 애니메이션 위상과 세기(0~1), 걸음 크기 */
  phase: number;
  stride: number;
  gait: number;
  /** 자세: 고개 좌우·위아래(라디안), 앉은 정도(0~1)와 앉는 면의 높이, 나타난 정도(0 = 안 보임) */
  headYaw: number;
  headPitch: number;
  sit: number;
  seatY: number;
  fade: number;
  /** 카메라와 내 캐릭터 사이에 서서 옅게 그리는 정도. 그리는 쪽(NpcCrowd)만 정한다 (game/cameraOcclusion.ts) */
  seeThrough?: number;
  hidden: boolean;
  /** 화면에서 멀거나 보이지 않음. 그리는 쪽(NpcCrowd)이 정하고, 시뮬레이션은 이런 NPC 를 드문드문 갱신한다 */
  far: boolean;
  traits: NpcTraits;
  /** 전시관: 이번 방문에서 본 작품 묶음과 볼 만큼(quota). 작품이 없는 전시관에서는 한 일의 수(acts)로 센다 */
  seen: string[];
  quota: number;
  acts: number;
  /** AWAY 에서 돌아올 문 (stage.spots 의 번호) */
  door: number;
  /** 다음 계획으로 정해 둔 자리 (건물을 구경한 뒤 그 문으로 들어가기) */
  next: number;
  lastPlan: string;
  /** 내부 상태 */
  leaving: boolean;
  moveOn: boolean;
  clock: number;
  stuck: number;
  offPath: number;
  lookYaw: number;
  turnAt: number;
  debt: number;
}

const ARRIVE_DISTANCE = 0.12;
/** 중간 지점은 이만큼 가까워지면 지난 것으로 본다. 크게 잡으면 모퉁이를 안쪽으로 질러 가구에 스친다 */
const PASS_DISTANCE = 0.15;
const TURN_SPEED = 4.2;
/** NPC 끼리, NPC 와 플레이어 사이에 두는 거리 */
const SEPARATION = 0.82;
const PLAYER_SEPARATION = 1.05;
const NO_OTHERS: readonly Point[] = [];
/** 멀리 있는 NPC 는 이 틱 수마다 한 번, 밀린 시간을 한꺼번에 갱신한다 */
const FAR_EVERY = 4;
const SIT_IN = 0.85;
const SIT_OUT = 0.7;

function angleDelta(from: number, to: number): number {
  let d = (to - from) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
}

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
const smooth = (t: number) => t * t * (3 - 2 * t);

export class NpcSim {
  readonly npcs: Npc[] = [];
  private readonly rng: () => number;
  private stage: NpcStage;
  private nav: NavGraph;
  /** 자리 번호 → 그 자리를 쓰는(향하는) NPC */
  private readonly reserved = new Map<number, number>();
  private tick = 0;
  private player: Point | null = null;
  /** 같은 장면에 있는 다른 실제 사용자 (실시간 접속자). NPC 는 내 캐릭터처럼 이들도 비켜 걷는다 */
  private others: readonly Point[] = [];

  constructor(stage: NpcStage, count: number, seed = 1) {
    this.rng = makeRng(seed);
    this.stage = stage;
    this.nav = new NavGraph(stage);
    if (this.nav.nodes.length === 0) return;
    for (let i = 0; i < count; i++) this.npcs.push(this.create(i));
    this.populate();
  }

  /** 지금 문 안(다른 장면)에 있거나 들어가는 중인 NPC 수 */
  get awayCount(): number {
    return this.npcs.filter((n) => this.isLeaving(n)).length;
  }

  /**
   * 배치가 바뀌었을 때(전시관의 액자를 옮겨 저장함, 거리의 전시관 목록이 바뀜) 길과 자리를 새로 만든다.
   * NPC 는 서 있던 곳에서 새 배치에 맞춰 다음 계획을 세운다.
   */
  setStage(stage: NpcStage): void {
    if (stage === this.stage) return;
    const old = this.stage;
    this.stage = stage;
    this.nav = new NavGraph(stage);
    this.reserved.clear();
    for (const npc of this.npcs) {
      const spot = npc.goal >= 0 ? old.spots[npc.goal] : undefined;
      // 앉아 있었거나 문을 지나는 중이었으면 그 자리의 앞으로 옮긴 뒤 다시 시작한다
      if (spot && (npc.sit > 0 || npc.state === 'ENTER' || npc.state === 'EXIT')) {
        npc.x = spot.x;
        npc.z = spot.z;
      }
      npc.goal = -1;
      npc.next = -1;
      npc.path = [];
      npc.pathIndex = 0;
      npc.sit = 0;
      npc.leaving = false;
      npc.door = -1;
      if (npc.state === 'AWAY') continue;
      npc.hidden = false;
      npc.fade = 1;
      npc.node = this.nav.nearest(npc.x, npc.z);
      npc.state = 'IDLE';
      npc.timer = this.range(0.2, 1.4);
    }
  }

  /**
   * player 를 주면 NPC 가 그 자리를 비켜 걷고, 그 사람이 서 있는 자리는 고르지 않는다.
   * others 는 같은 전시관에 들어와 있는 다른 실제 사용자의 자리다 — 같은 규칙으로 비킨다 (D-136).
   * NPC 는 여전히 이 브라우저 안에서만 돈다: 사람마다 보는 NPC 의 자리는 다르고, 서버는 NPC 를 모른다.
   */
  update(dt: number, player?: Point | null, others: readonly Point[] = NO_OTHERS): void {
    this.tick++;
    this.player = player ?? null;
    this.others = others;
    for (const npc of this.npcs) {
      if (npc.far) {
        // 화면 밖·먼 NPC: 몇 틱에 한 번만, 밀린 시간만큼 한꺼번에 움직인다
        npc.debt += dt;
        if ((this.tick + npc.id) % FAR_EVERY !== 0) continue;
      }
      const step = dt + (npc.far ? npc.debt - dt : npc.debt);
      npc.debt = 0;
      this.step(npc, step);
    }
  }

  // ── 만들기 ─────────────────────────────────────────

  private range(min: number, max: number): number {
    return min + this.rng() * (max - min);
  }

  private create(id: number): Npc {
    const npc: Npc = {
      id,
      actor: 'npc',
      name: '',
      x: 0,
      z: 0,
      yaw: this.range(0, Math.PI * 2),
      state: 'IDLE',
      timer: 0,
      node: 0,
      goal: -1,
      destNode: -1,
      path: [],
      pathIndex: 0,
      speed: 1.4,
      phase: this.range(0, Math.PI * 2),
      stride: 0,
      gait: 0,
      headYaw: 0,
      headPitch: 0,
      sit: 0,
      seatY: 0,
      fade: 1,
      hidden: false,
      far: false,
      traits: { patience: 1, curiosity: 1, restful: 1, wander: 1, lane: 0.4 },
      seen: [],
      quota: 3,
      acts: 0,
      door: -1,
      next: -1,
      lastPlan: '',
      leaving: false,
      moveOn: false,
      clock: this.range(0, 20),
      stuck: 0,
      offPath: 0,
      lookYaw: 0,
      turnAt: 0,
      debt: 0,
      bodyType: 'male',
      hairStyle: 'short',
      shirt: '#ffffff',
      pants: '#ffffff',
      skin: '#ffffff',
      hair: '#ffffff',
      shoes: '#ffffff',
    };
    this.rollIdentity(npc);
    return npc;
  }

  /** 이름·외형·성격을 새로 정한다. 지금 장면에 있는 다른 NPC 와 덜 닮은 조합을 고른다 */
  private rollIdentity(npc: Npc): void {
    const others = this.npcs.filter((n) => n !== npc);
    Object.assign(npc, makeLook(this.rng, others));
    npc.name = makeName(
      this.rng,
      others.map((n) => n.name),
    );
    const indoor = this.stage.kind === 'gallery';
    // 전시관 안에서는 천천히 걷는다
    npc.speed = indoor ? this.range(0.95, 1.4) : this.range(1.15, 1.95);
    npc.gait = gaitAmount(npc.speed);
    npc.traits = { patience: this.range(0.7, 1.4), curiosity: this.range(0.5, 1.6), restful: this.range(0.5, 1.6), wander: this.range(0.6, 1.5), lane: this.range(0.25, 0.6) };
    npc.seen = [];
    npc.acts = 0;
    npc.quota = 2 + Math.floor(this.rng() * 3.5 * npc.traits.patience);
    npc.lastPlan = '';
    npc.next = -1;
  }

  /** 장면에 들어섰을 때 이미 저마다 무언가를 하고 있도록 처음 자리를 나눠 준다 */
  private populate(): void {
    const n = this.npcs.length;
    const indoor = this.stage.kind === 'gallery';
    // 자리를 받기 전의 NPC 는 (0, 0) 에 있으므로, 받을 때까지는 없는 것으로 친다
    for (const npc of this.npcs) npc.hidden = true;
    this.npcs.forEach((npc, i) => {
      npc.hidden = false;
      // 한 명은 곧 문에서 나오게(전시관: 들어오게) 해서 드나드는 모습이 일찍 보이게 한다
      if (i === n - 1 && n >= (indoor ? 3 : 8)) {
        const door = this.pickSpot(npc, ['door'], false);
        if (door >= 0) {
          npc.state = 'AWAY';
          npc.hidden = true;
          npc.fade = 0;
          npc.door = door;
          npc.timer = this.range(4, 9);
          const s = this.stage.spots[door];
          npc.x = s.inner?.x ?? s.x;
          npc.z = s.inner?.z ?? s.z;
          return;
        }
      }
      const roll = this.rng();
      let kinds: NpcSpotKind[] = [];
      if (indoor) kinds = roll < 0.85 ? ['view'] : ['sit', 'look'];
      else if (roll < 0.2) kinds = ['sit'];
      else if (roll < 0.34) kinds = ['rest'];
      else if (roll < 0.48) kinds = ['look'];
      const spot = kinds.length > 0 ? this.pickSpot(npc, kinds, false) : -1;
      if (spot >= 0) {
        const s = this.stage.spots[spot];
        npc.x = s.x;
        npc.z = s.z;
        npc.node = this.nav.spotBase + spot;
        this.reserved.set(spot, npc.id);
        npc.goal = spot;
        if (s.face) npc.yaw = Math.atan2(s.face.x - s.x, s.face.z - s.z);
        this.beginSpot(npc, s);
        if (s.kind === 'sit') {
          // 이미 앉아 있다
          npc.sit = 1;
          npc.yaw = s.yaw ?? npc.yaw;
          npc.x = s.inner?.x ?? s.x;
          npc.z = s.inner?.z ?? s.z;
        }
        // 모두가 같은 때에 움직이기 시작하지 않게 남은 시간을 흩는다
        npc.timer *= this.range(0.25, 1);
        return;
      }
      // 아직 자리를 받지 않은 NPC 가 가려내기에 걸리지 않게 잠깐 숨겨 둔 채로 고른다
      npc.hidden = true;
      let node = -1;
      let p: Point | null = null;
      for (let tries = 0; tries < 8 && !p; tries++) {
        node = this.pickStrollNode(npc, 0, Infinity);
        if (node < 0) break;
        p = this.scatter(npc, this.nav.nodes[node], indoor ? 0.4 : 0.9);
      }
      npc.hidden = false;
      if (node < 0) node = Math.floor(this.rng() * Math.max(1, this.nav.spotBase));
      p ??= { ...this.nav.nodes[node] };
      npc.x = p.x;
      npc.z = p.z;
      npc.node = node;
      npc.destNode = npc.node;
      npc.state = 'IDLE';
      npc.timer = this.range(0, 3.5);
    });
  }

  // ── 자리 고르기 ────────────────────────────────────

  private isLeaving(npc: Npc): boolean {
    if (npc.state === 'AWAY' || npc.state === 'ENTER') return true;
    const kind = npc.goal >= 0 ? this.stage.spots[npc.goal]?.kind : undefined;
    return npc.state === 'WALK' && (kind === 'door' || kind === 'gate');
  }

  private nearPlayer(x: number, z: number, r: number): boolean {
    if (this.player !== null && Math.hypot(this.player.x - x, this.player.z - z) < r) return true;
    for (const o of this.others) if (Math.hypot(o.x - x, o.z - z) < r) return true;
    return false;
  }

  private inKeepClear(x: number, z: number): boolean {
    return this.stage.keepClear.some((k) => Math.hypot(k.x - x, k.z - z) < k.r);
  }

  /** 멈춰 서기에 나쁜 곳: 다른 캐릭터 곁, 누군가의 자리(벤치 앞·감상 자리) 곁, 멈춰 서면 안 되는 곳 */
  private poorStand(npc: Npc | null, x: number, z: number): boolean {
    if (this.inKeepClear(x, z) || this.nearPlayer(x, z, 1.2)) return true;
    for (const s of this.stage.spots) if (Math.hypot(s.x - x, s.z - z) < 1) return true;
    for (const o of this.npcs) {
      if (o === npc || o.hidden) continue;
      if (Math.hypot(o.x - x, o.z - z) < 1) return true;
      // 그쪽으로 걸어오는 중인 NPC 의 도착 자리
      const end = o.state === 'WALK' ? o.path[o.path.length - 1] : undefined;
      if (end && Math.hypot(end.x - x, end.z - z) < 1) return true;
    }
    return false;
  }

  /** 지점 둘레의 걸을 수 있는 곳을 하나 고른다 (여럿이 같은 점에 겹쳐 서지 않게). 마땅한 곳이 없으면 null */
  private scatter(npc: Npc | null, at: Point, spread: number): Point | null {
    for (let i = 0; i < 6; i++) {
      const x = i === 5 ? at.x : at.x + this.range(-spread, spread);
      const z = i === 5 ? at.z : at.z + this.range(-spread, spread);
      if (!isBlocked(x, z, 0.5, this.stage.colliders, this.stage.bounds) && !this.poorStand(npc, x, z) && this.nav.clear(at, { x, z }, 0.4)) return { x, z };
    }
    return null;
  }

  /** 비어 있는 자리 가운데 하나를 가까운 쪽에 무게를 두어 고른다. 없으면 -1 */
  private pickSpot(npc: Npc, kinds: readonly NpcSpotKind[], preferNear = true, group?: string): number {
    const { spots } = this.stage;
    let total = 0;
    const cands: { i: number; w: number }[] = [];
    for (let i = 0; i < spots.length; i++) {
      const s = spots[i];
      if (!kinds.includes(s.kind) || this.reserved.has(i)) continue;
      if (group !== undefined && s.group !== group) continue;
      if (s.kind === 'view' && npc.seen.includes(s.group)) continue;
      if (this.nearPlayer(s.x, s.z, 1.3) || (s.inner && this.nearPlayer(s.inner.x, s.inner.z, 1.1))) continue;
      const d = Math.hypot(s.x - npc.x, s.z - npc.z);
      const w = preferNear ? 1 / (2 + d) ** 1.4 : 1;
      cands.push({ i, w });
      total += w;
    }
    if (cands.length === 0) return -1;
    let r = this.rng() * total;
    for (const c of cands) {
      r -= c.w;
      if (r <= 0) return c.i;
    }
    return cands[cands.length - 1].i;
  }

  /** 산책할 지점: 다른 NPC 가 향하거나 서 있는 곳, 멈춰 서면 안 되는 곳, 플레이어 곁은 뺀다 */
  private pickStrollNode(npc: Npc, minD: number, maxD: number): number {
    const count = this.nav.spotBase;
    const cands: number[] = [];
    for (let i = 0; i < count; i++) {
      const p = this.nav.nodes[i];
      const d = Math.hypot(p.x - npc.x, p.z - npc.z);
      if (d < minD || d > maxD) continue;
      if (this.inKeepClear(p.x, p.z) || this.nearPlayer(p.x, p.z, 1.6)) continue;
      if (this.npcs.some((o) => o !== npc && !o.hidden && (o.destNode === i || Math.hypot(o.x - p.x, o.z - p.z) < 1.7))) continue;
      cands.push(i);
    }
    return cands.length > 0 ? cands[Math.floor(this.rng() * cands.length)] : -1;
  }

  // ── 계획 ──────────────────────────────────────────

  private idle(npc: Npc, min: number, max: number): void {
    npc.state = 'IDLE';
    npc.timer = this.range(min, max);
  }

  private lookAround(npc: Npc): void {
    npc.state = 'LOOK_AROUND';
    npc.timer = this.range(2.6, 5.4) * npc.traits.patience;
    npc.turnAt = npc.timer * this.range(0.35, 0.6);
    npc.lookYaw = npc.yaw;
    npc.lastPlan = 'lookAround';
    npc.acts++;
  }

  private release(npc: Npc): void {
    if (npc.goal >= 0 && this.reserved.get(npc.goal) === npc.id) this.reserved.delete(npc.goal);
    npc.goal = -1;
  }

  private goSpot(npc: Npc, spot: number, plan: string): boolean {
    if (spot < 0) return false;
    const path = this.nav.walkPath(npc.x, npc.z, npc.node, this.nav.spotBase + spot, npc.traits.lane);
    if (!path) return false;
    this.reserved.set(spot, npc.id);
    npc.goal = spot;
    npc.destNode = -1;
    npc.path = path;
    npc.pathIndex = 0;
    npc.state = 'WALK';
    npc.stuck = 0;
    npc.offPath = 1;
    npc.lastPlan = plan;
    return true;
  }

  private stroll(npc: Npc): boolean {
    const indoor = this.stage.kind === 'gallery';
    const far = indoor ? 16 : 14 + 16 * npc.traits.wander;
    let node = this.pickStrollNode(npc, indoor ? 2.5 : 6, far);
    if (node < 0) node = this.pickStrollNode(npc, 1.5, Infinity);
    if (node < 0) return false;
    const path = this.nav.walkPath(npc.x, npc.z, npc.node, node, npc.traits.lane);
    if (!path || path.length === 0) return false;
    // 지점 한가운데가 아니라 그 둘레의 한 점에 선다. 설 만한 곳이 없는 지점이면 가지 않는다
    const dest = this.scatter(npc, this.nav.nodes[node], indoor ? 0.45 : 0.9);
    if (!dest) return false;
    const before = path.length > 1 ? path[path.length - 2] : { x: npc.x, z: npc.z };
    if (!this.nav.clear(before, dest)) return false;
    path[path.length - 1] = dest;
    npc.goal = -1;
    npc.destNode = node;
    npc.path = path;
    npc.pathIndex = 0;
    npc.state = 'WALK';
    npc.stuck = 0;
    npc.offPath = 1;
    npc.lastPlan = 'stroll';
    return true;
  }

  private plan(npc: Npc): void {
    // 건물을 구경한 뒤 그 문으로 들어가기로 한 경우
    if (npc.next >= 0) {
      const next = npc.next;
      npc.next = -1;
      if (!this.reserved.has(next) && this.canLeaveTown() && this.goSpot(npc, next, 'enter')) return;
    }
    // 서 있기 나쁜 곳에 멈췄다: 먼저 자리를 뜬다
    if (npc.moveOn) {
      npc.moveOn = false;
      if (this.stroll(npc)) return;
    }
    if (this.stage.kind === 'gallery') this.planGallery(npc);
    else this.planTown(npc);
  }

  /** 마을이 비어 보이지 않게, 한 번에 자리를 비우는(전시관·다른 거리에 가 있는) NPC 는 넷 중 하나까지만 */
  private canLeaveTown(): boolean {
    return this.awayCount < Math.max(1, Math.floor(this.npcs.length * 0.25));
  }

  private planTown(npc: Npc): void {
    const t = npc.traits;
    const canLeave = this.canLeaveTown();
    const again = (plan: string) => (npc.lastPlan === plan ? 0.2 : 1);
    const options: [string, number][] = [
      ['stroll', 3.2 * t.wander],
      ['look', 1.5 * t.curiosity * again('look')],
      ['rest', 1.2 * t.restful * again('rest') * again('sit')],
      ['sit', 1.3 * t.restful * again('sit') * again('rest')],
      ['lookAround', 0.7 * again('lookAround')],
      ['enter', canLeave ? 1.2 * t.curiosity * again('enter') : 0],
      ['leave', canLeave ? 0.5 * t.wander * again('leave') : 0],
    ];
    let r = this.rng() * options.reduce((sum, o) => sum + o[1], 0);
    let choice = 'stroll';
    for (const [name, w] of options) {
      r -= w;
      if (r <= 0) {
        choice = name;
        break;
      }
    }
    const kinds: Record<string, NpcSpotKind> = { look: 'look', rest: 'rest', sit: 'sit', enter: 'door', leave: 'gate' };
    if (choice === 'lookAround' && !this.poorStand(npc, npc.x, npc.z)) return this.lookAround(npc);
    if (choice === 'lookAround') choice = 'stroll';
    if (choice !== 'stroll' && this.goSpot(npc, this.pickSpot(npc, [kinds[choice]]), choice)) return;
    if (this.stroll(npc)) return;
    this.lookAround(npc);
  }

  private planGallery(npc: Npc): void {
    const { spots } = this.stage;
    const groups = new Set(spots.filter((s) => s.kind === 'view').map((s) => s.group));
    const unseen = [...groups].filter((g) => !npc.seen.includes(g)).length;
    // 볼 만큼 봤거나(작품이 없으면 몇 가지 하고 나면) 나간다. 방이 비지 않게 한 번에 절반까지만 나간다
    const done = groups.size > 0 ? npc.seen.length >= Math.min(npc.quota, groups.size) || unseen === 0 : npc.acts >= Math.min(4, npc.quota);
    if (done) {
      const canLeave = this.awayCount < Math.max(1, Math.floor(this.npcs.length / 2));
      if (canLeave && this.goSpot(npc, this.pickSpot(npc, ['door']), 'leave')) return;
    }
    const roll = this.rng();
    const again = (plan: string) => npc.lastPlan === plan;
    if (roll < 0.11 * npc.traits.restful && !again('sit') && this.goSpot(npc, this.pickSpot(npc, ['sit']), 'sit')) return;
    if (roll < 0.2 && !again('look') && this.goSpot(npc, this.pickSpot(npc, ['look']), 'look')) return;
    if (roll < 0.3 && !again('lookAround') && groups.size > 0 && !this.poorStand(npc, npc.x, npc.z)) return this.lookAround(npc);
    if (!done && this.goSpot(npc, this.pickSpot(npc, ['view']), 'view')) return;
    // 감상 자리가 모두 찼거나 작품이 없다: 방 안을 거닐거나 앉는다
    if (roll > 0.55 && !again('sit') && this.goSpot(npc, this.pickSpot(npc, ['sit']), 'sit')) return;
    if (!again('stroll') && this.stroll(npc)) return;
    this.lookAround(npc);
  }

  // ── 상태별 동작 ────────────────────────────────────

  /** 자리에 도착했을 때 그 자리의 행동을 시작한다 */
  private beginSpot(npc: Npc, spot: NpcSpot): void {
    const p = npc.traits.patience;
    switch (spot.kind) {
      case 'view':
        npc.state = 'LOOK_AT_ART';
        npc.timer = this.range(5, 11) * (spot.dwell ?? 1) * p;
        break;
      case 'look':
        npc.state = 'LOOK_AT_ART';
        npc.timer = this.range(3.5, 7.5) * p;
        break;
      case 'rest':
        npc.state = 'REST';
        npc.timer = this.range(6, 15) * p;
        break;
      case 'sit':
        npc.state = 'SIT';
        npc.sit = 0;
        npc.leaving = false;
        npc.seatY = spot.seatY ?? 0.5;
        npc.timer = this.range(9, 24) * p;
        break;
      case 'door':
      case 'gate':
        npc.state = 'ENTER';
        break;
    }
  }

  /** 자리가 아닌 곳에 멈춰 선다. 다른 캐릭터 곁이거나 멈춰 서면 안 되는 곳이면 서지 않고 곧 다른 곳으로 간다 */
  private standHere(npc: Npc, lookChance: number): void {
    if (this.poorStand(npc, npc.x, npc.z)) {
      this.idle(npc, 0.05, 0.25);
      npc.moveOn = true;
    } else if (this.rng() < lookChance) this.lookAround(npc);
    else this.idle(npc, 0.8, 2.6);
  }

  private arrive(npc: Npc): void {
    npc.path = [];
    npc.pathIndex = 0;
    if (npc.goal < 0) {
      if (npc.destNode >= 0) npc.node = npc.destNode;
      this.standHere(npc, 0.45);
      return;
    }
    npc.node = this.nav.spotBase + npc.goal;
    this.beginSpot(npc, this.stage.spots[npc.goal]);
  }

  /** 길을 따라 걷는다. 걸은 속도(m/s)를 돌려주고, 향할 방향을 out 에 적는다 */
  private walk(npc: Npc, dt: number, out: { yaw: number }): number {
    const target = npc.path[npc.pathIndex];
    if (!target) {
      this.arrive(npc);
      return 0;
    }
    const last = npc.pathIndex === npc.path.length - 1;
    const dx = target.x - npc.x;
    const dz = target.z - npc.z;
    const dist = Math.hypot(dx, dz);
    // 가려던 자리에 플레이어가 서 있으면 그 자리를 포기하고 다른 일을 찾는다
    if (last && dist < 3 && this.nearPlayer(target.x, target.z, 0.95)) {
      this.release(npc);
      npc.path = [];
      npc.node = this.nav.nearest(npc.x, npc.z);
      this.standHere(npc, 1);
      return 0;
    }
    const want = Math.atan2(dx, dz);
    const off = Math.abs(angleDelta(npc.yaw, want));
    // 방향이 많이 틀어져 있으면 먼저 돌고, 목적지 앞에서는 속도를 줄인다
    let v = npc.speed * (off > 0.5 && !npc.far ? Math.max(0.12, Math.cos(Math.min(off, 1.5))) : 1);
    if (last) v *= Math.min(1, 0.35 + dist / 0.9);
    const stepLen = v * dt;
    if (dist <= Math.max(last ? ARRIVE_DISTANCE : PASS_DISTANCE, stepLen)) {
      if (!last) {
        // 한 번에 많이 움직이는 경우(멀리 있어 드문드문 갱신)에도 모퉁이를 지르지 않게 그 점을 밟고 간다
        if (dist > PASS_DISTANCE) {
          npc.x = target.x;
          npc.z = target.z;
        }
        npc.pathIndex++;
        npc.offPath = 0;
        out.yaw = want;
        return v;
      }
      npc.x = target.x;
      npc.z = target.z;
      this.arrive(npc);
      return 0;
    }
    let nx = npc.x + (dx / dist) * stepLen;
    let nz = npc.z + (dz / dist) * stepLen;
    // 서로 겹쳐 걷지 않게 가까운 캐릭터에게서 비킨다 (가까이 보이는 NPC 만)
    if (!npc.far) {
      let px = 0;
      let pz = 0;
      const avoid = (ox: number, oz: number, min: number) => {
        const ex = nx - ox;
        const ez = nz - oz;
        const d = Math.hypot(ex, ez);
        if (d >= min || d < 1e-4) return;
        const push = (min - d) * Math.min(1, dt * 6);
        // 밀려나는 방향에 옆으로 도는 성분을 더해 마주 보고 멈춰 서지 않게 한다
        px += (ex / d - (ez / d) * 0.6) * push;
        pz += (ez / d + (ex / d) * 0.6) * push;
      };
      for (const o of this.npcs) if (o !== npc && !o.hidden && o.sit < 0.5) avoid(o.x, o.z, SEPARATION);
      if (this.player) avoid(this.player.x, this.player.z, PLAYER_SEPARATION);
      for (const o of this.others) avoid(o.x, o.z, PLAYER_SEPARATION);
      if ((px !== 0 || pz !== 0) && !isBlocked(nx + px, nz + pz, 0.42, this.stage.colliders, this.stage.bounds)) {
        nx += px;
        nz += pz;
        npc.offPath = 1;
      }
      // 길에서 벗어나 있을 수 있는 구간(걷기 시작한 첫 구간, 다른 캐릭터에게 밀린 구간)에서만 장애물과의 충돌을 직접 푼다.
      // 길 자체는 장애물을 피해 나 있어 그 밖에는 계산하지 않는다. 다음 점에 닿으면 다시 길 위다
      if (npc.offPath > 0) {
        const free = resolveMovement(nx, nz, 0.36, this.stage.colliders, this.stage.bounds);
        nx = free.x;
        nz = free.z;
      }
    }
    const moved = Math.hypot(nx - npc.x, nz - npc.z);
    const progress = dist - Math.hypot(target.x - nx, target.z - nz);
    npc.x = nx;
    npc.z = nz;
    // 밀려서 나아가지 못하는 상태가 이어지면 계획을 접는다
    npc.stuck = progress < stepLen * 0.25 ? npc.stuck + dt : 0;
    if (npc.stuck > 3) {
      this.release(npc);
      npc.path = [];
      npc.node = this.nav.nearest(npc.x, npc.z);
      this.idle(npc, 0.4, 1.2);
      npc.moveOn = true;
      return 0;
    }
    out.yaw = want;
    return moved / Math.max(dt, 1e-4);
  }

  /** 문 안으로 걸어 들어가거나(ENTER) 문에서 걸어 나온다(EXIT). 끝까지 갔으면 true */
  private passDoor(npc: Npc, dt: number, to: Point, out: { yaw: number; v: number }): boolean {
    const dx = to.x - npc.x;
    const dz = to.z - npc.z;
    const dist = Math.hypot(dx, dz);
    const want = Math.atan2(dx, dz);
    out.yaw = want;
    // 문 쪽으로 몸을 돌린 뒤에 걷는다
    if (Math.abs(angleDelta(npc.yaw, want)) > 0.6 && !npc.far) return false;
    const v = npc.speed * 0.85;
    const stepLen = v * dt;
    if (dist <= Math.max(0.06, stepLen)) {
      npc.x = to.x;
      npc.z = to.z;
      return true;
    }
    npc.x += (dx / dist) * stepLen;
    npc.z += (dz / dist) * stepLen;
    out.v = v;
    return false;
  }

  /** AWAY 가 끝났다: 문에서 걸어 나온다. 문이 쓰이는 중이거나 플레이어가 문 앞에 있으면 조금 기다린다 */
  private comeBack(npc: Npc): void {
    const { spots } = this.stage;
    let door = npc.door;
    if (door < 0 || !spots[door]?.inner) door = this.pickSpot(npc, ['door', 'gate'], false);
    if (door < 0) {
      // 문이 없는 배치: 지점 하나에서 다시 시작한다
      const node = Math.max(0, this.pickStrollNode(npc, 0, Infinity));
      const p = this.nav.nodes[node];
      npc.x = p.x;
      npc.z = p.z;
      npc.node = node;
      npc.hidden = false;
      npc.fade = 1;
      this.idle(npc, 0.5, 2);
      return;
    }
    const s = spots[door];
    const inner = s.inner!;
    if (this.reserved.has(door) || this.nearPlayer(s.x, s.z, 1.5) || this.nearPlayer(inner.x, inner.z, 1.5)) {
      npc.door = door;
      npc.timer = this.range(1.2, 2.6);
      return;
    }
    // 전시관에는 나간 사람이 되돌아오는 것이 아니라 새 관람객이 들어온다
    if (this.stage.kind === 'gallery') this.rollIdentity(npc);
    this.reserved.set(door, npc.id);
    npc.goal = door;
    npc.door = door;
    npc.x = inner.x;
    npc.z = inner.z;
    npc.yaw = Math.atan2(s.x - inner.x, s.z - inner.z);
    npc.fade = 0;
    npc.sit = 0;
    npc.hidden = false;
    npc.state = 'EXIT';
  }

  private step(npc: Npc, dt: number): void {
    npc.clock += dt;
    const turn = { yaw: npc.yaw, v: 0 };
    let headYaw = 0;
    let headPitch = 0;
    const spot = npc.goal >= 0 ? this.stage.spots[npc.goal] : undefined;

    switch (npc.state) {
      case 'IDLE': {
        npc.timer -= dt;
        if (npc.timer <= 0) this.plan(npc);
        break;
      }
      case 'WALK': {
        turn.v = this.walk(npc, dt, turn);
        break;
      }
      case 'LOOK_AROUND': {
        // 고개를 좌우로 돌리다가 중간에 몸도 한 번 돌려 다른 쪽을 본다
        headYaw = Math.sin(npc.clock * 1.5 + npc.id) * 0.62;
        if (npc.timer < npc.turnAt) {
          npc.turnAt = -1;
          npc.lookYaw = npc.yaw + (this.rng() < 0.5 ? -1 : 1) * this.range(0.7, 1.7);
        }
        turn.yaw = npc.lookYaw;
        npc.timer -= dt;
        if (npc.timer <= 0) this.idle(npc, 0.3, 1.1);
        break;
      }
      case 'LOOK_AT_ART':
      case 'REST': {
        if (spot?.face) turn.yaw = Math.atan2(spot.face.x - npc.x, spot.face.z - npc.z);
        // 작품의 이쪽저쪽을 천천히 훑어본다
        headYaw = Math.sin(npc.clock * 0.55 + npc.id * 1.3) * (spot?.sweep ?? 0.2);
        headPitch = spot?.pitch ?? 0;
        npc.timer -= dt;
        if (npc.timer <= 0) {
          npc.acts++;
          if (spot?.kind === 'view') npc.seen.push(spot.group);
          // 건물을 구경하고 나서 마음이 내키면 그 전시관으로 들어간다
          if (spot?.kind === 'look' && this.stage.kind !== 'gallery' && this.rng() < 0.32 * npc.traits.curiosity) {
            npc.next = this.stage.spots.findIndex((s) => s.kind === 'door' && s.group === spot.group);
          }
          this.release(npc);
          this.idle(npc, 0.4, 1.5);
        }
        break;
      }
      case 'SIT': {
        if (!spot?.inner) {
          this.release(npc);
          this.idle(npc, 0.3, 1);
          break;
        }
        const yaw = spot.yaw ?? npc.yaw;
        turn.yaw = yaw;
        if (npc.leaving) {
          npc.sit = Math.max(0, npc.sit - dt / SIT_OUT);
          if (npc.sit <= 0) {
            npc.leaving = false;
            this.release(npc);
            this.idle(npc, 0.4, 1.3);
          }
        } else if (npc.sit < 1) {
          // 벤치를 등지고 돌아선 뒤에 앉는다
          if (npc.sit > 0 || Math.abs(angleDelta(npc.yaw, yaw)) < 0.35 || npc.far) npc.sit = Math.min(1, npc.sit + dt / SIT_IN);
        } else {
          headYaw = Math.sin(npc.clock * 0.45 + npc.id * 2.1) * 0.5;
          npc.timer -= dt;
          if (npc.timer <= 0) {
            npc.leaving = true;
            npc.acts++;
          }
        }
        const k = smooth(npc.sit);
        npc.x = spot.x + (spot.inner.x - spot.x) * k;
        npc.z = spot.z + (spot.inner.z - spot.z) * k;
        break;
      }
      case 'ENTER': {
        if (!spot?.inner) {
          this.release(npc);
          this.idle(npc, 0.3, 1);
          break;
        }
        const total = Math.hypot(spot.inner.x - spot.x, spot.inner.z - spot.z) || 1;
        const arrived = this.passDoor(npc, dt, spot.inner, turn);
        const progress = 1 - Math.hypot(spot.inner.x - npc.x, spot.inner.z - npc.z) / total;
        // 문턱에 가까워질수록 옅어져, 문을 지날 때는 거의 보이지 않는다
        npc.fade = clamp01(1 - (progress - 0.3) / 0.7);
        if (arrived) {
          npc.door = npc.goal;
          this.release(npc);
          npc.state = 'AWAY';
          npc.hidden = true;
          npc.fade = 0;
          const kind = spot.kind;
          npc.timer = this.stage.kind === 'gallery' ? this.range(6, 18) : kind === 'gate' ? this.range(12, 30) : this.range(14, 40);
        }
        break;
      }
      case 'AWAY': {
        npc.timer -= dt;
        if (npc.timer <= 0) this.comeBack(npc);
        break;
      }
      case 'EXIT': {
        if (!spot?.inner) {
          this.release(npc);
          npc.fade = 1;
          this.idle(npc, 0.3, 1);
          break;
        }
        const total = Math.hypot(spot.inner.x - spot.x, spot.inner.z - spot.z) || 1;
        const arrived = this.passDoor(npc, dt, spot, turn);
        npc.fade = clamp01((1 - Math.hypot(spot.x - npc.x, spot.z - npc.z) / total) / 0.6);
        if (arrived) {
          npc.fade = 1;
          npc.node = this.nav.spotBase + npc.goal;
          this.release(npc);
          // 문을 나서면 잠깐 둘러보거나 곧장 갈 길을 간다
          if (this.rng() < 0.4) this.lookAround(npc);
          else this.idle(npc, 0.3, 1);
        }
        break;
      }
    }

    // 방향·걸음·고개를 부드럽게 전환해 상태가 바뀔 때 튀지 않게 한다.
    const d = angleDelta(npc.yaw, turn.yaw);
    const maxTurn = TURN_SPEED * dt;
    npc.yaw += Math.max(-maxTurn, Math.min(maxTurn, d));
    const moving = turn.v > 0.05;
    npc.stride += ((moving ? 1 : 0) - npc.stride) * Math.min(1, dt * 8);
    if (moving) npc.phase += dt * gaitPhaseRate(Math.max(turn.v, 0.5));
    const hb = Math.min(1, dt * 4);
    npc.headYaw += (headYaw - npc.headYaw) * hb;
    npc.headPitch += (headPitch - npc.headPitch) * hb;
  }
}
