// 0.11.0 운영: 관리자 권한, 대시보드 수, 행동 이벤트와 집계 기준, 작품 숨김·삭제 처리·복원, 이미지 접근 제어, 신고, 감사 로그.
import { eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  statsDay,
  type AdminActionRow,
  type AdminArtworkRow,
  type AdminGalleryRow,
  type AdminOverviewDto,
  type AdminPage,
  type AdminReportRow,
  type AdminUserRow,
  type ArtworkDto,
  type GalleryDto,
  type GalleryPageDto,
  type UserDto,
} from '@gallery-town/shared';
import { pruneAnalytics, recordEnter, recordExit } from '../src/analytics';
import { db } from '../src/db/client';
import { runSeed } from '../src/db/seed';
import { adminActions, analyticsEvents, artworkDailyStats, artworkReports, galleryDailyStats, siteDailyStats, users } from '../src/db/schema';
import { rateLimit } from '../src/lib/rateLimit';
import { Client, createGallery, errorCode, makeImage, makeTestApp, resetDb, signUp } from './helpers';

const { app } = makeTestApp();
beforeEach(resetDb);

const json = async <T>(res: Response): Promise<T> => {
  if (!res.ok) throw new Error(`${res.status} ${await res.text()}`);
  return (await res.json()) as T;
};
const anon = () => new Client(app);

async function makeAdmin() {
  const s = await signUp(app, { nickname: '관리자' });
  await db.update(users).set({ role: 'admin' }).where(eq(users.id, s.user.id));
  return s;
}

/** 회원 한 명과 작품 n 점이 걸린 전시관 */
async function memberGallery(overrides: Record<string, unknown> = {}, artworkCount = 2) {
  const { client, user } = await signUp(app);
  const gallery = await createGallery(client, overrides);
  const list: ArtworkDto[] = [];
  for (let i = 0; i < artworkCount; i++) list.push(await json<ArtworkDto>(await client.upload(gallery.id, await makeImage('png'), { title: `작품 ${i + 1}` })));
  return { client, user, gallery, artworks: list };
}

const event = (client: Client, body: Record<string, unknown>) => client.post('/api/events', body);
const counted = async (res: Response) => (await json<{ counted: boolean; reason?: string }>(res)).counted;

const galleryStats = async (galleryId: string) => {
  const rows = await db.select().from(galleryDailyStats).where(eq(galleryDailyStats.galleryId, galleryId));
  const sum = (k: 'visits' | 'impressions' | 'exits' | 'dwellSeconds') => rows.reduce((n, r) => n + r[k], 0);
  return { visits: sum('visits'), impressions: sum('impressions'), exits: sum('exits'), dwellSeconds: sum('dwellSeconds') };
};
const artworkStats = async (artworkId: string) => {
  const rows = await db.select().from(artworkDailyStats).where(eq(artworkDailyStats.artworkId, artworkId));
  return { views: rows.reduce((n, r) => n + r.views, 0), expands: rows.reduce((n, r) => n + r.expands, 0) };
};
const rawCount = async (type: string) => db.$count(analyticsEvents, eq(analyticsEvents.type, type));

const ADMIN_GETS = ['/api/admin/overview', '/api/admin/users', '/api/admin/galleries', '/api/admin/artworks', '/api/admin/reports', '/api/admin/actions'];

describe('관리자 권한 (1~3)', () => {
  it('관리자만 관리자 API 를 쓸 수 있다', async () => {
    const { client } = await makeAdmin();
    for (const path of ADMIN_GETS) {
      const res = await client.get(path);
      expect(res.status, path).toBe(200);
      expect(res.headers.get('cache-control')).toBe('private, no-store');
    }
    const me = await json<{ user: UserDto }>(await client.get('/api/auth/session'));
    expect(me.user.isAdmin).toBe(true);
  });

  it('일반 회원은 403 — 주소·본문을 바꿔도 관리자가 되지 않는다', async () => {
    const { client, user } = await signUp(app);
    for (const path of ADMIN_GETS) {
      const res = await client.get(`${path}?role=admin&isAdmin=true`);
      expect(res.status, path).toBe(403);
      expect(await errorCode(res)).toBe('FORBIDDEN');
    }
    const { artworks } = await memberGallery();
    expect((await client.post(`/api/admin/artworks/${artworks[0]!.id}/moderation`, { action: 'hide', reason: '테스트' })).status).toBe(403);
    // 프로필 수정에 role 을 끼워 넣어도 무시된다
    await client.patch('/api/me', { nickname: '바꾼이름', role: 'admin', isAdmin: true });
    const [row] = await db.select({ role: users.role }).from(users).where(eq(users.id, user.id));
    expect(row!.role).toBe('user');
    expect((await json<{ user: UserDto }>(await client.get('/api/auth/session'))).user.isAdmin).toBe(false);
    // 이메일 인증을 안 한 회원도, 운영팀 시스템 계정과 같은 역할 이름도 관리자 권한이 아니다
    const unverified = await signUp(app, {}, { verified: false });
    expect((await unverified.client.get('/api/admin/overview')).status).toBe(403);
  });

  it('로그인하지 않으면 401', async () => {
    for (const path of ADMIN_GETS) {
      const res = await anon().get(path);
      expect(res.status, path).toBe(401);
    }
    expect((await anon().patch('/api/admin/reports/00000000-0000-4000-8000-000000000000', { status: 'rejected' })).status).toBe(401);
  });

  it('관리자 역할을 거두면 다음 요청부터 403', async () => {
    const { client, user } = await makeAdmin();
    expect((await client.get('/api/admin/overview')).status).toBe(200);
    await db.update(users).set({ role: 'user' }).where(eq(users.id, user.id));
    expect((await client.get('/api/admin/overview')).status).toBe(403);
  });
});

