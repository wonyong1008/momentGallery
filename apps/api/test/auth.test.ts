import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { AVATAR_PALETTE, DEFAULT_AVATAR, type UserDto } from '@gallery-town/shared';
import { db } from '../src/db/client';
import { authIdentities, passwordResetTokens, sessions, users } from '../src/db/schema';
import { sha256Hex } from '../src/lib/crypto';
import { rateLimit } from '../src/lib/rateLimit';
import { SESSION_TTL_MS } from '../src/session';
import { Client, GALLERY_INPUT, PASSWORD, WEB_ORIGIN, errorCode, makeTestApp, resetDb, signUp } from './helpers';

const { app, mails } = makeTestApp();

beforeEach(async () => {
  await resetDb();
  mails.length = 0;
});

const sessionUser = async (client: Client) => ((await (await client.get('/api/auth/session')).json()) as { user: UserDto | null }).user;

describe('회원가입', () => {
  it('가입하면 세션이 시작되고 기본 캐릭터가 들어간다', async () => {
    const client = new Client(app);
    const res = await client.post('/api/auth/signup', { email: '  New.User@Example.com ', password: PASSWORD, nickname: '새회원' });
    expect(res.status).toBe(201);
    const { user } = (await res.json()) as { user: UserDto };
    expect(user).toMatchObject({ email: 'new.user@example.com', nickname: '새회원', avatar: DEFAULT_AVATAR });
    expect(Object.keys(user).sort()).toEqual(['avatar', 'createdAt', 'email', 'id', 'nickname']);
    expect(client.cookies.has('gt_session')).toBe(true);
    expect((await sessionUser(client))?.id).toBe(user.id);

    // 비밀번호는 Argon2id 해시로, 세션은 토큰의 해시로만 저장된다
    const [identity] = await db.select().from(authIdentities).where(eq(authIdentities.userId, user.id));
    expect(identity).toMatchObject({ provider: 'email', providerUserId: 'new.user@example.com' });
    expect(identity!.passwordHash).toMatch(/^\$argon2id\$/);
    const [session] = await db.select().from(sessions).where(eq(sessions.userId, user.id));
    const token = client.cookies.get('gt_session')!;
    expect(session!.id).toBe(sha256Hex(token));
    expect(session!.id).not.toBe(token);
  });

  it('고른 캐릭터 색을 저장한다', async () => {
    const avatar = {
      bodyType: 'female',
      hairStyle: 'long',
      hairColor: AVATAR_PALETTE.hairColor[4],
      topColor: AVATAR_PALETTE.topColor[5],
      pantsColor: AVATAR_PALETTE.pantsColor[2],
      shoesColor: AVATAR_PALETTE.shoesColor[3],
    } as const;
    const { user } = await signUp(app, { avatar });
    expect(user.avatar).toEqual(avatar);
  });

  it('체형·헤어스타일이 없는 이전 형식은 기본형으로 채워 저장한다', async () => {
    const colors = { hairColor: AVATAR_PALETTE.hairColor[2], topColor: AVATAR_PALETTE.topColor[1], pantsColor: AVATAR_PALETTE.pantsColor[1], shoesColor: AVATAR_PALETTE.shoesColor[2] };
    const { user } = await signUp(app, { avatar: colors });
    expect(user.avatar).toEqual({ bodyType: DEFAULT_AVATAR.bodyType, hairStyle: DEFAULT_AVATAR.hairStyle, ...colors });
  });

  it('이미 가입된 이메일은 409 EMAIL_TAKEN (대소문자·공백이 달라도)', async () => {
    const { email } = await signUp(app);
    const res = await new Client(app).post('/api/auth/signup', { email: ` ${email.toUpperCase()} `, password: PASSWORD, nickname: '다른사람' });
    expect(res.status).toBe(409);
    expect(await errorCode(res)).toBe('EMAIL_TAKEN');
    expect(await db.$count(users)).toBe(1);
  });

  it.each([
    ['짧은 비밀번호', { password: 'short1' }],
    ['너무 긴 비밀번호', { password: 'x'.repeat(129) }],
    ['잘못된 이메일', { email: 'not-an-email' }],
    ['짧은 닉네임', { nickname: 'a' }],
    ['긴 닉네임', { nickname: '가'.repeat(21) }],
    ['팔레트 밖의 캐릭터 색', { avatar: { ...DEFAULT_AVATAR, hairColor: '#123456' } }],
    ['부위가 빠진 캐릭터', { avatar: { hairColor: DEFAULT_AVATAR.hairColor } }],
    ['목록에 없는 체형', { avatar: { ...DEFAULT_AVATAR, bodyType: 'robot' } }],
    ['목록에 없는 헤어스타일', { avatar: { ...DEFAULT_AVATAR, hairStyle: 'mohawk' } }],
  ])('%s → 400', async (_name, override) => {
    const res = await new Client(app).post('/api/auth/signup', { email: 'a@example.com', password: PASSWORD, nickname: '회원', ...override });
    expect(res.status).toBe(400);
    expect(await errorCode(res)).toBe('BAD_REQUEST');
    expect(await db.$count(users)).toBe(0);
  });

  it('JSON 이 아닌 본문 → 400', async () => {
    const res = await app.request('/api/auth/signup', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{oops' });
    expect(res.status).toBe(400);
    expect(await errorCode(res)).toBe('BAD_REQUEST');
  });
});

describe('로그인·세션', () => {
  it('로그인하면 HttpOnly·SameSite=Lax 쿠키를 준다', async () => {
    const { email, user } = await signUp(app);
    const client = new Client(app);
    const res = await client.post('/api/auth/login', { email, password: PASSWORD });
    expect(res.status).toBe(200);
    expect(((await res.json()) as { user: UserDto }).user.id).toBe(user.id);
    const cookie = client.lastSetCookies.find((c) => c.startsWith('gt_session='))!;
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Lax/i);
    expect(cookie).toMatch(/Path=\//i);
    expect(cookie).toMatch(/Max-Age=2592000/i);
    expect(cookie).not.toMatch(/Secure/i); // NODE_ENV=production 에서만 붙는다
  });

  it('같은 브라우저에서 다시 로그인하면 이전 세션은 지워진다', async () => {
    const { client, email } = await signUp(app);
    const oldToken = client.cookies.get('gt_session')!;
    expect((await client.post('/api/auth/login', { email, password: PASSWORD })).status).toBe(200);
    expect(client.cookies.get('gt_session')).not.toBe(oldToken);
    expect(await db.$count(sessions)).toBe(1);
    expect((await app.request('/api/me', { headers: { cookie: `gt_session=${oldToken}` } })).status).toBe(401);
    expect((await client.get('/api/me')).status).toBe(200);
  });

  it('틀린 비밀번호와 없는 이메일은 똑같은 401 을 준다', async () => {
    const { email } = await signUp(app);
    const wrong = await new Client(app).post('/api/auth/login', { email, password: 'wrong-password-123' });
    const unknown = await new Client(app).post('/api/auth/login', { email: 'nobody@example.com', password: 'wrong-password-123' });
    expect(wrong.status).toBe(401);
    expect(unknown.status).toBe(401);
    const wrongBody = await wrong.json();
    expect(wrongBody).toEqual(await unknown.json());
    expect(wrongBody).toMatchObject({ error: { code: 'INVALID_CREDENTIALS' } });
    expect(wrong.headers.getSetCookie()).toEqual([]);
  });

  it('쿠키로 세션이 이어지고, 로그아웃하면 그 토큰은 더 쓸 수 없다', async () => {
    const { client, user } = await signUp(app);
    expect((await sessionUser(client))?.id).toBe(user.id);
    const me = await client.get('/api/me');
    expect(me.status).toBe(200);
    expect(((await me.json()) as UserDto).id).toBe(user.id);

    const token = client.cookies.get('gt_session')!;
    const logout = await client.post('/api/auth/logout');
    expect(logout.status).toBe(204);
    expect(client.cookies.has('gt_session')).toBe(false);
    expect(await db.$count(sessions)).toBe(0);

    // 지워진 쿠키를 다시 보내도 로그인 상태가 아니다
    const replay = await app.request('/api/me', { headers: { cookie: `gt_session=${token}` } });
    expect(replay.status).toBe(401);
    expect(await sessionUser(client)).toBeNull();
  });

  it('로그인하지 않았으면 session 은 null, /api/me 는 401', async () => {
    const client = new Client(app);
    expect(await sessionUser(client)).toBeNull();
    const res = await client.get('/api/me');
    expect(res.status).toBe(401);
    expect(await errorCode(res)).toBe('UNAUTHORIZED');
  });

  it('만료된 세션은 인정하지 않는다', async () => {
    const { client } = await signUp(app);
    await db.update(sessions).set({ expiresAt: new Date(Date.now() - 1000) });
    expect(await sessionUser(client)).toBeNull();
  });

  it('남은 수명이 절반 아래면 세션을 연장하고 쿠키를 다시 준다', async () => {
    const { client } = await signUp(app);
    await client.get('/api/auth/session');
    expect(client.lastSetCookies).toEqual([]); // 방금 만든 세션은 그대로

    await db.update(sessions).set({ expiresAt: new Date(Date.now() + SESSION_TTL_MS / 4) });
    await client.get('/api/auth/session');
    expect(client.lastSetCookies.some((c) => c.startsWith('gt_session=') && /Max-Age=2592000/.test(c))).toBe(true);
    const [session] = await db.select().from(sessions);
    expect(session!.expiresAt.getTime()).toBeGreaterThan(Date.now() + SESSION_TTL_MS * 0.9);
  });
});

describe('쓰기 요청 보호', () => {
  it('로그인하지 않은 쓰기 요청은 401', async () => {
    const anon = new Client(app);
    const responses = await Promise.all([
      anon.post('/api/galleries', GALLERY_INPUT),
      anon.patch('/api/galleries/world-landscapes', { title: 'x' }),
      anon.delete('/api/galleries/world-landscapes'),
      anon.put('/api/galleries/world-landscapes/layout', { slots: {} }),
      anon.upload('world-landscapes', new Uint8Array([1, 2, 3])),
      anon.patch('/api/artworks/world-landscapes-a1', { title: 'x' }),
      anon.delete('/api/artworks/world-landscapes-a1'),
      anon.patch('/api/me', { nickname: '누군가' }),
      anon.post('/api/me/password', { currentPassword: 'a', newPassword: 'bbbbbbbbbb' }),
    ]);
    for (const res of responses) {
      expect(res.status).toBe(401);
      expect(await errorCode(res)).toBe('UNAUTHORIZED');
    }
  });

  it('CSRF: 다른 Origin 에서 온 쓰기 요청은 거부하고, 허용된 Origin 과 Origin 없는 요청은 받는다', async () => {
    const { client, email } = await signUp(app);

    const foreign = await client.patch('/api/me', { nickname: '해커가바꿈' }, { headers: { origin: 'https://evil.example' } });
    expect(foreign.status).toBe(403);
    expect(await errorCode(foreign)).toBe('FORBIDDEN');
    const nullOrigin = await client.patch('/api/me', { nickname: '해커가바꿈' }, { headers: { origin: 'null' } });
    expect(nullOrigin.status).toBe(403);
    const foreignLogin = await new Client(app).post('/api/auth/login', { email, password: PASSWORD }, { headers: { origin: 'https://evil.example' } });
    expect(foreignLogin.status).toBe(403);
    const [row] = await db.select().from(users);
    expect(row!.nickname).not.toBe('해커가바꿈');

    const allowed = await client.patch('/api/me', { nickname: '내가바꿈' }, { headers: { origin: WEB_ORIGIN } });
    expect(allowed.status).toBe(200);
    const noOrigin = await client.patch('/api/me', { nickname: '또바꿈' });
    expect(noOrigin.status).toBe(200);
    // 읽기 요청은 Origin 을 보지 않는다
    const read = await client.get('/api/me', { headers: { origin: 'https://evil.example' } });
    expect(read.status).toBe(200);
    expect(read.headers.get('access-control-allow-origin')).toBeNull();
  });

  it('요청 제한: 같은 주소·이메일로 1분에 5번을 넘기면 429', async () => {
    const { email } = await signUp(app);
    rateLimit.reset();
    rateLimit.setEnabled(true);
    const client = new Client(app);
    for (let i = 0; i < 5; i++) {
      expect((await client.post('/api/auth/login', { email, password: 'wrong-password-123' })).status).toBe(401);
    }
    const limited = await client.post('/api/auth/login', { email, password: PASSWORD });
    expect(limited.status).toBe(429);
    expect(await errorCode(limited)).toBe('RATE_LIMITED');

    // 주소 기준 한도(10회)는 이메일을 바꿔도 걸린다
    for (let i = 0; i < 4; i++) await client.post('/api/auth/login', { email: `other${i}@example.com`, password: 'wrong-password-123' });
    const byIp = await client.post('/api/auth/login', { email: 'fresh@example.com', password: 'wrong-password-123' });
    expect(byIp.status).toBe(429);

    // 가입·재설정 요청에도 걸려 있다
    for (let i = 0; i < 10; i++) await client.post('/api/auth/password-reset/request', { email: `r${i}@example.com` });
    expect((await client.post('/api/auth/password-reset/request', { email: 'r-last@example.com' })).status).toBe(429);
    for (let i = 0; i < 10; i++) await client.post('/api/auth/signup', { email: 'bad' });
    expect((await client.post('/api/auth/signup', { email: 'bad' })).status).toBe(429);

    rateLimit.reset();
    expect((await client.post('/api/auth/login', { email, password: PASSWORD })).status).toBe(200);
  });
});

describe('프로필', () => {
  it('닉네임과 캐릭터를 바꾼다', async () => {
    const { client } = await signUp(app);
    const avatar = { ...DEFAULT_AVATAR, topColor: AVATAR_PALETTE.topColor[7] };
    const res = await client.patch('/api/me', { nickname: '  새이름  ', avatar });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ nickname: '새이름', avatar });
    expect(await sessionUser(client)).toMatchObject({ nickname: '새이름', avatar });
  });

  it('팔레트 밖의 색이나 잘못된 닉네임은 400 이고 아무것도 바뀌지 않는다', async () => {
    const { client, user } = await signUp(app);
    const badAvatar = await client.patch('/api/me', { nickname: '바뀌면안됨', avatar: { ...DEFAULT_AVATAR, shoesColor: 'red' } });
    expect(badAvatar.status).toBe(400);
    const badNickname = await client.patch('/api/me', { nickname: ' ' });
    expect(badNickname.status).toBe(400);
    expect(await sessionUser(client)).toMatchObject({ nickname: user.nickname, avatar: user.avatar });
  });
});

