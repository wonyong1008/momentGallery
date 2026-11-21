// packages/shared 의 발견 알고리즘(discovery.ts) 테스트: 거리 부지 배정, 예비 후보, 탐색 목록, 관심 주제, 기간.
import { beforeAll, describe, expect, it } from 'vitest';
import {
  assignStreet,
  discoveryPeriod,
  discoverySectionsOf,
  featuredScore,
  parseStreetAssignmentId,
  previousPeriod,
  settleAssignment,
  STREET_LOT_COUNT,
  STREET_MIX,
  streetAssignmentId,
  topInterests,
  type DiscoveryCandidate,
} from '@gallery-town/shared';
import { showExampleStreet, streetLots } from '../data/streets';
import { CATEGORIES } from '../data/categories';
import { listGalleriesByCategory } from '../data/galleries';
import { galleryIdFrom } from '../ui/ExplorePanel';
import { STREET } from './layouts/streetLayout';

// 서버 없이 시험한다: 모든 거리를 예시 구성(번들된 큐레이터 전시관)으로 둔다 (0.17.3 부터 거리 구성은 들어갈 때 받으므로 명시한다)
beforeAll(() => CATEGORIES.forEach((c) => showExampleStreet(c.id)));

const NOW = new Date('2026-11-20T07:30:00Z');
const daysAgo = (d: number) => new Date(NOW.getTime() - d * 86_400_000).toISOString();
const member = (id: string, o: Partial<DiscoveryCandidate> = {}): DiscoveryCandidate => ({ id, isOperator: false, publishedAt: daysAgo(30), artworkCount: 5, visits: 0, impressions: 0, ...o });
const curator = (id: string): DiscoveryCandidate => ({ id, isOperator: true, publishedAt: daysAgo(400), artworkCount: 8, visits: 0, impressions: 0 });
const curators = (n: number) => Array.from({ length: n }, (_, i) => curator(`cur${i}`));
const ids = (plan: ReturnType<typeof assignStreet>) => plan.lots.map((l) => l.galleryId);

