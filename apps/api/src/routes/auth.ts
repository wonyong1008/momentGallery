import { reapplyCarriedRestrictions } from '../account';
import { realtimeHooks } from '../realtime/hooks';
import { zValidator } from '@hono/zod-validator';
import { and, eq, gt, isNull, lt } from 'drizzle-orm';
import { Hono, type Context } from 'hono';
import { z } from 'zod';
import { DEFAULT_AVATAR } from '@gallery-town/shared';
import { db } from '../db/client';
import { authIdentities, emailVerificationTokens, passwordResetTokens, sessions, users } from '../db/schema';
import { env } from '../env';
import { clientIp } from '../lib/clientIp';
import { burnPasswordCheck, hashPassword, randomToken, sha256Hex, verifyPassword } from '../lib/crypto';
import { ApiError, conflict, isUniqueViolation } from '../lib/errors';
import type { Mailer } from '../lib/mailer';
import { rateLimit } from '../lib/rateLimit';
import { currentUser, endSession, requireAuth, startSession, toUserDto, type AppEnv } from '../session';
import { avatarSchema, emailSchema, nicknameSchema, onInvalid, passwordSchema } from '../validation';

const RESET_TOKEN_TTL_MS = 30 * 60 * 1000;
export const VERIFY_TOKEN_TTL_MS = 24 * 60 * 60 * 1000;
export const PER_IP_PER_MINUTE = 10;
const PER_IP_EMAIL_PER_MINUTE = 5;
/** 인증 메일 재발송: 한 번 보내면 1분 뒤에 다시, 한 시간에 5번까지 */
const VERIFY_RESEND_COOLDOWN_MS = 60 * 1000;
const VERIFY_RESEND_PER_HOUR = 5;


const limitByIp = (scope: string) => async (c: Context, next: () => Promise<void>) => {
  rateLimit.hit(`${scope}:ip:${clientIp(c)}`, PER_IP_PER_MINUTE);
  await next();
};
const limitByIpAndEmail = (scope: string, c: Context, email: string) => rateLimit.hit(`${scope}:ip-email:${clientIp(c)}:${email}`, PER_IP_EMAIL_PER_MINUTE);

const invalidCredentials = () => new ApiError(401, 'INVALID_CREDENTIALS', '이메일 또는 비밀번호가 올바르지 않습니다.');
const emailTaken = () => conflict('EMAIL_TAKEN', '이미 가입된 이메일입니다.');

const invalidVerifyToken = () => new ApiError(400, 'INVALID_TOKEN', '인증 링크가 만료되었거나 이미 사용되었습니다. 인증 메일을 다시 받아 주세요.');

/**
 * 이메일 인증 토큰을 새로 만든다. 그 회원의 이전 토큰은 모두 지워 가장 최근 링크만 쓸 수 있게 한다.
 * DB 에는 해시만 넣고, 메일에 실을 원본 토큰을 돌려준다.
 */
async function createVerificationToken(executor: Pick<typeof db, 'insert' | 'delete'>, user: { id: string; email: string }): Promise<string> {
  const token = randomToken();
  await executor.delete(emailVerificationTokens).where(eq(emailVerificationTokens.userId, user.id));
  await executor.insert(emailVerificationTokens).values({ tokenHash: sha256Hex(token), userId: user.id, email: user.email, expiresAt: new Date(Date.now() + VERIFY_TOKEN_TTL_MS) });
  return token;
}

