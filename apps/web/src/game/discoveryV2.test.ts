// 전시 거리 v2: 방문마다 달라지는 혼합 추천의 순수 함수 (packages/shared 의 drawStreetVisit, D-170)
import { describe, expect, it } from 'vitest';
import { compareVisits, DISCOVERY_REASON_NAMES, DISCOVERY_REASONS, drawPlazaPick, drawStreetVisit, seededRng, STREET_LOT_COUNT, STREET_MIX_V2, VISIT_SETTINGS, type DiscoveryCandidate, type DiscoveryReason } from '@gallery-town/shared';

const NOW = new Date('2026-11-21T03:00:00Z');
const daysAgo = (d: number) => new Date(NOW.getTime() - d * 86_400_000).toISOString();
const member = (id: string, o: Partial<DiscoveryCandidate> = {}): DiscoveryCandidate => ({ id, isOperator: false, publishedAt: daysAgo(40), artworkCount: 5, visits: 0, impressions: 10, ...o });
const curator = (id: string): DiscoveryCandidate => ({ id, isOperator: true, publishedAt: daysAgo(400), artworkCount: 8, visits: 0, impressions: 0 });
const range = (n: number, f: (i: number) => DiscoveryCandidate) => Array.from({ length: n }, (_, i) => f(i));

/** 넉넉한 후보: 오래된 회원 30(일부는 인기), 새 전시 6, 큐레이터 5 */
const plenty = [
  ...range(30, (i) => member(`old${i}`, i < 5 ? { visits: 40, impressions: 50 } : {})),
  ...range(6, (i) => member(`new${i}`, { publishedAt: daysAgo(3), impressions: 2 })),
  ...range(5, (i) => curator(`cur${i}`)),
];
const friends = [{ id: 'fr1' }, { id: 'fr2' }, { id: 'fr3' }];
const count = (lots: { reason: DiscoveryReason }[]) => lots.reduce<Record<string, number>>((a, l) => ({ ...a, [l.reason]: (a[l.reason] ?? 0) + 1 }), {});
const draw = (seed: string, o: Partial<Parameters<typeof drawStreetVisit>[0]> = {}) => drawStreetVisit({ candidates: plenty, friends, seed, now: NOW, ...o });

describe('drawStreetVisit — 혼합 비율', () => {
  it('후보가 넉넉하면 인기 2·신규 2·발견 2·큐레이터 1·친구 1, 8채 모두 다른 전시관, 부지 번호 0~7', () => {
    expect(Object.values(STREET_MIX_V2).reduce((a, b) => a + b, 0)).toBe(STREET_LOT_COUNT);
    for (let s = 0; s < 50; s++) {
      const lots = draw(`seed-${s}`);
      expect(lots).toHaveLength(8);
      expect(new Set(lots.map((l) => l.galleryId)).size).toBe(8);
      expect(lots.map((l) => l.index).sort()).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
      expect(count(lots)).toEqual({ featured: 2, new: 2, discover: 2, curator: 1, friends: 1 });
      // 유형과 실제 후보가 맞다
      for (const l of lots) {
        if (l.reason === 'new') expect(l.galleryId).toMatch(/^new/);
        if (l.reason === 'curator') expect(l.galleryId).toMatch(/^cur/);
        if (l.reason === 'friends') expect(l.galleryId).toMatch(/^fr/);
      }
    }
  });

  it('친구가 없으면 친구 몫은 일반 후보(발견)로 — 빈 부지가 생기지 않는다', () => {
    const lots = draw('no-friends', { friends: [] });
    expect(lots).toHaveLength(8);
    expect(count(lots).friends).toBeUndefined();
    expect(count(lots).discover).toBe(3);
  });

  it('새 전시가 없으면 그 자리를 다른 후보로, 후보가 8곳보다 적으면 있는 만큼만 (중복 없이)', () => {
    const noNew = plenty.filter((c) => !c.id.startsWith('new'));
    const lots = draw('no-new', { candidates: noNew, friends: [] });
    expect(lots).toHaveLength(8);
    expect(count(lots).new).toBeUndefined();
    const few = [member('a'), member('b'), curator('c')];
    const small = draw('few', { candidates: few, friends: [] });
    expect(small.map((l) => l.galleryId).sort()).toEqual(['a', 'b', 'c']);
    expect(draw('empty', { candidates: [], friends: [] })).toEqual([]);
  });

  it('작품이 없는 전시관은 서지 않는다', () => {
    const lots = draw('empty-art', { candidates: [member('x', { artworkCount: 0 }), member('y')], friends: [] });
    expect(lots.map((l) => l.galleryId)).toEqual(['y']);
  });
});

