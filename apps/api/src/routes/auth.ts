import { zValidator } from '@hono/zod-validator';
import { and, eq, gt, isNull, lt } from 'drizzle-orm';
import { Hono, type Context } from 'hono';
import { getConnInfo } from '@hono/node-server/conninfo';
import { z } from 'zod';
import { DEFAULT_AVATAR } from '@gallery-town/shared';
import { db } from '../db/client';
import { authIdentities, passwordResetTokens, sessions, users } from '../db/schema';
import { env } from '../env';
import { burnPasswordCheck, hashPassword, randomToken, sha256Hex, verifyPassword } from '../lib/crypto';
import { ApiError, conflict, isUniqueViolation } from '../lib/errors';
import type { Mailer } from '../lib/mailer';
import { rateLimit } from '../lib/rateLimit';
import { endSession, startSession, toUserDto, type AppEnv } from '../session';
import { avatarSchema, emailSchema, nicknameSchema, onInvalid, passwordSchema } from '../validation';

const RESET_TOKEN_TTL_MS = 30 * 60 * 1000;
export const PER_IP_PER_MINUTE = 10;
const PER_IP_EMAIL_PER_MINUTE = 5;

/** 접속 주소. 프록시 헤더(X-Forwarded-For)는 믿지 않는다 — 운영에서 프록시 뒤에 둘 때 다시 정한다. */
function clientIp(c: Context): string {
  try {
    return getConnInfo(c).remote.address ?? 'unknown';
  } catch {
    return 'unknown';
  }
}

const limitByIp = (scope: string) => async (c: Context, next: () => Promise<void>) => {
  rateLimit.hit(`${scope}:ip:${clientIp(c)}`, PER_IP_PER_MINUTE);
  await next();
};
const limitByIpAndEmail = (scope: string, c: Context, email: string) => rateLimit.hit(`${scope}:ip-email:${clientIp(c)}:${email}`, PER_IP_EMAIL_PER_MINUTE);

const invalidCredentials = () => new ApiError(401, 'INVALID_CREDENTIALS', '이메일 또는 비밀번호가 올바르지 않습니다.');
const emailTaken = () => conflict('EMAIL_TAKEN', '이미 가입된 이메일입니다.');

const emailIdentity = (email: string) => and(eq(authIdentities.provider, 'email'), eq(authIdentities.providerUserId, email));

/** 비밀번호를 새 값으로 바꾼다 (이메일 로그인 수단에만 해당). */
export async function setPassword(executor: Pick<typeof db, 'update'>, userId: string, newPassword: string): Promise<void> {
  const passwordHash = await hashPassword(newPassword);
  await executor.update(authIdentities).set({ passwordHash }).where(and(eq(authIdentities.userId, userId), eq(authIdentities.provider, 'email')));
}

