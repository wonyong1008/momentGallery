import { eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { db } from '../db/client';
import { artworks, galleries } from '../db/schema';
import { notFound } from '../lib/errors';
import { isValidStorageKey, type Storage } from '../lib/storage';
import type { AppEnv } from '../session';

/** GET /api/files/<storage key> — 업로드 이미지. 비공개 전시관의 이미지는 주인에게만 준다. */
export function fileRoutes(deps: { storage: Storage }) {
  const app = new Hono<AppEnv>();
  const prefix = '/api/files/';

  app.get('/*', async (c) => {
    const missing = () => notFound('파일을 찾을 수 없습니다.');
    let key: string;
    try {
      key = decodeURIComponent(c.req.path.slice(prefix.length));
    } catch {
      throw missing();
    }
    // 키 형식이 아니면(.., 역슬래시, 절대 경로 등) 조회하지 않는다. 그리고 DB 에 등록된 키만 내보낸다.
    if (!isValidStorageKey(key)) throw missing();
    const [row] = await db
      .select({ visibility: galleries.visibility, ownerId: galleries.ownerId })
      .from(artworks)
      .innerJoin(galleries, eq(galleries.id, artworks.galleryId))
      .where(eq(artworks.imagePath, key))
      .limit(1);
    if (!row) throw missing();
    const isPublic = row.visibility === 'public';
    if (!isPublic && row.ownerId !== c.get('user')?.id) throw missing();

    const file = await deps.storage.get(key);
    if (!file) throw missing();
    return c.body(new Uint8Array(file.bytes), 200, {
      'Content-Type': file.contentType,
      'Content-Length': String(file.bytes.byteLength),
      'X-Content-Type-Options': 'nosniff',
      // 키가 무작위이고 내용이 바뀌지 않으므로 공개 이미지는 오래 캐시한다
      'Cache-Control': isPublic ? 'public, max-age=31536000, immutable' : 'private, no-store',
    });
  });

  return app;
}