describe('drawStreetVisit — 무작위성', () => {
  it('같은 시드·같은 후보면 같은 결과 (재현 가능), 시드가 다르면 구성이 달라진다', () => {
    expect(draw('same')).toEqual(draw('same'));
    const sets = new Set(range(30, (i) => member(String(i))).map((_, i) => draw(`v${i}`).map((l) => l.galleryId).sort().join(',')));
    expect(sets.size).toBeGreaterThanOrEqual(28);
  });

  it('건물 자리와 유형의 순서도 섞인다: 입구(0번) 부지에 여러 유형이 선다', () => {
    const atZero = new Set(range(60, () => member('x')).map((_, i) => draw(`pos${i}`).find((l) => l.index === 0)!.reason));
    expect(atZero.size).toBeGreaterThanOrEqual(4);
  });

  it('인기 전시는 상위 몇 곳만 반복되지 않는다: 압도적인 1위도 매번 서지는 않고, 상위 후보가 고루 선다', () => {
    const star = member('star', { visits: 500, impressions: 10 });
    const pool = [star, ...plenty];
    const seen = new Map<string, number>();
    const N = 300;
    for (let i = 0; i < N; i++) for (const l of drawStreetVisit({ candidates: pool, seed: `pop${i}`, now: NOW })) if (l.reason === 'featured') seen.set(l.galleryId, (seen.get(l.galleryId) ?? 0) + 1);
    expect((seen.get('star') ?? 0) / N).toBeLessThan(0.4);
    expect(seen.size).toBeGreaterThanOrEqual(VISIT_SETTINGS.popularPoolSize - 1);
  });

  it('최근 본 전시관은 다음 방문에서 거의 다시 나오지 않는다 (후보가 넉넉할 때)', () => {
    let overlap = 0;
    for (let i = 0; i < 40; i++) {
      const first = draw(`r${i}a`, { friends: [] });
      const second = draw(`r${i}b`, { friends: [], recent: new Set(first.map((l) => l.galleryId)) });
      overlap += second.filter((l) => first.some((f) => f.galleryId === l.galleryId)).length;
    }
    // 큐레이터는 5곳뿐이라 가끔 겹칠 수 있다 — 평균 한 채 미만
    expect(overlap / 40).toBeLessThan(1);
  });

  it('후보가 적으면 최근 본 것이라도 세운다 (빈 부지보다 낫다)', () => {
    const few = [member('a'), member('b'), curator('c')];
    const lots = draw('few-recent', { candidates: few, friends: [], recent: new Set(['a', 'b', 'c']) });
    expect(lots).toHaveLength(3);
  });

  it('여러 번 방문하면 회원 전시관이 모두 한 번 이상 서고, 새 전시는 늘 두 자리를 얻는다', () => {
    const appeared = new Set<string>();
    let recent = new Set<string>();
    for (let i = 0; i < 40; i++) {
      const lots = draw(`all${i}`, { friends: [], recent });
      expect(count(lots).new).toBe(2);
      lots.forEach((l) => appeared.add(l.galleryId));
      recent = new Set(lots.map((l) => l.galleryId));
    }
    for (const c of plenty) expect(appeared.has(c.id), c.id).toBe(true);
  });

  it('친구 전시관은 friends 로 받은 것만 친구 몫에 서고, 받지 않은 친구 공개 전시관은 결코 나오지 않는다', () => {
    for (let i = 0; i < 30; i++) {
      const lots = draw(`fo${i}`, { friends: [] });
      expect(lots.some((l) => l.galleryId.startsWith('fr'))).toBe(false);
    }
  });
});

describe('drawPlazaPick · seededRng', () => {
  it('광장 대표는 후보 중 하나, 시드마다 달라질 수 있고 후보가 없으면 null', () => {
    const picks = new Set(range(40, (i) => member(String(i))).map((_, i) => drawPlazaPick(plenty, { seed: `p${i}`, now: NOW })));
    expect(picks.size).toBeGreaterThan(10);
    for (const p of picks) expect(plenty.some((c) => c.id === p)).toBe(true);
    expect(drawPlazaPick([], { seed: 'x', now: NOW })).toBeNull();
  });
  it('seededRng 는 0 이상 1 미만, 같은 시드는 같은 수열', () => {
    const a = seededRng('k');
    const b = seededRng('k');
    for (let i = 0; i < 100; i++) {
      const x = a();
      expect(x).toBe(b());
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThan(1);
    }
  });
});

