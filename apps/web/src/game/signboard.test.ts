import { describe, expect, it } from 'vitest';
import { INFO_SIGN, LOT_SIGN, SIGN, signBoardParts, type SignBox } from './signboard';

const span = (b: SignBox, axis: 'x' | 'y' | 'z') => {
  const size = axis === 'x' ? b.w : axis === 'y' ? b.h : b.d;
  // 기울어진 지붕 널은 넉넉하게 잡는다
  const extra = b.tilt ? (Math.abs(Math.sin(b.tilt)) * (axis === 'y' ? b.w : b.h)) / 2 : 0;
  return [b[axis] - size / 2 - extra, b[axis] + size / 2 + extra];
};

describe.each([
  ['광장 안내 표지판', INFO_SIGN],
  ['빈 부지 안내판', LOT_SIGN],
])('%s', (_name, spec) => {
  const parts = signBoardParts(spec);
  const text = parts.text;
  const textX = [-text.w / 2, text.w / 2];
  const textY = [text.y - text.h / 2, text.y + text.h / 2];

  it('지지대·가로대·지붕은 글자 영역을 가리지 않는다 (정면에서 볼 때 겹치지 않는다)', () => {
    for (const part of [...parts.posts, parts.beam, ...parts.roof]) {
      const [x0, x1] = span(part, 'x');
      const [y0, y1] = span(part, 'y');
      const overlapX = x0 < textX[1] && x1 > textX[0];
      const overlapY = y0 < textY[1] && y1 > textY[0];
      expect(overlapX && overlapY).toBe(false);
    }
  });

  it('글자 면은 판 안쪽에 여백을 두고 놓이고, 판 표면보다 앞에 있다', () => {
    expect(text.w).toBeLessThanOrEqual(parts.board.w - SIGN.frame * 2 + 1e-9);
    expect(text.h).toBeLessThanOrEqual(parts.board.h - SIGN.frame * 2 + 1e-9);
    expect(text.z).toBeGreaterThan(parts.board.d / 2);
    // 너무 떠 있지도 않다
    expect(text.z - parts.board.d / 2).toBeLessThan(0.02);
  });

  it('지지대는 바닥에서 시작해 판 양옆에 붙어 있다 (떠 있거나 바닥을 뚫지 않는다)', () => {
    expect(parts.posts).toHaveLength(2);
    for (const post of parts.posts) {
      const [y0, y1] = span(post, 'y');
      expect(y0).toBeCloseTo(0, 9);
      expect(y1).toBeGreaterThan(spec.bottom + spec.height);
      // 판의 옆면과 지지대의 안쪽 면이 맞닿는다
      expect(Math.abs(post.x) - post.w / 2).toBeCloseTo(parts.board.w / 2, 9);
    }
    // 가로대는 지지대 위에 얹혀 있다
    expect(span(parts.beam, 'y')[0]).toBeCloseTo(span(parts.posts[0], 'y')[1], 9);
    expect(parts.top).toBeGreaterThan(span(parts.beam, 'y')[1]);
  });

  it('충돌 범위가 지지대 바깥면까지 덮는다', () => {
    expect(parts.footprint.hw).toBeCloseTo(spec.width / 2 + SIGN.post, 9);
  });
});
