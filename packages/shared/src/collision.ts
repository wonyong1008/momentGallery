// XZ 평면 위의 단순 2D 충돌. 캐릭터는 원, 장애물은 원 또는 회전된 사각형이다.
// 물리 엔진 없이 "밀어내기"만 수행한다.

/**
 * rot: Y축 회전(라디안). three.js Object3D.rotation.y 와 같은 방향.
 * low: 벤치·가로등처럼 낮거나 가는 장애물. 이동은 막지만 카메라는 가리지 않는다.
 */
export type Collider =
  | { type: 'circle'; x: number; z: number; r: number; low?: boolean }
  | { type: 'box'; x: number; z: number; hw: number; hd: number; rot: number; low?: boolean };

export type Bounds =
  | { type: 'circle'; r: number }
  | { type: 'rect'; minX: number; maxX: number; minZ: number; maxZ: number };

export interface Point {
  x: number;
  z: number;
}

/** 월드 좌표를 박스의 로컬 좌표로 변환 */
function toLocal(c: { x: number; z: number; rot: number }, x: number, z: number): Point {
  const dx = x - c.x;
  const dz = z - c.z;
  const cos = Math.cos(c.rot);
  const sin = Math.sin(c.rot);
  return { x: dx * cos - dz * sin, z: dx * sin + dz * cos };
}

function toWorld(c: { x: number; z: number; rot: number }, lx: number, lz: number): Point {
  const cos = Math.cos(c.rot);
  const sin = Math.sin(c.rot);
  return { x: c.x + lx * cos + lz * sin, z: c.z - lx * sin + lz * cos };
}

function pushOut(p: Point, radius: number, c: Collider): void {
  if (c.type === 'circle') {
    const dx = p.x - c.x;
    const dz = p.z - c.z;
    const min = c.r + radius;
    const d2 = dx * dx + dz * dz;
    if (d2 >= min * min) return;
    const d = Math.sqrt(d2);
    if (d < 1e-6) {
      p.x = c.x + min;
      return;
    }
    p.x = c.x + (dx / d) * min;
    p.z = c.z + (dz / d) * min;
    return;
  }

  const l = toLocal(c, p.x, p.z);
  const cx = Math.max(-c.hw, Math.min(c.hw, l.x));
  const cz = Math.max(-c.hd, Math.min(c.hd, l.z));
  const dx = l.x - cx;
  const dz = l.z - cz;
  const d2 = dx * dx + dz * dz;
  if (d2 >= radius * radius) return;

  let nx = l.x;
  let nz = l.z;
  if (d2 > 1e-10) {
    // 원의 중심이 박스 밖: 가장 가까운 점에서 반지름만큼 떨어뜨린다.
    const d = Math.sqrt(d2);
    nx = cx + (dx / d) * radius;
    nz = cz + (dz / d) * radius;
  } else {
    // 중심이 박스 안: 가장 얕게 박힌 축으로 밀어낸다.
    const px = c.hw - Math.abs(l.x);
    const pz = c.hd - Math.abs(l.z);
    if (px < pz) nx = (l.x >= 0 ? 1 : -1) * (c.hw + radius);
    else nz = (l.z >= 0 ? 1 : -1) * (c.hd + radius);
  }
  const w = toWorld(c, nx, nz);
  p.x = w.x;
  p.z = w.z;
}

function clampToBounds(p: Point, radius: number, b: Bounds): void {
  if (b.type === 'circle') {
    const max = b.r - radius;
    const d = Math.hypot(p.x, p.z);
    if (d > max) {
      p.x = (p.x / d) * max;
      p.z = (p.z / d) * max;
    }
    return;
  }
  p.x = Math.max(b.minX + radius, Math.min(b.maxX - radius, p.x));
  p.z = Math.max(b.minZ + radius, Math.min(b.maxZ - radius, p.z));
}

/** 이동하려는 위치(x, z)를 받아 장애물·경계에 걸리지 않는 위치를 돌려준다. */
export function resolveMovement(
  x: number,
  z: number,
  radius: number,
  colliders: readonly Collider[],
  bounds: Bounds,
): Point {
  const p = { x, z };
  // 모서리에 낀 경우를 위해 두 번 반복한다.
  for (let pass = 0; pass < 2; pass++) {
    for (const c of colliders) pushOut(p, radius, c);
    clampToBounds(p, radius, bounds);
  }
  return p;
}

/** 점이 장애물 안이거나 경계 밖인지 (카메라 가림 판정용) */
export function isBlocked(
  x: number,
  z: number,
  margin: number,
  colliders: readonly Collider[],
  bounds: Bounds,
): boolean {
  if (bounds.type === 'circle') {
    if (Math.hypot(x, z) > bounds.r - margin) return true;
  } else if (
    x < bounds.minX + margin ||
    x > bounds.maxX - margin ||
    z < bounds.minZ + margin ||
    z > bounds.maxZ - margin
  ) {
    return true;
  }
  for (const c of colliders) {
    if (c.type === 'circle') {
      if (Math.hypot(x - c.x, z - c.z) < c.r + margin) return true;
    } else {
      const l = toLocal(c, x, z);
      if (Math.abs(l.x) < c.hw + margin && Math.abs(l.z) < c.hd + margin) return true;
    }
  }
  return false;
}

/**
 * 카메라 거리 계산: 캐릭터(target)에서 원하는 카메라 위치(desired) 방향으로 조금씩
 * 나아가다 막히는 지점 직전까지만 허용한다. 0~1 사이의 허용 비율을 돌려준다.
 */
export function cameraClearance(
  tx: number,
  tz: number,
  dx: number,
  dz: number,
  colliders: readonly Collider[],
  bounds: Bounds,
  steps = 14,
  margin = 0.3,
): number {
  let ok = 0;
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    if (isBlocked(tx + (dx - tx) * t, tz + (dz - tz) * t, margin, colliders, bounds)) break;
    ok = t;
  }
  return ok;
}
