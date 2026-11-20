// 공개 사용자 ID(@handle)와 공개 프로필 (D-103): 정하기·바꾸기·지우기, 중복·형식·예약어, 검색, 프로필의 전시관 목록, 개인정보 비노출.
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import type { PublicProfileDto, PublicUserDto, UserDto } from '@gallery-town/shared';
import { db } from '../src/db/client';
import { users } from '../src/db/schema';
import { Client, createGallery, errorCode, makeImage, makeTestApp, resetDb, signUp } from './helpers';

const { app } = makeTestApp();
beforeEach(resetDb);

const anon = () => new Client(app);
const setHandle = (client: Client, handle: unknown) => client.patch('/api/me', { handle });
const search = async (client: Client, q: string) => ((await (await client.get(`/api/users?q=${encodeURIComponent(q)}`)).json()) as { users: PublicUserDto[] }).users;
const profile = (client: Client, handle: string) => client.get(`/api/users/${encodeURIComponent(handle)}`);

describe('공개 ID 정하기', () => {
  it('기존 회원은 공개 ID 가 비어 있고(null), 프로필에서 정하면 소문자로 저장된다', async () => {
    const { client, user } = await signUp(app);
    expect(user.handle).toBeNull();
    const res = await setHandle(client, '  @Mina_Photo ');
    expect(res.status).toBe(200);
    expect(((await res.json()) as UserDto).handle).toBe('mina_photo');
    expect(((await (await client.get('/api/auth/session')).json()) as { user: UserDto }).user.handle).toBe('mina_photo');
    // 다른 값(별명·외형)은 그대로
    const [row] = await db.select().from(users).where(eq(users.id, user.id));
    expect(row!.nickname).toBe(user.nickname);
  });

  it('형식·길이·예약어가 맞지 않으면 400, 이미 쓰는 ID 는 대소문자와 관계없이 409', async () => {
    const { client } = await signUp(app);
    for (const bad of ['ab', 'a'.repeat(21), '1mina', 'mi-na', 'mi na', '민아', 'admin', 'GalleryTown', '']) {
      expect((await setHandle(client, bad)).status, bad).toBe(400);
    }
    expect((await setHandle(client, 'mina')).status).toBe(200);
    const other = (await signUp(app)).client;
    const taken = await setHandle(other, 'MINA');
    expect(taken.status).toBe(409);
    expect(await errorCode(taken)).toBe('HANDLE_TAKEN');
    // 같은 사람이 같은 ID 로 다시 저장해도 된다
    expect((await setHandle(client, 'mina')).status).toBe(200);
  });

  it('바꾸면 이전 ID 는 비고, null 로 지우면 검색에서 빠진다. 로그인 전에는 401', async () => {
    const { client } = await signUp(app);
    await setHandle(client, 'first_id');
    await setHandle(client, 'second_id');
    expect((await profile(anon(), 'first_id')).status).toBe(404);
    expect((await profile(anon(), 'second_id')).status).toBe(200);
    // 이전 ID 는 다른 사람이 쓸 수 있다
    expect((await setHandle((await signUp(app)).client, 'first_id')).status).toBe(200);
    expect(((await (await setHandle(client, null)).json()) as UserDto).handle).toBeNull();
    expect(await search(anon(), 'second')).toEqual([]);
    expect((await setHandle(anon(), 'nobody')).status).toBe(401);
  });
});

describe('사용자 검색과 공개 프로필', () => {
  it('@아이디 앞부분으로 찾는다 (정확히 같은 것이 먼저). 공개 ID 가 없는 회원·운영팀은 나오지 않는다', async () => {
    const a = await signUp(app);
    await setHandle(a.client, 'mina');
    const b = await signUp(app);
    await setHandle(b.client, 'mina_travel');
    await signUp(app, { nickname: '민아' }); // 공개 ID 없음
    await db.update(users).set({ role: 'operator', handle: 'mina_ops' }).where(eq(users.id, (await signUp(app)).user.id));
    const found = await search(anon(), '@MINA');
    expect(found.map((u) => u.handle)).toEqual(['mina', 'mina_travel']);
    expect(await search(anon(), 'zzz')).toEqual([]);
    expect(await search(anon(), '%')).toEqual([]);
    // '_' 는 글자 그대로 (아무 글자 하나가 아니다)
    expect((await search(anon(), 'mina_')).map((u) => u.handle)).toEqual(['mina_travel']);
  });

  it('검색 결과와 프로필에는 이메일·내부 ID·인증 상태가 없다', async () => {
    const { client, user, email } = await signUp(app, { nickname: '사진가' });
    await setHandle(client, 'photographer');
    const found = await search(anon(), 'photo');
    expect(found).toEqual([{ handle: 'photographer', nickname: '사진가', publicGalleryCount: 0 }]);
    const text = JSON.stringify(found) + (await (await profile(anon(), 'photographer')).text());
    expect(text).not.toContain(email);
    expect(text).not.toContain(user.id);
    expect(text).not.toContain('emailVerified');
  });

  it('프로필에는 전체 공개 전시관만 나오고, 링크 공개·비공개로 바꾸면 빠진다. 고르면 그 전시관에 들어갈 수 있다', async () => {
    const { client } = await signUp(app, { nickname: '전시주인' });
    await setHandle(client, 'owner')
    const gallery = await createGallery(client, { title: '공개 전시' });
    await client.upload(gallery.id, await makeImage('png'), { title: '작품' });
    const anonProfile = async () => (await (await profile(anon(), 'owner')).json()) as PublicProfileDto;
    let p = await anonProfile();
    expect(p).toMatchObject({ handle: 'owner', nickname: '전시주인', publicGalleryCount: 1 });
    expect(p.galleries.map((g) => [g.id, g.title, g.artworkCount])).toEqual([[gallery.id, '공개 전시', 1]]);
    // 목록에서 고른 전시관에 비로그인 방문자도 들어간다
    expect((await anon().get(`/api/galleries/${gallery.id}`)).status).toBe(200);

    for (const visibility of ['unlisted', 'private'] as const) {
      await client.patch(`/api/galleries/${gallery.id}`, { visibility });
      p = await anonProfile();
      expect(p.galleries, visibility).toEqual([]);
      expect(p.publicGalleryCount).toBe(0);
      expect((await search(anon(), 'owner'))[0]!.publicGalleryCount).toBe(0);
    }
    // 주인이 봐도 프로필(남에게 보이는 모습)에는 공개 전시관만
    expect(((await (await profile(client, 'owner')).json()) as PublicProfileDto).galleries).toEqual([]);
  });

  it('없는 ID·운영팀 계정·형식이 틀린 주소는 404', async () => {
    expect((await profile(anon(), 'nobody_here')).status).toBe(404);
    expect((await profile(anon(), '../me')).status).toBe(404);
    await db.update(users).set({ role: 'operator', handle: 'ops_team' }).where(eq(users.id, (await signUp(app)).user.id));
    expect((await profile(anon(), 'ops_team')).status).toBe(404);
  });
});
