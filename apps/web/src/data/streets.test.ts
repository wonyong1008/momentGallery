// 전시 거리의 방문 구성 (D-170, 0.17.3): 들어올 때마다 새 구성, 전시관에서 30분 안에 돌아오면 이어 쓰기,
// 거리에 있는 동안·재연결 중에는 그대로, Room 키는 구성과 무관 (거절되면 키만 바꾼다), 서버가 없으면 예시 구성.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { discoveryPeriod, streetAssignmentId, type StreetVisitDto } from '@gallery-town/shared';
import { enterStreet, leaveStreetForGallery, reportStreetView, STREET_ENTRY_MS, STREET_RETURN_MS, streetPlan, streetRefused, takeStreetEntry } from './streets';

let n = 0;
/** 서버 흉내: POST /streets/<주제>/visits 마다 다른 visitId. 부른 주소를 적어 둔다 */
function serve(opts: { fail?: boolean; room?: string } = {}) {
  const calls: { method: string; url: string }[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ method: init?.method ?? 'GET', url });
      if (opts.fail) throw new TypeError('network down');
      const m = /\/api\/streets\/([a-z]+)\/visits$/.exec(url);
      if (m) {
        const body: StreetVisitDto = { visitId: `v${++n}`, category: m[1] as 'photo', room: opts.room ?? streetAssignmentId(m[1]!, discoveryPeriod(new Date()).key), lots: [] };
        return new Response(JSON.stringify(body), { status: 201, headers: { 'Content-Type': 'application/json' } });
      }
      return new Response(null, { status: 204 });
    }),
  );
  return calls;
}
const visits = (calls: { url: string }[]) => calls.filter((c) => c.url.endsWith('/visits')).length;

// 모듈 상태는 테스트 파일 안에서 이어지므로 테스트마다 다른 주제를 쓴다
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('전시 거리의 방문 구성', () => {
  it('들어올 때마다 새 구성을 받는다 (새로 고침·다시 입장) — 같은 입장의 곧바른 중복 호출(1.5초 안)은 같은 구성', async () => {
    const calls = serve();
    vi.useFakeTimers({ toFake: ['Date'] });
    const a = await enterStreet('photo');
    expect((await enterStreet('photo'))?.visitId).toBe(a?.visitId);
    vi.setSystemTime(Date.now() + 2000);
    const b = await enterStreet('photo');
    expect(a?.visitId).toBeTruthy();
    expect(b?.visitId).not.toBe(a?.visitId);
    expect(visits(calls)).toBe(2);
    expect(streetPlan('photo')?.visitId).toBe(b?.visitId);
  });

  it('같은 입장에서 두 번 불려도(개발 모드의 effect 두 번) 한 번만 받는다', async () => {
    const calls = serve();
    const [x, y] = await Promise.all([enterStreet('travel'), enterStreet('travel')]);
    expect(x?.visitId).toBe(y?.visitId);
    expect(visits(calls)).toBe(1);
  });

  it('이 거리에서 전시관에 들어갔다 30분 안에 돌아오면 같은 구성, 30분이 지났거나 다른 길로 오면 새 구성', async () => {
    const calls = serve();
    vi.useFakeTimers({ toFake: ['Date'] });
    const first = await enterStreet('pets');
    leaveStreetForGallery('pets');
    vi.setSystemTime(Date.now() + 60_000);
    expect((await enterStreet('pets'))?.visitId).toBe(first?.visitId);
    // 돌아온 직후 effect 가 한 번 더 돌아도 같은 구성 (개발 모드)
    expect((await enterStreet('pets'))?.visitId).toBe(first?.visitId);
    expect(visits(calls)).toBe(1);
    // 표시는 한 번만 쓴다 — 그다음 입장은 새 구성
    vi.setSystemTime(Date.now() + 2000);
    expect((await enterStreet('pets'))?.visitId).not.toBe(first?.visitId);
    // 30분이 지나면
    vi.setSystemTime(Date.now() + 2000);
    const kept = await enterStreet('pets');
    leaveStreetForGallery('pets');
    vi.setSystemTime(Date.now() + STREET_RETURN_MS + 1000);
    expect((await enterStreet('pets'))?.visitId).not.toBe(kept?.visitId);
  });

  it('거리에 있는 동안(재연결 포함) 서버에 다시 묻지 않는다 — 구성은 이 탭의 것', async () => {
    const calls = serve();
    const plan = await enterStreet('family');
    const before = calls.length;
    // 재연결은 streets 를 부르지 않는다: 구성을 읽기만
    expect(streetPlan('family')).toBe(plan);
    expect(streetPlan('family')).toBe(plan);
    expect(calls.length).toBe(before);
  });

  it('서버가 앞 Room 을 받지 않으면(두 기간 넘게 머묾) 건물은 그대로 두고 Room 키만 지금 기간으로', async () => {
    const old = streetAssignmentId('free', discoveryPeriod(new Date(Date.now() - 13 * 3600_000)).key);
    serve({ room: old });
    const plan = await enterStreet('free');
    expect(plan?.room).toBe(old);
    streetRefused(old);
    expect(streetPlan('free')?.room).toBe(streetAssignmentId('free', discoveryPeriod(new Date()).key));
    expect(streetPlan('free')?.visitId).toBe(plan?.visitId);
    expect(streetPlan('free')?.lots).toBe(plan?.lots);
  });

  it('노출은 서버가 준 visitId 로 한 번 알리고, 예시 구성(서버에 닿지 않음)은 알리지 않으며 Room 도 없다', async () => {
    const calls = serve();
    const plan = await enterStreet('illustration');
    reportStreetView(plan);
    expect(calls.some((c) => c.method === 'POST' && c.url.endsWith(`/streets/visits/${plan!.visitId}/views`))).toBe(true);
    vi.unstubAllGlobals();
    const failed = serve({ fail: true });
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.now() + 2000);
    await enterStreet('illustration');
    const example = streetPlan('illustration');
    expect(example?.visitId).toBeNull();
    expect(example?.room).toBeNull();
    reportStreetView(example);
    expect(failed.filter((c) => c.url.includes('/views'))).toHaveLength(0);
  });
});

describe('거리의 문으로 들어간 입장 (D-172)', () => {
  it('문으로 들어간 그 전시관의 입장에만 방문 구성의 ID 를 한 번 붙인다 — 다른 전시관·두 번째·2분 뒤·예시 구성은 붙이지 않는다', async () => {
    serve();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.now() + 3_600_000);
    const plan = await enterStreet('family');
    leaveStreetForGallery('family', 'g-1');
    expect(takeStreetEntry('g-other')).toBeNull();
    expect(takeStreetEntry('g-1')).toBe(plan!.visitId);
    expect(takeStreetEntry('g-1')).toBeNull();
    leaveStreetForGallery('family', 'g-2');
    vi.setSystemTime(Date.now() + STREET_ENTRY_MS + 1);
    expect(takeStreetEntry('g-2')).toBeNull();
    // 갈래 없이(예전 호출) 나가면 아무것도 남기지 않는다
    leaveStreetForGallery('family');
    expect(takeStreetEntry('g-1')).toBeNull();
  });
});