export function authRoutes(deps: { mailer: Mailer }) {
  const app = new Hono<AppEnv>();

  app.post(
    '/signup',
    limitByIp('signup'),
    zValidator('json', z.object({ email: emailSchema, password: passwordSchema, nickname: nicknameSchema, avatar: avatarSchema.optional() }), onInvalid),
    async (c) => {
      const input = c.req.valid('json');
      limitByIpAndEmail('signup', c, input.email);

      const [existing] = await db.select({ id: authIdentities.id }).from(authIdentities).where(emailIdentity(input.email)).limit(1);
      if (existing) throw emailTaken();

      const passwordHash = await hashPassword(input.password);
      let user;
      try {
        user = await db.transaction(async (tx) => {
          const [created] = await tx
            .insert(users)
            .values({ email: input.email, nickname: input.nickname, avatar: input.avatar ?? DEFAULT_AVATAR })
            .returning();
          await tx.insert(authIdentities).values({ userId: created!.id, provider: 'email', providerUserId: input.email, passwordHash });
          return created!;
        });
      } catch (err) {
        // 동시에 같은 이메일로 가입한 경우
        if (isUniqueViolation(err)) throw emailTaken();
        throw err;
      }
      await startSession(c, user.id);
      return c.json({ user: toUserDto(user) }, 201);
    },
  );

  app.post(
    '/login',
    limitByIp('login'),
    zValidator('json', z.object({ email: emailSchema, password: z.string().min(1).max(1024) }), onInvalid),
    async (c) => {
      const input = c.req.valid('json');
      limitByIpAndEmail('login', c, input.email);

      const [row] = await db
        .select({ user: users, passwordHash: authIdentities.passwordHash })
        .from(authIdentities)
        .innerJoin(users, eq(users.id, authIdentities.userId))
        .where(emailIdentity(input.email))
        .limit(1);
      if (!row?.passwordHash) {
        // 계정이 없어도 해시 검증에 드는 시간만큼은 쓴다 (가입 여부 추측 방지)
        await burnPasswordCheck(input.password);
        throw invalidCredentials();
      }
      if (!(await verifyPassword(row.passwordHash, input.password))) throw invalidCredentials();

      await db.delete(sessions).where(and(eq(sessions.userId, row.user.id), lt(sessions.expiresAt, new Date())));
      await startSession(c, row.user.id);
      return c.json({ user: toUserDto(row.user) });
    },
  );

  app.post('/logout', async (c) => {
    await endSession(c);
    return c.body(null, 204);
  });

  app.get('/session', (c) => {
    const user = c.get('user');
    return c.json({ user: user ? toUserDto(user) : null });
  });

  app.post('/password-reset/request', limitByIp('reset'), zValidator('json', z.object({ email: emailSchema }), onInvalid), async (c) => {
    const { email } = c.req.valid('json');
    limitByIpAndEmail('reset', c, email);

    const [identity] = await db.select({ userId: authIdentities.userId }).from(authIdentities).where(emailIdentity(email)).limit(1);
    if (identity) {
      const token = randomToken();
      // 이전에 보낸 미사용 링크는 무효로 한다
      await db.delete(passwordResetTokens).where(and(eq(passwordResetTokens.userId, identity.userId), isNull(passwordResetTokens.usedAt)));
      await db.insert(passwordResetTokens).values({ tokenHash: sha256Hex(token), userId: identity.userId, expiresAt: new Date(Date.now() + RESET_TOKEN_TTL_MS) });
      const link = `${env.primaryWebOrigin}/reset-password?token=${token}`;
      // 응답 시간으로 가입 여부가 드러나지 않도록 발송 완료를 기다리지 않는다
      void deps.mailer
        .send({
          to: email,
          subject: '[Gallery Town] 비밀번호 재설정 안내',
          text: `아래 링크에서 새 비밀번호를 설정해 주세요. 링크는 30분 동안만 쓸 수 있습니다.\n\n${link}\n\n요청하신 적이 없다면 이 메일은 무시하셔도 됩니다.`,
        })
        .catch((err: unknown) => console.error('[mailer] 비밀번호 재설정 메일 발송 실패:', err));
    }
    // 가입 여부와 관계없이 같은 응답
    return c.body(null, 204);
  });

  app.post(
    '/password-reset/confirm',
    limitByIp('reset-confirm'),
    zValidator('json', z.object({ token: z.string().min(1).max(200), newPassword: passwordSchema }), onInvalid),
    async (c) => {
      const { token, newPassword } = c.req.valid('json');
      const now = new Date();
      await db.transaction(async (tx) => {
        // 한 번만 쓸 수 있도록 "사용 처리"와 확인을 한 문장으로 한다
        const [used] = await tx
          .update(passwordResetTokens)
          .set({ usedAt: now })
          .where(and(eq(passwordResetTokens.tokenHash, sha256Hex(token)), isNull(passwordResetTokens.usedAt), gt(passwordResetTokens.expiresAt, now)))
          .returning({ userId: passwordResetTokens.userId });
        if (!used) throw new ApiError(400, 'INVALID_TOKEN', '재설정 링크가 만료되었거나 이미 사용되었습니다. 다시 요청해 주세요.');
        await setPassword(tx, used.userId, newPassword);
        await tx.delete(sessions).where(eq(sessions.userId, used.userId));
      });
      return c.body(null, 204);
    },
  );

  return app;
}
