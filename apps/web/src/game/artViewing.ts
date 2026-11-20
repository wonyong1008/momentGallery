// 작품 "유효 조회" 를 재는 순수 로직 (D-108). three.js·React 없이 돌아 단위 테스트한다.
// 기준: 내 캐릭터가 그 작품의 감상 거리 안, 작품 앞쪽에 있고, 카메라가 작품 그림 쪽을 보고 있는 상태가
// ANALYTICS_RULES.viewDwellSeconds(3초) 동안 이어지면 한 번. 화면에 잠깐 비친 것은 세지 않는다.
// NPC 는 이 계산에 들어가지 않는다 — 입력은 플레이어와 카메라뿐이다.
import { ANALYTICS_RULES, FRAME_VIEW_DISTANCE, wallSpot, type FramePlacement } from '@gallery-town/shared';

export interface ViewTarget {
  id: string;
  placement: FramePlacement;
}

export interface Viewpoint {
  /** 내 캐릭터의 바닥 위치 */
  player: { x: number; z: number };
  /** 카메라 위치와 바라보는 방향(단위 벡터) */
  camera: { x: number; y: number; z: number };
  forward: { x: number; y: number; z: number };
}

/** 감상 거리에 이만큼 더한 곳까지는 "그 작품 앞" 으로 본다 */
const EXTRA_DISTANCE = 1.6;
/** 작품 그림 가운데가 화면 가운데에서 이 각도 안에 있어야 본다고 친다 */
const MAX_ANGLE = (28 * Math.PI) / 180;
const COS_MAX = Math.cos(MAX_ANGLE);

/** 지금 정면에서 보고 있는 작품 (여럿이면 화면 가운데에 가장 가까운 것). 없으면 null */
export function facedArtwork(targets: readonly ViewTarget[], v: Viewpoint): string | null {
  let best: string | null = null;
  let bestCos = COS_MAX;
  for (const t of targets) {
    const s = wallSpot(t.placement.wallId, t.placement.position.x);
    // 캐릭터가 벽에서 떨어진 거리 (작품 앞쪽이어야 한다)와 벽을 따라 비켜선 거리
    const out = (v.player.x - s.x) * s.nx + (v.player.z - s.z) * s.nz;
    const side = Math.abs((v.player.x - s.x) * s.nz - (v.player.z - s.z) * s.nx);
    const reach = FRAME_VIEW_DISTANCE[t.placement.size] + EXTRA_DISTANCE;
    if (out < 0.4 || out > reach || side > reach * 0.75) continue;
    const cx = s.x - v.camera.x;
    const cy = t.placement.position.y - v.camera.y;
    const cz = s.z - v.camera.z;
    const len = Math.hypot(cx, cy, cz);
    if (len < 1e-6) continue;
    const cos = (cx * v.forward.x + cy * v.forward.y + cz * v.forward.z) / len;
    if (cos > bestCos) {
      bestCos = cos;
      best = t.id;
    }
  }
  return best;
}

/** 한 작품을 계속 본 시간을 재다가 기준을 넘으면 그 작품 ID 를 한 번 돌려준다 (이 장면에 있는 동안 작품마다 한 번) */
export class ViewDwellTracker {
  private current: string | null = null;
  private elapsed = 0;
  private readonly reported = new Set<string>();

  constructor(private readonly dwellSeconds: number = ANALYTICS_RULES.viewDwellSeconds) {}

  /** dt 초 동안 faced 를 보고 있었다. 이번에 기준을 넘은 작품이 있으면 그 ID */
  update(faced: string | null, dt: number): string | null {
    if (faced !== this.current) {
      this.current = faced;
      this.elapsed = 0;
    }
    if (!faced || this.reported.has(faced)) return null;
    // 탭이 숨겨졌다가 돌아오면 dt 가 크게 튄다 — 한 번에 0.5초까지만 더한다
    this.elapsed += Math.min(Math.max(dt, 0), 0.5);
    if (this.elapsed < this.dwellSeconds) return null;
    this.reported.add(faced);
    return faced;
  }
}
