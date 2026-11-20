// NPC 길 찾기. 배치(game/layouts)의 지점 그래프에 NPC 자리(문·벤치·감상 자리)를 이어 붙이고 가장 짧은 길을 찾는다.
// three.js 에 기대지 않는 순수 로직이다. 길은 계획을 세울 때 한 번만 찾고, 걷는 동안에는 충돌 계산을 하지 않는다.
import { isBlocked, type Bounds, type Collider, type Point } from '../collision';
import type { KeepClear, SceneLayout } from '../layouts/common';

/** 길을 따라 걸을 때 장애물에서 띄우는 거리 (캐릭터 반지름 0.36 + 여유) */
export const NAV_MARGIN = 0.45;
/** 자리를 지점 그래프에 이어 붙일 때의 여유. 문 앞처럼 소품이 가까운 자리가 있어 조금 좁게 본다 */
const ATTACH_MARGIN = 0.3;
const SAMPLE_STEP = 0.35;
/** 야외: 자리 하나를 가까운 지점 몇 곳에, 얼마나 먼 곳까지 이어 붙일지 */
const ATTACH_COUNT = 3;
const ATTACH_RANGE = 12;
/** 다른 자리를 거쳐 가는 길에 더하는 비용(m). 누가 서 있을 수 있는 자리보다 통로를 고르게 한다 */
const THROUGH_SPOT_COST = 4;
/** 비워 두는 곳(안내판 앞, 플레이어의 감상 자리)을 지나는 길에 더하는 비용(m). 돌아갈 길이 있으면 돌아간다 */
const KEEP_CLEAR_COST = 9;

/** 두 점 사이를 캐릭터가 곧게 걸어갈 수 있는지 (일정 간격으로 찍어 본다) */
export function segmentClear(ax: number, az: number, bx: number, bz: number, margin: number, colliders: readonly Collider[], bounds: Bounds): boolean {
  const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / SAMPLE_STEP));
  for (let k = 0; k <= n; k++) {
    const t = k / n;
    if (isBlocked(ax + (bx - ax) * t, az + (bz - az) * t, margin, colliders, bounds)) return false;
  }
  return true;
}

export type NavStage = Pick<SceneLayout, 'kind' | 'waypoints' | 'spots' | 'colliders' | 'bounds'> & Partial<Pick<SceneLayout, 'keepClear'>>;

/**
 * 길 찾기 그래프. 노드는 [지점들..., 자리들...] 순서다 (자리 i 의 노드 번호 = spotBase + i).
 * - 야외(광장·거리): 배치가 정한 지점 사이의 길을 그대로 쓰고, 자리는 곧게 갈 수 있는 가까운 지점들에 붙인다.
 * - 전시관: 방이 작고 액자 배치에 따라 자리가 달라지므로, 곧게 갈 수 있는 모든 쌍을 잇는다.
 */
export class NavGraph {
  readonly nodes: Point[];
  readonly links: number[][];
  readonly spotBase: number;
  private readonly colliders: readonly Collider[];
  private readonly bounds: Bounds;
  private readonly keepClear: readonly KeepClear[];
  /** 노드가 비워 두는 곳 안에 있는지 */
  private readonly quiet: boolean[];

