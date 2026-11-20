import { describe, expect, it } from 'vitest';
import type { FramePlacement } from '@gallery-town/shared';
import { facedArtwork, ViewDwellTracker, type ViewTarget } from './artViewing';

// 안쪽 벽(z = -10, 앞쪽 +z) 가운데에 보통 크기 액자 하나, 왼쪽 벽에 하나
const back: FramePlacement = { wallId: 'back', size: 'medium', position: { x: 0, y: 2 }, rotation: 0 };
const left: FramePlacement = { wallId: 'left', size: 'medium', position: { x: 0, y: 2 }, rotation: 0 };
const targets: ViewTarget[] = [
  { id: 'back', placement: back },
  { id: 'left', placement: left },
];
const norm = (x: number, y: number, z: number) => {
  const l = Math.hypot(x, y, z);
  return { x: x / l, y: y / l, z: z / l };
};
/** 캐릭터가 (x, z) 에 서고 카메라는 그 뒤 위에서 (tx, ty, tz) 를 본다 */
const at = (x: number, z: number, look: [number, number, number]) => {
  const camera = { x, y: 2.2, z: z + 2.5 };
  return { player: { x, z }, camera, forward: norm(look[0] - camera.x, look[1] - camera.y, look[2] - camera.z) };
};

describe('facedArtwork', () => {
  it('감상 거리 안에서 작품 쪽을 보면 그 작품', () => {
    expect(facedArtwork(targets, at(0, -7.4, [0, 2, -10]))).toBe('back');
  });
  it('작품을 등지거나 옆을 보면 아니다', () => {
    expect(facedArtwork(targets, at(0, -7.4, [0, 2, 0]))).toBeNull();
    expect(facedArtwork(targets, at(0, -7.4, [7, 2, -7.4]))).toBeNull();
  });
  it('멀리서(방 반대편) 보면 화면에 비쳐도 아니다', () => {
    expect(facedArtwork(targets, at(0, 6, [0, 2, -10]))).toBeNull();
  });
  it('벽 뒤(작품 뒤쪽)에서는 아니다', () => {
    expect(facedArtwork([{ id: 'back', placement: back }], { player: { x: 0, z: -10.5 }, camera: { x: 0, y: 2, z: -11 }, forward: { x: 0, y: 0, z: 1 } })).toBeNull();
  });
  it('여럿이 보이면 화면 가운데에 가까운 것', () => {
    const pair: ViewTarget[] = [
      { id: 'l', placement: { ...back, position: { x: -2.2, y: 2 } } },
      { id: 'r', placement: { ...back, position: { x: 2.2, y: 2 } } },
    ];
    expect(facedArtwork(pair, at(0, -7, [1.8, 2, -10]))).toBe('r');
    expect(facedArtwork(pair, at(0, -7, [-1.8, 2, -10]))).toBe('l');
    // 옆 벽 작품도 그 앞에 서서 보면
    expect(facedArtwork(targets, at(-5, 0, [-7, 2, 0]))).toBe('left');
  });
});

describe('ViewDwellTracker', () => {
  it('3초 동안 계속 봐야 한 번 센다', () => {
    const t = new ViewDwellTracker(3);
    const out: (string | null)[] = [];
    for (let i = 0; i < 14; i++) out.push(t.update('a', 0.25)); // 3.5초
    expect(out.filter(Boolean)).toEqual(['a']);
    expect(out.indexOf('a')).toBe(11); // 12번째(3.0초)에
    // 계속 봐도 다시 세지 않는다
    for (let i = 0; i < 20; i++) expect(t.update('a', 0.25)).toBeNull();
  });
  it('중간에 시선을 돌리면 처음부터 잰다', () => {
    const t = new ViewDwellTracker(3);
    for (let i = 0; i < 10; i++) t.update('a', 0.25); // 2.5초
    t.update(null, 0.25);
    for (let i = 0; i < 10; i++) expect(t.update('a', 0.25)).toBeNull();
    expect(t.update('a', 0.25)).toBeNull();
    expect(t.update('a', 0.25)).toBe('a');
  });
  it('탭이 숨었다 돌아와 크게 튄 시간은 0.5초까지만 더한다', () => {
    const t = new ViewDwellTracker(3);
    expect(t.update('a', 60)).toBeNull();
  });
});
