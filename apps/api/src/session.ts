// 세션 쿠키와 로그인 상태. 쿠키에는 무작위 토큰을, DB 에는 그 SHA-256 만 둔다.
import { and, eq, gt, inArray } from 'drizzle-orm';
import { ownerKeyOf } from './lib/ownerKey';
import type { Context } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { createMiddleware } from 'hono/factory';
import { normalizeAvatar, type UserDto } from '@gallery-town/shared';
import { db } from './db/client';
import { sessions, users, type UserRow } from './db/schema';
import { env } from './env';
import { randomToken, sha256Hex } from './lib/crypto';
import { emailNotVerified, forbidden, unauthorized } from './lib/errors';
import { realtimeHooks } from './realtime/hooks';

export type AppEnv = { Variables: { user: UserRow | null; sessionId: string | null } };

export const SESSION_COOKIE = 'gt_session';
export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const LAST_SEEN_INTERVAL_MS = 5 * 60 * 1000;

function writeCookie(c: Context, token: string) {
  setCookie(c, SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: 'Lax',
    path: '/',
    secure: env.isProduction,
    maxAge: SESSION_TTL_MS / 1000,
  });
}

/** 새 세션을 만들고 쿠키를 준다. 이 브라우저가 들고 있던 이전 세션은 지운다. */
export async function startSession(c: Context<AppEnv>, userId: string): Promise<void> {
  const previous = c.get('sessionId');
  if (previous) {
    await db.delete(sessions).where(eq(sessions.id, previous));
    // 이 브라우저가 앞의 세션으로 맺어 둔 실시간 연결을 끝낸다 (새 신원으로 다시 잇는다)
    realtimeHooks.sessionEnded(previous);
  }
  const token = randomToken();
  await db.insert(sessions).values({
    id: sha256Hex(token),
    userId,
    expiresAt: new Date(Date.now() + SESSION_TTL_MS),
    userAgent: c.req.header('user-agent')?.slice(0, 300) ?? null,
  });
  writeCookie(c, token);
}

/** 세션 쿠키를 지운다 (세션 행은 이미 지워졌을 때 — 회원 탈퇴) */
export function clearSessionCookie(c: Context): void {
  deleteCookie(c, SESSION_COOKIE, { path: '/', secure: env.isProduction });
}

export async function endSession(c: Context<AppEnv>): Promise<void> {
  const sessionId = c.get('sessionId');
  if (sessionId) {
    await db.delete(sessions).where(eq(sessions.id, sessionId));
    // 로그아웃: 이 세션으로 맺은 실시간 연결을 서버가 끝낸다 — 브라우저가 스스로 닫기를 기다리지 않는다 (D-137)
    realtimeHooks.sessionEnded(sessionId);
  }
  clearSessionCookie(c);
}

/** 쿠키가 있으면 세션을 확인해 c.var.user 를 채운다. 남은 수명이 절반 아래면 연장한다. */
export const loadSession = createMiddleware<AppEnv>(async (c, next) => {
  c.set('user', null);
  c.set('sessionId', null);
  const token = getCookie(c, SESSION_COOKIE);
  if (token && token.length <= 128) {
    const id = sha256Hex(token);
    const now = Date.now();
    const [row] = await db
      .select({ session: sessions, user: users })
      .from(sessions)
      .innerJoin(users, eq(users.id, sessions.userId))
      .where(and(eq(sessions.id, id), gt(sessions.expiresAt, new Date(now))))
      .limit(1);
    if (row) {
      c.set('user', row.user);
      c.set('sessionId', id);
      const renew = row.session.expiresAt.getTime() - now < SESSION_TTL_MS / 2;
      if (renew || now - row.session.lastSeenAt.getTime() > LAST_SEEN_INTERVAL_MS) {
        await db
          .update(sessions)
          .set({ lastSeenAt: new Date(now), ...(renew ? { expiresAt: new Date(now + SESSION_TTL_MS) } : {}) })
          .where(eq(sessions.id, id));
        if (renew) writeCookie(c, token);
      }
    }
  }
  await next();
});

/**
 * 세션 토큰(쿠키 값)의 회원. 없거나 만료됐으면 null. 세션을 연장하지 않는다 —
 * 쿠키를 다시 쓸 수 없는 곳(WebSocket 연결을 받을 때)에서 "누구인지"만 확인하는 데 쓴다.
 */
export async function userOfSessionToken(token: string | undefined): Promise<{ user: UserRow; sessionId: string } | null> {
  if (!token || token.length > 128) return null;
  const sessionId = sha256Hex(token);
  const [row] = await db
    .select({ user: users })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(and(eq(sessions.id, sessionId), gt(sessions.expiresAt, new Date())))
    .limit(1);
  return row ? { user: row.user, sessionId } : null;
}

/** 그 세션들 가운데 아직 살아 있는 것 (지워지지 않았고 만료되지 않은 것) */
export async function liveSessions(sessionIds: readonly string[]): Promise<Set<string>> {
  if (sessionIds.length === 0) return new Set();
  const rows = await db
    .select({ id: sessions.id })
    .from(sessions)
    .where(and(inArray(sessions.id, [...sessionIds]), gt(sessions.expiresAt, new Date())));
  return new Set(rows.map((r) => r.id));
}

/** 로그인하지 않았으면 401 */
export const requireAuth = createMiddleware<AppEnv>(async (c, next) => {
  if (!c.get('user')) throw unauthorized();
  await next();
});

/** 이메일 인증을 마친 회원만 통과시킨다 (전시관·작품을 만들고 고치는 요청). 로그인 전이면 401, 인증 전이면 403. */
export const requireVerified = createMiddleware<AppEnv>(async (c, next) => {
  const user = c.get('user');
  if (!user) throw unauthorized();
  if (!user.emailVerifiedAt) throw emailNotVerified();
  await next();
});

/**
 * 관리자(users.role = 'admin')만 통과시킨다 — 로그인 전 401, 그 밖의 회원 403 (D-105).
 * 역할은 요청마다 세션과 함께 DB 에서 읽은 값이라 요청 본문·주소로 바꿀 수 없다. 관리자로 만드는 API 는 없다 (`npm run admin:grant`).
 */
export const requireAdmin = createMiddleware<AppEnv>(async (c, next) => {
  const user = c.get('user');
  if (!user) throw unauthorized();
  if (user.role !== 'admin') throw forbidden('관리자만 이용할 수 있습니다.');
  await next();
});

export function currentUser(c: Context<AppEnv>): UserRow {
  const user = c.get('user');
  if (!user) throw unauthorized();
  return user;
}

export const toUserDto = (user: UserRow): UserDto => ({
  id: user.id,
  email: user.email,
  nickname: user.nickname,
  handle: user.handle ?? null,
  avatar: normalizeAvatar(user.avatar),
  emailVerified: user.emailVerifiedAt !== null,
  isAdmin: user.role === 'admin',
  ownerKey: ownerKeyOf(user.id),
  createdAt: user.createdAt.toISOString(),
});
