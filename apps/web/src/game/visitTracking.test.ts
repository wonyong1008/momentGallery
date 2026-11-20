import { describe, expect, it } from 'vitest';
import { visitDecision } from './visitTracking';

const base = { source: 'server' as const, authReady: true, userId: null, ownerId: 'owner' };

describe('전시관 방문을 알릴 때', () => {
  it('주소로 바로 연 큐레이터 전시관: 예시로 먼저 그려진 동안은 기다리고, 서버에 닿으면 알린다', () => {
    // ① 장면이 막 떴다: 번들 예시, 로그인 확인 전
    expect(visitDecision({ ...base, source: 'example', authReady: false })).toBe('wait');
    // ② 로그인 확인이 먼저 끝났다 (손님)
    expect(visitDecision({ ...base, source: 'example' })).toBe('wait');
    // ③ 서버의 전시관으로 바뀌었다 → 이제 알린다 (예전에는 ①에서 끝나 영영 알리지 않았다)
    expect(visitDecision(base)).toBe('send');
  });

  it('서버 연결이 먼저 끝나도 로그인 확인을 기다린다 — 주인을 손님으로 세지 않게', () => {
    expect(visitDecision({ ...base, authReady: false })).toBe('wait');
    expect(visitDecision({ ...base, userId: 'owner' })).toBe('owner');
  });

  it('앱 안에서 들어온 경우(거리·탐색·프로필)는 바로 정해진다: 손님과 다른 회원은 알리고 주인은 알리지 않는다', () => {
    expect(visitDecision(base)).toBe('send');
    expect(visitDecision({ ...base, userId: 'someone-else' })).toBe('send');
    expect(visitDecision({ ...base, userId: 'owner' })).toBe('owner');
  });

  it('서버에 닿지 않는 동안에는 알리지 않는다', () => {
    expect(visitDecision({ ...base, source: 'example', userId: 'someone-else' })).toBe('wait');
  });
});