  constructor(stage: NavStage) {
    const { waypoints, spots, colliders, bounds } = stage;
    this.colliders = colliders;
    this.bounds = bounds;
    this.spotBase = waypoints.length;
    this.nodes = [...waypoints.map((w) => ({ x: w.x, z: w.z })), ...spots.map((s) => ({ x: s.x, z: s.z }))];
    this.links = this.nodes.map((_, i) => (i < this.spotBase ? [...waypoints[i].links] : []));
    this.keepClear = stage.keepClear ?? [];
    this.quiet = this.nodes.map((n) => this.keepClear.some((k) => Math.hypot(k.x - n.x, k.z - n.z) < k.r));
    const connect = (a: number, b: number) => {
      if (a === b) return;
      if (!this.links[a].includes(b)) this.links[a].push(b);
      if (!this.links[b].includes(a)) this.links[b].push(a);
    };

    if (stage.kind === 'gallery') {
      for (let a = 0; a < this.nodes.length; a++) {
        for (let b = a + 1; b < this.nodes.length; b++) {
          if (this.clear(this.nodes[a], this.nodes[b], NAV_MARGIN)) connect(a, b);
        }
      }
    }
    // 자리를 가까운 지점에 붙인다. 전시관에서도 어디와도 이어지지 않은 자리가 있으면 여기서 가장 가까운 지점에 붙는다.
    for (let s = this.spotBase; s < this.nodes.length; s++) {
      if (this.links[s].length > 0 || this.spotBase === 0) continue;
      const p = this.nodes[s];
      const near = waypoints
        .map((w, i) => ({ i, d: Math.hypot(w.x - p.x, w.z - p.z) }))
        .filter((c) => c.d <= ATTACH_RANGE)
        .sort((a, b) => a.d - b.d);
      let attached = 0;
      for (const c of near) {
        if (attached >= ATTACH_COUNT) break;
        if (!this.clear(p, this.nodes[c.i], ATTACH_MARGIN)) continue;
        connect(s, c.i);
        attached++;
      }
      if (attached === 0) {
        // 곧게 갈 수 있는 지점이 없다: 가장 가까운 지점에라도 붙여 그래프가 끊기지 않게 한다 (배치 테스트가 이런 자리가 없음을 확인한다)
        const nearest = waypoints.reduce((best, w, i) => (Math.hypot(w.x - p.x, w.z - p.z) < Math.hypot(waypoints[best].x - p.x, waypoints[best].z - p.z) ? i : best), 0);
        connect(s, nearest);
      }
    }
  }

  clear(a: Point, b: Point, margin = NAV_MARGIN): boolean {
    return segmentClear(a.x, a.z, b.x, b.z, margin, this.colliders, this.bounds);
  }

  /** 두 점 사이의 곧은 길이 비워 두는 곳을 지나는지. 양 끝이 그 안에 있는 경우(거기서 출발·도착)는 치지 않는다 */
  private crossesQuiet(a: Point, b: Point): boolean {
    for (const k of this.keepClear) {
      if (Math.hypot(a.x - k.x, a.z - k.z) < k.r || Math.hypot(b.x - k.x, b.z - k.z) < k.r) continue;
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const t = Math.max(0, Math.min(1, ((k.x - a.x) * dx + (k.z - a.z) * dz) / (dx * dx + dz * dz || 1)));
      if (Math.hypot(a.x + dx * t - k.x, a.z + dz * t - k.z) < k.r) return true;
    }
    return false;
  }

  isSpot(node: number): boolean {
    return node >= this.spotBase;
  }

  /** 가장 가까운 노드. 곧게 갈 수 있는 것을 먼저 고르고, 없으면 거리만 본다 */
  nearest(x: number, z: number, onlyWaypoints = false): number {
    const count = onlyWaypoints && this.spotBase > 0 ? this.spotBase : this.nodes.length;
    let best = -1;
    let bestD = Infinity;
    let fallback = 0;
    let fallbackD = Infinity;
    for (let i = 0; i < count; i++) {
      const n = this.nodes[i];
      const d = Math.hypot(n.x - x, n.z - z);
      if (d < fallbackD) {
        fallbackD = d;
        fallback = i;
      }
      if (d < bestD && segmentClear(x, z, n.x, n.z, ATTACH_MARGIN, this.colliders, this.bounds)) {
        bestD = d;
        best = i;
      }
    }
    return best >= 0 ? best : fallback;
  }

