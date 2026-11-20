import { describe, expect, it } from 'vitest';
import { SEE_THROUGH_MIN, approachSeeThrough, seeThroughTarget } from './cameraOcclusion';

// 카메라 (0, 11.7) → 내 캐릭터 (0, 5.2): 전시관 입구에서 뒤에서 본 모습 (QA 에서 B 가 z = 6.35 에 서서 A 를 가렸다)
const cam = { x: 0, z: 11.7 };
const me = { x: 0, z: 5.2 };
const at = (x: number, z: number) => seeThroughTarget(x, z, cam.x, cam.z, me.x, me.z);

describe('카메라와 내 캐릭터 사이의 캐릭터를 옅게', () => {
  it('바로 뒤에 선 사람은 가장 옅게', () => {
    expect(at(0, 6.35)).toBe(SEE_THROUGH_MIN);
    expect(at(0.3, 8)).toBe(SEE_THROUGH_MIN);
  });
  it('선에서 비켜 선 사람, 내 캐릭터 너머·옆의 사람, 카메라 뒤의 사람은 그대로', () => {
    expect(at(1.5, 7)).toBe(1);
    expect(at(0, 3)).toBe(1);
    expect(at(0.2, 5.2)).toBe(1);
    expect(at(0, 14)).toBe(1);
  });
  it('경계에서는 차츰, 카메라에 붙은 사람은 옅게', () => {
    const mid = at(0.7, 8);
    expect(mid).toBeGreaterThan(SEE_THROUGH_MIN);
    expect(mid).toBeLessThan(1);
    expect(at(1, 11.5)).toBe(SEE_THROUGH_MIN);
  });
  it('부드럽게 다가가고 가까워지면 목표값에 맞춘다', () => {
    let v: number | undefined;
    for (let i = 0; i < 60; i++) v = approachSeeThrough(v, SEE_THROUGH_MIN, 1 / 60);
    expect(v).toBe(SEE_THROUGH_MIN);
    expect(approachSeeThrough(1, SEE_THROUGH_MIN, 1 / 60)).toBeGreaterThan(SEE_THROUGH_MIN);
  });
});