describe('비밀번호 변경', () => {
  it('현재 비밀번호가 맞아야 하고, 바꾸면 다른 세션이 모두 끊긴다', async () => {
    const { client: current, email } = await signUp(app);
    const other = new Client(app);
    expect((await other.post('/api/auth/login', { email, password: PASSWORD })).status).toBe(200);

    const wrong = await current.post('/api/me/password', { currentPassword: 'not-my-password', newPassword: 'brand-new-password' });
    expect(wrong.status).toBe(400);
    const weak = await current.post('/api/me/password', { currentPassword: PASSWORD, newPassword: 'short' });
    expect(weak.status).toBe(400);
    expect(await sessionUser(other)).not.toBeNull();

    const ok = await current.post('/api/me/password', { currentPassword: PASSWORD, newPassword: 'brand-new-password' });
    expect(ok.status).toBe(204);
    expect(await sessionUser(current)).not.toBeNull(); // 지금 세션은 유지
    expect(await sessionUser(other)).toBeNull(); // 다른 기기는 로그아웃

    expect((await new Client(app).post('/api/auth/login', { email, password: PASSWORD })).status).toBe(401);
    expect((await new Client(app).post('/api/auth/login', { email, password: 'brand-new-password' })).status).toBe(200);
  });
});

describe('비밀번호 재설정', () => {
  const tokenFromMail = () => new URL(mails.at(-1)!.text.match(/https?:\/\/\S+/)![0]).searchParams.get('token')!;

  it('가입되지 않은 이메일도 204 이고 메일은 보내지 않는다', async () => {
    const res = await new Client(app).post('/api/auth/password-reset/request', { email: 'nobody@example.com' });
    expect(res.status).toBe(204);
    expect(mails).toHaveLength(0);
    expect(await db.$count(passwordResetTokens)).toBe(0);
  });

  it('메일의 링크로 새 비밀번호를 설정하면 모든 세션이 끊기고, 토큰은 한 번만 쓸 수 있다', async () => {
    const { client, email } = await signUp(app);
    const res = await new Client(app).post('/api/auth/password-reset/request', { email: email.toUpperCase() });
    expect(res.status).toBe(204);
    expect(mails).toHaveLength(1);
    expect(mails[0]!.to).toBe(email);
    expect(mails[0]!.text).toContain(`${WEB_ORIGIN}/reset-password?token=`);
    const token = tokenFromMail();

    // DB 에는 토큰의 해시만 있다
    const [stored] = await db.select().from(passwordResetTokens);
    expect(stored!.tokenHash).toBe(sha256Hex(token));
    expect(stored!.expiresAt.getTime() - Date.now()).toBeLessThanOrEqual(30 * 60 * 1000);
    expect(stored!.expiresAt.getTime() - Date.now()).toBeGreaterThan(29 * 60 * 1000);

    const weak = await new Client(app).post('/api/auth/password-reset/confirm', { token, newPassword: 'short' });
    expect(weak.status).toBe(400);

    const confirm = await new Client(app).post('/api/auth/password-reset/confirm', { token, newPassword: 'reset-password-999' });
    expect(confirm.status).toBe(204);
    expect(await sessionUser(client)).toBeNull(); // 기존 세션은 모두 무효
    expect(await db.$count(sessions)).toBe(0);
    expect((await new Client(app).post('/api/auth/login', { email, password: PASSWORD })).status).toBe(401);
    expect((await new Client(app).post('/api/auth/login', { email, password: 'reset-password-999' })).status).toBe(200);

    const again = await new Client(app).post('/api/auth/password-reset/confirm', { token, newPassword: 'another-password-1' });
    expect(again.status).toBe(400);
    expect(await errorCode(again)).toBe('INVALID_TOKEN');
    expect((await new Client(app).post('/api/auth/login', { email, password: 'reset-password-999' })).status).toBe(200);
  });

  it('만료된 토큰과 엉뚱한 토큰은 거부한다', async () => {
    const { client, email } = await signUp(app);
    await new Client(app).post('/api/auth/password-reset/request', { email });
    const token = tokenFromMail();
    await db.update(passwordResetTokens).set({ expiresAt: new Date(Date.now() - 1000) });

    const expired = await new Client(app).post('/api/auth/password-reset/confirm', { token, newPassword: 'reset-password-999' });
    expect(expired.status).toBe(400);
    expect(await errorCode(expired)).toBe('INVALID_TOKEN');
    const bogus = await new Client(app).post('/api/auth/password-reset/confirm', { token: 'not-a-real-token', newPassword: 'reset-password-999' });
    expect(bogus.status).toBe(400);

    expect(await sessionUser(client)).not.toBeNull();
    expect((await new Client(app).post('/api/auth/login', { email, password: PASSWORD })).status).toBe(200);
  });

  it('다시 요청하면 이전 링크는 쓸 수 없다', async () => {
    const { email } = await signUp(app);
    await new Client(app).post('/api/auth/password-reset/request', { email });
    const first = tokenFromMail();
    await new Client(app).post('/api/auth/password-reset/request', { email });
    const second = tokenFromMail();
    expect(second).not.toBe(first);
    expect((await new Client(app).post('/api/auth/password-reset/confirm', { token: first, newPassword: 'reset-password-999' })).status).toBe(400);
    expect((await new Client(app).post('/api/auth/password-reset/confirm', { token: second, newPassword: 'reset-password-999' })).status).toBe(204);
  });
});
