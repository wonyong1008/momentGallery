// 바닥(XZ 평면) 위의 회전된 사각형 계산 (순수 함수).
// 가구의 점유 영역, 작품 앞의 감상 공간, 출입구 통로를 같은 모양으로 다룬다. three.js 에 기대지 않는다.

/**
 * 바닥 위의 사각형. (x, z) 가 가운데, hw·hd 는 로컬 X·Z 방향의 반폭, rot 은 Y축 회전(라디안, three.js 의 rotation.y 와 같다).
 * 로컬 +Z 가 정면이다 (yaw = 0 이 +Z, yaw = π/2 가 +X).
 */
export interface FloorRect {
  x: number;
  z: number;
  hw: number;
  hd: number;
  rot: number;
}

const EPS = 1e-6;

/** 로컬 좌표(lx, lz)를 월드 좌표로 */
export function rectToWorld(r: Pick<FloorRect, 'x' | 'z' | 'rot'>, lx: number, lz: number): { x: number; z: number } {
  const cos = Math.cos(r.rot);
  const sin = Math.sin(r.rot);
  return { x: r.x + lx * cos + lz * sin, z: r.z - lx * sin + lz * cos };
}

/** 월드 좌표를 사각형의 로컬 좌표로 */
export function rectToLocal(r: Pick<FloorRect, 'x' | 'z' | 'rot'>, x: number, z: number): { x: number; z: number } {
  const dx = x - r.x;
  const dz = z - r.z;
  const cos = Math.cos(r.rot);
  const sin = Math.sin(r.rot);
  return { x: dx * cos - dz * sin, z: dx * sin + dz * cos };
}

/** 네 꼭짓점 (월드 좌표) */
export function rectCorners(r: FloorRect): { x: number; z: number }[] {
  return [rectToWorld(r, -r.hw, -r.hd), rectToWorld(r, r.hw, -r.hd), rectToWorld(r, r.hw, r.hd), rectToWorld(r, -r.hw, r.hd)];
}

/** 축에 맞춘 감싸는 상자 */
export function rectBounds(r: FloorRect): {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
} {
  const cs = rectCorners(r);
  return {
    minX: Math.min(...cs.map((c) => c.x)),
    maxX: Math.max(...cs.map((c) => c.x)),
    minZ: Math.min(...cs.map((c) => c.z)),
    maxZ: Math.max(...cs.map((c) => c.z)),
  };
}

/** 두 사각형이 겹치는지 (분리축 검사). gap 을 주면 그만큼 떨어져 있어야 겹치지 않은 것으로 본다 */
export function rectsOverlap(a: FloorRect, b: FloorRect, gap = 0): boolean {
  const ea = { ...a, hw: a.hw + gap / 2, hd: a.hd + gap / 2 };
  const eb = { ...b, hw: b.hw + gap / 2, hd: b.hd + gap / 2 };
  const ca = rectCorners(ea);
  const cb = rectCorners(eb);
  for (const r of [ea, eb]) {
    const cos = Math.cos(r.rot);
    const sin = Math.sin(r.rot);
    // 로컬 X 축과 Z 축의 월드 방향
    const axes: readonly (readonly [number, number])[] = [
      [cos, -sin],
      [sin, cos],
    ];
    for (const [ax, az] of axes) {
      const pa = ca.map((c) => c.x * ax + c.z * az);
      const pb = cb.map((c) => c.x * ax + c.z * az);
      if (Math.max(...pa) <= Math.min(...pb) + EPS || Math.max(...pb) <= Math.min(...pa) + EPS) return false;
    }
  }
  return true;
}

/** 점에서 사각형까지의 거리 (안쪽이면 0) */
export function distanceToRect(r: FloorRect, x: number, z: number): number {
  const l = rectToLocal(r, x, z);
  const dx = Math.max(0, Math.abs(l.x) - r.hw);
  const dz = Math.max(0, Math.abs(l.z) - r.hd);
  return Math.hypot(dx, dz);
}

/** 사각형이 축에 맞춘 범위 안에 모두 들어 있는지 */
export function rectInside(r: FloorRect, minX: number, maxX: number, minZ: number, maxZ: number): boolean {
  return rectCorners(r).every((c) => c.x >= minX - EPS && c.x <= maxX + EPS && c.z >= minZ - EPS && c.z <= maxZ + EPS);
}
