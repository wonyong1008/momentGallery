// Hono 앱 조립. 서버 기동(server.ts)과 분리해 테스트에서 app.request() 로 직접 부른다.
import { asc, sql } from 'drizzle-orm';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { HTTPException } from 'hono/http-exception';
import { secureHeaders } from 'hono/secure-headers';
import { db } from './db/client';
import { categories } from './db/schema';
import { env } from './env';
import { ApiError, errorBody, forbidden } from './lib/errors';
import type { Mailer } from './lib/mailer';
import { requestLog } from './lib/requestLog';
import type { Storage } from './lib/storage';
import type { VideoLookup } from './lib/youtube';
import { adminRoutes } from './routes/admin';
import { artworkRoutes } from './routes/artworks';
import { eventRoutes } from './routes/events';
import { authRoutes } from './routes/auth';
import { discoveryRoutes } from './routes/discovery';
import { userRoutes } from './routes/users';
import { videoRoutes } from './routes/videos';
import { fileRoutes } from './routes/files';
import { friendRoutes } from './routes/friends';
import { galleryRoutes } from './routes/galleries';
import { meRoutes } from './routes/me';
import { socialRoutes } from './routes/social';
import { loadSession, type AppEnv } from './session';

export interface AppDeps {
  storage: Storage;
  mailer: Mailer;
  /** YouTube 영상이 있고 퍼갈 수 있는지 확인하는 함수 (바깥 서비스 호출. 테스트에서는 바꿔 끼운다) */
  videos: VideoLookup;
}

const JSON_BODY_MAX_BYTES = 64 * 1024;
const UPLOAD_PATH = /^\/api\/galleries\/[^/]+\/artworks$/;
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
const HEALTH_DB_TIMEOUT_MS = 2000;

export function createApp(deps: AppDeps) {
  const app = new Hono<AppEnv>();

  // 가장 바깥에 두어 아래에서 거부된 요청(403·413 등)과 오류 응답도 기록한다. 테스트에서는 출력을 줄이려고 끈다.
  if (!env.isTest) app.use(requestLog());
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

  // 서버 상태. DB 에 실제로 질의해 보고, 닿지 않으면 503 으로 알린다 (서버 프로세스는 살아 있다).
  app.get('/api/health', async (c) => {
    const dbOk = await Promise.race([
      db.execute(sql`select 1`).then(() => true, () => false),
      new Promise<boolean>((resolve) => setTimeout(() => resolve(false), HEALTH_DB_TIMEOUT_MS).unref()),
    ]);
    return c.json({ status: dbOk ? 'ok' : 'degraded', db: dbOk ? 'ok' : 'down' }, dbOk ? 200 : 503);
  });

  app.use('/api/*', loadSession);

  app.route('/api/auth', authRoutes(deps));
  app.route('/api/me', meRoutes(deps));
  app.get('/api/categories', async (c) => {
    const rows = await db.select({ slug: categories.slug, name: categories.name }).from(categories).orderBy(asc(categories.sortOrder));
    return c.json({ categories: rows });
  });
  app.route('/api/galleries', galleryRoutes(deps));
  app.route('/api/users', userRoutes());
  app.route('/api', discoveryRoutes());
  app.route('/api/artworks', artworkRoutes(deps));
  app.route('/api/videos', videoRoutes(deps));
  app.route('/api', socialRoutes());
  app.route('/api', friendRoutes());
  app.route('/api/files', fileRoutes(deps));
  app.route('/api/events', eventRoutes());
  app.route('/api/admin', adminRoutes());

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