// ── 0.17.4: 추천 품질 보강 ──────────────────────────────────
describe('추천 품질 (0.17.4)', () => {
  it('추천 이유 이름은 다섯 유형 모두 있고 입간판 한 줄(7자 이하)에 들어간다', () => {
    for (const r of DISCOVERY_REASONS) {
      expect(DISCOVERY_REASON_NAMES[r]).toBeTruthy();
      expect(DISCOVERY_REASON_NAMES[r].length).toBeLessThanOrEqual(7);
    }
    expect(DISCOVERY_REASON_NAMES.featured).toBe('인기 전시');
    expect(DISCOVERY_REASON_NAMES.friends).toBe('친구의 전시');
  });

  it('대체 순서: 새 전시·친구가 없고 큐레이터만 많으면 발견 → 인기 → 큐레이터 순으로 채운다', () => {
    const pool = [...range(3, (i) => member(`m${i}`)), ...range(10, (i) => curator(`c${i}`))];
    for (let s = 0; s < 20; s++) {
      const lots = draw(`fb${s}`, { candidates: pool, friends: [] });
      expect(lots).toHaveLength(8);
      expect(count(lots)).toEqual({ discover: 2, featured: 1, curator: 5 });
    }
    // 큐레이터가 없으면 그 한 자리는 회원 전시관으로
    const noCur = draw('nocur', { candidates: plenty.filter((c) => !c.isOperator) });
    expect(count(noCur)).toEqual({ featured: 2, new: 2, discover: 3, friends: 1 });
  });

  it('친구가 있으면 친구 몫은 친구 전시관이고, 친구가 한 곳뿐이면 한 자리만 (나머지 몫은 그대로)', () => {
    const lots = draw('one-friend', { friends: [{ id: 'fr1' }] });
    expect(count(lots)).toEqual({ featured: 2, new: 2, discover: 2, curator: 1, friends: 1 });
    expect(lots.find((l) => l.reason === 'friends')!.galleryId).toBe('fr1');
  });

  it('신규 전시관은 인기 전시가 아무리 많아도 노출 기회를 잃지 않는다: 방문 30번에 새 전시 6곳이 고루 선다', () => {
    const crowd = [...range(40, (i) => member(`hot${i}`, { visits: 500, impressions: 20 })), ...range(6, (i) => member(`new${i}`, { publishedAt: daysAgo(1), impressions: 0 })), curator('c0')];
    const seen = new Map<string, number>();
    let recent = new Set<string>();
    for (let i = 0; i < 30; i++) {
      const lots = draw(`crowd${i}`, { candidates: crowd, friends: [], recent });
      expect(count(lots).new).toBe(2);
      for (const l of lots) if (l.reason === 'new') seen.set(l.galleryId, (seen.get(l.galleryId) ?? 0) + 1);
      recent = new Set(lots.map((l) => l.galleryId));
    }
    expect(seen.size).toBe(6);
    for (const n of seen.values()) expect(n).toBeGreaterThanOrEqual(5); // 60자리를 6곳이 나눈다 — 평균 10
  });

  it('다양성: 후보가 넉넉하면 연속 방문의 건물 대부분이 실제로 바뀌고, 후보가 8곳뿐이면 자리만 바뀐다 (교체 0)', () => {
    let prev = draw('div0', { friends: [] });
    const sum = { kept: 0, moved: 0, replaced: 0 };
    for (let i = 1; i <= 40; i++) {
      const next = draw(`div${i}`, { friends: [], recent: new Set(prev.map((l) => l.galleryId)) });
      const d = compareVisits(prev, next);
      sum.kept += d.kept;
      sum.moved += d.moved;
      sum.replaced += d.replaced;
      prev = next;
    }
    expect(sum.replaced / 40).toBeGreaterThan(7); // 8채 중 평균 7채 넘게 새 전시관
    const eight = [...range(5, (i) => member(`e${i}`)), ...range(3, (i) => curator(`k${i}`))];
    let p = draw('eight0', { candidates: eight, friends: [] });
    let moved = 0;
    for (let i = 1; i <= 20; i++) {
      const n = draw(`eight${i}`, { candidates: eight, friends: [], recent: new Set(p.map((l) => l.galleryId)) });
      const d = compareVisits(p, n);
      expect(d.replaced).toBe(0);
      expect(d.kept + d.moved).toBe(8);
      moved += d.moved;
      p = n;
    }
    expect(moved / 20).toBeGreaterThan(5); // 자리는 대부분 바뀐다
  });
});