describe('대시보드 수 (4)', () => {
  it('회원·전시관·작품 수: 실제 회원만 회원으로 세고 운영 계정은 따로, 데이터가 없으면 0', async () => {
    const admin = await makeAdmin();
    const empty = await json<AdminOverviewDto>(await admin.client.get('/api/admin/overview'));
    expect(empty.members).toEqual({ total: 0, verified: 0, today: 0, admins: 1, system: 0 });
    expect(empty.visitsToday).toBe(0);
    expect(empty.trend7).toHaveLength(7);
    expect(empty.trend30).toHaveLength(30);
    expect(empty.trend30.every((d) => d.visits === 0 && d.artworkViews === 0)).toBe(true);
    expect(empty.topGalleries).toEqual([]);

    await runSeed(); // 운영팀 계정 1 + 큐레이터 전시관 30
    const a = await memberGallery({ visibility: 'public' }, 2);
    await memberGallery({ visibility: 'unlisted' }, 1);
    await memberGallery({ visibility: 'private' }, 0);
    await signUp(app, {}, { verified: false });

    const o = await json<AdminOverviewDto>(await admin.client.get('/api/admin/overview'));
    expect(o.today).toBe(statsDay());
    expect(o.members).toEqual({ total: 4, verified: 3, today: 4, admins: 1, system: 1 });
    expect(o.galleries.curator).toBe(30);
    expect(o.galleries.member).toBe(3);
    expect(o.galleries.total).toBe(33);
    expect(o.galleries.byVisibility).toEqual({ public: 31, friends: 0, unlisted: 1, private: 1 });
    expect(o.artworks.uploaded).toBe(3);
    expect(o.artworks.total).toBe(o.artworks.curator + 3);
    expect(o.artworks.byStatus.active).toBe(o.artworks.total);

    await a.client.patch(`/api/artworks/${a.artworks[0]!.id}`, { hidden: true });
    const after = await json<AdminOverviewDto>(await admin.client.get('/api/admin/overview'));
    expect(after.artworks.byStatus.owner_hidden).toBe(1);
    expect(after.artworks.byStatus.active).toBe(o.artworks.total - 1);
  });

  it('회원 목록은 이메일을 가려서 주고 검색·역할 필터·쪽 나누기를 한다', async () => {
    const admin = await makeAdmin();
    const emails: string[] = [];
    for (let i = 0; i < 3; i++) emails.push((await signUp(app)).email);
    const page1 = await json<AdminPage<AdminUserRow>>(await admin.client.get('/api/admin/users?role=user&pageSize=2'));
    expect(page1.total).toBe(3);
    expect(page1.items).toHaveLength(2);
    expect(page1.items[0]!.emailMasked).toMatch(/^us\*\*\*@example\.com$/);
    for (const email of emails) expect(JSON.stringify(page1)).not.toContain(email); // 원래 이메일은 오지 않는다
    const page2 = await json<AdminPage<AdminUserRow>>(await admin.client.get('/api/admin/users?role=user&pageSize=2&page=2'));
    expect(page2.items).toHaveLength(1);
    const admins = await json<AdminPage<AdminUserRow>>(await admin.client.get('/api/admin/users?role=admin'));
    expect(admins.items.map((u) => u.nickname)).toEqual(['관리자']);
  });
});

