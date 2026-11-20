import { realtimeHooks } from '../realtime/hooks';
import { zValidator } from '@hono/zod-validator';
import { and, eq, ne } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';
import { db } from '../db/client';
import { authIdentities, galleries, sessions, users } from '../db/schema';
import { privacyOf, setPrivacy } from '../friends';
import { loadGalleries } from '../galleryData';
import { verifyPassword } from '../lib/crypto';
import { badRequest, conflict, isUniqueViolation } from '../lib/errors';
import { rateLimit } from '../lib/rateLimit';
import { currentUser, requireAuth, toUserDto, type AppEnv } from '../session';
import { avatarSchema, handleSchema, nicknameSchema, onInvalid, passwordSchema } from '../validation';
import { PER_IP_PER_MINUTE, setPassword } from './auth';

export function meRoutes() {
  const app = new Hono<AppEnv>();
  app.use(requireAuth);

  app.get('/', (c) => c.json(toUserDto(currentUser(c))));

  app.patch(
    '/',
    zValidator('json', z.object({ nickname: nicknameSchema.optional(), avatar: avatarSchema.optional(), handle: handleSchema.nullable().optional() }), onInvalid),
    async (c) => {
      const user = currentUser(c);
      const input = c.req.valid('json');
      if (input.nickname === undefined && input.avatar === undefined && input.handle === undefined) return c.json(toUserDto(user));
      // 공개 ID 는 자주 바꾸지 못하게 한다 (다른 사람이 찾던 주소가 계속 바뀌지 않게, 빈 ID 를 훑지 못하게)
      if (input.handle !== undefined && input.handle !== user.handle) rateLimit.hit(`handle-change:user:${user.id}`, 10, 60 * 60 * 1000);
      try {
        const [updated] = await db
          .update(users)
          .set({
            ...(input.nickname !== undefined ? { nickname: input.nickname } : {}),
            ...(input.avatar ? { avatar: input.avatar } : {}),
            ...(input.handle !== undefined ? { handle: input.handle } : {}),
            updatedAt: new Date(),
          })
          .where(eq(users.id, user.id))
          .returning();
        return c.json(toUserDto(updated!));
      } catch (err) {
        if (isUniqueViolation(err)) throw conflict('HANDLE_TAKEN', '이미 다른 사람이 쓰는 공개 ID 입니다. 다른 ID 를 골라 주세요.');
        throw err;
      }
    },
  );

  // 현재 비밀번호를 확인하고 바꾼 뒤, 이 세션을 뺀 나머지 세션을 모두 끊는다.
  app.post(
    '/password',
    zValidator('json', z.object({ currentPassword: z.string().min(1).max(1024), newPassword: passwordSchema }), onInvalid),
    async (c) => {
      const user = currentUser(c);
      const input = c.req.valid('json');
      rateLimit.hit(`password-change:user:${user.id}`, PER_IP_PER_MINUTE);
      const [identity] = await db
        .select({ passwordHash: authIdentities.passwordHash })
        .from(authIdentities)
        .where(and(eq(authIdentities.userId, user.id), eq(authIdentities.provider, 'email')))
        .limit(1);
      if (!identity?.passwordHash || !(await verifyPassword(identity.passwordHash, input.currentPassword))) {
        throw badRequest('현재 비밀번호가 올바르지 않습니다.');
      }
      await db.transaction(async (tx) => {
        await setPassword(tx, user.id, input.newPassword);
        await tx.delete(sessions).where(and(eq(sessions.userId, user.id), ne(sessions.id, c.get('sessionId')!)));
        // 다른 기기의 세션으로 맺은 실시간 연결을 끝낸다
        realtimeHooks.userSessionsEnded(user.id, c.get('sessionId'));
      });
      return c.body(null, 204);
    },
  );

  /** 친구에게 보이는 접속 상태·위치 공개 설정 (D-149) */
  app.get('/privacy', (c) => c.json(privacyOf(currentUser(c))));
  app.patch('/privacy', zValidator('json', z.object({ presenceVisible: z.boolean().optional(), locationShared: z.boolean().optional() }), onInvalid), async (c) => c.json(await setPrivacy(currentUser(c), c.req.valid('json'))));

  app.get('/galleries', async (c) => c.json({ galleries: await loadGalleries(eq(galleries.ownerId, currentUser(c).id), { userId: currentUser(c).id }) }));

  return app;
}
