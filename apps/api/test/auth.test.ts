import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { AVATAR_PALETTE, DEFAULT_AVATAR, type UserDto } from '@gallery-town/shared';
import { createApp } from '../src/app';
import { db } from '../src/db/client';
import { authIdentities, emailVerificationTokens, passwordResetTokens, sessions, users } from '../src/db/schema';
import { sha256Hex } from '../src/lib/crypto';
import type { Mail, Mailer } from '../src/lib/mailer';
import { rateLimit } from '../src/lib/rateLimit';
import { createLocalStorage } from '../src/lib/storage';
import { SESSION_TTL_MS } from '../src/session';
import { Client, GALLERY_INPUT, PASSWORD, WEB_ORIGIN, createGallery, errorCode, makeImage, makeTestApp, resetDb, signUp } from './helpers';

const { app, mails } = makeTestApp();

beforeEach(async () => {
  await resetDb();
  mails.length = 0;
});

/** 메일 서버가 죽은 상황: send 가 실패하는 Mailer 로 만든 앱 */
function makeFailingMailApp() {
  let failing = true;
  const sent: Mail[] = [];
  const mailer: Mailer = {
    async send(mail) {
      if (failing) throw new Error('connect ECONNREFUSED 127.0.0.1:1025');
      sent.push(mail);
    },
  };
  return { app: createApp({ storage: createLocalStorage(mkdtempSync(path.join(tmpdir(), 'gallery-town-test-'))), mailer, videos: async (videoId) => ({ videoId, status: 'ok' }) }), sent, setFailing: (v: boolean) => (failing = v) };
}

const sessionUser = async (client: Client) => ((await (await client.get('/api/auth/session')).json()) as { user: UserDto | null }).user;

