// 전시 거리·광장의 개인화 혼합 추천 (D-170, 0.17.3): 방문마다 새 구성, 비율과 대체, 친구 공개는 친구에게만,
// 노출은 서버가 준 visitId 로만, 메모리·DB 가 늘지 않음.
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { discoveryPeriod, statsDay, streetAssignmentId, type FriendRelationDto, type GalleryDto, type StreetVisitDto } from '@gallery-town/shared';
import { db } from '../src/db/client';
import { analyticsEvents, artworks, categories, galleries, galleryDailyStats, streetAssignments, users } from '../src/db/schema';
import { rateLimit } from '../src/lib/rateLimit';
import { RECOMMEND_RULES, recommendStats, resetRecommendState } from '../src/recommend';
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
    // 회원 전시관 하나가 12번 중 절반 넘게 서지 않는다 (친구 몫 2곳은 늘 그중 하나라 뺀다)
    for (const [id, n] of freq) if (![w.friendPublic, w.friendOnly].includes(id)) expect(n, id).toBeLessThanOrEqual(6);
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
