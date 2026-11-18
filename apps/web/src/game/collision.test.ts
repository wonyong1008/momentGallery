import { describe, expect, it } from 'vitest';
import { cameraClearance, isBlocked, resolveMovement, type Bounds, type Collider } from './collision';

const open: Bounds = { type: 'rect', minX: -100, maxX: 100, minZ: -100, maxZ: 100 };

describe('resolveMovement', () => {
  it('장애물이 없으면 위치를 그대로 둔다', () => {
    expect(resolveMovement(3, 4, 0.4, [], open)).toEqual({ x: 3, z: 4 });
  });

  it('원형 장애물 밖으로 밀어낸다', () => {
    const c: Collider[] = [{ type: 'circle', x: 0, z: 0, r: 2 }];
    const p = resolveMovement(1, 0, 0.5, c, open);
    expect(Math.hypot(p.x, p.z)).toBeCloseTo(2.5, 5);
    expect(p.x).toBeGreaterThan(0);
  });

  it('사각형 장애물의 면에서 반지름만큼 떨어뜨린다', () => {
    const c: Collider[] = [{ type: 'box', x: 0, z: 0, hw: 2, hd: 1, rot: 0 }];
    const p = resolveMovement(0, 1.2, 0.5, c, open);
    expect(p.z).toBeCloseTo(1.5, 5);
    expect(p.x).toBeCloseTo(0, 5);
  });

  it('사각형 안쪽 깊이 들어가도 가장 가까운 면으로 빠져나온다', () => {
    const c: Collider[] = [{ type: 'box', x: 0, z: 0, hw: 2, hd: 1, rot: 0 }];
    const p = resolveMovement(0.1, 0.8, 0.5, c, open);
    expect(p.z).toBeCloseTo(1.5, 5);
  });

  it('회전된 사각형도 올바르게 처리한다', () => {
    // 90° 회전하면 긴 변(hw=4)이 Z축 방향이 된다.
    const c: Collider[] = [{ type: 'box', x: 0, z: 0, hw: 4, hd: 1, rot: Math.PI / 2 }];
    expect(isBlocked(0, 3.5, 0, c, open)).toBe(true);
    expect(isBlocked(3.5, 0, 0, c, open)).toBe(false);
    const p = resolveMovement(1.2, 0, 0.5, c, open);
    expect(p.x).toBeCloseTo(1.5, 5);
  });

  it('원형 경계 밖으로 나가지 못한다', () => {
    const p = resolveMovement(50, 0, 0.5, [], { type: 'circle', r: 30 });
    expect(p.x).toBeCloseTo(29.5, 5);
  });

  it('사각 경계 밖으로 나가지 못한다', () => {
    const p = resolveMovement(-20, 20, 0.5, [], { type: 'rect', minX: -7, maxX: 7, minZ: -10, maxZ: 10 });
    expect(p).toEqual({ x: -6.5, z: 9.5 });
  });
});

describe('cameraClearance', () => {
  const room: Bounds = { type: 'rect', minX: -7, maxX: 7, minZ: -10, maxZ: 10 };

  it('가리는 것이 없으면 1을 돌려준다', () => {
    expect(cameraClearance(0, 0, 0, 5, [], room)).toBe(1);
  });

  it('벽 밖으로 나가는 카메라는 벽 앞에서 멈춘다', () => {
    // 캐릭터가 벽 2m 앞, 카메라는 벽 너머 4.5m 를 원함
    const t = cameraClearance(0, 8, 0, 14.5, [], room);
    expect(t).toBeGreaterThan(0);
    expect(t).toBeLessThan(0.35);
    expect(8 + (14.5 - 8) * t).toBeLessThan(10);
  });

  it('건물 뒤로 넘어가지 않는다', () => {
    const wall: Collider[] = [{ type: 'box', x: 0, z: 5, hw: 4, hd: 1, rot: 0 }];
    const t = cameraClearance(0, 0, 0, 8, wall, open);
    expect(0 + 8 * t).toBeLessThan(4);
  });
});
