// Hono 앱 조립. 서버 기동(server.ts)과 분리해 테스트에서 app.request() 로 직접 부른다.
import { asc } from 'drizzle-orm';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { HTTPException } from 'hono/http-exception';
import { secureHeaders } from 'hono/secure-headers';
import { db } from './db/client';
import { categories } from './db/schema';
import { env } from './env';
import { ApiError, errorBody, forbidden } from './lib/errors';
import type { Mailer } from './lib/mailer';
import type { Storage } from './lib/storage';
import { artworkRoutes } from './routes/artworks';
import { authRoutes } from './routes/auth';
import { fileRoutes } from './routes/files';
import { galleryRoutes } from './routes/galleries';
import { meRoutes } from './routes/me';
import { loadSession, type AppEnv } from './session';

export interface AppDeps {
  storage: Storage;
  mailer: Mailer;
}

const JSON_BODY_MAX_BYTES = 64 * 1024;
const UPLOAD_PATH = /^\/api\/galleries\/[^/]+\/artworks$/;
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

export function createApp(deps: AppDeps) {
  const app = new Hono<AppEnv>();

  app.use(secureHeaders());

  // CSRF: 상태를 바꾸는 요청에 Origin 이 붙어 있으면 허용 목록에 있어야 한다 (SameSite=Lax 쿠키에 더한 방어).
  // CORS 는 켜지 않는다 — 웹은 같은 origin 의 /api 프록시로 접근한다.
  app.use(async (c, next) => {
    if (!SAFE_METHODS.has(c.req.method)) {
      const origin = c.req.header('origin');
      if (origin !== undefined && !env.webOrigins.includes(origin)) throw forbidden('허용되지 않은 출처의 요청입니다.');
    }
    await next();
  });

  // 업로드를 뺀 요청 본문은 작게 제한한다 (업로드 경로는 자체 제한을 쓴다)
  const jsonLimit = bodyLimit({
    maxSize: JSON_BODY_MAX_BYTES,
    onError: (c) => c.json(errorBody('PAYLOAD_TOO_LARGE', '요청 본문이 너무 큽니다.'), 413),
  });
  app.use(async (c, next) => (c.req.method === 'POST' && UPLOAD_PATH.test(c.req.path) ? next() : jsonLimit(c, next)));

  app.get('/api/health', (c) => c.json({ status: 'ok' }));

  app.use('/api/*', loadSession);

  app.route('/api/auth', authRoutes(deps));
  app.route('/api/me', meRoutes());
  app.get('/api/categories', async (c) => {
    const rows = await db.select({ slug: categories.slug, name: categories.name }).from(categories).orderBy(asc(categories.sortOrder));
    return c.json({ categories: rows });
  });
  app.route('/api/galleries', galleryRoutes(deps));
  app.route('/api/artworks', artworkRoutes(deps));
  app.route('/api/files', fileRoutes(deps));

  app.notFound((c) => c.json(errorBody('NOT_FOUND', '찾을 수 없습니다.'), 404));

  app.onError((err, c) => {
    if (err instanceof ApiError) return c.json(errorBody(err.code, err.message), err.status);
    if (err.name === 'BodyLimitError') return c.json(errorBody('PAYLOAD_TOO_LARGE', '요청 본문이 너무 큽니다.'), 413);
    if (err instanceof HTTPException && err.status < 500) {
      // 잘못된 JSON 본문 등 Hono 가 직접 던지는 오류
      return c.json(errorBody('BAD_REQUEST', '요청 형식이 올바르지 않습니다.'), 400);
    }
    console.error('[api] 처리하지 못한 오류:', err);
    return c.json(errorBody('INTERNAL', '서버 오류가 발생했습니다.'), 500);
  });

  return app;
}