describe('행동 이벤트 (5~9)', () => {
  it('전시관 방문: 실제 입장만 세고, 같은 방문자는 30분에 한 번 (새로 고침·반복 입장)', async () => {
    const { gallery, user: ownerUser } = await memberGallery();
    const guest = anon();
    expect(await counted(await event(guest, { type: 'gallery_enter', galleryId: gallery.id }))).toBe(true);
    expect(await counted(await event(guest, { type: 'gallery_enter', galleryId: gallery.id }))).toBe(false); // 새로 고침
    expect((await guest.post(`/api/galleries/${gallery.id}/visits`)).status).toBe(204); // 이전 경로도 같은 규칙 (세지 않음)
    expect(await galleryStats(gallery.id)).toMatchObject({ visits: 1 });
    expect(await rawCount('gallery_enter')).toBe(1);

    // 31분 뒤에는 다시 센다
    const viewer = { key: 'ip:unknown', userId: null, staff: false };
    expect((await recordEnter({ id: gallery.id, ownerId: ownerUser.id }, viewer, new Date(Date.now() + 31 * 60_000))).counted).toBe(true);
    expect(await galleryStats(gallery.id)).toMatchObject({ visits: 2 });

    // 다른 회원은 따로 센다
    const other = await signUp(app);
    expect(await counted(await event(other.client, { type: 'gallery_enter', galleryId: gallery.id }))).toBe(true);
    expect((await galleryStats(gallery.id)).visits).toBe(3);
    // 원본에는 직접 식별 정보가 없다: 방문자는 해시, 회원/비회원 구분만
    const rows = await db.select().from(analyticsEvents);
    for (const r of rows) {
      expect(r.visitor).toMatch(/^[0-9a-f]{32}$/);
      expect(JSON.stringify(r)).not.toContain(other.user.id);
      expect(JSON.stringify(r)).not.toContain('unknown');
    }
    expect(rows.map((r) => r.actor).sort()).toEqual(['guest', 'guest', 'member']);
  });

  it('동시에 같은 입장이 여러 번 와도 한 번만 센다', async () => {
    const { gallery } = await memberGallery();
    const guest = anon();
    const results = await Promise.all(Array.from({ length: 6 }, () => event(guest, { type: 'gallery_enter', galleryId: gallery.id }).then(counted)));
    expect(results.filter(Boolean)).toHaveLength(1);
    expect((await galleryStats(gallery.id)).visits).toBe(1);
  });

  it('이탈: 입장 뒤 첫 이탈만, 체류 시간은 서버가 잰다', async () => {
    const { gallery, user } = await memberGallery();
    const viewer = { key: 'ip:x', userId: null, staff: false };
    const g = { id: gallery.id, ownerId: user.id };
    expect((await recordExit(g, viewer)).reason).toBe('no_session');
    const t0 = Date.now();
    await recordEnter(g, viewer, new Date(t0));
    expect((await recordExit(g, viewer, new Date(t0 + 95_000))).counted).toBe(true);
    expect((await recordExit(g, viewer, new Date(t0 + 99_000))).reason).toBe('duplicate');
    expect(await galleryStats(gallery.id)).toMatchObject({ visits: 1, exits: 1, dwellSeconds: 95 });
  });

  it('작품 유효 조회: 입장 기록이 있어야 하고, 확대 횟수와 따로 센다', async () => {
    const { gallery, artworks } = await memberGallery();
    const [a, b] = artworks;
    const guest = anon();
    // 들어오지 않고 보낸 조회는 받지 않는다
    expect(await json(await event(guest, { type: 'artwork_view', galleryId: gallery.id, artworkId: a!.id }))).toEqual({ counted: false, reason: 'no_session' });
    await event(guest, { type: 'gallery_enter', galleryId: gallery.id });
    expect(await counted(await event(guest, { type: 'artwork_view', galleryId: gallery.id, artworkId: a!.id }))).toBe(true);
    expect(await counted(await event(guest, { type: 'artwork_view', galleryId: gallery.id, artworkId: a!.id }))).toBe(false); // 30분 안
    // 확대: 확대 1, 조회는 이미 셌으므로 그대로
    const ex = await json<{ counted: boolean; view: { counted: boolean } }>(await event(guest, { type: 'artwork_expand', galleryId: gallery.id, artworkId: a!.id }));
    expect(ex.counted).toBe(true);
    expect(ex.view.counted).toBe(false);
    expect(await counted(await event(guest, { type: 'artwork_expand', galleryId: gallery.id, artworkId: a!.id }))).toBe(false);
    expect(await artworkStats(a!.id)).toEqual({ views: 1, expands: 1 });
    // 바로 확대한 작품은 조회도 1
    await event(guest, { type: 'artwork_expand', galleryId: gallery.id, artworkId: b!.id });
    expect(await artworkStats(b!.id)).toEqual({ views: 1, expands: 1 });
    // 원본과 집계가 같다
    expect(await rawCount('artwork_view')).toBe(2);
    expect(await rawCount('artwork_expand')).toBe(2);
  });

  it('브라우저가 보낸 값을 믿지 않는다: 종류·ID·전시관과 작품의 관계를 서버가 확인한다', async () => {
    const { gallery, artworks } = await memberGallery();
    const other = await memberGallery();
    const guest = anon();
    await event(guest, { type: 'gallery_enter', galleryId: gallery.id });
    expect((await event(guest, { type: 'gallery_impression', galleryId: gallery.id })).status).toBe(400);
    expect((await event(guest, { type: 'gallery_search', q: 'x' })).status).toBe(400);
    expect((await event(guest, { type: 'npc_visit', galleryId: gallery.id })).status).toBe(400);
    expect((await event(guest, { type: 'artwork_view', galleryId: gallery.id, artworkId: other.artworks[0]!.id })).status).toBe(400);
    expect((await event(guest, { type: 'artwork_view', galleryId: gallery.id, artworkId: 'a_missing' })).status).toBe(404);
    expect((await event(guest, { type: 'gallery_enter', galleryId: 'g_missing' })).status).toBe(404);
    expect((await event(guest, { type: 'gallery_enter', galleryId: '../etc' })).status).toBe(400);
    expect(await artworkStats(artworks[0]!.id)).toEqual({ views: 0, expands: 0 });
  });

  it('주인·운영 계정·시드는 세지 않는다 (NPC 는 서버에 요청을 보내지 않는다)', async () => {
    await runSeed();
    // 시드는 이벤트도 집계도 만들지 않는다
    expect(await db.$count(analyticsEvents)).toBe(0);
    expect(await db.$count(galleryDailyStats)).toBe(0);
    expect(await db.$count(artworkDailyStats)).toBe(0);

    const { client: owner, gallery, artworks } = await memberGallery();
    expect(await json(await event(owner, { type: 'gallery_enter', galleryId: gallery.id }))).toEqual({ counted: false, reason: 'owner' });
    expect(await json(await event(owner, { type: 'artwork_view', galleryId: gallery.id, artworkId: artworks[0]!.id }))).toEqual({ counted: false, reason: 'owner' });
    const admin = await makeAdmin();
    expect(await json(await event(admin.client, { type: 'gallery_enter', galleryId: gallery.id }))).toEqual({ counted: false, reason: 'staff' });
    // 큐레이터 전시관도 회원·비회원의 방문은 센다
    expect(await counted(await event(anon(), { type: 'gallery_enter', galleryId: 'world-landscapes' }))).toBe(true);
    expect(await db.$count(galleryDailyStats, eq(galleryDailyStats.galleryId, gallery.id))).toBe(0);
  });

  it('비공개 전시관: 다른 사람의 이벤트는 404 로 거절되고 통계는 관리자만 본다 (9)', async () => {
    const { gallery, artworks } = await memberGallery({ visibility: 'private' });
    const stranger = await signUp(app);
    for (const c of [anon(), stranger.client]) {
      expect((await event(c, { type: 'gallery_enter', galleryId: gallery.id })).status).toBe(404);
      expect((await event(c, { type: 'artwork_expand', galleryId: gallery.id, artworkId: artworks[0]!.id })).status).toBe(404);
    }
    expect(await db.$count(analyticsEvents)).toBe(0);
    expect((await stranger.client.get(`/api/admin/galleries?q=${gallery.id}`)).status).toBe(403);
    const admin = await makeAdmin();
    const list = await json<AdminPage<AdminGalleryRow>>(await admin.client.get(`/api/admin/galleries?visibility=private`));
    expect(list.items.map((g) => g.id)).toEqual([gallery.id]);
    expect(list.items[0]).toMatchObject({ visitsTotal: 0, visits7: 0, artworkCount: 2, isCurator: false });
  });

  it('검색: 첫 쪽만 1번, 같은 검색어는 30분에 한 번, 집계에는 횟수만', async () => {
    await memberGallery({ title: '바다 사진' });
    const guest = anon();
    const first = await json<GalleryPageDto>(await guest.get('/api/explore?q=바다&limit=1'));
    expect(first.items).toHaveLength(1);
    await guest.get('/api/explore?q=바다');
    await guest.get('/api/explore?q=%20바다%20');
    await guest.get('/api/explore'); // 검색어 없는 목록
    await guest.get('/api/explore?q=산');
    expect(await rawCount('gallery_search')).toBe(2);
    const [site] = await db.select().from(siteDailyStats);
    expect(site!.searches).toBe(2);
    expect(site!.guestVisitors).toBe(1);
  });

  it('거리 노출은 새 이벤트 표로 세고 같은 방문자에게는 6시간에 한 번', async () => {
    const { gallery } = await memberGallery();
    const guest = anon();
    const plan = await json<{ id: string; lots: { gallery: GalleryDto }[] }>(await guest.get('/api/streets/photo'));
    expect(plan.lots.map((l) => l.gallery.id)).toContain(gallery.id);
    await guest.post(`/api/streets/assignments/${encodeURIComponent(plan.id)}/views`);
    await guest.post(`/api/streets/assignments/${encodeURIComponent(plan.id)}/views`);
    expect((await galleryStats(gallery.id)).impressions).toBe(1);
    expect(await rawCount('gallery_impression')).toBe(1);
  });

  it('보존 기간이 지난 원본은 지우고 일별 집계는 남긴다', async () => {
    const { gallery } = await memberGallery();
    await event(anon(), { type: 'gallery_enter', galleryId: gallery.id });
    await db.update(analyticsEvents).set({ day: '2020-01-01' });
    const r = await pruneAnalytics();
    expect(r.events).toBe(1);
    expect(await db.$count(analyticsEvents)).toBe(0);
    expect((await galleryStats(gallery.id)).visits).toBe(1);
  });

  it('대시보드: 오늘 방문, 추이, 많이 방문한 전시관, 많이 조회된 작품', async () => {
    const admin = await makeAdmin();
    const { gallery, artworks } = await memberGallery({ title: '인기 전시관' });
    const other = await memberGallery({ title: '조용한 전시관' });
    for (const c of [anon(), (await signUp(app)).client]) {
      await event(c, { type: 'gallery_enter', galleryId: gallery.id });
      await event(c, { type: 'artwork_expand', galleryId: gallery.id, artworkId: artworks[1]!.id });
    }
    await event(anon(), { type: 'gallery_enter', galleryId: other.gallery.id }); // 같은 비회원 → 다른 전시관이라 셈
    const o = await json<AdminOverviewDto>(await admin.client.get('/api/admin/overview'));
    expect(o.visitsToday).toBe(3);
    expect(o.trend7.at(-1)).toMatchObject({ day: statsDay(), visits: 3, artworkViews: 2, artworkExpands: 2, visitors: 2 });
    expect(o.topGalleries.map((g) => [g.title, g.visits])).toEqual([
      ['인기 전시관', 2],
      ['조용한 전시관', 1],
    ]);
    expect(o.topArtworks).toEqual([expect.objectContaining({ id: artworks[1]!.id, views: 2, expands: 2, galleryTitle: '인기 전시관' })]);

    const list = await json<AdminPage<AdminGalleryRow>>(await admin.client.get('/api/admin/galleries?sort=visits7&kind=member'));
    expect(list.items.map((g) => [g.title, g.visits7])).toEqual([
      ['인기 전시관', 2],
      ['조용한 전시관', 1],
    ]);
    expect(list.items[0]!.lastVisitDay).toBe(statsDay());
    const arts = await json<AdminPage<AdminArtworkRow>>(await admin.client.get('/api/admin/artworks?sort=views&pageSize=1'));
    expect(arts.total).toBe(4);
    expect(arts.items[0]).toMatchObject({ id: artworks[1]!.id, views: 2, expands: 2, status: 'active' });
  });
});

