import { zValidator } from '@hono/zod-validator';
import { and, eq, ne } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';
import { db } from '../db/client';
import { authIdentities, galleries, sessions, users } from '../db/schema';
import { loadGalleries } from '../galleryData';
import { verifyPassword } from '../lib/crypto';
import { badRequest } from '../lib/errors';
import { rateLimit } from '../lib/rateLimit';
import { currentUser, requireAuth, toUserDto, type AppEnv } from '../session';
import { avatarSchema, nicknameSchema, onInvalid, passwordSchema } from '../validation';
import { PER_IP_PER_MINUTE, setPassword } from './auth';

export function meRoutes() {
  const app = new Hono<AppEnv>();
  app.use(requireAuth);

  app.get('/', (c) => c.json(toUserDto(currentUser(c))));

  app.patch('/', zValidator('json', z.object({ nickname: nicknameSchema.optional(), avatar: avatarSchema.optional() }), onInvalid), async (c) => {
    const user = currentUser(c);
    const input = c.req.valid('json');
    if (input.nickname === undefined && input.avatar === undefined) return c.json(toUserDto(user));
    const [updated] = await db
      .update(users)
      .set({ ...(input.nickname !== undefined ? { nickname: input.nickname } : {}), ...(input.avatar ? { avatar: input.avatar } : {}), updatedAt: new Date() })
      .where(eq(users.id, user.id))
      .returning();
    return c.json(toUserDto(updated!));
  });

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
      });
      return c.body(null, 204);
    },
  );

  app.get('/galleries', async (c) => c.json({ galleries: await loadGalleries(eq(galleries.ownerId, currentUser(c).id)) }));

  return app;
}
