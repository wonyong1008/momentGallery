// 전시관 발견 API: 거리 부지 배정, 광장의 대표 전시관, 탐색 목록, 공개 전시관 목록·검색 (D-099~D-102).
import { zValidator } from '@hono/zod-validator';
import { Hono, type Context } from 'hono';
import { z } from 'zod';
import { CATEGORY_SLUGS, type CategoryId } from '@gallery-town/shared';
import { recordSearch, type Viewer } from '../analytics';
import { browseGalleries, currentStreetAssignment, discoverySections, plazaGalleries, recordStreetView, streetAssignment } from '../discovery';
import { clientIp } from '../lib/clientIp';
import { rateLimit } from '../lib/rateLimit';
import type { AppEnv } from '../session';
import { onInvalid } from '../validation';

/** 같은 사람을 알아보는 키: 로그인했으면 회원 ID, 아니면 접속 주소 (메모리에서 중복을 거르는 데만 쓴다) */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const viewerOf = (c: Context<AppEnv, any, any>): Viewer => {
  const user = c.get('user');
  return { key: user ? `u:${user.id}` : `ip:${clientIp(c)}`, userId: user?.id ?? null, staff: user ? user.role !== 'user' : false };
};
/** 전시관 응답을 받는 사람 (주인이면 숨긴 작품까지) */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const viewerIdOf = (c: Context<AppEnv, any, any>) => ({ userId: c.get('user')?.id ?? null });

const categoryParam = z.object({ category: z.enum(CATEGORY_SLUGS) });
const topicsQuery = z.object({
  /** 이 브라우저가 기억해 둔 관심 주제 (쉼표로 구분, 최대 3개). 서버는 저장하지 않는다 */
  topics: z
    .string()
    .max(80)
    .optional()
    .transform((v) => [...new Set((v ?? '').split(',').filter((t): t is CategoryId => (CATEGORY_SLUGS as readonly string[]).includes(t)))].slice(0, 3)),
});
const exploreQuery = z.object({
  category: z.enum(CATEGORY_SLUGS).optional(),
  q: z.string().trim().max(40, { error: '검색어는 40자까지입니다.' }).optional(),
  cursor: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(30).default(12),
});

export function discoveryRoutes() {
  const app = new Hono<AppEnv>();

  /** 지금 기간의 거리 배정. 같은 기간이면 누가 받아도 같은 구성이다 */
  app.get('/streets/:category', zValidator('param', categoryParam, onInvalid), async (c) => c.json(await currentStreetAssignment(c.req.valid('param').category)));

  /** 배정 ID 로 받기 (같은 배정을 나눠 가진 사람들 — 나중의 Room). 저장되지 않은 지난 기간은 404 */
  app.get('/streets/assignments/:id', async (c) => c.json(await streetAssignment(c.req.param('id'))));

  /** 거리에 들어가 건물들을 본 것을 센다 (실제 노출). 같은 사람이 같은 배정을 다시 봐도 한 번만 */
  app.post('/streets/assignments/:id/views', async (c) => {
    const viewer = viewerOf(c);
    rateLimit.hit(`events:${viewer.key}`, 300);
    await recordStreetView(c.req.param('id'), viewer);
    return c.body(null, 204);
  });

  /** 광장의 대표 전시관: 주제마다 지금 거리 배정의 첫 부지 */
  app.get('/plaza', async (c) => c.json({ galleries: await plazaGalleries() }));

  /** 탐색 패널의 추천 목록들. topics 가 있으면 관심 주제 목록도 채운다 */
  app.get('/discovery', zValidator('query', topicsQuery, onInvalid), async (c) => c.json(await discoverySections(c.req.valid('query').topics)));

  /** 공개 전시관 목록·제목 검색 (최신 공개순, 다음 쪽 커서) */
  app.get('/explore', zValidator('query', exploreQuery, onInvalid), async (c) => {
    const { category, q, cursor, limit } = c.req.valid('query');
    const page = await browseGalleries({ category, q, cursor, limit });
    // 검색어로 첫 쪽을 받은 것을 검색 1번으로 센다 (다음 쪽은 세지 않는다, gallery_search). 기록에 실패해도 목록은 준다
    if (q?.trim() && !cursor) await recordSearch(q, { category, results: page.items.length }, viewerOf(c)).catch((err: unknown) => console.error('[analytics] 검색 기록 실패:', err));
    return c.json(page);
  });

  return app;
}