describe('회원가입', () => {
  it('가입하면 세션이 시작되고 기본 캐릭터가 들어간다', async () => {
    const client = new Client(app);
    const res = await client.post('/api/auth/signup', { email: '  New.User@Example.com ', password: PASSWORD, nickname: '새회원' });
    expect(res.status).toBe(201);
    const { user } = (await res.json()) as { user: UserDto };
    expect(user).toMatchObject({ email: 'new.user@example.com', nickname: '새회원', avatar: DEFAULT_AVATAR });
    expect(Object.keys(user).sort()).toEqual(['avatar', 'createdAt', 'email', 'emailVerified', 'handle', 'id', 'isAdmin', 'nickname', 'ownerKey']);
    // 공개 ID 는 가입 뒤 프로필에서 정한다 (D-103)
    expect(user.handle).toBeNull();
    expect(user.emailVerified).toBe(false);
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
    mails.length = 0; // 가입할 때 온 인증 메일은 여기서 보지 않는다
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

describe('이메일 인증', () => {
  const verifyMails = () => mails.filter((m) => m.subject.includes('이메일 주소를 확인'));
  const tokenOf = (mail: { text: string }) => new URL(mail.text.match(/https?:\/\/\S+/)![0]).searchParams.get('token')!;
  const confirm = (token: unknown, client = new Client(app)) => client.post('/api/auth/email-verification/confirm', { token });

  it('메일 링크는 요청이 온 허용된 출처의 주소로 만든다 — 같은 Wi-Fi 의 휴대폰에서 가입해도 그 기기에서 열린다', async () => {
    const LAN = 'http://192.168.0.10:5173';
    const client = new Client(app);
    const res = await client.post('/api/auth/signup', { email: 'lan@example.test', nickname: '휴대폰', password: PASSWORD }, { headers: { origin: LAN } });
    expect(res.status).toBe(201);
    expect(verifyMails()[0]!.text).toContain(`${LAN}/verify-email?token=`);
    // 다시 보내기·비밀번호 재설정도 같은 규칙
    expect((await client.post('/api/auth/email-verification/resend', {}, { headers: { origin: LAN } })).status).toBe(204);
    expect(verifyMails()[1]!.text).toContain(`${LAN}/verify-email?token=`);
    expect((await new Client(app).post('/api/auth/password-reset/request', { email: 'lan@example.test' }, { headers: { origin: LAN } })).status).toBe(204);
    expect(mails.find((m) => m.subject.includes('비밀번호'))!.text).toContain(`${LAN}/reset-password?token=`);
    // 허용 목록 밖의 출처는 요청부터 거절되고, 출처가 없으면 대표 주소
    expect((await new Client(app).post('/api/auth/password-reset/request', { email: 'lan@example.test' }, { headers: { origin: 'http://evil.example' } })).status).toBe(403);
    expect((await new Client(app).post('/api/auth/signup', { email: 'none@example.test', nickname: '출처없음', password: PASSWORD })).status).toBe(201);
    expect(verifyMails().at(-1)!.text).toContain(`${WEB_ORIGIN}/verify-email?token=`);
  });

  it('가입하면 인증 메일이 가고, DB 에는 24시간짜리 토큰의 해시만 남는다', async () => {
    const { user, email } = await signUp(app, {}, { verified: false });
    expect(user.emailVerified).toBe(false);
    expect(verifyMails()).toHaveLength(1);
    expect(verifyMails()[0]!.to).toBe(email);
    expect(verifyMails()[0]!.text).toContain(`${WEB_ORIGIN}/verify-email?token=`);
    const token = tokenOf(verifyMails()[0]!);
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/); // 256비트 무작위 값

    const [stored] = await db.select().from(emailVerificationTokens);
    expect(stored).toMatchObject({ tokenHash: sha256Hex(token), userId: user.id, email, usedAt: null });
    expect(stored!.tokenHash).not.toBe(token);
    const ttl = stored!.expiresAt.getTime() - Date.now();
    expect(ttl).toBeLessThanOrEqual(24 * 60 * 60 * 1000);
    expect(ttl).toBeGreaterThan(24 * 60 * 60 * 1000 - 60_000);
  });

  it('메일의 링크로 인증하면 emailVerified 가 true 가 되고, 로그인하지 않은 브라우저에서 열어도 된다', async () => {
    const { client } = await signUp(app, {}, { verified: false });
    const res = await confirm(tokenOf(verifyMails()[0]!)); // 세션 없는 다른 브라우저
    expect(res.status).toBe(204);
    expect((await sessionUser(client))!.emailVerified).toBe(true);
    const [row] = await db.select().from(users);
    expect(row!.emailVerifiedAt).toBeInstanceOf(Date);
  });

  it('토큰은 한 번만 쓸 수 있다 (동시에 여러 번 보내도 한 번만 성공)', async () => {
    await signUp(app, {}, { verified: false });
    const token = tokenOf(verifyMails()[0]!);
    const results = await Promise.all([1, 2, 3, 4].map(() => confirm(token)));
    expect(results.map((r) => r.status).sort()).toEqual([204, 400, 400, 400]);
    const again = await confirm(token);
    expect(again.status).toBe(400);
    expect(await errorCode(again)).toBe('INVALID_TOKEN');
  });

  it('만료된 토큰, 엉뚱한 토큰, 형식이 틀린 요청은 거부하고 인증 상태는 그대로다', async () => {
    const { client } = await signUp(app, {}, { verified: false });
    const token = tokenOf(verifyMails()[0]!);
    await db.update(emailVerificationTokens).set({ expiresAt: new Date(Date.now() - 1000) });

    const expired = await confirm(token);
    expect(expired.status).toBe(400);
    expect(await errorCode(expired)).toBe('INVALID_TOKEN');
    const bogus = await confirm('not-a-real-token');
    expect(bogus.status).toBe(400);
    expect(await errorCode(bogus)).toBe('INVALID_TOKEN');
    for (const bad of [undefined, '', 'x'.repeat(201), 123]) expect((await confirm(bad)).status).toBe(400);
    expect((await sessionUser(client))!.emailVerified).toBe(false);
  });

  it('토큰을 발급한 뒤 계정의 이메일이 달라졌다면 그 토큰으로는 인증되지 않는다', async () => {
    const { client, user } = await signUp(app, {}, { verified: false });
    const token = tokenOf(verifyMails()[0]!);
    await db.update(users).set({ email: 'changed@example.com' }).where(eq(users.id, user.id));
    expect((await confirm(token)).status).toBe(400);
    expect((await sessionUser(client))!.emailVerified).toBe(false);
  });

  it('다시 보내면 새 링크가 가고 이전 링크는 쓸 수 없다', async () => {
    const { client, user } = await signUp(app, {}, { verified: false });
    const first = tokenOf(verifyMails()[0]!);
    const resend = await client.post('/api/auth/email-verification/resend');
    expect(resend.status).toBe(204);
    expect(verifyMails()).toHaveLength(2);
    const second = tokenOf(verifyMails()[1]!);
    expect(second).not.toBe(first);
    expect(await db.$count(emailVerificationTokens, eq(emailVerificationTokens.userId, user.id))).toBe(1);

    expect((await confirm(first)).status).toBe(400);
    expect((await sessionUser(client))!.emailVerified).toBe(false);
    expect((await confirm(second)).status).toBe(204);
    expect((await sessionUser(client))!.emailVerified).toBe(true);
  });

  it('다시 보내기는 로그인이 필요하고, 이미 인증했으면 409 이며 메일을 보내지 않는다', async () => {
    expect((await new Client(app).post('/api/auth/email-verification/resend')).status).toBe(401);

    const { client } = await signUp(app);
    mails.length = 0;
    const res = await client.post('/api/auth/email-verification/resend');
    expect(res.status).toBe(409);
    expect(await errorCode(res)).toBe('ALREADY_VERIFIED');
    expect(mails).toHaveLength(0);
  });

  it('요청 제한: 다시 보내기는 1분에 한 번, 토큰 확인은 주소당 1분에 10번', async () => {
    const { client } = await signUp(app, {}, { verified: false });
    rateLimit.reset();
    rateLimit.setEnabled(true);
    expect((await client.post('/api/auth/email-verification/resend')).status).toBe(204);
    const tooSoon = await client.post('/api/auth/email-verification/resend');
    expect(tooSoon.status).toBe(429);
    expect(await errorCode(tooSoon)).toBe('RATE_LIMITED');
    expect(verifyMails()).toHaveLength(2); // 가입 때 1통 + 다시 보내기 1통. 거절된 요청은 메일을 보내지 않는다

    for (let i = 0; i < 10; i++) expect((await confirm(`guess-${i}`)).status).toBe(400);
    expect((await confirm(tokenOf(verifyMails()[1]!))).status).toBe(429); // 맞는 토큰이어도 한도를 넘으면 받지 않는다
    rateLimit.setEnabled(false);
  });

  it('인증 전에도 로그인·프로필·캐릭터 저장은 되지만, 전시관과 작품을 만들거나 고칠 수는 없다 (403 EMAIL_NOT_VERIFIED)', async () => {
    const owner = await signUp(app);
    const gallery = await createGallery(owner.client);
    const uploaded = (await (await owner.client.upload(gallery.id, await makeImage('png'))).json()) as { id: string };

    const { client, email } = await signUp(app, {}, { verified: false });
    expect((await new Client(app).post('/api/auth/login', { email, password: PASSWORD })).status).toBe(200);
    expect((await client.patch('/api/me', { nickname: '인증전회원', avatar: { ...DEFAULT_AVATAR, topColor: AVATAR_PALETTE.topColor[2] } })).status).toBe(200);
    expect((await client.get('/api/me/galleries')).status).toBe(200);
    expect((await client.get(`/api/galleries/${gallery.id}`)).status).toBe(200);

    for (const res of [
      await client.post('/api/galleries', GALLERY_INPUT),
      await client.patch(`/api/galleries/${gallery.id}`, { title: 'x' }),
      await client.delete(`/api/galleries/${gallery.id}`),
      await client.put(`/api/galleries/${gallery.id}/layout`, { slots: {} }),
      await client.upload(gallery.id, await makeImage('png')),
      await client.patch(`/api/artworks/${uploaded.id}`, { title: 'x' }),
      await client.delete(`/api/artworks/${uploaded.id}`),
    ]) {
      expect(res.status).toBe(403);
      expect(await errorCode(res)).toBe('EMAIL_NOT_VERIFIED');
    }

    // 인증하고 나면 같은 세션으로 바로 만들 수 있다
    expect((await confirm(tokenOf(verifyMails().at(-1)!))).status).toBe(204);
    expect((await client.post('/api/galleries', GALLERY_INPUT)).status).toBe(201);
  });

  it('비밀번호 재설정 링크를 쓰면 그 주소의 주인임이 확인된 것이므로 이메일도 인증된다', async () => {
    const { email } = await signUp(app, {}, { verified: false });
    await new Client(app).post('/api/auth/password-reset/request', { email });
    const resetToken = tokenOf(mails.filter((m) => m.subject.includes('비밀번호 재설정')).at(-1)!);
    expect((await new Client(app).post('/api/auth/password-reset/confirm', { token: resetToken, newPassword: 'reset-password-999' })).status).toBe(204);

    const client = new Client(app);
    const login = await client.post('/api/auth/login', { email, password: 'reset-password-999' });
    expect(((await login.json()) as { user: UserDto }).user.emailVerified).toBe(true);
    expect((await client.post('/api/galleries', GALLERY_INPUT)).status).toBe(201);
  });

  it('메일 발송이 실패해도 가입은 되고, 다시 보내기로 복구할 수 있다', async () => {
    const failing = makeFailingMailApp();
    const client = new Client(failing.app);
    const res = await client.post('/api/auth/signup', { email: 'mail-down@example.com', password: PASSWORD, nickname: '메일실패' });
    expect(res.status).toBe(201);
    expect(await db.$count(emailVerificationTokens)).toBe(1);

    failing.setFailing(false);
    expect((await client.post('/api/auth/email-verification/resend')).status).toBe(204);
    expect(failing.sent).toHaveLength(1);
    expect((await confirm(tokenOf(failing.sent[0]!))).status).toBe(204);
  });
});