describe('작품 숨김·삭제 처리·복원과 이미지 접근 (10~12)', () => {
  it('관리자 숨김: 전시관·목록·대표 이미지·이미지 주소에서 빠지고, 주인은 안내를 보지만 풀 수 없다', async () => {
    const admin = await makeAdmin();
    const { client: owner, gallery, artworks } = await memberGallery({ title: '숨김 시험' }, 2);
    const [a, b] = artworks;
    const guest = anon();
    const stranger = (await signUp(app)).client;
    expect((await guest.get(a!.imageUrl)).status).toBe(200);
    const etag = (await guest.get(a!.imageUrl)).headers.get('etag')!;

    const res = await admin.client.post(`/api/admin/artworks/${a!.id}/moderation`, { action: 'hide', reason: '개인정보가 보이는 사진' });
    expect(await json(res)).toMatchObject({ status: 'admin_hidden' });

    // 다른 사람: 전시관 응답에서 빠지고(제목·주소 모두), 대표 이미지는 남은 작품으로
    const seen = await json<GalleryDto>(await guest.get(`/api/galleries/${gallery.id}`));
    expect(seen.artworks.map((x) => x.id)).toEqual([b!.id]);
    expect(JSON.stringify(seen)).not.toContain(a!.imageUrl);
    expect(seen.coverImageUrl).toBe(b!.imageUrl);
    // 다른 작품의 자리는 그대로 (레이아웃이 흐트러지지 않는다)
    const before = await json<GalleryDto>(await owner.get(`/api/galleries/${gallery.id}`));
    expect(seen.artworks[0]!.slot).toBe(before.artworks.find((x) => x.id === b!.id)!.slot);
    // 탐색·검색의 작품 수
    const found = await json<GalleryPageDto>(await guest.get('/api/explore?q=숨김'));
    expect(found.items[0]).toMatchObject({ artworkCount: 1, coverImageUrl: b!.imageUrl });

    // 이미지 주소: 비회원·다른 회원 404 (조건부 요청도), 주인·관리자는 받는다 (캐시 금지)
    for (const c of [guest, stranger]) expect((await c.get(a!.imageUrl)).status).toBe(404);
    expect((await guest.get(a!.imageUrl, { headers: { 'if-none-match': etag } })).status).toBe(404);
    const mine = await owner.get(a!.imageUrl);
    expect(mine.status).toBe(200);
    expect(mine.headers.get('cache-control')).toBe('private, no-store');
    expect((await admin.client.get(a!.imageUrl)).status).toBe(200);

    // 주인에게는 상태와 사유
    expect(before.artworks.find((x) => x.id === a!.id)).toMatchObject({ status: 'admin_hidden', moderationReason: '개인정보가 보이는 사진' });
    // 주인이 공개로 돌려도 관리자 숨김은 풀리지 않는다
    const patched = await json<ArtworkDto>(await owner.patch(`/api/artworks/${a!.id}`, { hidden: false }));
    expect(patched.status).toBe('admin_hidden');
    expect((await guest.get(a!.imageUrl)).status).toBe(404);
    // 확대 보기·조회 이벤트도 받지 않는다
    await event(guest, { type: 'gallery_enter', galleryId: gallery.id });
    expect(await json(await event(guest, { type: 'artwork_expand', galleryId: gallery.id, artworkId: a!.id }))).toMatchObject({ counted: false, reason: 'not_visible' });
  });

  it('작품이 모두 숨겨지면 거리·탐색에서 빠진다', async () => {
    const admin = await makeAdmin();
    const { gallery, artworks } = await memberGallery({ title: '하나뿐' }, 1);
    expect((await json<GalleryPageDto>(await anon().get('/api/explore?q=하나뿐'))).items).toHaveLength(1);
    await admin.client.post(`/api/admin/artworks/${artworks[0]!.id}/moderation`, { action: 'hide', reason: '검토' });
    expect((await json<GalleryPageDto>(await anon().get('/api/explore?q=하나뿐'))).items).toHaveLength(0);
    // 주소로는 들어올 수 있지만 작품은 없다
    expect((await json<GalleryDto>(await anon().get(`/api/galleries/${gallery.id}`))).artworks).toEqual([]);
  });

  it('삭제 처리: 주인에게도 이미지를 주지 않고 빈 액자 그림으로 안내한다', async () => {
    const admin = await makeAdmin();
    const { client: owner, gallery, artworks } = await memberGallery({}, 1);
    const a = artworks[0]!;
    await json(await admin.client.post(`/api/admin/artworks/${a.id}/moderation`, { action: 'remove', reason: '저작권 침해 확인' }));
    expect((await owner.get(a.imageUrl)).status).toBe(404);
    expect((await admin.client.get(a.imageUrl)).status).toBe(200);
    const mine = await json<GalleryDto>(await owner.get(`/api/galleries/${gallery.id}`));
    expect(mine.artworks[0]).toMatchObject({ id: a.id, status: 'removed', imageUrl: '/moderation/removed.svg', moderationReason: '저작권 침해 확인' });
    expect(mine.coverImageUrl).toBeNull();
    // 주인은 지울 수 있다
    expect((await owner.delete(`/api/artworks/${a.id}`)).status).toBe(204);
  });

  it('사용자 비공개: 주인만 보고, 다시 공개하면 돌아온다', async () => {
    const { client: owner, gallery, artworks } = await memberGallery({}, 1);
    const a = artworks[0]!;
    expect((await json<ArtworkDto>(await owner.patch(`/api/artworks/${a.id}`, { hidden: true }))).status).toBe('owner_hidden');
    expect((await anon().get(a.imageUrl)).status).toBe(404);
    expect((await json<GalleryDto>(await anon().get(`/api/galleries/${gallery.id}`))).artworks).toEqual([]);
    expect((await owner.get(a.imageUrl)).status).toBe(200);
    expect((await json<ArtworkDto>(await owner.patch(`/api/artworks/${a.id}`, { hidden: false }))).status).toBe('active');
    expect((await anon().get(a.imageUrl)).status).toBe(200);
  });

  it('복원: 관리자가 다시 공개하면 보이고, 주인이 숨긴 것은 숨긴 채로 남는다 (12)', async () => {
    const admin = await makeAdmin();
    const { client: owner, gallery, artworks } = await memberGallery({}, 2);
    const [a, b] = artworks;
    await admin.client.post(`/api/admin/artworks/${a!.id}/moderation`, { action: 'hide', reason: '확인 필요' });
    expect((await admin.client.post(`/api/admin/artworks/${a!.id}/moderation`, { action: 'hide', reason: '두 번' })).status).toBe(409);
    expect(await json(await admin.client.post(`/api/admin/artworks/${a!.id}/moderation`, { action: 'restore', reason: '문제 없음' }))).toMatchObject({ status: 'active' });
    expect((await anon().get(a!.imageUrl)).status).toBe(200);
    expect((await json<GalleryDto>(await anon().get(`/api/galleries/${gallery.id}`))).artworks).toHaveLength(2);

    await owner.patch(`/api/artworks/${b!.id}`, { hidden: true });
    await admin.client.post(`/api/admin/artworks/${b!.id}/moderation`, { action: 'hide', reason: '확인' });
    expect(await json(await admin.client.post(`/api/admin/artworks/${b!.id}/moderation`, { action: 'restore', reason: '복원' }))).toMatchObject({ status: 'owner_hidden' });
    expect((await anon().get(b!.imageUrl)).status).toBe(404);
  });

  it('조치에는 사유가 필요하다', async () => {
    const admin = await makeAdmin();
    const { artworks } = await memberGallery({}, 1);
    expect((await admin.client.post(`/api/admin/artworks/${artworks[0]!.id}/moderation`, { action: 'hide' })).status).toBe(400);
    expect((await admin.client.post(`/api/admin/artworks/${artworks[0]!.id}/moderation`, { action: 'hide', reason: ' ' })).status).toBe(400);
    expect((await admin.client.post(`/api/admin/artworks/a_missing/moderation`, { action: 'hide', reason: '없음' })).status).toBe(404);
  });
});

