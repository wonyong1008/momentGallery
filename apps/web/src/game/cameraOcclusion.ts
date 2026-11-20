// 카메라와 내 캐릭터 사이에 선 다른 캐릭터(실제 사용자·NPC)를 옅게 그려 내 캐릭터가 가리지 않게 한다 (0.17.0 베타 점검에서 찾음, D-160).
// 입장 자리에서 다른 사람이 바로 뒤에 서면 3인칭 카메라에 그 사람의 등만 보였다. 위치는 바꾸지 않고 그리는 정도만 바꾼다.

/** 옅게 할 때의 정도 (디더링으로 비쳐 보인다) */
export const SEE_THROUGH_MIN = 0.3;
/** 카메라→내 캐릭터 선에서 이만큼(m) 안쪽이면 가장 옅게, 바깥 경계까지 차츰 */
const INNER = 0.45;
const OUTER = 0.95;
/** 카메라에 이만큼(m) 붙은 캐릭터도 옅게 (화면을 덮는다) */
const NEAR_CAMERA = 1.1;

/**
 * 그 캐릭터를 얼마나 보이게 그릴지의 목표값 (1 = 그대로, SEE_THROUGH_MIN = 가장 옅게).
 * 바닥 평면(x·z)에서 카메라와 내 캐릭터를 잇는 선분에 가까이 있고 그 사이에 있을 때만 옅게 한다 — 내 캐릭터 너머의 사람은 그대로.
 */
export function seeThroughTarget(x: number, z: number, camX: number, camZ: number, meX: number, meZ: number): number {
  const camDist = Math.hypot(x - camX, z - camZ);
  if (camDist < NEAR_CAMERA) return SEE_THROUGH_MIN;
  const vx = meX - camX;
  const vz = meZ - camZ;
  const len2 = vx * vx + vz * vz;
  if (len2 < 1e-6) return 1;
  const t = ((x - camX) * vx + (z - camZ) * vz) / len2;
  // 내 캐릭터보다 조금 앞(0.95)까지만: 내 캐릭터와 나란히 선 사람은 가리지 않는다
  if (t <= 0 || t >= 0.95) return 1;
  const lateral = Math.hypot(x - (camX + vx * t), z - (camZ + vz * t));
  if (lateral <= INNER) return SEE_THROUGH_MIN;
  if (lateral >= OUTER) return 1;
  return SEE_THROUGH_MIN + ((lateral - INNER) / (OUTER - INNER)) * (1 - SEE_THROUGH_MIN);
}

/** 목표값으로 부드럽게 다가간다 (한 프레임에 확 바뀌지 않게) */
export const approachSeeThrough = (current: number | undefined, target: number, dt: number): number => {
  const c = current ?? 1;
  const next = c + (target - c) * Math.min(1, dt * 8);
  return Math.abs(next - target) < 0.01 ? target : next;
};