/** 인증 메일을 보낸다. 발송이 늦거나 실패해도 요청은 기다리지 않는다 (다시 보내기로 복구할 수 있다). */
function sendVerificationMail(mailer: Mailer, email: string, token: string, origin: string): void {
  const link = `${origin}/verify-email?token=${token}`;
  void mailer
    .send({
      to: email,
      subject: '[Gallery Town] 이메일 주소를 확인해 주세요',
      text: `Gallery Town 에 가입해 주셔서 감사합니다. 아래 링크를 눌러 이메일 주소를 확인해 주세요. 링크는 24시간 동안 한 번만 쓸 수 있습니다.\n\n${link}\n\n가입하신 적이 없다면 이 메일은 무시하셔도 됩니다.`,
    })
    .catch((err: unknown) => console.error('[mailer] 이메일 인증 메일 발송 실패:', err));
}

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
      let verifyToken;
      try {
        ({ user, verifyToken } = await db.transaction(async (tx) => {
          const [created] = await tx
            .insert(users)
            .values({ email: input.email, nickname: input.nickname, avatar: input.avatar ?? DEFAULT_AVATAR })
            .returning();
          await tx.insert(authIdentities).values({ userId: created!.id, provider: 'email', providerUserId: input.email, passwordHash });
          // 이용 제한 중에 탈퇴했던 이메일이면 남은 제한을 이어 건다 (D-175). 응답은 같다 — 탈퇴 이력을 드러내지 않는다
          await reapplyCarriedRestrictions(tx, created!.id, input.email);
          return { user: created!, verifyToken: await createVerificationToken(tx, created!) };
        }));
      } catch (err) {
        // 동시에 같은 이메일로 가입한 경우
        if (isUniqueViolation(err)) throw emailTaken();
        throw err;
      }
      // 가입하면 바로 로그인되지만, 이메일을 확인하기 전에는 전시관을 만들 수 없다 (emailVerified: false)
      sendVerificationMail(deps.mailer, user.email, verifyToken, env.linkOrigin(c.req.header('origin')));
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

  // 메일의 링크(웹의 /verify-email)가 이 주소로 토큰을 보낸다. 다른 브라우저에서 열어도 되도록 로그인은 요구하지 않는다.
  app.post('/email-verification/confirm', limitByIp('verify-confirm'), zValidator('json', z.object({ token: z.string().min(1).max(200) }), onInvalid), async (c) => {
    const { token } = c.req.valid('json');
    const now = new Date();
    const verifiedId = await db.transaction(async (tx) => {
      // 한 번만 쓸 수 있도록 "사용 처리"와 확인을 한 문장으로 한다
      const [used] = await tx
        .update(emailVerificationTokens)
        .set({ usedAt: now })
        .where(and(eq(emailVerificationTokens.tokenHash, sha256Hex(token)), isNull(emailVerificationTokens.usedAt), gt(emailVerificationTokens.expiresAt, now)))
        .returning({ userId: emailVerificationTokens.userId, email: emailVerificationTokens.email });
      if (!used) throw invalidVerifyToken();
      // 토큰을 발급한 주소가 지금 계정의 주소와 같을 때만 인증한다
      const [verified] = await tx
        .update(users)
        .set({ emailVerifiedAt: now, updatedAt: now })
        .where(and(eq(users.id, used.userId), eq(users.email, used.email)))
        .returning({ id: users.id });
      if (!verified) throw invalidVerifyToken();
      return verified.id;
    });
    // 맺어 둔 실시간 연결에서도 바로 채팅을 쓸 수 있게 한다
    realtimeHooks.memberVerified(verifiedId);
    return c.body(null, 204);
  });

  app.post('/email-verification/resend', requireAuth, async (c) => {
    const user = currentUser(c);
    if (user.emailVerifiedAt) throw conflict('ALREADY_VERIFIED', '이미 인증된 이메일입니다.');
    rateLimit.hit(`verify-resend:user:${user.id}`, 1, VERIFY_RESEND_COOLDOWN_MS);
    rateLimit.hit(`verify-resend-hour:user:${user.id}`, VERIFY_RESEND_PER_HOUR, 60 * 60 * 1000);
    sendVerificationMail(deps.mailer, user.email, await db.transaction((tx) => createVerificationToken(tx, user)), env.linkOrigin(c.req.header('origin')));
    return c.body(null, 204);
  });

  app.post('/password-reset/request', limitByIp('reset'), zValidator('json', z.object({ email: emailSchema }), onInvalid), async (c) => {
    const { email } = c.req.valid('json');
    limitByIpAndEmail('reset', c, email);

    const [identity] = await db.select({ userId: authIdentities.userId }).from(authIdentities).where(emailIdentity(email)).limit(1);
    // 계정마다 시간당 3통·하루 10통 — 여러 주소에서 보내도 한 사람에게 메일이 쏟아지거나 받은 링크가 계속 무효가 되지 않게.
    // 넘으면 메일을 보내지 않고(이전 링크도 그대로 둔다) 같은 204 를 준다
    const withinLimit = identity && rateLimit.allow(`reset:account-hour:${identity.userId}`, 3, 3600_000) && rateLimit.allow(`reset:account-day:${identity.userId}`, 10, 86_400_000);
    if (identity && withinLimit) {
      const token = randomToken();
      // 이전에 보낸 링크는 무효로 한다 (이미 쓴 것도 함께 정리)
      await db.delete(passwordResetTokens).where(eq(passwordResetTokens.userId, identity.userId));
      await db.insert(passwordResetTokens).values({ tokenHash: sha256Hex(token), userId: identity.userId, expiresAt: new Date(Date.now() + RESET_TOKEN_TTL_MS) });
      const link = `${env.linkOrigin(c.req.header('origin'))}/reset-password?token=${token}`;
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
        // 비밀번호를 재설정하면 모든 기기에서 로그아웃된다 — 실시간 연결도 끝낸다
        realtimeHooks.userSessionsEnded(used.userId);
        // 재설정 링크는 로그인 이메일로만 보내므로, 링크를 썼다는 것은 그 주소의 주인이라는 뜻이다.
        // 계정의 이메일이 그 주소와 같고 아직 인증 전이면 함께 인증 처리한다.
        const [identity] = await tx.select({ email: authIdentities.providerUserId }).from(authIdentities).where(and(eq(authIdentities.userId, used.userId), eq(authIdentities.provider, 'email'))).limit(1);
        if (identity) {
          await tx.update(users).set({ emailVerifiedAt: now, updatedAt: now }).where(and(eq(users.id, used.userId), eq(users.email, identity.email), isNull(users.emailVerifiedAt)));
        }
      });
      return c.body(null, 204);
    },
  );

  return app;
}
