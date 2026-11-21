// 회원 탈퇴 (D-173, 0.17.5). 계정과 그 회원의 데이터가 지워지고, 남은 사람·통계·실시간 상태가 어긋나지 않는지 본다.
import { existsSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { getRequestListener } from '@hono/node-server';
import { eq, or, sql } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { DEFAULT_AVATAR, REALTIME_PATH, type ArtworkDto, type FriendRelationDto, type FriendsDto, type GalleryDto, type RoomTarget, type ServerMessage, type StreetVisitDto, type Visibility } from '@gallery-town/shared';
import { processFileDeletions, purgeWithdrawalHolds, withdrawnEmailHash, WITHDRAWN_NAME } from '../src/account';
import { db } from '../src/db/client';
import { analyticsEvents, artworkLikes, artworks, authIdentities, carriedRestrictions, chatReports, commentReports, comments, friendships, galleries, galleryDailyStats, pendingFileDeletions, recommendDailyStats, reservedHandles, sessions, siteDailyStats, userBlocks, userRestrictions, users } from '../src/db/schema';
import { rateLimit } from '../src/lib/rateLimit';
import { attachRealtime, type Realtime } from '../src/realtime/socket';
import { resetRecommendState } from '../src/recommend';
import { Client, createGallery, errorCode, makeImage, makeTestApp, PASSWORD, resetDb, signUp, WEB_ORIGIN } from './helpers';

const { app, storage, uploadDir } = makeTestApp();

type Member = Awaited<ReturnType<typeof member>>;
let handleSeq = 0;
async function member(nickname: string) {
  const s = await signUp(app, { nickname });
  const handle = `acct_${++handleSeq}_${nickname.length}`;
  await db.update(users).set({ handle }).where(eq(users.id, s.user.id));
  return { ...s, handle, id: s.user.id };
}
async function befriend(a: Member, b: Member): Promise<string> {
  const sent = (await (await a.client.post('/api/friends/requests', { handle: b.handle })).json()) as FriendRelationDto;
  expect((await b.client.post(`/api/friends/requests/${sent.id}/accept`)).status).toBe(200);
  return sent.id!;
}
/** 전시관 하나 + 사진 작품 하나 */
async function galleryWithPhoto(m: Member, visibility: Visibility = 'public', title = `${m.handle} 의 전시관`) {
  const gallery = await createGallery(m.client, { title, visibility });
  const art = (await (await m.client.upload(gallery.id, await makeImage('png'), { title: `${m.handle} 의 작품` })).json()) as ArtworkDto;
  const [row] = await db.select({ imagePath: artworks.imagePath }).from(artworks).where(eq(artworks.id, art.id));
  return { gallery, art, file: path.join(uploadDir, row!.imagePath!) };
}
const withdraw = (c: Client, password = PASSWORD) => c.post('/api/me/withdraw', { password }, { headers: { origin: WEB_ORIGIN } });
const cookieOf = (c: Client) => new Map(c.cookies);
const userExists = async (id: string) => (await db.select({ id: users.id }).from(users).where(eq(users.id, id))).length > 0;

async function reads(c: Client, g: GalleryDto, art: ArtworkDto) {
  return {
    gallery: (await c.get(`/api/galleries/${g.id}`)).status,
    image: (await c.get(art.imageUrl)).status,
    social: (await c.get(`/api/artworks/${art.id}/social`)).status,
    comments: (await c.get(`/api/artworks/${art.id}/comments`)).status,
    guestbook: (await c.get(`/api/galleries/${g.id}/guestbook`)).status,
  };
}
const OK = { gallery: 200, image: 200, social: 200, comments: 200, guestbook: 200 };
const GONE = { gallery: 404, image: 404, social: 404, comments: 404, guestbook: 404 };

beforeEach(async () => {
  await resetDb();
  await db.delete(pendingFileDeletions);
  rateLimit.reset();
  resetRecommendState();
});

describe('회원 탈퇴 (HTTP)', () => {
  it('① 성공: 계정·세션·전시관·작품·파일·내가 쓴 댓글·좋아요가 지워지고, 쿠키가 지워지고, 같은 이메일로 새로 가입할 수 있다', async () => {
    const a = await member('탈퇴자');
    const b = await member('남는이');
    const mine = await galleryWithPhoto(a);
    const theirs = await galleryWithPhoto(b);
    // a 가 b 의 작품에 좋아요·댓글, b 의 전시관에 방명록 / b 가 a 의 작품에 댓글
    expect((await a.client.put(`/api/artworks/${theirs.art.id}/like`)).status).toBe(200);
    expect((await a.client.post(`/api/artworks/${theirs.art.id}/comments`, { body: '탈퇴자의 댓글' })).status).toBe(201);
    expect((await a.client.post(`/api/galleries/${theirs.gallery.id}/guestbook`, { body: '탈퇴자의 방명록' })).status).toBe(201);
    expect((await b.client.post(`/api/artworks/${mine.art.id}/comments`, { body: '남는이의 댓글' })).status).toBe(201);
    expect((await b.client.post(`/api/artworks/${theirs.art.id}/comments`, { body: '내 작품에 내 댓글' })).status).toBe(201);
    expect(existsSync(mine.file)).toBe(true);

    const res = await withdraw(a.client);
    expect(res.status).toBe(204);
    expect(a.client.lastSetCookies.some((l) => l.startsWith('gt_session=') && /max-age=0/i.test(l))).toBe(true);

    expect(await userExists(a.id)).toBe(false);
    expect(await db.select().from(authIdentities).where(eq(authIdentities.userId, a.id))).toEqual([]);
    expect(await db.select().from(sessions).where(eq(sessions.userId, a.id))).toEqual([]);
    expect(await db.select().from(galleries).where(eq(galleries.ownerId, a.id))).toEqual([]);
    expect(await db.select().from(artworks).where(eq(artworks.galleryId, mine.gallery.id))).toEqual([]);
    expect(await db.select().from(comments).where(eq(comments.authorId, a.id))).toEqual([]);
    expect(await db.select().from(comments).where(eq(comments.galleryId, mine.gallery.id))).toEqual([]);
    expect(await db.select().from(artworkLikes).where(eq(artworkLikes.userId, a.id))).toEqual([]);
    expect(existsSync(mine.file)).toBe(false);
    expect(existsSync(path.dirname(mine.file))).toBe(false); // 비게 된 전시관 폴더도
    expect(await db.select().from(pendingFileDeletions)).toEqual([]);

    // 다른 회원의 것은 그대로 (a 의 좋아요·댓글만 빠짐)
    expect(existsSync(theirs.file)).toBe(true);
    const social = (await (await b.client.get(`/api/artworks/${theirs.art.id}/social`)).json()) as { likeCount: number; commentCount: number };
    expect(social).toMatchObject({ likeCount: 0, commentCount: 1 });
    expect((await (await b.client.get(`/api/galleries/${theirs.gallery.id}/guestbook`)).text())).not.toContain('탈퇴자의 방명록');

    // 같은 이메일·비밀번호로 로그인되지 않는다 (계정이 없다는 것을 따로 알리지 않는 기존 실패 응답)
    const again = new Client(app);
    const login = await again.post('/api/auth/login', { email: a.email, password: PASSWORD });
    expect(login.status).toBe(401);
    // 같은 이메일로 새로 가입하면 새 계정 (다른 ID·가명, 예전 전시관 없음)
    const fresh = await again.post('/api/auth/signup', { email: a.email, password: PASSWORD, nickname: '새사람' });
    expect(fresh.status).toBe(201);
    const { user } = (await fresh.json()) as { user: { id: string; ownerKey: string } };
    expect(user.id).not.toBe(a.id);
    expect(user.ownerKey).not.toBe(a.user.ownerKey);
    expect(((await (await again.get('/api/me/galleries')).json()) as { galleries: unknown[] }).galleries).toEqual([]);
  });

  it('② 로그인하지 않은 요청·비밀번호가 틀린 요청·다른 출처의 요청은 거절하고 아무것도 지우지 않는다', async () => {
    const a = await member('지키는이');
    const { file } = await galleryWithPhoto(a);
    expect((await new Client(app).post('/api/me/withdraw', { password: PASSWORD })).status).toBe(401);
    const wrong = await withdraw(a.client, 'not-my-password');
    expect(wrong.status).toBe(400);
    expect((await a.client.post('/api/me/withdraw', {})).status).toBe(400);
    // CSRF: 허용 목록 밖의 출처
    expect((await a.client.post('/api/me/withdraw', { password: PASSWORD }, { headers: { origin: 'https://evil.example' } })).status).toBe(403);
    expect(await userExists(a.id)).toBe(true);
    expect(existsSync(file)).toBe(true);
    expect((await a.client.get('/api/me')).status).toBe(200);
  });

  it('③ 다른 회원은 지울 수 없다: 대상 ID 를 받지 않고(보내도 무시), 남의 비밀번호로는 400. 관리자는 409', async () => {
    const a = await member('에이');
    const b = await member('비비');
    // a 의 세션 + b 의 비밀번호 → 거절 (비밀번호는 같은 값으로 가입하므로 b 의 비밀번호를 바꿔 둔다)
    expect((await b.client.post('/api/me/password', { currentPassword: PASSWORD, newPassword: 'b-only-password-1' })).status).toBe(204);
    expect((await withdraw(a.client, 'b-only-password-1')).status).toBe(400);
    // 본문에 남의 ID 를 넣어도 지워지는 것은 세션의 회원뿐
    expect((await a.client.post('/api/me/withdraw', { password: PASSWORD, userId: b.id, id: b.id }, { headers: { origin: WEB_ORIGIN } })).status).toBe(204);
    expect(await userExists(a.id)).toBe(false);
    expect(await userExists(b.id)).toBe(true);
    expect((await b.client.get('/api/me')).status).toBe(200);

    const admin = await member('관리자');
    await db.update(users).set({ role: 'admin' }).where(eq(users.id, admin.id));
    const res = await withdraw(admin.client);
    expect(res.status).toBe(409);
    expect(await errorCode(res)).toBe('ADMIN_CANNOT_WITHDRAW');
    expect(await userExists(admin.id)).toBe(true);
  });

  it('④ 같은 계정의 탈퇴 요청이 겹쳐도 한 번만 지우고 500 이 없다. 끝난 뒤의 요청은 401', async () => {
    const a = await member('겹침');
    await galleryWithPhoto(a);
    const other = new Client(app);
    other.cookies = cookieOf(a.client); // 같은 세션 (같은 탭에서 두 번 누름)
    const second = await new Client(app).post('/api/auth/login', { email: a.email, password: PASSWORD }); // 다른 기기의 세션
    expect(second.status).toBe(200);
    const device = new Client(app);
    device.cookies = new Map([['gt_session', second.headers.getSetCookie()[0]!.split(';')[0]!.split('=')[1]!]]);
    const results = await Promise.all([withdraw(a.client), withdraw(other), withdraw(device), withdraw(a.client)]);
    for (const r of results) expect([204, 401]).toContain(r.status);
    expect(results.filter((r) => r.status === 204).length).toBeGreaterThanOrEqual(1);
    expect(await userExists(a.id)).toBe(false);
    expect((await withdraw(other)).status).toBe(401);
  });

  it('⑤ 탈퇴 전의 쿠키(이 기기·다른 기기)로는 아무 API 도 쓸 수 없다', async () => {
    const a = await member('옛쿠키');
    const { gallery } = await galleryWithPhoto(a);
    const before = cookieOf(a.client);
    const otherDevice = new Client(app);
    expect((await otherDevice.post('/api/auth/login', { email: a.email, password: PASSWORD })).status).toBe(200);
    const otherCookie = cookieOf(otherDevice);
    expect((await withdraw(a.client)).status).toBe(204);

    for (const jar of [before, otherCookie]) {
      const c = new Client(app);
      c.cookies = new Map(jar);
      expect((await c.get('/api/me')).status).toBe(401);
      expect((await c.get('/api/auth/session')).status).toBe(200); // 세션 확인은 손님으로 답한다
      expect(((await (await c.get('/api/auth/session')).json()) as { user: unknown }).user).toBeNull();
      expect((await c.post('/api/galleries', { title: '다시 만들기' }, { headers: { origin: WEB_ORIGIN } })).status).toBe(401);
      expect((await c.patch(`/api/galleries/${gallery.id}`, { title: '고치기' }, { headers: { origin: WEB_ORIGIN } })).status).toBe(401);
      expect((await c.post('/api/friends/requests', { handle: 'nobody' }, { headers: { origin: WEB_ORIGIN } })).status).toBe(401);
    }
    // 메일 토큰(재설정)도 계정과 함께 없어진다 — 재설정 요청은 가입되지 않은 주소와 같은 답
    expect((await new Client(app).post('/api/auth/password-reset/request', { email: a.email })).status).toBe(204);
  });

  for (const visibility of ['public', 'friends', 'unlisted', 'private'] as const) {
    it(`⑥ ${visibility} 전시관: 탈퇴 뒤에는 친구·다른 회원·손님 누구도 전시관·이미지·소셜·댓글·방명록·프로필을 볼 수 없다`, async () => {
      const a = await member('주인');
      const friend = await member('친구');
      const stranger = await member('남남');
      await befriend(a, friend);
      const { gallery, art, file } = await galleryWithPhoto(a, visibility);
      expect((await a.client.post(`/api/galleries/${gallery.id}/guestbook`, { body: '방명록' })).status).toBe(201);
      // 탈퇴 전: 주인은 늘, 친구는 private 만 빼고 볼 수 있다
      expect(await reads(friend.client, gallery, art)).toEqual(visibility === 'private' ? GONE : OK);
      expect((await withdraw(a.client)).status).toBe(204);
      for (const c of [friend.client, stranger.client, new Client(app)]) {
        expect(await reads(c, gallery, art), visibility).toEqual(GONE);
        expect((await c.get(`/api/users/${a.handle}`)).status).toBe(404);
      }
      expect(existsSync(file)).toBe(false);
    });
  }

  it('⑦ 추천·탐색·검색·광장·새로 받는 거리 구성에서 빠지고, 탈퇴 전에 받아 둔 거리 구성을 다시 받아도 빠진다', async () => {
    const a = await member('추천됨');
    const viewer = await member('보는이');
    const { gallery } = await galleryWithPhoto(a, 'public', '탈퇴할 사람의 추천 전시관');
    const ids = async (c: Client) => {
      const explore = await (await c.get(`/api/explore?q=${encodeURIComponent('탈퇴할 사람')}`)).text();
      const visit = (await (await c.post('/api/streets/photo/visits', {}, { headers: { origin: WEB_ORIGIN } })).json()) as StreetVisitDto;
      const plaza = await (await c.get('/api/plaza')).text();
      const discovery = await (await c.get('/api/discovery')).text();
      return { explore: explore.includes(gallery.id), street: visit.lots.some((l) => l.gallery.id === gallery.id), plaza: plaza.includes(gallery.id), discovery: discovery.includes(gallery.id), visitId: visit.visitId };
    };
    const before = await ids(viewer.client);
    expect(before).toMatchObject({ explore: true, street: true, plaza: true });
    expect((await withdraw(a.client)).status).toBe(204);
    const after = await ids(viewer.client);
    expect(after).toMatchObject({ explore: false, street: false, plaza: false, discovery: false });
    // 탈퇴 전에 받아 둔 구성 (거리 → 전시관 → 거리로 돌아올 때 다시 받는 것)
    const old = (await (await viewer.client.get(`/api/streets/visits/${before.visitId}`)).json()) as StreetVisitDto;
    expect(old.lots.some((l) => l.gallery.id === gallery.id)).toBe(false);
    // v1 거리 배정에서도 빠진다
    expect(await (await viewer.client.get('/api/streets/photo')).text()).not.toContain(gallery.id);
  });

  it('⑧ 친구 관계·보낸 요청·받은 요청·차단(양쪽)이 정리되고, 상대의 목록에서 빠진다', async () => {
    const a = await member('떠나는이');
    const friend = await member('친구');
    const asked = await member('요청받은이');
    const asker = await member('요청한이');
    const blocked = await member('차단된이');
    const blocker = await member('차단한이');
    await befriend(a, friend);
    expect((await a.client.post('/api/friends/requests', { handle: asked.handle })).status).toBe(201);
    expect((await asker.client.post('/api/friends/requests', { handle: a.handle })).status).toBe(201);
    expect((await a.client.post('/api/blocks', { handle: blocked.handle })).status).toBe(201);
    expect((await blocker.client.post('/api/blocks', { handle: a.handle })).status).toBe(201);

    expect((await withdraw(a.client)).status).toBe(204);
    expect(await db.select().from(friendships).where(or(eq(friendships.userLow, a.id), eq(friendships.userHigh, a.id)))).toEqual([]);
    expect(await db.select().from(userBlocks).where(or(eq(userBlocks.blockerId, a.id), eq(userBlocks.blockedId, a.id)))).toEqual([]);
    const listOf = async (m: Member) => (await (await m.client.get('/api/friends')).json()) as FriendsDto;
    expect((await listOf(friend)).friends).toEqual([]);
    expect((await listOf(asked)).incoming).toEqual([]);
    expect((await listOf(asker)).outgoing).toEqual([]);
    expect(JSON.stringify(await (await blocker.client.get('/api/blocks')).json())).not.toContain(a.handle);
    // 남은 사람들끼리는 그대로 친구가 될 수 있다
    await befriend(friend, asked);
    expect((await listOf(friend)).friends).toHaveLength(1);
    // 공개 ID 는 30일 동안 예약된다 (D-175) — 다른 회원은 "이미 쓰는 ID" 로 거절
    const reuse = await friend.client.patch('/api/me', { handle: a.handle });
    expect(reuse.status).toBe(409);
    expect(await errorCode(reuse)).toBe('HANDLE_TAKEN');
  });

  it('⑩-1 DB 가 실패하면 아무것도 지우지 않는다 (계정·세션·전시관·파일 그대로) — 다시 하면 된다', async () => {
    const a = await member('실패');
    const { gallery, art, file } = await galleryWithPhoto(a);
    // 계정 행을 지울 때 DB 가 오류를 내게 한다 (실제 장애처럼 트랜잭션 중간에서)
    await db.execute(sql.raw(`create or replace function test_fail_user_delete() returns trigger language plpgsql as $$ begin if old.id = '${a.id}' then raise exception 'test failure'; end if; return old; end $$`));
    await db.execute(sql`create trigger test_fail_user_delete before delete on users for each row execute function test_fail_user_delete()`);
    try {
      const res = await withdraw(a.client);
      expect(res.status).toBe(500);
      expect(JSON.stringify(await res.json())).not.toContain('test failure'); // 내부 오류를 내보내지 않는다
    } finally {
      await db.execute(sql`drop trigger test_fail_user_delete on users`);
      await db.execute(sql`drop function test_fail_user_delete()`);
    }
    expect(await userExists(a.id)).toBe(true);
    expect((await a.client.get('/api/me')).status).toBe(200);
    expect(await reads(new Client(app), gallery, art)).toEqual(OK);
    expect(existsSync(file)).toBe(true);
    expect(await db.select().from(pendingFileDeletions)).toEqual([]);
    // 다시 하면 된다
    expect((await withdraw(a.client)).status).toBe(204);
    expect(existsSync(file)).toBe(false);
  });

  it('⑩-2 파일 삭제가 실패해도 탈퇴는 끝나고(이미 아무에게도 제공되지 않음), 남은 파일은 정리 작업이 다시 지운다', async () => {
    const a = await member('파일실패');
    const { art, file } = await galleryWithPhoto(a);
    const realDelete = storage.delete;
    storage.delete = async () => {
      throw new Error('disk busy');
    };
    try {
      expect((await withdraw(a.client)).status).toBe(204);
    } finally {
      storage.delete = realDelete;
    }
    expect(await userExists(a.id)).toBe(false);
    expect(existsSync(file)).toBe(true);
    expect((await new Client(app).get(art.imageUrl)).status).toBe(404);
    const pending = await db.select().from(pendingFileDeletions);
    expect(pending).toHaveLength(1);
    expect(pending[0]!.attempts).toBe(1);
    // 서버의 정기 작업과 같은 것
    expect(await processFileDeletions(storage)).toBe(0);
    expect(existsSync(file)).toBe(false);
    expect(await db.select().from(pendingFileDeletions)).toEqual([]);
  });

  it('⑪ 통계: 사이트·추천 일별 수와 다른 전시관의 수는 그대로, 탈퇴한 회원의 전시관 수만 함께 지워지고, 원본 이벤트에 회원 정보가 없다', async () => {
    const a = await member('통계주인');
    const b = await member('다른주인');
    const mine = await galleryWithPhoto(a);
    const theirs = await galleryWithPhoto(b);
    const guest = new Client(app);
    // 손님이 거리를 보고(노출) 두 전시관에 들어감(방문), a 가 b 의 전시관에 들어감
    const visit = (await (await guest.post('/api/streets/photo/visits', {}, { headers: { origin: WEB_ORIGIN } })).json()) as StreetVisitDto;
    expect((await guest.post(`/api/streets/visits/${visit.visitId}/views`, {}, { headers: { origin: WEB_ORIGIN } })).status).toBeLessThan(300);
    for (const id of [mine.gallery.id, theirs.gallery.id]) expect((await guest.post('/api/events', { type: 'gallery_enter', galleryId: id }, { headers: { origin: WEB_ORIGIN } })).status).toBeLessThan(300);
    expect((await a.client.post('/api/events', { type: 'gallery_enter', galleryId: theirs.gallery.id }, { headers: { origin: WEB_ORIGIN } })).status).toBeLessThan(300);

    const snapshot = async () => ({
      site: await db.select().from(siteDailyStats),
      recommend: await db.select().from(recommendDailyStats),
      theirs: await db.select().from(galleryDailyStats).where(eq(galleryDailyStats.galleryId, theirs.gallery.id)),
      mine: await db.select().from(galleryDailyStats).where(eq(galleryDailyStats.galleryId, mine.gallery.id)),
      events: await db.select().from(analyticsEvents),
    });
    const before = await snapshot();
    expect(before.mine[0]?.visits).toBe(1);
    expect(before.theirs[0]?.visits).toBe(2);
    expect((await withdraw(a.client)).status).toBe(204);
    const after = await snapshot();
    expect(after.site).toEqual(before.site);
    expect(after.recommend).toEqual(before.recommend);
    expect(after.theirs).toEqual(before.theirs);
    expect(after.mine).toEqual([]);
    // 원본은 보존 기간까지 남는다 (회원 ID·이메일이 없어 누구인지 알 수 없다)
    expect(after.events).toEqual(before.events);
    const raw = JSON.stringify(after.events);
    expect(raw).not.toContain(a.id);
    expect(raw).not.toContain(a.email);
    // 지워진 전시관에 대한 새 이벤트는 받지 않는다
    expect((await guest.post('/api/events', { type: 'gallery_enter', galleryId: mine.gallery.id }, { headers: { origin: WEB_ORIGIN } })).status).toBe(404);
    // 관리자 통계가 오류 없이 읽힌다
    const admin = await member('관리');
    await db.update(users).set({ role: 'admin' }).where(eq(users.id, admin.id));
    expect((await admin.client.get('/api/admin/overview')).status).toBe(200);
  });

  it('⑫ 남은 회원의 기능은 그대로: 전시관 만들기·올리기·댓글·친구·신고 기록', async () => {
    const a = await member('떠남');
    const b = await member('남음');
    const c = await member('셋째');
    const theirs = await galleryWithPhoto(b);
    // b 가 a 의 작품을 신고해 둔다 (신고는 남고 작품 연결만 끊긴다)
    const mine = await galleryWithPhoto(a);
    expect((await b.client.post(`/api/artworks/${mine.art.id}/reports`, { reason: 'spam', detail: '' })).status).toBe(201);
    expect((await withdraw(a.client)).status).toBe(204);
    expect((await c.client.post(`/api/artworks/${theirs.art.id}/comments`, { body: '여전히 됩니다' })).status).toBe(201);
    expect((await c.client.put(`/api/artworks/${theirs.art.id}/like`)).status).toBe(200);
    await befriend(b, c);
    const g = await galleryWithPhoto(c, 'friends');
    expect(await reads(b.client, g.gallery, g.art)).toEqual(OK);
    const [report] = await db.execute<{ artwork_id: string | null; artwork_title: string }>(sql`select artwork_id, artwork_title from artwork_reports`).then((r) => r.rows);
    expect(report).toMatchObject({ artwork_id: null, artwork_title: `${a.handle} 의 작품` });
  });
});

describe('탈퇴 뒤 남기는 최소한의 것 (D-175)', () => {
  const DAY = 86_400_000;
  async function adminMember() {
    const admin = await member('관리자');
    await db.update(users).set({ role: 'admin' }).where(eq(users.id, admin.id));
    return admin;
  }
  const restrict = (admin: Member, target: Member, duration: '1d' | '7d' | '30d' | 'permanent') =>
    admin.client.post(`/api/admin/users/${target.id}/restrictions`, { duration, reason: '욕설 반복' }, { headers: { origin: WEB_ORIGIN } });
  const resignup = async (email: string) => {
    const c = new Client(app);
    const res = await c.post('/api/auth/signup', { email, password: PASSWORD, nickname: '다시온사람' });
    expect(res.status).toBe(201);
    const { user } = (await res.json()) as { user: { id: string } };
    return user.id;
  };
  const activeChatRestrictions = (userId: string) => db.select().from(userRestrictions).where(eq(userRestrictions.userId, userId));

  it('공개 ID: 탈퇴 뒤 30일 동안은 아무도 정할 수 없고(같은 사람이 다시 가입해도), 30일이 지나면 쓸 수 있고 예약은 정리된다', async () => {
    const a = await member('예약');
    const other = await member('다른이');
    expect((await withdraw(a.client)).status).toBe(204);
    const [r] = await db.select().from(reservedHandles).where(eq(reservedHandles.handle, a.handle));
    expect(r!.reservedUntil.getTime() - Date.now()).toBeGreaterThan(29.9 * DAY);
    expect(r!.reservedUntil.getTime() - Date.now()).toBeLessThan(30.1 * DAY);
    // 예약 표에는 공개 ID 와 기간만 (회원 ID·이메일 없음)
    expect(Object.keys(r!).sort()).toEqual(['createdAt', 'handle', 'reservedUntil']);
    const taken = await other.client.patch('/api/me', { handle: a.handle });
    expect(taken.status).toBe(409);
    expect(await errorCode(taken)).toBe('HANDLE_TAKEN');
    // 같은 이메일로 다시 가입한 사람도 마찬가지
    const back = new Client(app);
    expect((await back.post('/api/auth/signup', { email: a.email, password: PASSWORD, nickname: '돌아옴' })).status).toBe(201);
    expect((await back.patch('/api/me', { handle: a.handle }, { headers: { origin: WEB_ORIGIN } })).status).toBe(409);
    expect(((await (await other.client.get('/api/me')).json()) as { handle: string }).handle).toBe(other.handle); // 거절된 변경은 남지 않음
    // 30일이 지나면
    await db.update(reservedHandles).set({ reservedUntil: new Date(Date.now() - 1000) }).where(eq(reservedHandles.handle, a.handle));
    expect(await purgeWithdrawalHolds()).toMatchObject({ handles: 1 });
    expect(await db.select().from(reservedHandles)).toEqual([]);
    expect((await other.client.patch('/api/me', { handle: a.handle })).status).toBe(200);
  });

  it('공개 ID 를 정하지 않은 회원은 예약할 것이 없다', async () => {
    const s = await signUp(app, { nickname: '아이디없음' });
    expect((await withdraw(s.client)).status).toBe(204);
    expect(await db.select().from(reservedHandles)).toEqual([]);
  });

  it('제재 회피 방지: 7일 채팅 제한 중에 탈퇴 → 같은 이메일로 재가입하면 남은 제한이 그대로 다시 걸리고 기록은 지워진다', async () => {
    const admin = await adminMember();
    const a = await member('제재중');
    expect((await restrict(admin, a, '7d')).status).toBe(201);
    const [original] = await activeChatRestrictions(a.id);
    expect((await withdraw(a.client)).status).toBe(204);
    const carried = await db.select().from(carriedRestrictions);
    expect(carried).toHaveLength(1);
    // 이메일 원문·회원 ID·사유·별명은 없고 HMAC 만
    const raw = JSON.stringify(carried);
    expect(raw).not.toContain(a.email);
    expect(raw).not.toContain(a.id);
    expect(raw).not.toContain('욕설');
    expect(carried[0]!.emailHash).toBe(withdrawnEmailHash(a.email));
    expect(carried[0]!.emailHash).not.toBe(withdrawnEmailHash(`x${a.email}`));
    expect(carried[0]!.restrictionEndsAt!.getTime()).toBe(original!.endsAt!.getTime());
    expect(carried[0]!.expiresAt.getTime()).toBe(original!.endsAt!.getTime()); // 제한이 끝날 때까지만 보관

    // 대소문자·공백이 달라도 같은 이메일
    const newId = await resignup(`  ${a.email.toUpperCase()} `);
    const now = await activeChatRestrictions(newId);
    expect(now).toHaveLength(1);
    expect(now[0]).toMatchObject({ kind: 'chat', reason: '탈퇴 전 이용 제한이 이어짐', liftedAt: null, createdBy: null });
    expect(now[0]!.endsAt!.getTime()).toBe(original!.endsAt!.getTime());
    expect(await db.select().from(carriedRestrictions)).toEqual([]);
  });

  it('「풀 때까지」 제한은 임시 보관 기간(30일) 동안만 이어지고, 다시 걸릴 때도 풀 때까지다', async () => {
    const admin = await adminMember();
    const a = await member('영구제재');
    expect((await restrict(admin, a, 'permanent')).status).toBe(201);
    expect((await withdraw(a.client)).status).toBe(204);
    const [c] = await db.select().from(carriedRestrictions);
    expect(c!.restrictionEndsAt).toBeNull();
    expect(c!.expiresAt.getTime() - Date.now()).toBeGreaterThan(29.9 * DAY);
    expect(c!.expiresAt.getTime() - Date.now()).toBeLessThan(30.1 * DAY);
    const newId = await resignup(a.email);
    expect((await activeChatRestrictions(newId))[0]!.endsAt).toBeNull();
  });

  it('제한이 없거나 풀렸거나 끝난 회원은 이메일에 대해 아무것도 남기지 않고, 보관 기간이 지난 기록은 재가입에 쓰이지 않고 정리된다', async () => {
    const admin = await adminMember();
    const plain = await member('제재없음');
    const lifted = await member('풀림');
    expect((await restrict(admin, lifted, '7d')).status).toBe(201);
    const [r] = await activeChatRestrictions(lifted.id);
    expect((await admin.client.post(`/api/admin/restrictions/${r!.id}/lift`, { reason: '오해였음' }, { headers: { origin: WEB_ORIGIN } })).status).toBe(200);
    const ended = await member('끝남');
    await db.insert(userRestrictions).values({ userId: ended.id, kind: 'chat', reason: '지난 제한', endsAt: new Date(Date.now() - DAY) });
    for (const m of [plain, lifted, ended]) expect((await withdraw(m.client)).status).toBe(204);
    expect(await db.select().from(carriedRestrictions)).toEqual([]);

    // 기간이 지난 기록: 재가입해도 제한이 걸리지 않음, 정리 작업이 지움
    const late = await member('늦게돌아옴');
    expect((await restrict(admin, late, '1d')).status).toBe(201);
    expect((await withdraw(late.client)).status).toBe(204);
    await db.update(carriedRestrictions).set({ expiresAt: new Date(Date.now() - 1000), restrictionEndsAt: new Date(Date.now() - 1000) });
    const newId = await resignup(late.email);
    expect(await activeChatRestrictions(newId)).toEqual([]);
    expect(await db.select().from(carriedRestrictions)).toEqual([]); // 가입이 읽으며 지움
    await db.insert(carriedRestrictions).values({ emailHash: 'stale', kind: 'chat', restrictionEndsAt: null, expiresAt: new Date(Date.now() - 1000) });
    expect(await purgeWithdrawalHolds()).toMatchObject({ restrictions: 1 });
  });

  it('신고 기록은 검토에 필요한 내용만: 탈퇴한 회원의 이름·공개 ID 는 "탈퇴한 회원"으로 바뀌고 글·사유·처리 상태는 남는다', async () => {
    const a = await member('신고된이');
    const b = await member('신고한이');
    const { gallery, art } = await galleryWithPhoto(b);
    const posted = (await (await a.client.post(`/api/artworks/${art.id}/comments`, { body: '문제의 댓글' })).json()) as { id: string };
    expect((await b.client.post(`/api/comments/${posted.id}/reports`, { reason: 'abuse', detail: '욕설' })).status).toBe(201);
    // 채팅 신고는 실시간 서버가 필요하므로 행을 직접 넣는다 (reportChat 이 만드는 것과 같은 모양)
    await db.insert(chatReports).values({
      reporterId: b.id, reportedUserId: a.id, reportedName: a.user.nickname, reportedHandle: a.handle, room: `gallery:${gallery.id}`, channel: 1, roomLabel: '전시관',
      messageId: 'chat-test-1', messageBody: '문제의 채팅', messageAt: new Date(), context: [], reason: 'abuse', detail: '',
    });
    expect((await withdraw(a.client)).status).toBe(204);
    const [cr] = await db.select().from(commentReports);
    expect(cr).toMatchObject({ commentId: null, authorName: WITHDRAWN_NAME, commentBody: '문제의 댓글', reason: 'abuse', detail: '욕설', status: 'received' });
    const [ch] = await db.select().from(chatReports);
    expect(ch).toMatchObject({ reportedUserId: null, reportedName: WITHDRAWN_NAME, reportedHandle: null, messageBody: '문제의 채팅', status: 'received' });
    expect(JSON.stringify([cr, ch])).not.toContain(a.handle);
    // 신고한 쪽이 탈퇴하면 신고자 연결만 끊긴다
    expect((await withdraw(b.client)).status).toBe(204);
    expect((await db.select().from(chatReports))[0]).toMatchObject({ reporterId: null, messageBody: '문제의 채팅' });
  });
});

describe('회원 탈퇴 × 실시간', () => {
  let server: Server;
  let rt: Realtime;
  let wsBase: string;
  const open: WebSocket[] = [];
  let resumes = 0;

  beforeAll(async () => {
    server = createServer(getRequestListener(app.fetch));
    rt = attachRealtime(server);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    wsBase = `ws://127.0.0.1:${(server.address() as AddressInfo).port}${REALTIME_PATH}`;
  });
  afterEach(async () => {
    for (const ws of open.splice(0)) ws.terminate();
    for (let i = 0; i < 50 && rt.hub.stats().connections > 0; i++) await new Promise((r) => setTimeout(r, 10));
  });
  afterAll(async () => {
    await rt.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  type Of<T extends ServerMessage['t']> = Extract<ServerMessage, { t: T }>;
  async function connect(cookies?: Map<string, string>) {
    const headers: Record<string, string> = { origin: WEB_ORIGIN };
    if (cookies?.size) headers.cookie = [...cookies].map(([k, v]) => `${k}=${v}`).join('; ');
    const ws = new WebSocket(wsBase, { headers });
    open.push(ws);
    const messages: ServerMessage[] = [];
    let closed: number | null = null;
    ws.on('message', (data) => messages.push(JSON.parse(data.toString()) as ServerMessage));
    ws.on('close', (code) => (closed = code));
    await new Promise<void>((resolve, reject) => {
      ws.on('open', () => resolve());
      ws.on('error', reject);
    });
    const resume = `resume-acct-${String(++resumes).padStart(8, '0')}`;
    let seq = 0;
    const waitFor = async <T extends ServerMessage['t']>(t: T, match: (m: Of<T>) => boolean = () => true, timeoutMs = 2000): Promise<Of<T>> => {
      const until = Date.now() + timeoutMs;
      for (;;) {
        const i = messages.findIndex((m) => m.t === t && match(m as Of<T>));
        if (i >= 0) return messages.splice(i, 1)[0] as Of<T>;
        if (Date.now() > until) throw new Error(`${t} 가 오지 않았습니다 (받은 것: ${messages.map((m) => m.t).join(', ')})`);
        await new Promise((r) => setTimeout(r, 20));
      }
    };
    const enter = async (room: RoomTarget) => {
      const s = ++seq;
      ws.send(JSON.stringify({ t: 'enter', seq: s, room, avatar: DEFAULT_AVATAR, x: 0, z: 8, yaw: Math.PI, resume }));
      const until = Date.now() + 2000;
      for (;;) {
        const i = messages.findIndex((m) => (m.t === 'welcome' || m.t === 'denied') && m.seq === s);
        if (i >= 0) return messages.splice(i, 1)[0] as Of<'welcome'> | Of<'denied'>;
        if (Date.now() > until) throw new Error('입장의 답이 오지 않았습니다');
        await new Promise((r) => setTimeout(r, 20));
      }
    };
    return { ws, enter, waitFor, closed: () => closed, send: (m: unknown) => ws.send(JSON.stringify(m)) };
  }

  it('⑨ 내 전시관에 다른 사람이 있는 채로 탈퇴: 방문자는 곧바로 나가고(denied gone), 내 연결은 끊기고, 초대·채팅 글·친구 목록이 정리된다', async () => {
    const a = await member('주인');
    const visitor = await member('방문자');
    const friend = await member('친구');
    await befriend(a, friend);
    const { gallery } = await galleryWithPhoto(a);
    const room: RoomTarget = { kind: 'gallery', galleryId: gallery.id };
    const oldCookie = cookieOf(a.client);

    const owner = await connect(oldCookie);
    const v = await connect(cookieOf(visitor.client));
    const g = await connect();
    const f = await connect(cookieOf(friend.client));
    for (const conn of [owner, v, g]) expect((await conn.enter(room)).t).toBe('welcome');
    expect((await f.enter({ kind: 'plaza' })).t).toBe('welcome');
    // 주인이 같은 채널의 방문자에게 채팅, 광장의 친구를 초대
    owner.send({ t: 'chat', cid: 1, text: '탈퇴 전의 인사' });
    const chat = await v.waitFor('chat', (m) => m.m.text === '탈퇴 전의 인사');
    const fid = ((await (await a.client.get('/api/friends')).json()) as FriendsDto).friends[0]!.id;
    expect((await a.client.post(`/api/friends/${fid}/invite`)).status).toBe(201);
    const invite = await f.waitFor('invite');
    expect(rt.hub.stats()).toMatchObject({ invites: 1 });

    expect((await withdraw(a.client)).status).toBe(204);

    expect(await v.waitFor('denied', (m) => m.reason === 'gone')).toMatchObject({ reason: 'gone', room: `gallery:${gallery.id}` });
    expect(await g.waitFor('denied', (m) => m.reason === 'gone')).toMatchObject({ reason: 'gone' });
    expect(await owner.waitFor('bye')).toMatchObject({ reason: 'session' });
    expect(await f.waitFor('inviteGone')).toMatchObject({ id: invite.invite.id });
    expect(await f.waitFor('social')).toMatchObject({ kind: 'friends' });
    expect(rt.hub.stats()).toMatchObject({ invites: 0, tickets: 0 });
    // 탈퇴한 사람의 채팅 글은 서버 메모리에서도 지워져 신고 대상이 아니다
    const report = await visitor.client.post('/api/chat/reports', { messageId: chat.m.id, reason: 'spam', detail: '' });
    expect(report.status).toBe(404);
    // 초대를 받아들일 수도 없다
    expect((await friend.client.post(`/api/invites/${invite.invite.id}/accept`)).status).toBeGreaterThanOrEqual(400);

    // 옛 쿠키로 다시 이으면 손님 — 그 전시관에는 들어갈 수 없고 채팅을 쓸 수 없다
    const back = await connect(oldCookie);
    const r = await back.enter({ kind: 'plaza' });
    expect(r.t).toBe('welcome');
    expect(r.t === 'welcome' && r.you.kind).toBe('guest');
    back.send({ t: 'chat', cid: 9, text: '안녕' });
    expect(await back.waitFor('chatError')).toMatchObject({ code: 'login' });
    expect(await back.enter(room)).toMatchObject({ t: 'denied', reason: 'gone' });
  });
});