  /** from 에서 to 까지 가장 짧은 길의 노드 번호들 (양 끝 포함). 길이 없으면 null */
  route(from: number, to: number): number[] | null {
    const n = this.nodes.length;
    if (from < 0 || to < 0 || from >= n || to >= n) return null;
    if (from === to) return [from];
    const dist = new Array<number>(n).fill(Infinity);
    const prev = new Array<number>(n).fill(-1);
    const done = new Array<boolean>(n).fill(false);
    dist[from] = 0;
    for (;;) {
      let u = -1;
      for (let i = 0; i < n; i++) if (!done[i] && dist[i] < Infinity && (u < 0 || dist[i] < dist[u])) u = i;
      if (u < 0 || u === to) break;
      done[u] = true;
      for (const v of this.links[u]) {
        if (done[v]) continue;
        const a = this.nodes[u];
        const b = this.nodes[v];
        const cost = Math.hypot(a.x - b.x, a.z - b.z) + (v !== to && this.isSpot(v) ? THROUGH_SPOT_COST : 0) + (v !== to && this.quiet[v] ? KEEP_CLEAR_COST : 0);
        if (dist[u] + cost < dist[v]) {
          dist[v] = dist[u] + cost;
          prev[v] = u;
        }
      }
    }
    if (dist[to] === Infinity) return null;
    const path = [to];
    while (path[0] !== from) path.unshift(prev[path[0]]);
    return path;
  }

  /**
   * (x, z) 에 서 있는 캐릭터가 노드 to 까지 걸어갈 점들. from 은 지금 서 있는 곳과 가장 가까운 노드다.
   * 지점을 하나하나 밟지 않도록, 곧게 갈 수 있으면 중간 점을 건너뛴다 (세 칸 앞까지만 본다).
   * lane 은 진행 방향의 오른쪽으로 비켜 걷는 거리(m)다. 마주 오는 캐릭터와 같은 줄을 걷지 않게 한다.
   */
  walkPath(x: number, z: number, from: number, to: number, lane = 0): Point[] | null {
    const route = this.route(from, to);
    if (!route) return null;
    const points = route.map((i) => this.nodes[i]);
    const out: Point[] = [];
    let cur: Point = { x, z };
    let i = 0;
    // 서 있는 곳에서 첫 노드를 거치지 않고 다음 노드로 바로 갈 수 있으면 건너뛴다
    while (i < points.length) {
      let next = i;
      for (let j = Math.min(points.length - 1, i + 3); j > i; j--) {
        // 질러가는 길(j > i + 1 이거나 서 있는 곳에서 바로)이 비워 두는 곳을 가로지르면 지르지 않는다
        if (this.clear(cur, points[j]) && !this.crossesQuiet(cur, points[j])) {
          next = j;
          break;
        }
      }
      // 첫 노드는 지금 선 자리와 거의 같으면 생략한다
      if (next === i && out.length === 0 && Math.hypot(points[i].x - x, points[i].z - z) < 0.3 && points.length > 1) {
        i++;
        continue;
      }
      cur = points[next];
      out.push({ x: cur.x, z: cur.z });
      i = next + 1;
    }
    if (out.length === 0) out.push({ ...points[points.length - 1] });
    // 마지막 점(목적지)은 그대로 두고, 중간 점만 진행 방향의 오른쪽으로 비킨다.
    // 비킨 점을 지나는 앞뒤 구간이 여전히 장애물을 지나지 않을 때만 옮긴다.
    if (lane !== 0) {
      let prev: Point = { x, z };
      for (let k = 0; k < out.length - 1; k++) {
        const p = out[k];
        const q = out[k + 1];
        const dx = q.x - prev.x;
        const dz = q.z - prev.z;
        const len = Math.hypot(dx, dz) || 1;
        // 진행 방향 (dx, dz) 의 오른쪽 = (-dz, dx) (yaw 0 이 +Z, 오른쪽이 -X 인 좌표계)
        const shifted = { x: p.x - (dz / len) * lane, z: p.z + (dx / len) * lane };
        if (this.clear(prev, shifted) && this.clear(shifted, q)) {
          p.x = shifted.x;
          p.z = shifted.z;
        }
        prev = p;
      }
    }
    return out;
  }
}