describe('신고 (13~14)', () => {
  it('인증된 회원만, 남의 볼 수 있는 작품만, 처리 전 같은 신고는 한 번', async () => {
    const { client: owner, artworks } = await memberGallery({}, 1);
    const a = artworks[0]!;
    const body = { reason: 'copyright', detail: '제 사진입니다' };
    expect((await anon().post(`/api/artworks/${a.id}/reports`, body)).status).toBe(401);
    const unverified = await signUp(app, {}, { verified: false });
    expect(await errorCode(await unverified.client.post(`/api/artworks/${a.id}/reports`, body))).toBe('EMAIL_NOT_VERIFIED');
    expect((await owner.post(`/api/artworks/${a.id}/reports`, body)).status).toBe(400);

    const reporter = await signUp(app);
    expect((await reporter.client.post(`/api/artworks/${a.id}/reports`, { reason: 'nope' })).status).toBe(400);
    expect((await reporter.client.post(`/api/artworks/${a.id}/reports`, body)).status).toBe(201);
    const dup = await reporter.client.post(`/api/artworks/${a.id}/reports`, { reason: 'spam' });
    expect(dup.status).toBe(409);
    expect(await errorCode(dup)).toBe('ALREADY_REPORTED');
    // 신고만으로는 숨겨지지 않는다
    expect((await anon().get(a.imageUrl)).status).toBe(200);
    // 다른 사람은 따로 신고할 수 있다
    expect((await (await signUp(app)).client.post(`/api/artworks/${a.id}/reports`, { reason: 'other' })).status).toBe(201);
    expect(await db.$count(artworkReports)).toBe(2);

    // 비공개 전시관·숨긴 작품은 신고할 수 없다 (없는 것처럼)
    const priv = await memberGallery({ visibility: 'private' }, 1);
    expect((await reporter.client.post(`/api/artworks/${priv.artworks[0]!.id}/reports`, body)).status).toBe(404);
  });

  it('남용 제한: 한 시간에 10건', async () => {
    const owners = [await memberGallery({}, 6), await memberGallery({}, 6)];
    const reporter = await signUp(app);
    rateLimit.setEnabled(true);
    try {
      const ids = owners.flatMap((o) => o.artworks.map((a) => a.id));
      const statuses: number[] = [];
      for (const id of ids.slice(0, 11)) statuses.push((await reporter.client.post(`/api/artworks/${id}/reports`, { reason: 'spam' })).status);
      expect(statuses.slice(0, 10).every((s) => s === 201)).toBe(true);
      expect(statuses[10]).toBe(429);
    } finally {
      rateLimit.setEnabled(false);
    }
  });

  it('관리자는 신고를 보고 상태를 바꾸며, 작품 조치로 신고를 함께 닫을 수 있다', async () => {
    const admin = await makeAdmin();
    const { artworks } = await memberGallery({}, 2);
    const [a, b] = artworks;
    const r1 = (await signUp(app)).client;
    const r2 = (await signUp(app)).client;
    const rep1 = await json<{ id: string }>(await r1.post(`/api/artworks/${a!.id}/reports`, { reason: 'privacy', detail: '얼굴이 보여요' }));
    await r2.post(`/api/artworks/${a!.id}/reports`, { reason: 'inappropriate' });
    const rep3 = await json<{ id: string }>(await r1.post(`/api/artworks/${b!.id}/reports`, { reason: 'spam' }));

    const open = await json<AdminPage<AdminReportRow>>(await admin.client.get('/api/admin/reports?status=open'));
    expect(open.total).toBe(3);
    expect(open.items.find((r) => r.id === rep1.id)).toMatchObject({ reason: 'privacy', detail: '얼굴이 보여요', status: 'received', artworkStatus: 'active', handledByName: null });

    expect(await json(await admin.client.patch(`/api/admin/reports/${rep1.id}`, { status: 'reviewing' }))).toMatchObject({ status: 'reviewing' });
    expect((await admin.client.patch(`/api/admin/reports/${rep1.id}`, { status: 'received' })).status).toBe(400);
    // 작품을 숨기면서 그 작품의 신고 두 건을 닫는다
    const mod = await json<{ resolvedReportIds: string[] }>(await admin.client.post(`/api/admin/artworks/${a!.id}/moderation`, { action: 'hide', reason: '얼굴 노출', resolveReports: true }));
    expect(mod.resolvedReportIds).toHaveLength(2);
    // 다른 신고는 기각
    await json(await admin.client.patch(`/api/admin/reports/${rep3.id}`, { status: 'rejected', note: '정책 위반 아님' }));

    const all = await json<AdminPage<AdminReportRow>>(await admin.client.get('/api/admin/reports'));
    expect(all.items.map((r) => r.status).sort()).toEqual(['rejected', 'resolved', 'resolved']);
    for (const r of all.items) {
      expect(r.handledByName).toBe('관리자');
      expect(r.handledAt).toBeTruthy();
    }
    expect(all.items.find((r) => r.id === rep3.id)!.resolutionNote).toBe('정책 위반 아님');
    // 처리가 끝났으니 같은 사람이 다시 신고할 수 있다
    expect((await r1.post(`/api/artworks/${b!.id}/reports`, { reason: 'spam' })).status).toBe(201);
  });
});