describe('거리 부지 배정 (assignStreet)', () => {
  it('부지 수와 몫이 맞고 웹의 거리 부지 수와 같다', () => {
    expect(STREET_LOT_COUNT).toBe(STREET.lotCount);
    expect(Object.values(STREET_MIX).reduce((a, b) => a + b, 0)).toBe(STREET_LOT_COUNT);
  });

  it('후보가 없으면 빈 배정 (오류 없음)', () => {
    expect(assignStreet([], { seed: 'x', now: NOW })).toEqual({ lots: [], reserve: [] });
  });

  it('회원 전시관이 충분하면 유형별 몫대로, 같은 전시관은 한 번만, 부지 번호는 0부터 차례로', () => {
    const fresh = Array.from({ length: 4 }, (_, i) => member(`new${i}`, { publishedAt: daysAgo(2) }));
    const old = Array.from({ length: 10 }, (_, i) => member(`old${i}`, { visits: i, impressions: 20 }));
    const plan = assignStreet([...fresh, ...old, ...curators(5)], { seed: 'photo:20261120T06', now: NOW });
    expect(plan.lots).toHaveLength(8);
    expect(new Set(ids(plan)).size).toBe(8);
    expect(plan.lots.map((l) => l.index)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    const count = (r: string) => plan.lots.filter((l) => l.reason === r).length;
    expect([count('featured'), count('new'), count('discover'), count('curator')]).toEqual([2, 2, 2, 2]);
    // 거리 입구의 두 부지에 추천과 새 전시
    expect(plan.lots.slice(0, 2).map((l) => l.reason)).toEqual(['featured', 'new']);
    // 예비 후보에는 배정된 것이 없다
    for (const r of plan.reserve) expect(ids(plan)).not.toContain(r.galleryId);
  });

  it('작품이 없는 전시관은 서지 않고, 회원이 모자라면 큐레이터 전시관으로 채운다', () => {
    const plan = assignStreet([member('a'), member('empty', { artworkCount: 0 }), ...curators(10)], { seed: 's', now: NOW });
    expect(ids(plan)).not.toContain('empty');
    expect(ids(plan)).toContain('a');
    expect(plan.lots.filter((l) => l.reason === 'curator')).toHaveLength(7);
  });

  it('큐레이터도 모자라면 있는 만큼만 (빈 부지)', () => {
    expect(assignStreet([member('a'), ...curators(2)], { seed: 's', now: NOW }).lots).toHaveLength(3);
  });

  it('새로 공개한 전시관은 인기 전시관이 많아도 자리를 얻는다', () => {
    const popular = Array.from({ length: 12 }, (_, i) => member(`pop${i}`, { visits: 200, impressions: 100 }));
    const plan = assignStreet([...popular, member('brandnew', { publishedAt: daysAgo(1), artworkCount: 1 }), ...curators(5)], { seed: 's', now: NOW });
    expect(plan.lots.find((l) => l.galleryId === 'brandnew')?.reason).toBe('new');
  });

  it('같은 입력이면 같은 결과, 시드(기간)가 바뀌면 순서가 달라질 수 있다', () => {
    const list = [...Array.from({ length: 20 }, (_, i) => member(`m${i}`)), ...curators(8)];
    const a = assignStreet(list, { seed: 'photo:20261120T06', now: NOW });
    expect(assignStreet([...list].reverse(), { seed: 'photo:20261120T06', now: NOW })).toEqual(a);
    const b = assignStreet(list, { seed: 'photo:20261120T12', now: NOW });
    expect(ids(b)).not.toEqual(ids(a));
  });

  it('인기만 반복하지 않는다: 바로 전 기간에 섰던 인기 전시관은 점수가 깎인다', () => {
    const star = member('star', { visits: 40, impressions: 40 });
    const recent = new Set(['star']);
    expect(featuredScore(star, 's', recent)).toBeLessThan(featuredScore(star, 's', new Set()));
    const rivals = Array.from({ length: 6 }, (_, i) => member(`r${i}`, { visits: 8, impressions: 40 }));
    const plan = assignStreet([star, ...rivals], { seed: 's', now: NOW, recent, mix: { featured: 1, new: 0, discover: 0, curator: 0, friends: 0 }, lots: 1 });
    expect(ids(plan)).not.toEqual(['star']);
  });

  it('여러 기간을 지나면 회원 전시관 30곳이 모두 거리에 선다 (노출이 적은 순으로 돌아감)', () => {
    const list = Array.from({ length: 30 }, (_, i) => member(`m${i}`, { publishedAt: daysAgo(i < 4 ? 3 : 40) }));
    const shown = new Set<string>();
    let recent = new Set<string>();
    for (let period = 0; period < 12; period++) {
      const plan = assignStreet([...list, ...curators(5)], { seed: `photo:${period}`, now: NOW, recent });
      for (const l of plan.lots) {
        shown.add(l.galleryId);
        // 이 기간에 본 사람이 있다고 치고 실제 노출을 더한다
        const c = list.find((x) => x.id === l.galleryId);
        if (c) c.impressions += 3;
      }
      recent = new Set(ids(plan));
    }
    for (const c of list) expect(shown.has(c.id), c.id).toBe(true);
  });

  it('settleAssignment: 빠진 전시관 자리는 예비 후보로 같은 순서로 채운다', () => {
    const plan = assignStreet([member('a'), member('b'), ...curators(10)], { seed: 's', now: NOW });
    const available = new Set([...ids(plan), ...plan.reserve.map((r) => r.galleryId)]);
    available.delete('a');
    const first = settleAssignment(plan, available);
    expect(first.map((l) => l.galleryId)).not.toContain('a');
    expect(first).toHaveLength(plan.lots.length);
    expect(first.find((l) => l.index === plan.lots.find((x) => x.galleryId === 'a')!.index)?.galleryId).toBe(plan.reserve.find((r) => r.galleryId !== 'a' && available.has(r.galleryId))!.galleryId);
    expect(settleAssignment(plan, available)).toEqual(first);
    expect(new Set(first.map((l) => l.galleryId)).size).toBe(first.length);
  });
});

describe('탐색 목록 (discoverySectionsOf)', () => {
  const list = [
    ...['photo', 'pets'].flatMap((cat) => Array.from({ length: 4 }, (_, i) => ({ ...member(`${cat}-m${i}`, { publishedAt: daysAgo(i === 0 ? 2 : 50) }), category: cat }))),
    ...['photo', 'pets', 'travel'].flatMap((cat) => Array.from({ length: 3 }, (_, i) => ({ ...curator(`${cat}-c${i}`), category: cat }))),
  ];
  it('관심 주제가 없으면 주제 목록은 비고, 있으면 그 주제만. 한 전시관은 한 목록에만', () => {
    const plain = discoverySectionsOf(list, { seed: 'e', now: NOW });
    expect(plain.topic).toEqual([]);
    expect(plain.fresh.sort()).toEqual(['pets-m0', 'photo-m0']);
    const personal = discoverySectionsOf(list, { seed: 'e', now: NOW, topics: ['pets'] });
    for (const id of personal.topic) expect(id.startsWith('pets')).toBe(true);
    const all = Object.values(personal).flat();
    expect(new Set(all).size).toBe(all.length);
  });
});

describe('기간·배정 ID·관심 주제', () => {
  it('6시간 단위 기간과 배정 ID', () => {
    const p = discoveryPeriod(NOW);
    expect(p.key).toBe('20261120T06');
    expect(p.start.toISOString()).toBe('2026-11-20T06:00:00.000Z');
    expect(p.end.toISOString()).toBe('2026-11-20T12:00:00.000Z');
    expect(previousPeriod(NOW).key).toBe('20261120T00');
    expect(streetAssignmentId('photo', p.key)).toBe('photo:20261120T06');
    expect(parseStreetAssignmentId('photo:20261120T06')).toEqual({ category: 'photo', periodKey: '20261120T06' });
    expect(parseStreetAssignmentId('photo:2026')).toBeNull();
  });

  it('관심 주제: 두 번 이상 들어간 주제 중 많은 순 두 개', () => {
    expect(topInterests({})).toEqual([]);
    expect(topInterests({ photo: 1 })).toEqual([]);
    expect(topInterests({ photo: 3, pets: 5, travel: 2, free: 9 })).toEqual(['free', 'pets']);
  });

  it('주소에서 전시관 ID 꺼내기', () => {
    expect(galleryIdFrom('http://localhost:5173/gallery/g_abc123')).toBe('g_abc123');
    expect(galleryIdFrom(' seoul-night ')).toBe('seoul-night');
    expect(galleryIdFrom('../etc/passwd')).toBeNull();
  });
});

describe('예시 데이터의 거리 (서버에 닿지 않을 때)', () => {
  it('주제마다 번들된 큐레이터 전시관이 모두 서고 겹치지 않는다', () => {
    for (const c of CATEGORIES) {
      const lots = streetLots(c.id).filter((l) => l !== null);
      expect(lots.map((l) => l!.gallery.id).sort()).toEqual(listGalleriesByCategory(c.id).map((g) => g.id).sort());
    }
  });
});
