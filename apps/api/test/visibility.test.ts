// 전시관 공개 범위 4가지(전체·친구·링크·비공개) × 보는 사람(주인·친구·요청 중·친구 아님·비회원)의 권한 (D-098, D-168, 0.17.2).
// 모든 경로(전시관·작품 이미지·소셜·댓글·방명록·프로필·검색·실시간 입장·초대·따라가기)가 같은 규칙을 따르는지,
// 친구를 끊거나 차단하거나 공개 범위를 바꾸면 들어와 있던 사람이 곧바로 나가는지 본다.
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { getRequestListener } from '@hono/node-server';
import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { DEFAULT_AVATAR, REALTIME_PATH, type ArtworkDto, type FriendRelationDto, type FriendsDto, type GalleryDto, type PublicProfileDto, type RoomTarget, type ServerMessage, type Visibility } from '@gallery-town/shared';
import { db } from '../src/db/client';
import { users } from '../src/db/schema';
import { rateLimit } from '../src/lib/rateLimit';
import { attachRealtime, type Realtime } from '../src/realtime/socket';
import { Client, createGallery, errorCode, makeImage, makeTestApp, resetDb, signUp, WEB_ORIGIN } from './helpers';

const { app } = makeTestApp();

type Member = Awaited<ReturnType<typeof member>>;
async function member(nickname: string, handle: string) {
  const s = await signUp(app, { nickname });
  await db.update(users).set({ handle }).where(eq(users.id, s.user.id));
  return { ...s, handle, id: s.user.id };
}
/** a 가 요청하고 b 가 수락 → 친구 관계 ID */
async function befriend(a: Member, b: Member): Promise<string> {
  const sent = (await (await a.client.post('/api/friends/requests', { handle: b.handle })).json()) as FriendRelationDto;
  expect((await b.client.post(`/api/friends/requests/${sent.id}/accept`)).status).toBe(200);
  return sent.id!;
}
const friendshipId = async (c: Client) => ((await (await c.get('/api/friends')).json()) as FriendsDto).friends[0]!.id;

/** 주인·친구·요청 중·친구 아님·비회원, 그리고 작품 한 점이 걸린 전시관 */
async function cast(visibility: Visibility) {
  const owner = await member('주인', 'owner_' + visibility.slice(0, 3));
  const friend = await member('친구', 'friend_' + visibility.slice(0, 3));
  const pending = await member('요청중', 'pending_' + visibility.slice(0, 3));
  const stranger = await member('모르는이', 'stranger_' + visibility.slice(0, 3));
  await befriend(owner, friend);
  // 요청만 보내고 수락하지 않음 — 친구가 아니다
  expect((await pending.client.post('/api/friends/requests', { handle: owner.handle })).status).toBe(201);
  const gallery = await createGallery(owner.client, { title: `공개 범위 ${visibility} 전시관`, visibility });
  const art = (await (await owner.client.upload(gallery.id, await makeImage('png'), { title: '비밀 작품' })).json()) as ArtworkDto;
  // 방명록 글 하나 (주인이 쓴다)
  expect((await owner.client.post(`/api/galleries/${gallery.id}/guestbook`, { body: '어서 오세요' })).status).toBe(201);
  return { owner, friend, pending, stranger, guest: new Client(app), gallery, art };
}

/** 그 사람이 이 전시관의 모든 읽기 경로에서 받는 상태들 */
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
  rateLimit.reset();
});

