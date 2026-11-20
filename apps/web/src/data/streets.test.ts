// 친구를 따라 전시 거리에 들어갈 때의 거리 배정 (D-139, D-155, 0.16.1).
// 친구가 6시간 경계를 넘겨 앞 기간의 배정에 남아 있으면, 따라간 사람도 그 배정(= 그 Room)을 써야 한다 —
// 거리 장면이 뜨며 "지금 기간의 배정"을 새로 받아 Room 이 바뀌면 친구와 갈라진다.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { discoveryPeriod, previousPeriod, streetAssignmentId, type StreetAssignmentDto } from '@gallery-town/shared';
import { loadStreet, pinStreet, streetPlan } from './streets';

const now = new Date();
const cur = discoveryPeriod(now);
const prev = previousPeriod(now);
const dto = (category: string, period: { key: string; start: Date; end: Date }): StreetAssignmentDto =>
  ({ id: streetAssignmentId(category as 'photo', period.key), category, periodStart: period.start.toISOString(), periodEnd: period.end.toISOString(), lots: [] }) as unknown as StreetAssignmentDto;
/** 서버 흉내: 지금 기간의 배정(`/streets/<주제>`)과 ID 로 받는 배정. 부른 주소를 적어 둔다 */
function serve() {
  const calls: string[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      calls.push(url);
      const m = /\/api\/streets\/(assignments\/)?([^/?]+)$/.exec(url);
      if (!m) return new Response('{}', { status: 404 });
      const body = m[1] ? dto(decodeURIComponent(m[2]!).split(':')[0]!, decodeURIComponent(m[2]!).endsWith(prev.key) ? prev : cur) : dto(m[2]!, cur);
      return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }),
  );
  return calls;
}

afterEach(() => vi.unstubAllGlobals());

describe('친구가 보는 거리 배정을 쓴다', () => {
  it('앞 기간의 배정을 받아 둔 뒤 거리 장면이 떠도(loadStreet) 그 배정이 그대로다 — 지금 기간의 것으로 바뀌지 않는다', async () => {
    const calls = serve();
    const friendsId = streetAssignmentId('travel', prev.key);
    expect(await pinStreet('travel', friendsId)).toBe(true);
    expect(streetPlan('travel').id).toBe(friendsId);
    // 거리 장면이 뜰 때 하는 일
    const plan = await loadStreet('travel');
    expect(plan?.id).toBe(friendsId);
    expect(streetPlan('travel').id).toBe(friendsId);
    // 지금 기간의 배정을 새로 받지 않았다
    expect(calls.filter((u) => u.endsWith('/api/streets/travel'))).toEqual([]);
  });

  it('이미 받아 둔 배정이 친구의 것과 같아도(내 것도 앞 기간) 장면이 뜨며 바뀌지 않는다', async () => {
    serve();
    const friendsId = streetAssignmentId('pets', prev.key);
    await pinStreet('pets', friendsId);
    // 같은 배정을 다시 고정 (이미 캐시에 있음)
    expect(await pinStreet('pets', friendsId)).toBe(true);
    await loadStreet('pets');
    expect(streetPlan('pets').id).toBe(friendsId);
  });

  it('먼저 시작된 "지금 배정 받기"가 뒤늦게 끝나도 친구의 배정을 덮어쓰지 않는다. 강제로 다시 받으면(서버가 그 배정을 받지 않을 때) 바뀐다', async () => {
    serve();
    const friendsId = streetAssignmentId('family', prev.key);
    const loadingCurrent = loadStreet('family');
    await pinStreet('family', friendsId);
    await loadingCurrent;
    expect(streetPlan('family').id).toBe(friendsId);
    await loadStreet('family', { force: true });
    expect(streetPlan('family').id).toBe(streetAssignmentId('family', cur.key));
  });
});