describe('감사 로그 (15)', () => {
  it('조치마다 관리자·대상·종류·이전·이후·사유·시각을 남기고, 다른 관리자도 본다', async () => {
    const admin1 = await makeAdmin();
    const admin2 = await makeAdmin();
    await db.update(users).set({ nickname: '두번째관리자' }).where(eq(users.id, admin2.user.id));
    const { artworks } = await memberGallery({}, 1);
    const a = artworks[0]!;
    await admin1.client.post(`/api/admin/artworks/${a.id}/moderation`, { action: 'hide', reason: '신고 확인 중' });
    await admin2.client.post(`/api/admin/artworks/${a.id}/moderation`, { action: 'restore', reason: '문제 없음' });

    const log = await json<AdminPage<AdminActionRow>>(await admin2.client.get(`/api/admin/actions?targetType=artwork&targetId=${a.id}`));
    expect(log.total).toBe(2);
    const [restore, hide] = log.items;
    expect(hide).toMatchObject({
      adminId: admin1.user.id,
      adminName: '관리자',
      targetType: 'artwork',
      targetId: a.id,
      targetLabel: '작품 1',
      action: 'artwork_hide',
      before: { moderation: 'none', status: 'active' },
      after: { moderation: 'hidden', status: 'admin_hidden' },
      reason: '신고 확인 중',
    });
    expect(restore).toMatchObject({ adminName: '두번째관리자', action: 'artwork_restore', before: { moderation: 'hidden' }, after: { moderation: 'none', status: 'active' } });
    expect(Date.parse(hide!.createdAt)).toBeGreaterThan(0);

    // 일반 회원은 볼 수 없고, 고치거나 지우는 API 는 없다
    expect((await (await signUp(app)).client.get('/api/admin/actions')).status).toBe(403);
    for (const method of ['PATCH', 'PUT', 'DELETE'] as const) {
      expect((await admin1.client.request(method, `/api/admin/actions/${hide!.id}`, { json: {} })).status).toBe(404);
    }
    // DB 도 고치거나 지우는 것을 거절한다
    await expect(db.update(adminActions).set({ reason: '조작' })).rejects.toThrow();
    await expect(db.delete(adminActions)).rejects.toThrow();
    expect(await db.$count(adminActions)).toBe(2);
    // 회원 목록에서 관리자의 행동은 통계에 들어가지 않는다 (staff)
    expect((await db.execute(sql`select count(*)::int as n from analytics_events`)).rows[0]).toEqual({ n: 0 });
  });
});