describe('공개 범위 × 보는 사람 (HTTP)', () => {
  const expected: Record<Visibility, Record<'owner' | 'friend' | 'pending' | 'stranger' | 'guest', typeof OK>> = {
    public: { owner: OK, friend: OK, pending: OK, stranger: OK, guest: OK },
    friends: { owner: OK, friend: OK, pending: GONE, stranger: GONE, guest: GONE },
    unlisted: { owner: OK, friend: OK, pending: OK, stranger: OK, guest: OK },
    private: { owner: OK, friend: GONE, pending: GONE, stranger: GONE, guest: GONE },
  };

  for (const visibility of ['public', 'friends', 'unlisted', 'private'] as const) {
    it(`${visibility}: 전시관·작품 이미지·좋아요 수·댓글·방명록을 읽을 수 있는 사람`, async () => {
      const c = await cast(visibility);
      for (const who of ['owner', 'friend', 'pending', 'stranger', 'guest'] as const) {
        const client = who === 'guest' ? c.guest : c[who].client;
        expect(await reads(client, c.gallery, c.art), `${visibility} · ${who}`).toEqual(expected[visibility][who]);
      }
    });
  }

  it('친구 공개: 볼 수 없는 사람에게는 제목·이미지 주소·주인 정보가 응답 어디에도 없고, 쓰기·신고도 "없는 것"(404)', async () => {
    const c = await cast('friends');
    for (const client of [c.stranger.client, c.pending.client, c.guest]) {
      const body = await (await client.get(`/api/galleries/${c.gallery.id}`)).text();
      expect(body).not.toContain('공개 범위 friends');
      expect(body).not.toContain(c.art.imageUrl);
      expect(body).not.toContain('주인');
    }
    for (const m of [c.stranger, c.pending]) {
      expect((await m.client.put(`/api/artworks/${c.art.id}/like`)).status).toBe(404);
      expect((await m.client.post(`/api/artworks/${c.art.id}/comments`, { body: '보여요?' })).status).toBe(404);
      expect((await m.client.post(`/api/galleries/${c.gallery.id}/guestbook`, { body: '안녕' })).status).toBe(404);
      expect((await m.client.post(`/api/artworks/${c.art.id}/reports`, { reason: 'spam', detail: '' })).status).toBe(404);
      // 고치려 해도 있는지 알리지 않는다 (볼 수 있는 친구에게는 403)
      expect((await m.client.patch(`/api/galleries/${c.gallery.id}`, { title: '바꿈' })).status).toBe(404);
    }
    expect((await c.friend.client.patch(`/api/galleries/${c.gallery.id}`, { title: '바꿈' })).status).toBe(403);
    // 친구는 좋아요·댓글·방명록을 쓸 수 있다
    expect((await c.friend.client.put(`/api/artworks/${c.art.id}/like`)).status).toBe(200);
    expect((await c.friend.client.post(`/api/artworks/${c.art.id}/comments`, { body: '멋져요' })).status).toBe(201);
    expect((await c.friend.client.post(`/api/galleries/${c.gallery.id}/guestbook`, { body: '왔어요' })).status).toBe(201);
  });

  it('친구 공개는 거리·탐색·검색에 나오지 않고, 공개 프로필에는 친구에게만 (「친구 공개」 표시)', async () => {
    const c = await cast('friends');
    for (const client of [c.owner.client, c.friend.client, c.stranger.client, c.guest]) {
      const search = await (await client.get(`/api/explore?q=${encodeURIComponent('공개 범위')}`)).text();
      expect(search).not.toContain(c.gallery.id);
      expect(await (await client.get('/api/streets/photo')).text()).not.toContain(c.gallery.id);
      expect(await (await client.get('/api/plaza')).text()).not.toContain(c.gallery.id);
    }
    const profile = async (client: Client) => (await (await client.get(`/api/users/${c.owner.handle}`)).json()) as PublicProfileDto;
    expect((await profile(c.friend.client)).galleries).toEqual([expect.objectContaining({ id: c.gallery.id, friendsOnly: true })]);
    for (const client of [c.stranger.client, c.pending.client, c.guest]) expect((await profile(client)).galleries).toEqual([]);
    // 공개 전시관 수는 누구에게나 같다 (친구 공개는 세지 않는다)
    expect((await profile(c.friend.client)).publicGalleryCount).toBe(0);
  });

  it('친구 공개: 요청 중 → 수락하면 보이고, 친구를 끊거나 차단하면 곧바로 404, 다시 친구가 되면 다시 보인다', async () => {
    const c = await cast('friends');
    // 요청 중인 사람이 수락받기 전
    expect((await c.pending.client.get(`/api/galleries/${c.gallery.id}`)).status).toBe(404);
    const incoming = ((await (await c.owner.client.get('/api/friends')).json()) as FriendsDto).incoming[0]!;
    expect((await c.owner.client.post(`/api/friends/requests/${incoming.id}/accept`)).status).toBe(200);
    expect(await reads(c.pending.client, c.gallery, c.art)).toEqual(OK);

    // 친구가 끊으면 (어느 쪽이든)
    expect((await c.friend.client.delete(`/api/friends/${await friendshipId(c.friend.client)}`)).status).toBe(204);
    expect(await reads(c.friend.client, c.gallery, c.art)).toEqual(GONE);
    // 주인이 차단하면
    expect((await c.owner.client.post('/api/blocks', { handle: c.pending.handle })).status).toBe(201);
    expect(await reads(c.pending.client, c.gallery, c.art)).toEqual(GONE);
    // 다시 친구가 되면
    await befriend(c.friend, c.owner);
    expect(await reads(c.friend.client, c.gallery, c.art)).toEqual(OK);
  });

  it('공개 범위를 바꾸면 그 즉시: 전체 → 친구 → 링크 → 비공개 → 전체, 기존 값은 마이그레이션 없이 그대로', async () => {
    const c = await cast('public');
    const set = async (visibility: Visibility) => expect((await c.owner.client.patch(`/api/galleries/${c.gallery.id}`, { visibility })).status).toBe(200);
    await set('friends');
    expect(await reads(c.stranger.client, c.gallery, c.art)).toEqual(GONE);
    expect(await reads(c.friend.client, c.gallery, c.art)).toEqual(OK);
    await set('unlisted');
    expect(await reads(c.stranger.client, c.gallery, c.art)).toEqual(OK);
    await set('private');
    expect(await reads(c.friend.client, c.gallery, c.art)).toEqual(GONE);
    await set('public');
    expect(await reads(c.guest, c.gallery, c.art)).toEqual(OK);
    const g = (await (await c.owner.client.get(`/api/galleries/${c.gallery.id}`)).json()) as GalleryDto;
    expect(g.visibility).toBe('public');
    // 모르는 값은 400
    expect((await c.owner.client.patch(`/api/galleries/${c.gallery.id}`, { visibility: 'followers' })).status).toBe(400);
  });
});

