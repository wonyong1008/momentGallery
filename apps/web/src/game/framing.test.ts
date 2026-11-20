// packages/shared 의 액자 배치 규칙(framing.ts) 테스트. 웹과 API 가 같은 함수를 쓴다.
import { describe, expect, it } from 'vitest';
import {
  alongRange,
  autoPlace,
  checkPlacement,
  findSpot,
  fitImage,
  FRAME_SIZE_SPECS,
  FRAME_SIZES,
  frameImageSize,
  frameRect,
  heightRange,
  INTERIOR_THEMES,
  LEGACY_SLOT_COUNT,
  legacyPlacement,
  LIMITS,
  normalizeFrame,
  normalizeFrames,
  placementIssueText,
  resolveFrames,
  suggestSpots,
  swapPlacements,
  validateFrames,
  WALL_IDS,
  WALL_V_MAX,
  WALL_V_MIN,
  wallFeaturesOf,
  wallSpot,
  type FramePlacement,
  type FrameSize,
  type WallId,
} from '@gallery-town/shared';

const withWindow = { window: true };
const plain = { window: false };
const frame = (wallId: WallId, size: FrameSize, x: number, y = FRAME_SIZE_SPECS[size].centerY, aspect?: number): FramePlacement => ({ wallId, size, position: { x, y }, rotation: 0, ...(aspect ? { aspect } : {}) });
const legacyAll = () => Object.fromEntries(Array.from({ length: LEGACY_SLOT_COUNT }, (_, i) => [`a${i}`, legacyPlacement(i)!]));

describe('액자 크기', () => {
  it('크기는 작게 < 보통 < 크게 < 메인 순이고, 보통은 지금까지의 액자와 같다', () => {
    expect(FRAME_SIZE_SPECS.medium).toMatchObject({ maxW: 2.4, maxH: 1.8, centerY: 2.25 });
    for (let i = 1; i < FRAME_SIZES.length; i++) {
      const a = FRAME_SIZE_SPECS[FRAME_SIZES[i - 1]];
      const b = FRAME_SIZE_SPECS[FRAME_SIZES[i]];
      expect(b.maxW).toBeGreaterThan(a.maxW);
      expect(b.maxH).toBeGreaterThan(a.maxH);
      expect(b.scale).toBeGreaterThan(a.scale);
      expect(b.clearance).toBeGreaterThan(a.clearance);
    }
  });

  it('사진은 비율을 지킨 채 상자 안에 맞춘다 (가로형·세로형·정사각형)', () => {
    for (const size of FRAME_SIZES) {
      const spec = FRAME_SIZE_SPECS[size];
      for (const aspect of [16 / 9, 4 / 3, 1, 3 / 4, 9 / 16]) {
        const { w, h } = frameImageSize(size, aspect);
        // 비율은 소수 셋째 자리까지만 쓴다
        expect(w / h).toBeCloseTo(aspect, 2);
        expect(w).toBeLessThanOrEqual(spec.maxW + 1e-9);
        expect(h).toBeLessThanOrEqual(spec.maxH + 1e-9);
        // 가로나 세로 중 하나는 상자에 꽉 찬다
        expect(Math.min(spec.maxW - w, spec.maxH - h)).toBeCloseTo(0, 5);
      }
    }
    expect(frameImageSize('medium')).toEqual({ w: 2.4, h: 1.8 });
  });

  it('그릴 때는 잡아 둔 자리 안에서 실제 사진 비율로 맞춘다', () => {
    // 비율을 모르는 배치(이전 형식): 상자 전체 안에서 맞춘다 — 지금까지와 같다
    expect(fitImage({ size: 'medium' }, 0.75)).toEqual({ w: 1.8 * 0.75, h: 1.8 });
    // 저장된 비율이 실제와 달라도 잡아 둔 자리를 넘지 않는다
    const reserved = frameImageSize('medium', 0.75);
    const drawn = fitImage({ size: 'medium', aspect: 0.75 }, 16 / 9);
    expect(drawn.w).toBeLessThanOrEqual(reserved.w + 1e-9);
    expect(drawn.h).toBeLessThanOrEqual(reserved.h + 1e-9);
    expect(drawn.w / drawn.h).toBeCloseTo(16 / 9, 2);
  });

  it('모든 크기는 기본 높이에서 걸레받이와 천장 몰딩 사이에 들어간다', () => {
    for (const size of FRAME_SIZES) {
      const spec = FRAME_SIZE_SPECS[size];
      const range = heightRange(size);
      expect(range.min).toBeLessThanOrEqual(spec.centerY);
      expect(range.max).toBeGreaterThanOrEqual(spec.centerY);
      for (const y of spec.rows) {
        const rect = frameRect(frame('left', size, 0, y));
        expect(rect.v0).toBeGreaterThanOrEqual(WALL_V_MIN - 1e-9);
        expect(rect.v1).toBeLessThanOrEqual(WALL_V_MAX + 1e-9);
      }
    }
  });
});

