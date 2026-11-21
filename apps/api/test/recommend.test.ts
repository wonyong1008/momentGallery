// 전시 거리·광장의 개인화 혼합 추천 (D-170, 0.17.3): 방문마다 새 구성, 비율과 대체, 친구 공개는 친구에게만,
// 노출은 서버가 준 visitId 로만, 메모리·DB 가 늘지 않음.
import { and, eq, sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { discoveryPeriod, statsDay, streetAssignmentId, type AdminOverviewDto, type FriendRelationDto, type GalleryDto, type StreetVisitDto } from '@gallery-town/shared';
import { db } from '../src/db/client';
import { recordEnter } from '../src/analytics';
import { analyticsEvents, artworks, categories, galleries, galleryDailyStats, recommendDailyStats, streetAssignments, users } from '../src/db/schema';
import { rateLimit } from '../src/lib/rateLimit';
import { RECOMMEND_RULES, recommendStats, resetRecommendState } from '../src/recommend';
import { viewerOf } from '../src/routes/discovery';
import { Client, makeTestApp, resetDb, signUp } from './helpers';

const { app } = makeTestApp();
const OPERATOR = '00000000-0000-4000-8000-000000000001';
const DAY = 86_400_000;

beforeEach(async () => {
  await resetDb();
  resetRecommendState();
  rateLimit.reset();
});
afterEach(() => rateLimit.setEnabled(false));

const visit = async (c: Client, category = 'photo') => {
  const res = await c.post(`/api/streets/${category}/visits`);
  if (res.status !== 201) throw new Error(`${res.status} ${await res.text()}`);
  return (await res.json()) as StreetVisitDto;
};
const ids = (v: StreetVisitDto) => v.lots.map((l) => l.gallery.id);

let seq = 0;
/** 전시관 한 곳을 DB 에 바로 넣는다 (작품 한 점) — 많은 후보를 빠르게 만들려고 */
async function put(ownerId: string, o: { category?: string; visibility?: 'public' | 'friends' | 'unlisted' | 'private'; publishedDaysAgo?: number; visits?: number; artworks?: number; title?: string } = {}) {
  const [cat] = await db.select().from(categories).where(eq(categories.slug, o.category ?? 'photo'));
  const id = `g-rec-${++seq}`;
  const at = new Date(Date.now() - (o.publishedDaysAgo ?? 40) * DAY);
  const visibility = o.visibility ?? 'public';
  await db.insert(galleries).values({ id, ownerId, title: o.title ?? `전시 ${seq}`, categoryId: cat!.id, theme: 'white', exterior: 'modern', exteriorColor: '#c5dff0', visibility, createdAt: at, publishedAt: visibility === 'public' ? at : null });
  for (let i = 0; i < (o.artworks ?? 1); i++) await db.insert(artworks).values({ id: `${id}-a${i}`, galleryId: id, title: '작품', imagePath: `galleries/${id}/a${i}.webp` });
  if (o.visits) await db.insert(galleryDailyStats).values({ galleryId: id, day: statsDay(new Date()), visits: o.visits, impressions: 20 });
  return id;
}
async function operator() {
  await db
    .insert(users)
    .values({ id: OPERATOR, email: 'operator@gallery-town.invalid', nickname: 'Gallery Town 운영팀', avatar: { bodyType: 'male', hairStyle: 'short', hairColor: '#63402c', topColor: '#f2b134', pantsColor: '#2f3a5f', shoesColor: '#3a86c8' }, role: 'operator' })
    .onConflictDoNothing();
  return OPERATOR;
}
async function member(nickname: string, handle: string) {
  const s = await signUp(app, { nickname });
  await db.update(users).set({ handle }).where(eq(users.id, s.user.id));
  return { ...s, handle, id: s.user.id };
}
async function befriend(a: Awaited<ReturnType<typeof member>>, b: Awaited<ReturnType<typeof member>>) {
  const sent = (await (await a.client.post('/api/friends/requests', { handle: b.handle })).json()) as FriendRelationDto;
  expect((await b.client.post(`/api/friends/requests/${sent.id}/accept`)).status).toBe(200);
  return sent.id!;
}

/** 사진 주제에 넉넉한 후보: 오래된 회원 전시 30(그중 5곳 인기), 새 전시 6, 큐레이터 5, 친구의 전체 공개 1·친구 공개 1 */
async function world() {
  const maker = await member('작가', 'maker');
  const friend = await member('친구', 'friend');
  const viewer = await member('보는이', 'viewer');
  const stranger = await member('모르는이', 'stranger_x');
  await befriend(friend, viewer);
  const op = await operator();
  const old = [];
  for (let i = 0; i < 30; i++) old.push(await put(maker.id, { visits: i < 5 ? 40 : 0 }));
  const fresh = [];
  for (let i = 0; i < 6; i++) fresh.push(await put(maker.id, { publishedDaysAgo: 2 }));
  const curators = [];
  for (let i = 0; i < 5; i++) curators.push(await put(op));
  const friendPublic = await put(friend.id, { title: '친구의 공개 전시' });
  const friendOnly = await put(friend.id, { visibility: 'friends', title: '친구만 보는 비밀 전시' });
  // 추천하면 안 되는 것들: 링크 공개·비공개·작품 0점·다른 주제
  const hidden = [await put(maker.id, { visibility: 'unlisted' }), await put(maker.id, { visibility: 'private' }), await put(maker.id, { artworks: 0 }), await put(maker.id, { category: 'travel' })];
  return { maker, friend, viewer, stranger, old, fresh, curators, friendPublic, friendOnly, hidden };
}

describe('거리 방문 구성 (POST /streets/:주제/visits)', () => {
  it('8채, 중복 없음, 인기 2·신규 2·발견 2·큐레이터 1·친구 1 — 친구 몫은 친구의 전시관, room 은 구성과 무관한 지금 기간의 키', async () => {
    const w = await world();
    for (let i = 0; i < 8; i++) {
      const v = await visit(w.viewer.client);
      expect(v.lots).toHaveLength(8);
      expect(new Set(ids(v)).size).toBe(8);
      expect(v.lots.map((l) => l.index).sort()).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
      const count = v.lots.reduce<Record<string, number>>((a, l) => ({ ...a, [l.reason]: (a[l.reason] ?? 0) + 1 }), {});
      expect(count).toEqual({ featured: 2, new: 2, discover: 2, curator: 1, friends: 1 });
      const friendLot = v.lots.find((l) => l.reason === 'friends')!;
      expect([w.friendPublic, w.friendOnly]).toContain(friendLot.gallery.id);
      for (const l of v.lots.filter((x) => x.reason === 'new')) expect(w.fresh).toContain(l.gallery.id);
      for (const l of v.lots.filter((x) => x.reason === 'curator')) expect(w.curators).toContain(l.gallery.id);
      for (const h of w.hidden) expect(ids(v)).not.toContain(h);
      expect(v.room).toBe(streetAssignmentId('photo', discoveryPeriod(new Date()).key));
    }
  });

  it('새로 고칠 때마다 구성이 달라지고, 같은 전시관만 반복되지 않는다 (연속 방문은 거의 겹치지 않음)', async () => {
    const w = await world();
    const visits: string[][] = [];
    for (let i = 0; i < 12; i++) visits.push(ids(await visit(w.viewer.client)));
    expect(new Set(visits.map((v) => [...v].sort().join(','))).size).toBe(12);
    let overlap = 0;
    for (let i = 1; i < visits.length; i++) overlap += visits[i]!.filter((id) => visits[i - 1]!.includes(id)).length;
    // 큐레이터 5곳·친구 2곳이라 가끔 겹친다 — 평균 두 채 미만
    expect(overlap / (visits.length - 1)).toBeLessThan(2);
    const freq = new Map<string, number>();
    for (const v of visits) for (const id of v) freq.set(id, (freq.get(id) ?? 0) + 1);
    // 같은 전시관만 반복되지 않는다. 후보가 넉넉한 묶음(오래된 회원 전시관 30곳·인기 5곳·큐레이터 5곳)은 한 곳이 12번 중 절반을 넘지 않는다.
    // 신규 몫은 설계상 6곳에서 매번 2곳이라 한 곳이 평균 4번 서고 7번도 흔하다(0.17.6 측정: 15번 돌려 신규 최대 5~7, 나머지 2~4) —
    // 예전 기준(절반 이하)이 약 8% 확률로 실패하던 것을 묶음별 기준으로 나눴다. 신규도 거의 매번(12번 중 10번 이상) 서면 실패.
    // 친구 몫 2곳은 늘 그중 하나라 뺀다
    for (const [id, n] of freq) {
      if ([w.friendPublic, w.friendOnly].includes(id)) continue;
      expect(n, id).toBeLessThanOrEqual(w.fresh.includes(id) ? 9 : 6);
    }
  });

  it('회원 A 와 B 는 같은 거리에서도 서로 다른 구성을 받는다 (Room 키는 같다)', async () => {
    const w = await world();
    const a = await visit(w.viewer.client);
    const b = await visit(w.stranger.client);
    expect(ids(a).sort()).not.toEqual(ids(b).sort());
    expect(a.room).toBe(b.room);
  });

  it('친구 공개 전시관은 그 주인의 친구에게만 — 친구 아닌 회원·비회원의 응답에는 ID·제목조차 없다. 친구가 없으면 친구 몫은 다른 후보로', async () => {
    const w = await world();
    const guest = new Client(app);
    for (let i = 0; i < 15; i++) {
      for (const c of [w.stranger.client, guest]) {
        const res = await c.post('/api/streets/photo/visits');
        const text = await res.text();
        expect(text).not.toContain(w.friendOnly);
        expect(text).not.toContain('친구만 보는 비밀 전시');
        const v = JSON.parse(text) as StreetVisitDto;
        expect(v.lots).toHaveLength(8);
        expect(v.lots.some((l) => l.reason === 'friends')).toBe(false);
      }
    }
    // 친구에게는 언젠가 나온다 (친구 몫 1 = 두 곳 중 하나)
    let seen = false;
    for (let i = 0; i < 12 && !seen; i++) seen = ids(await visit(w.viewer.client)).includes(w.friendOnly);
    expect(seen).toBe(true);
  });

  it('친구를 끊으면 다음 방문부터 친구 전시가 빠지고, 받아 둔 구성을 다시 받으면(GET) 친구 공개 전시관이 걸러진다', async () => {
    const w = await world();
    let v: StreetVisitDto | null = null;
    for (let i = 0; i < 15; i++) {
      v = await visit(w.viewer.client);
      if (ids(v).includes(w.friendOnly)) break;
    }
    expect(ids(v!)).toContain(w.friendOnly);
    const fid = ((await (await w.viewer.client.get('/api/friends')).json()) as { friends: { id: string }[] }).friends[0]!.id;
    expect((await w.viewer.client.delete(`/api/friends/${fid}`)).status).toBe(204);
    const again = (await (await w.viewer.client.get(`/api/streets/visits/${v!.visitId}`)).json()) as StreetVisitDto;
    expect(ids(again)).not.toContain(w.friendOnly);
    // 친구의 전체 공개 전시관은 누구나 볼 수 있으니 남아도 된다. 나머지 건물은 그대로
    expect(ids(again).length).toBe(7);
    for (let i = 0; i < 10; i++) {
      const next = await visit(w.viewer.client);
      expect(ids(next)).not.toContain(w.friendOnly);
      expect(next.lots.some((l) => l.reason === 'friends')).toBe(false);
    }
  });

  it('공개 범위를 바꾸면(공용 후보 캐시 안이라도) 다음 구성에 나오지 않는다', async () => {
    const w = await world();
    await visit(w.stranger.client); // 캐시를 채운다
    for (const id of w.old) await db.update(galleries).set({ visibility: 'private' }).where(eq(galleries.id, id));
    for (const id of w.fresh) await db.update(galleries).set({ visibility: 'unlisted' }).where(eq(galleries.id, id));
    for (let i = 0; i < 5; i++) {
      const v = await visit(w.stranger.client);
      for (const id of [...w.old, ...w.fresh]) expect(ids(v)).not.toContain(id);
    }
  });

  it('남의 visitId 로는 구성을 받거나 노출을 셀 수 없다 (404), 없는 주제는 400', async () => {
    const w = await world();
    const mine = await visit(w.viewer.client);
    expect((await w.stranger.client.get(`/api/streets/visits/${mine.visitId}`)).status).toBe(404);
    expect((await w.stranger.client.post(`/api/streets/visits/${mine.visitId}/views`)).status).toBe(404);
    expect((await new Client(app).post(`/api/streets/visits/nope/views`)).status).toBe(404);
    expect((await w.viewer.client.post('/api/streets/nosuch/visits')).status).toBe(400);
  });
});

describe('노출 수 (POST /streets/visits/:visitId/views)', () => {
  it('서버가 준 구성의 전시관만 세고(자기 전시관 제외), 같은 방문을 다시 알려도 한 번', async () => {
    const w = await world();
    const v = await visit(w.stranger.client);
    expect((await w.stranger.client.post(`/api/streets/visits/${v.visitId}/views`)).status).toBe(204);
    expect((await w.stranger.client.post(`/api/streets/visits/${v.visitId}/views`)).status).toBe(204);
    const rows = await db.select().from(analyticsEvents).where(eq(analyticsEvents.type, 'gallery_impression'));
    expect(rows.map((r) => r.galleryId).sort()).toEqual(ids(v).sort());
    // 주인은 자기 전시관을 세지 않는다
    const own = await visit(w.maker.client);
    await w.maker.client.post(`/api/streets/visits/${own.visitId}/views`);
    const after = await db.select().from(analyticsEvents).where(eq(analyticsEvents.type, 'gallery_impression'));
    const makerOwned = new Set([...w.old, ...w.fresh]);
    const counted = after.length - rows.length;
    expect(counted).toBe(ids(own).filter((id) => !makerOwned.has(id)).length);
  });
});

describe('한도·메모리·DB', () => {
  it('새로 고침을 남발해도 분당 한도를 넘으면 직전 구성을 다시 주고(빈 화면 없음), 메모리는 사람마다 최근 5개, DB 에는 아무것도 쌓이지 않는다', async () => {
    const w = await world();
    rateLimit.setEnabled(true);
    let last: StreetVisitDto | null = null;
    for (let i = 0; i < RECOMMEND_RULES.visitsPerMinute; i++) last = await visit(w.viewer.client);
    const over = await visit(w.viewer.client);
    expect(over.visitId).toBe(last!.visitId);
    expect(ids(over)).toEqual(ids(last!));
    rateLimit.setEnabled(false);
    expect(recommendStats().visits).toBeLessThanOrEqual(RECOMMEND_RULES.visitsPerViewer);
    for (let i = 0; i < 40; i++) await visit(w.stranger.client);
    expect(recommendStats().visits).toBeLessThanOrEqual(RECOMMEND_RULES.visitsPerViewer * 2);
    expect(recommendStats().recent).toBe(2);
    expect(await db.$count(streetAssignments)).toBe(0);
    expect(await db.$count(analyticsEvents)).toBe(0); // 구성을 받기만 해서는 노출을 세지 않는다
  });
});

describe('광장의 대표 전시관 (GET /plaza)', () => {
  it('주제마다 하나씩, 전체 공개만(친구 공개·링크·비공개 없음), 요청마다 새로 고른다', async () => {
    const w = await world();
    const op = await operator();
    for (let i = 0; i < 3; i++) await put(op, { category: 'travel' });
    const picks = new Set<string>();
    for (let i = 0; i < 12; i++) {
      const res = await w.viewer.client.get('/api/plaza');
      const text = await res.text();
      expect(text).not.toContain(w.friendOnly);
      const list = (JSON.parse(text) as { galleries: GalleryDto[] }).galleries;
      expect(list.map((g) => g.category)).toEqual(['photo', 'travel']);
      for (const g of list) expect(g.visibility).toBe('public');
      picks.add(list[0]!.id);
    }
    expect(picks.size).toBeGreaterThan(4);
    // 비회원도 받는다
    expect(((await (await new Client(app).get('/api/plaza')).json()) as { galleries: GalleryDto[] }).galleries).toHaveLength(2);
  });
});

// ── 0.17.4: 추가 품질 검증 ──────────────────────────────────
describe('추천 품질 (0.17.4)', () => {
  it('새 전시가 모두 인기 상위이고 오래된 인기 전시가 많아도, 새 전시는 늘 두 자리를 "새로 공개"로 얻는다', async () => {
    const maker = await member('작가', 'maker');
    const viewer = await member('보는이', 'viewer');
    await operator();
    const fresh = [];
    for (let i = 0; i < 4; i++) fresh.push(await put(maker.id, { publishedDaysAgo: 1, visits: 200 }));
    for (let i = 0; i < 25; i++) await put(maker.id, { visits: 300 });
    for (let i = 0; i < 3; i++) await put(OPERATOR);
    const seen = new Set<string>();
    for (let i = 0; i < 10; i++) {
      const v = await visit(viewer.client);
      const news = v.lots.filter((l) => l.reason === 'new');
      expect(news).toHaveLength(2);
      for (const l of news) {
        expect(fresh).toContain(l.gallery.id);
        seen.add(l.gallery.id);
      }
      // 새 전시가 "인기"로 소모되어 새 몫을 비우는 일이 없다 — 인기 몫에 새 전시가 서더라도 새 몫 두 자리는 따로 채워진다
    }
    // 노출 기회: 10번 방문에 새 전시 4곳 모두 한 번 이상
    expect(seen.size).toBe(4);
  });

  it('후보가 적으면 정해진 순서로 채운다: 새 전시·친구 없음, 회원 3곳 + 큐레이터 10곳 → 발견 2·인기 1·큐레이터 5', async () => {
    const maker = await member('작가', 'maker');
    const viewer = await member('보는이', 'viewer');
    await operator();
    for (let i = 0; i < 3; i++) await put(maker.id);
    for (let i = 0; i < 10; i++) await put(OPERATOR);
    for (let i = 0; i < 5; i++) {
      const v = await visit(viewer.client);
      expect(v.lots).toHaveLength(8);
      expect(new Set(ids(v)).size).toBe(8);
      const count = v.lots.reduce<Record<string, number>>((a, l) => ({ ...a, [l.reason]: (a[l.reason] ?? 0) + 1 }), {});
      expect(count).toEqual({ discover: 2, featured: 1, curator: 5 });
    }
  });

  it('차단하면(친구 관계가 끝남) 다음 방문·받아 둔 구성 모두에서 친구 공개 전시관이 빠진다 — 캐시로 새지 않는다', async () => {
    const w = await world();
    let v: StreetVisitDto | null = null;
    for (let i = 0; i < 15; i++) {
      v = await visit(w.viewer.client);
      if (ids(v).includes(w.friendOnly)) break;
    }
    expect(ids(v!)).toContain(w.friendOnly);
    expect((await w.viewer.client.post('/api/blocks', { handle: w.friend.handle })).status).toBe(201);
    const again = await w.viewer.client.get(`/api/streets/visits/${v!.visitId}`);
    const text = await again.text();
    expect(text).not.toContain(w.friendOnly);
    expect(text).not.toContain('친구만 보는 비밀 전시');
    for (let i = 0; i < 10; i++) {
      const res = await w.viewer.client.post('/api/streets/photo/visits');
      const body = await res.text();
      expect(body).not.toContain(w.friendOnly);
      expect((JSON.parse(body) as StreetVisitDto).lots.some((l) => l.reason === 'friends')).toBe(false);
    }
    // 차단당한 쪽(친구였던 사람)에게도 보는 사람의 친구 공개 전시관은 나오지 않는다 (친구 관계가 없다)
    const res = await w.friend.client.post('/api/streets/photo/visits');
    expect((JSON.parse(await res.text()) as StreetVisitDto).lots.some((l) => l.reason === 'friends')).toBe(false);
  });

  it('서버를 다시 켜면(메모리가 빔) 받아 둔 구성은 404 로 알리고, 새 구성은 바로 받는다 — 오류 없이 이어진다', async () => {
    const w = await world();
    const before = await visit(w.viewer.client);
    resetRecommendState();
    expect((await w.viewer.client.get(`/api/streets/visits/${before.visitId}`)).status).toBe(404);
    expect((await w.viewer.client.post(`/api/streets/visits/${before.visitId}/views`)).status).toBe(404);
    const after = await visit(w.viewer.client);
    expect(after.lots).toHaveLength(8);
    // 다시 켠 뒤 옛 구성의 문으로 들어간 입장도 정상으로 센다 (유형에만 넣지 않는다)
    const res = await w.viewer.client.post('/api/events', { type: 'gallery_enter', galleryId: before.lots[0]!.gallery.id, visitId: before.visitId });
    expect(res.status).toBe(200);
    expect(((await res.json()) as { counted: boolean }).counted).toBe(true);
    expect(await db.$count(recommendDailyStats)).toBe(0);
  });
});

describe('추천 유형별 노출·입장 (D-172)', () => {
  const reasonRows = async () => {
    const list = await db.select().from(recommendDailyStats);
    return Object.fromEntries(list.map((r) => [r.reason, { impressions: r.impressions, enters: r.enters }]));
  };
  const enter = (c: Client, galleryId: string, extra: Record<string, unknown> = {}) => c.post('/api/events', { type: 'gallery_enter', galleryId, ...extra });

  it('노출은 서버가 그 방문에서 고른 유형으로 센다 — 원본(props.reason)과 일별 표가 같고, 새로 고침을 되풀이해도 늘지 않는다', async () => {
    const w = await world();
    const v = await visit(w.stranger.client);
    await w.stranger.client.post(`/api/streets/visits/${v.visitId}/views`);
    const events = await db.select().from(analyticsEvents).where(eq(analyticsEvents.type, 'gallery_impression'));
    expect(events).toHaveLength(8);
    for (const e of events) expect(e.props.reason).toBe(v.lots.find((l) => l.gallery.id === e.galleryId)!.reason);
    const expected = v.lots.reduce<Record<string, number>>((a, l) => ({ ...a, [l.reason]: (a[l.reason] ?? 0) + 1 }), {});
    const rows = await reasonRows();
    for (const [reason, n] of Object.entries(expected)) expect(rows[reason]!.impressions).toBe(n);
    // 같은 방문을 다시 알리거나, 새로 고쳐 같은 전시관이 다시 서도 6시간 안에는 다시 세지 않는다
    await w.stranger.client.post(`/api/streets/visits/${v.visitId}/views`);
    const shownOnce = new Set(ids(v));
    for (let i = 0; i < 6; i++) {
      const next = await visit(w.stranger.client);
      await w.stranger.client.post(`/api/streets/visits/${next.visitId}/views`);
      next.lots.forEach((l) => shownOnce.add(l.gallery.id));
    }
    const total = Object.values(await reasonRows()).reduce((a, r) => a + r.impressions, 0);
    expect(total).toBe(shownOnce.size);
    expect(total).toBe(await db.$count(analyticsEvents, eq(analyticsEvents.type, 'gallery_impression')));
    // 원본에서 다시 만든 수와 일별 표가 같다
    const raw = await db.execute(sql`select props->>'reason' as reason, count(*)::int as n from analytics_events where type = 'gallery_impression' group by 1`);
    for (const r of raw.rows as { reason: string; n: number }[]) expect((await reasonRows())[r.reason]!.impressions).toBe(r.n);
  });

  it('거리의 문으로 들어온 입장만 그 노출의 유형에 1 — 같은 노출로는 한 번, 다른 길·남의 visitId·노출 전·구성에 없는 전시관은 유형에 넣지 않는다', async () => {
    const w = await world();
    const guest = new Client(app);
    const v = await visit(guest);
    const target = v.lots.find((l) => !w.hidden.includes(l.gallery.id))!;
    const other = v.lots.find((l) => l !== target)!;
    // 노출을 알리기 전에는 이어 주지 않는다 (거리에 실제로 들어가지 않은 구성)
    expect(((await (await enter(guest, target.gallery.id, { visitId: v.visitId })).json()) as { counted: boolean }).counted).toBe(true);
    expect(Object.values(await reasonRows()).reduce((a, r) => a + r.enters, 0)).toBe(0);

    // 다른 사람으로 다시: 노출을 알린 뒤 문으로 들어온다
    const v2 = await visit(w.stranger.client);
    await w.stranger.client.post(`/api/streets/visits/${v2.visitId}/views`);
    const t2 = v2.lots[0]!;
    // 브라우저가 유형을 보내도 무시된다 (스키마가 받지 않음) — 유형은 서버의 노출 기록에서
    const fake = t2.reason === 'friends' ? 'curator' : 'friends';
    expect((await enter(w.stranger.client, t2.gallery.id, { visitId: v2.visitId, reason: fake })).status).toBe(200);
    let rows = await reasonRows();
    expect(rows[t2.reason]!.enters).toBe(1);
    expect(rows[fake]?.enters ?? 0).toBe(0);
    // 30분 안에 다시 들어오면 방문 자체가 중복이라 아무것도 늘지 않는다
    await enter(w.stranger.client, t2.gallery.id, { visitId: v2.visitId });
    // 30분 뒤 같은 노출(6시간 안)로 다시 들어와도 방문은 세지만 유형 입장은 늘지 않는다 (노출 한 번에 입장 한 번)
    const viewer = viewerOf({ get: (k: string) => (k === 'user' ? { id: w.stranger.id, role: 'user' } : undefined) } as never);
    const later = await recordEnter({ id: t2.gallery.id, ownerId: w.maker.id }, viewer, new Date(Date.now() + 31 * 60_000), { fromStreet: true });
    expect(later.counted).toBe(true);
    rows = await reasonRows();
    expect(rows[t2.reason]!.enters).toBe(1);

    // 남의 visitId·구성에 없는 전시관·visitId 없이(탐색 목록·주소) — 방문은 세지만 유형에는 넣지 않는다
    const t3 = v2.lots[1]!;
    expect((await enter(w.viewer.client, t3.gallery.id, { visitId: v2.visitId })).status).toBe(200);
    const outside = w.old.find((id) => !ids(v2).includes(id))!;
    expect((await enter(w.stranger.client, outside, { visitId: v2.visitId })).status).toBe(200);
    expect((await enter(w.stranger.client, t3.gallery.id)).status).toBe(200);
    // 모양이 이상한 visitId 는 400 (임의 문자열을 받지 않는다)
    expect((await enter(w.stranger.client, other.gallery.id, { visitId: 'x'.repeat(65) })).status).toBe(400);
    expect((await enter(w.stranger.client, other.gallery.id, { visitId: '../../etc' })).status).toBe(400);
    rows = await reasonRows();
    expect(Object.values(rows).reduce((a, r) => a + r.enters, 0)).toBe(1);
    // 원본: 유형이 붙은 입장은 하나이고 그 노출 행을 가리킨다
    const tagged = await db.select().from(analyticsEvents).where(and(eq(analyticsEvents.type, 'gallery_enter'), sql`${analyticsEvents.props} ? 'reason'`));
    expect(tagged).toHaveLength(1);
    const [imp] = await db.select().from(analyticsEvents).where(eq(analyticsEvents.id, Number(tagged[0]!.props.impression)));
    expect(imp!.type).toBe('gallery_impression');
    expect(imp!.galleryId).toBe(t2.gallery.id);
    expect(imp!.props.reason).toBe(t2.reason);
  });

  it('주인·운영 계정의 노출·입장은 유형에도 세지 않고, 관리자 개요는 최근 7일·30일의 유형별 수를 준다', async () => {
    const w = await world();
    const own = await visit(w.maker.client);
    await w.maker.client.post(`/api/streets/visits/${own.visitId}/views`);
    const mine = own.lots.find((l) => w.old.includes(l.gallery.id) || w.fresh.includes(l.gallery.id))!;
    await enter(w.maker.client, mine.gallery.id, { visitId: own.visitId });
    const makerOwned = new Set([...w.old, ...w.fresh]);
    const counted = own.lots.filter((l) => !makerOwned.has(l.gallery.id)).length;
    const total = Object.values(await reasonRows()).reduce((a, r) => a + r.impressions, 0);
    expect(total).toBe(counted);
    expect(Object.values(await reasonRows()).reduce((a, r) => a + r.enters, 0)).toBe(0);

    const admin = await signUp(app, { nickname: '관리자' });
    await db.update(users).set({ role: 'admin' }).where(eq(users.id, admin.user.id));
    const av = await visit(admin.client);
    await admin.client.post(`/api/streets/visits/${av.visitId}/views`);
    expect(Object.values(await reasonRows()).reduce((a, r) => a + r.impressions, 0)).toBe(total);

    // 다른 사람이 문으로 들어온다
    const g = new Client(app);
    const gv = await visit(g);
    await g.post(`/api/streets/visits/${gv.visitId}/views`);
    await enter(g, gv.lots[0]!.gallery.id, { visitId: gv.visitId });
    const overview = (await (await admin.client.get('/api/admin/overview')).json()) as AdminOverviewDto;
    expect(overview.recommend.since).toBe(statsDay(new Date()));
    expect(overview.recommend.last7.map((r) => r.reason)).toEqual(['featured', 'new', 'discover', 'curator', 'friends']);
    const rows = await reasonRows();
    for (const r of overview.recommend.last7) {
      expect(r.impressions).toBe(rows[r.reason]?.impressions ?? 0);
      expect(r.enters).toBe(rows[r.reason]?.enters ?? 0);
    }
    expect(overview.recommend.last30).toEqual(overview.recommend.last7);
    expect(overview.recommend.last7.reduce((a, r) => a + r.enters, 0)).toBe(1);
    // 8일 전의 기록은 30일에만
    const old = statsDay(Date.now() - 8 * DAY);
    await db.insert(recommendDailyStats).values({ day: old, reason: 'new', impressions: 10, enters: 3 });
    const o2 = (await (await admin.client.get('/api/admin/overview')).json()) as AdminOverviewDto;
    expect(o2.recommend.since).toBe(old);
    expect(o2.recommend.last30.find((r) => r.reason === 'new')!.impressions).toBe((rows.new?.impressions ?? 0) + 10);
    expect(o2.recommend.last7.find((r) => r.reason === 'new')!.impressions).toBe(rows.new?.impressions ?? 0);
    // 일반 회원은 볼 수 없다
    expect((await w.viewer.client.get('/api/admin/overview')).status).toBe(403);
  });

  it('반복 요청에도 DB 는 유형 표 한 날에 5행을 넘지 않는다', async () => {
    const w = await world();
    for (let i = 0; i < 20; i++) {
      const v = await visit(w.stranger.client);
      await w.stranger.client.post(`/api/streets/visits/${v.visitId}/views`);
    }
    expect(await db.$count(recommendDailyStats)).toBeLessThanOrEqual(5);
    expect(await db.$count(analyticsEvents)).toBeLessThanOrEqual(43); // 후보 43곳 — 같은 전시관은 6시간에 한 번
  });
});