describe('공개 범위 × 실시간 입장·초대·따라가기', () => {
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
  async function connect(client?: Client) {
    const headers: Record<string, string> = { origin: WEB_ORIGIN };
    if (client) headers.cookie = [...client.cookies].map(([k, v]) => `${k}=${v}`).join('; ');
    const ws = new WebSocket(wsBase, { headers });
    open.push(ws);
    const messages: ServerMessage[] = [];
    ws.on('message', (data) => messages.push(JSON.parse(data.toString()) as ServerMessage));
    await new Promise<void>((resolve, reject) => {
      ws.on('open', () => resolve());
      ws.on('error', reject);
    });
    const resume = `resume-vis-${String(++resumes).padStart(8, '0')}`;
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
    /** 입장 → welcome 또는 denied */
    const enter = async (room: RoomTarget, over: Record<string, unknown> = {}) => {
      const s = ++seq;
      ws.send(JSON.stringify({ t: 'enter', seq: s, room, avatar: DEFAULT_AVATAR, x: 0, z: 8, yaw: Math.PI, resume, ...over }));
      const until = Date.now() + 2000;
      for (;;) {
        const i = messages.findIndex((m) => (m.t === 'welcome' || m.t === 'denied') && m.seq === s);
        if (i >= 0) return messages.splice(i, 1)[0] as Of<'welcome'> | Of<'denied'>;
        if (Date.now() > until) throw new Error('입장의 답이 오지 않았습니다');
        await new Promise((r) => setTimeout(r, 20));
      }
    };
    return { ws, enter, waitFor };
  }
  const room = (id: string): RoomTarget => ({ kind: 'gallery', galleryId: id });

  it('친구 공개 전시관 Room: 주인·친구는 들어가고, 요청 중·친구 아님·비회원은 gone (다른 공개 범위는 기존대로)', async () => {
    for (const visibility of ['public', 'friends', 'unlisted', 'private'] as const) {
      await resetDb();
      const c = await cast(visibility);
      const results: Record<string, string> = {};
      for (const who of ['owner', 'friend', 'pending', 'stranger', 'guest'] as const) {
        const conn = await connect(who === 'guest' ? undefined : c[who].client);
        const r = await conn.enter(room(c.gallery.id));
        results[who] = r.t === 'welcome' ? 'in' : `denied:${r.reason}`;
        conn.ws.terminate();
      }
      const expected =
        visibility === 'friends'
          ? { owner: 'in', friend: 'in', pending: 'denied:gone', stranger: 'denied:gone', guest: 'denied:gone' }
          : visibility === 'private'
            ? { owner: 'in', friend: 'denied:gone', pending: 'denied:gone', stranger: 'denied:gone', guest: 'denied:gone' }
            : { owner: 'in', friend: 'in', pending: 'in', stranger: 'in', guest: 'in' };
      expect(results, visibility).toEqual(expected);
    }
  });

  it('들어와 있던 친구는 친구를 끊거나 차단하면 곧바로 나간다 (denied gone, room 이 붙음). 다른 친구는 그대로', async () => {
    const c = await cast('friends');
    const other = await member('다른친구', 'other_fri');
    await befriend(c.owner, other);
    const f = await connect(c.friend.client);
    const o = await connect(other.client);
    expect((await f.enter(room(c.gallery.id))).t).toBe('welcome');
    expect((await o.enter(room(c.gallery.id))).t).toBe('welcome');

    expect((await c.owner.client.delete(`/api/friends/${await friendshipId(c.friend.client)}`)).status).toBe(204);
    expect(await f.waitFor('denied', (m) => m.reason === 'gone')).toMatchObject({ reason: 'gone', room: `gallery:${c.gallery.id}` });
    // 다른 친구는 남는다 (나가라는 메시지가 오지 않는다)
    await new Promise((r) => setTimeout(r, 150));
    await expect(o.waitFor('denied', () => true, 100)).rejects.toThrow();

    // 차단으로 끝나도 같다
    expect((await other.client.post('/api/blocks', { handle: c.owner.handle })).status).toBe(201);
    expect(await o.waitFor('denied', (m) => m.reason === 'gone')).toMatchObject({ reason: 'gone' });
  });

  it('공개 범위를 바꾸면 들어와 있던 사람을 다시 본다: 전체 → 친구 공개면 친구 아닌 사람만 나가고, 친구 → 비공개면 친구도 나간다', async () => {
    const c = await cast('public');
    const s = await connect(c.stranger.client);
    const f = await connect(c.friend.client);
    const g = await connect();
    for (const conn of [s, f, g]) expect((await conn.enter(room(c.gallery.id))).t).toBe('welcome');
    expect((await c.owner.client.patch(`/api/galleries/${c.gallery.id}`, { visibility: 'friends' })).status).toBe(200);
    expect(await s.waitFor('denied', (m) => m.reason === 'gone')).toBeTruthy();
    expect(await g.waitFor('denied', (m) => m.reason === 'gone')).toBeTruthy();
    await new Promise((r) => setTimeout(r, 150));
    await expect(f.waitFor('denied', () => true, 100)).rejects.toThrow();
    expect((await c.owner.client.patch(`/api/galleries/${c.gallery.id}`, { visibility: 'private' })).status).toBe(200);
    expect(await f.waitFor('denied', (m) => m.reason === 'gone')).toBeTruthy();
  });

  it('초대·따라가기도 같은 규칙: 친구 공개 전시관에는 주인의 친구만 부르거나 따라갈 수 있다', async () => {
    const c = await cast('friends');
    // B 는 친구(c.friend)의 친구지만 주인의 친구는 아니다
    const b = await member('비비', 'b_friend');
    await befriend(c.friend, b);
    const friendConn = await connect(c.friend.client);
    const bConn = await connect(b.client);
    expect((await friendConn.enter(room(c.gallery.id))).t).toBe('welcome');
    expect((await bConn.enter({ kind: 'plaza' })).t).toBe('welcome');

    // B 의 목록: 친구(c.friend)는 "전시관"으로만 보이고 제목·Room 없음, 따라가기 409
    const list = (await (await b.client.get('/api/friends')).json()) as FriendsDto;
    const place = list.friends.find((x) => x.user.handle === c.friend.handle)!.place!;
    expect(place).toMatchObject({ kind: 'gallery', label: '전시관', followable: false, blocked: 'private', room: null });
    expect(JSON.stringify(list)).not.toContain(c.gallery.id);
    const follow = await b.client.post(`/api/friends/${list.friends[0]!.id}/follow`);
    expect(follow.status).toBe(409);
    expect(await errorCode(follow)).toBe('PLACE_PRIVATE');
    // c.friend 가 B 를 그 전시관으로 부를 수도 없다 (B 가 볼 수 없는 곳)
    const fid = ((await (await c.friend.client.get('/api/friends')).json()) as FriendsDto).friends.find((x) => x.user.handle === b.handle)!.id;
    expect((await c.friend.client.post(`/api/friends/${fid}/invite`)).status).toBe(403);

    // 주인의 친구(c.friend)는 주인을 따라갈 수 있고, 주인은 친구를 부를 수 있다
    const ownerConn = await connect(c.owner.client);
    expect((await ownerConn.enter({ kind: 'plaza' })).t).toBe('welcome');
    const ownerToFriend = ((await (await c.owner.client.get('/api/friends')).json()) as FriendsDto).friends.find((x) => x.user.handle === c.friend.handle)!;
    expect(ownerToFriend.place).toMatchObject({ kind: 'gallery', label: '공개 범위 friends 전시관', followable: true });
    const ticket = await c.owner.client.post(`/api/friends/${ownerToFriend.id}/follow`);
    expect(ticket.status).toBe(200);
  });
});