describe('이전 형식과의 호환', () => {
  it('예전 자리 10곳은 어느 내부 테마에서도 서로 겹치지 않고 문·창을 가리지 않는다', () => {
    expect(LEGACY_SLOT_COUNT).toBe(LIMITS.frameSlots);
    for (const theme of INTERIOR_THEMES) expect(validateFrames(legacyAll(), wallFeaturesOf(theme)), theme).toBeNull();
  });

  it('예전 자리의 월드 좌표는 그대로다', () => {
    const spots = Array.from({ length: LEGACY_SLOT_COUNT }, (_, i) => {
      const p = legacyPlacement(i)!;
      const s = wallSpot(p.wallId, p.position.x);
      return [s.x, s.z, s.nx, s.nz];
    });
    expect(spots).toEqual([
      [-3.5, -10, 0, 1],
      [3.5, -10, 0, 1],
      [-7, -6, 1, 0],
      [7, -6, -1, 0],
      [-7, 0, 1, 0],
      [7, 0, -1, 0],
      [-7, 6, 1, 0],
      [7, 6, -1, 0],
      [-4.5, 10, 0, -1],
      [4.5, 10, 0, -1],
    ]);
    expect(legacyPlacement(10)).toBeNull();
    expect(legacyPlacement(-1)).toBeNull();
    expect(legacyPlacement('0')).toBeNull();
  });

  it('frames 가 없는 배치는 슬롯 번호의 자리로 풀린다', () => {
    const resolved = resolveFrames({ artworkIds: ['x', 'y', 'z'], slots: { x: 7, y: 0, z: 9 }, features: withWindow });
    expect(resolved).toEqual({ x: legacyPlacement(7), y: legacyPlacement(0), z: legacyPlacement(9) });
    expect(Object.keys(resolved)).toEqual(['x', 'y', 'z']);
  });

  it('저장된 배치는 그대로 쓰고, 배치가 없는 작품만 빈 자리에 건다', () => {
    const hero = frame('left', 'hero', 0);
    const resolved = resolveFrames({ artworkIds: ['a', 'b', 'c'], slots: { a: 0, b: 4, c: 2 }, frames: { a: hero }, features: withWindow });
    expect(resolved.a).toEqual(hero);
    // b 의 번호(4)는 왼쪽 벽 가운데인데 메인 작품이 차지했다 → 같은 벽의 가까운 빈 자리
    expect(resolved.b.wallId).toBe('left');
    expect(resolved.b.position.x).not.toBe(0);
    expect(resolved.c).toEqual(legacyPlacement(2));
    expect(validateFrames(resolved, withWindow)).toBeNull();
  });

  it('테마를 바꿔 창이 생기면 창을 가리던 액자는 가까운 자리로 옮겨진다', () => {
    const frames = { a: frame('back', 'hero', 0), b: { ...frame('back', 'small', 5), frameStyle: 'gold' as const } };
    expect(validateFrames(frames, plain)).toBeNull();
    expect(resolveFrames({ artworkIds: ['a', 'b'], slots: { a: 0, b: 1 }, frames, features: plain })).toEqual(frames);

    const moved = resolveFrames({ artworkIds: ['a', 'b'], slots: { a: 0, b: 1 }, frames, features: withWindow });
    expect(validateFrames(moved, withWindow)).toBeNull();
    // 안쪽 벽에는 창 옆에 메인 작품이 들어갈 자리가 없다 → 보통 크기로 다른 자리에
    expect(moved.a).not.toEqual(frames.a);
    expect(moved.b).toEqual(frames.b);
  });

  it('읽을 수 없는 배치는 버리고, 위치는 5cm 단위로 맞춘다', () => {
    expect(normalizeFrame({ wallId: 'left', size: 'large', position: { x: 1.234, y: 2.61 }, rotation: 45, frameStyle: 'gold', aspect: 1.33333, extra: true })).toEqual({
      wallId: 'left',
      size: 'large',
      position: { x: 1.25, y: 2.6 },
      rotation: 0,
      frameStyle: 'gold',
      aspect: 1.333,
    });
    for (const bad of [null, 'left', {}, { wallId: 'ceiling', size: 'small', position: { x: 0, y: 2 } }, { wallId: 'left', size: 'giant', position: { x: 0, y: 2 } }, { wallId: 'left', size: 'small', position: { x: '0', y: 2 } }, { wallId: 'left', size: 'small', position: { x: 0, y: NaN } }, { wallId: 'left', size: 'small' }]) {
      expect(normalizeFrame(bad)).toBeNull();
    }
    expect(normalizeFrame({ wallId: 'left', size: 'small', position: { x: 0, y: 2 }, frameStyle: 'neon', aspect: -1 })).toEqual({ wallId: 'left', size: 'small', position: { x: 0, y: 2 }, rotation: 0 });
    expect(normalizeFrames({ a: frame('left', 'small', 0), b: 'nope', c: null })).toEqual({ a: frame('left', 'small', 0) });
    expect(normalizeFrames([frame('left', 'small', 0)])).toEqual({});
    expect(normalizeFrames(undefined)).toEqual({});
  });
});

