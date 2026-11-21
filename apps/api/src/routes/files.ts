import { createHash } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { artworkStatusOf } from '@gallery-town/shared';
import { db } from '../db/client';
import { artworks, galleries } from '../db/schema';
import { canViewGallery } from '../galleryData';
import { notFound } from '../lib/errors';
import { isValidStorageKey, type Storage } from '../lib/storage';
import type { AppEnv } from '../session';

/**
 * GET /api/files/<storage key> — 회원이 올린 이미지. 요청마다 DB 에서 그 파일의 작품과 전시관을 찾아 볼 수 있는 사람인지 확인한다 (D-111).
 * - 정상 공개 작품: 전시관을 볼 수 있는 사람 (전체·링크 공개는 누구나, 비공개는 주인)
 * - 사용자 비공개·관리자 숨김: 주인과 관리자만
 * - 삭제 처리: 관리자만 (주인에게도 주지 않는다)
 * 그 밖에는 없는 파일처럼 404 — 숨긴 작품이 있는지조차 드러내지 않는다.
 *
 * 캐시: 숨긴 뒤에는 바로 막혀야 하므로 오래 캐시하지 않는다. 공개 이미지도 `no-cache`(쓸 때마다 확인) + ETag 라
 * 브라우저는 304 로 내용을 다시 받지 않지만, 확인 요청은 늘 이 권한 검사를 지난다.
 * 큐레이터 전시의 CC0 이미지(`/seed/...`)는 웹이 정적 파일로 주는 공개 에셋이라 여기를 지나지 않는다.
 */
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
      .select({ visibility: galleries.visibility, ownerId: galleries.ownerId, ownerHidden: artworks.ownerHidden, moderation: artworks.moderation })
      .from(artworks)
      .innerJoin(galleries, eq(galleries.id, artworks.galleryId))
      .where(eq(artworks.imagePath, key))
      .limit(1);
    if (!row) throw missing();
    const user = c.get('user');
    const isAdmin = user?.role === 'admin';
    const isOwner = user !== null && user.id === row.ownerId;
    const status = artworkStatusOf(row);
    const allowed =
      isAdmin ||
      (status === 'active' && (await canViewGallery(row, user?.id ?? null))) ||
      // 사용자 비공개·관리자 숨김은 주인에게는 보인다 (자기 사진). 삭제 처리는 주인에게도 주지 않는다
      ((status === 'owner_hidden' || status === 'admin_hidden') && isOwner);
    if (!allowed) throw missing();

    // 누구나 받을 수 있는 이미지(전체 공개 전시관의 정상 공개 작품)만 공용 캐시에 둘 수 있다. 그래도 쓸 때마다 확인한다
    const everyone = status === 'active' && row.visibility === 'public';
    // 친구 공개는 친구를 끊으면 바로 막혀야 하므로 매번 확인하게(no-cache) 브라우저에만 둔다
    const cacheControl = everyone ? 'public, no-cache' : status === 'active' && (row.visibility === 'unlisted' || row.visibility === 'friends') ? 'private, no-cache' : 'private, no-store';
    // 키는 무작위이고 내용이 바뀌지 않으므로 키에서 ETag 를 만든다 (파일을 읽기 전에 304 로 끝낼 수 있다)
    const etag = `"${createHash('sha256').update(key).digest('base64url').slice(0, 22)}"`;
    if (cacheControl !== 'private, no-store' && c.req.header('if-none-match') === etag) {
      return c.body(null, 304, { ETag: etag, 'Cache-Control': cacheControl });
    }

    const file = await deps.storage.get(key);
    if (!file) throw missing();
    return c.body(new Uint8Array(file.bytes), 200, {
      'Content-Type': file.contentType,
      'Content-Length': String(file.bytes.byteLength),
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': cacheControl,
      ...(cacheControl !== 'private, no-store' ? { ETag: etag } : {}),
    });
  });

  return app;
}