describe('걸 수 있는 자리', () => {
  it('액자끼리 겹치거나 최소 간격보다 가까우면 안 된다', () => {
    const a = frame('left', 'medium', 0);
    // 보통 크기의 자리 폭은 3.04m, 간격은 0.25m → 가운데끼리 3.29m 이상
    expect(checkPlacement(frame('left', 'medium', 3.25), [['a', a]], plain)).toEqual({ code: 'overlap', artworkId: 'a' });
    expect(checkPlacement(frame('left', 'medium', 3.3), [['a', a]], plain)).toBeNull();
    // 다른 벽의 액자와는 상관없다
    expect(checkPlacement(frame('right', 'medium', 0), [['a', a]], plain)).toBeNull();
    // 메인 작품 옆은 더 넓게(0.8m) 띄운다
    const hero = frame('left', 'hero', 0);
    const edge = frameRect(hero).u1 + frameRect(frame('left', 'small', 0)).u1;
    expect(checkPlacement(frame('left', 'small', edge + 0.75), [['h', hero]], plain)).toEqual({ code: 'overlap', artworkId: 'h' });
    expect(checkPlacement(frame('left', 'small', edge + 0.8), [['h', hero]], plain)).toBeNull();
  });

  it('세로형 사진은 자리를 덜 차지해 더 가까이 걸 수 있다', () => {
    const a = frame('left', 'medium', 0, 2.25, 0.75);
    expect(frameRect(a).u1 - frameRect(a).u0).toBeLessThan(frameRect(frame('left', 'medium', 0)).u1 * 2);
    expect(checkPlacement(frame('left', 'medium', 2.25, 2.25, 0.75), [['a', a]], plain)).toBeNull();
    expect(checkPlacement(frame('left', 'medium', 2.25), [['a', frame('left', 'medium', 0)]], plain)).toEqual({ code: 'overlap', artworkId: 'a' });
  });

  it('작은 액자는 위아래 두 줄로 걸 수 있다', () => {
    const [low, , high] = FRAME_SIZE_SPECS.small.rows;
    const lower = frame('left', 'small', 0, low);
    expect(checkPlacement(frame('left', 'small', 0, high), [['l', lower]], plain)).toBeNull();
    expect(checkPlacement(frame('left', 'small', 0, 2.1), [['l', lower]], plain)).toEqual({ code: 'overlap', artworkId: 'l' });
  });

  it('벽 끝, 너무 낮은 곳, 너무 높은 곳에는 걸 수 없다', () => {
    expect(checkPlacement(frame('left', 'medium', 8), [], plain)).toEqual({ code: 'edge' });
    expect(checkPlacement(frame('back', 'medium', -5.5), [], plain)).toEqual({ code: 'edge' });
    expect(checkPlacement(frame('left', 'medium', 0, 1.5), [], plain)).toEqual({ code: 'low' });
    expect(checkPlacement(frame('left', 'medium', 0, 3.5), [], plain)).toEqual({ code: 'high' });
    const range = heightRange('medium');
    expect(checkPlacement(frame('left', 'medium', 0, range.min), [], plain)).toBeNull();
    expect(checkPlacement(frame('left', 'medium', 0, range.max), [], plain)).toBeNull();
    // 메인 작품(가로형)은 문 쪽 벽의 문 옆 구간보다 넓다
    expect(findSpot(frame('front', 'hero', 4), [], plain)).toBeNull();
    expect(alongRange('front', 'hero')).not.toBeNull();
  });

  it('문·이름표·창을 가리는 자리에는 걸 수 없다', () => {
    expect(checkPlacement(frame('front', 'small', 0), [], plain)).toEqual({ code: 'door' });
    expect(checkPlacement(frame('front', 'small', 1.5), [], plain)).toEqual({ code: 'door' });
    // 문 옆, 이름표 아래로는 걸 수 있지만 이름표 높이까지 올리면 안 된다
    expect(checkPlacement(frame('front', 'small', 2.2, 2.1), [], plain)).toBeNull();
    expect(checkPlacement(frame('front', 'small', 2.2, 3.2), [], plain)).toEqual({ code: 'sign' });
    expect(checkPlacement(frame('front', 'small', 4.5, 3.2), [], plain)).toBeNull();
    expect(checkPlacement(frame('back', 'medium', 0), [], withWindow)).toEqual({ code: 'window' });
    expect(checkPlacement(frame('back', 'medium', 2.5), [], withWindow)).toEqual({ code: 'window' });
    expect(checkPlacement(frame('back', 'medium', 0), [], plain)).toBeNull();
  });

  it('벽 하나에 메인 작품 하나를 가운데에 걸 수 있다', () => {
    for (const wallId of ['left', 'right'] as const) expect(checkPlacement(frame(wallId, 'hero', 0), [], withWindow)).toBeNull();
    expect(checkPlacement(frame('back', 'hero', 0), [], plain)).toBeNull();
    // 안쪽 벽(14m)에 메인 작품을 걸면 양옆에는 작은 액자만 들어간다
    const hero: [string, FramePlacement][] = [['h', frame('back', 'hero', 0)]];
    expect(findSpot(frame('back', 'medium', 5), hero, plain)).toBeNull();
    expect(findSpot(frame('back', 'large', 5), hero, plain)).toBeNull();
    expect(findSpot(frame('back', 'small', 5), hero, plain)).not.toBeNull();
  });

  it('벽이 받는 수량은 크기에 따라 달라진다', () => {
    // 빈 벽에서 안내하는 자리의 수 (벽 가운데를 기준으로 좌우 대칭)
    const count = (size: FrameSize, wallId: WallId, features = plain) => suggestSpots(frame(wallId, size, 0), [], features).filter((s) => s.wallId === wallId).length;
    // 20m 옆벽 한 줄: 작게 9, 보통 5, 크게 3, 메인 3
    expect(FRAME_SIZES.map((size) => count(size, 'left'))).toEqual([9, 5, 3, 3]);
    // 14m 안쪽 벽: 메인은 하나. 창이 있으면 창 양옆으로 나뉜다
    expect(FRAME_SIZES.map((size) => count(size, 'back'))).toEqual([5, 3, 3, 1]);
    expect(FRAME_SIZES.map((size) => count(size, 'back', withWindow))).toEqual([4, 2, 2, 0]);
    // 문 쪽 벽은 문 양옆 구간뿐이고 문 위에 이름표가 있어, 키가 큰 액자(크게·메인)는 들어가지 않는다
    expect(FRAME_SIZES.map((size) => count(size, 'front'))).toEqual([4, 2, 0, 0]);

    // 딱 붙여 걸면 옆벽 한 줄에 작은 액자 10개까지, 두 줄이면 20개까지 들어간다
    const pitch = frameRect(frame('left', 'small', 0)).u1 * 2 + FRAME_SIZE_SPECS.small.clearance;
    const [low, , high] = FRAME_SIZE_SPECS.small.rows;
    const packed: Record<string, FramePlacement> = {};
    for (let i = 0; i < 10; i++) {
      const x = Math.round(((i - 4.5) * (pitch + 0.02)) / 0.05) * 0.05;
      packed[`l${i}`] = frame('left', 'small', x, low);
      packed[`h${i}`] = frame('left', 'small', x, high);
    }
    expect(validateFrames(packed, plain)).toBeNull();
  });

  it('가까운 빈 자리를 찾는다', () => {
    const others: [string, FramePlacement][] = [['a', frame('left', 'medium', 0)]];
    const found = findSpot(frame('left', 'medium', 1), others, plain);
    expect(found?.position.x).toBeCloseTo(3.3, 5);
    expect(checkPlacement(found!, others, plain)).toBeNull();
    // 거리 제한 안에 없으면 null
    expect(findSpot(frame('left', 'medium', 1), others, plain, 1)).toBeNull();
    // 벽 밖을 가리켜도 벽 안에서 찾는다
    expect(findSpot(frame('left', 'small', 99), [], plain)?.position.x).toBeLessThan(10);
  });

  it('안내하는 자리는 모두 걸 수 있는 자리이고 서로 겹치지 않게 나뉜다', () => {
    const others = Object.entries(legacyAll()).slice(0, 6);
    for (const features of [plain, withWindow]) {
      for (const size of FRAME_SIZES) {
        const spots = suggestSpots(frame('left', size, 0), others, features);
        for (const spot of spots) expect(checkPlacement(spot, others, features), `${size} ${spot.wallId} ${spot.position.x}`).toBeNull();
        for (const wallId of WALL_IDS) {
          const xs = spots.filter((s) => s.wallId === wallId).map((s) => s.position.x).sort((a, b) => a - b);
          const width = frameRect(frame(wallId, size, 0)).u1 * 2;
          for (let i = 1; i < xs.length; i++) expect(xs[i] - xs[i - 1]).toBeGreaterThanOrEqual(width + FRAME_SIZE_SPECS[size].clearance - 0.051);
        }
      }
    }
    // 빈 벽에서는 벽 가운데가 들어 있다
    expect(suggestSpots(frame('left', 'hero', 0), [], plain).some((s) => s.wallId === 'left' && s.position.x === 0)).toBe(true);
  });

  it('새 작품의 자리: 번호의 자리 → 가까운 빈 자리 → 작은 액자 → 없음', () => {
    expect(autoPlace([], 3, withWindow)).toEqual(legacyPlacement(3));
    const taken: [string, FramePlacement][] = [['h', frame('left', 'hero', 0)]];
    const moved = autoPlace(taken, 4, withWindow);
    expect(moved).toMatchObject({ wallId: 'left', size: 'medium' });
    expect(checkPlacement(moved!, taken, withWindow)).toBeNull();
    // 벽마다 메인 작품(문 쪽 벽은 보통 크기)으로 채우면 보통 크기는 들어갈 곳이 없어 작은 액자로 건다
    const full: [string, FramePlacement][] = [
      ['a', frame('left', 'hero', -6.05)],
      ['b', frame('left', 'hero', 0)],
      ['c', frame('left', 'hero', 6.05)],
      ['d', frame('right', 'hero', -6.05)],
      ['e', frame('right', 'hero', 0)],
      ['f', frame('right', 'hero', 6.05)],
      ['g', frame('back', 'hero', 0)],
      ['h', frame('front', 'medium', -4.5)],
      ['i', frame('front', 'medium', 4.5)],
    ];
    expect(validateFrames(Object.fromEntries(full), plain)).toBeNull();
    const last = autoPlace(full, 0, plain);
    expect(last?.size).toBe('small');
    expect(checkPlacement(last!, full, plain)).toBeNull();
  });

  it('자리 바꾸기: 크기는 작품을 따라가고, 맞지 않으면 바꾸지 않는다', () => {
    const frames = { a: frame('left', 'hero', 0), b: frame('right', 'small', 4, 3.2), c: frame('back', 'medium', 3.5) };
    const ok = swapPlacements(frames, 'a', 'b', withWindow);
    expect(ok.issue).toBeNull();
    expect(ok.frames?.a).toMatchObject({ wallId: 'right', size: 'hero', position: { x: 4, y: 2.75 } });
    expect(ok.frames?.b).toMatchObject({ wallId: 'left', size: 'small', position: { x: 0, y: 2.75 } });
    expect(validateFrames(ok.frames!, withWindow)).toBeNull();
    const blocked = swapPlacements(frames, 'a', 'c', withWindow);
    expect(blocked).toMatchObject({ frames: null, issue: { code: 'window' }, artworkId: 'a' });
  });

  it('안 되는 이유를 사용자에게 보여 줄 문장으로 바꾼다', () => {
    expect(placementIssueText({ code: 'overlap', artworkId: 'a' }, () => '바다')).toContain('「바다」');
    expect(placementIssueText({ code: 'overlap' })).toContain('다른 액자');
    for (const code of ['edge', 'low', 'high', 'door', 'sign', 'window'] as const) expect(placementIssueText({ code }).length).toBeGreaterThan(5);
  });
});
