// 관리자 API (/api/admin/*). 모든 요청이 requireAdmin 을 지난다 — 로그인 전 401, 관리자가 아니면 403 (D-105).
// 관리자를 만들거나 역할을 바꾸는 API, 조치 이력을 고치거나 지우는 API 는 두지 않는다.
import { realtimeHooks } from '../realtime/hooks';
import { realtime } from '../realtime/socket';
import { recommendStats } from '../recommend';
import { zValidator } from '@hono/zod-validator';
import { Hono } from 'hono';
import { z } from 'zod';
import { VISIBILITIES, RESTRICTION_DURATIONS, ADMIN_ACTION_TARGETS, ARTWORK_KINDS, ARTWORK_STATUSES, CATEGORY_SLUGS, COMMENT_KINDS, COMMENT_MODERATION_ACTIONS, COMMENT_STATUSES, MODERATION_ACTIONS, MODERATION_REASON_MAX, REPORT_STATUSES } from '@gallery-town/shared';
import { listActions, listAdminComments, listArtworks, listCommentReports, listGalleries, listReports, listUsers, moderateArtwork, moderateComment, overview, updateCommentReport, updateReport } from '../admin';
import { badRequest } from '../lib/errors';
import { liftRestriction, listChatReports, listRestrictions, restrictUser, updateChatReport } from '../chatModeration';
import { currentUser, requireAdmin, type AppEnv } from '../session';
import { isIdLike, onInvalid } from '../validation';

const paging = {
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(20),
};
const q = z.string().trim().max(60).optional();
const reason = z
  .string()
  .trim()
  .min(2, { error: '조치 사유를 2자 이상 적어 주세요.' })
  .max(MODERATION_REASON_MAX, { error: `사유는 ${MODERATION_REASON_MAX}자까지 쓸 수 있습니다.` });
const idParam = (c: { req: { param: (k: string) => string } }) => {
  const id = c.req.param('id');
  if (!isIdLike(id) && !/^[0-9a-f-]{36}$/.test(id)) throw badRequest('ID 형식이 올바르지 않습니다.');
  return id;
};

export function adminRoutes() {
  const app = new Hono<AppEnv>();
  app.use(requireAdmin);
  // 관리 화면의 응답은 어디에도 캐시하지 않는다
  app.use(async (c, next) => {
    await next();
    c.header('Cache-Control', 'private, no-store');
  });

  /** 대시보드: 회원·전시관·작품 수, 오늘 방문, 7·30일 추이, 많이 방문한 전시관, 많이 조회된 작품 (기준: docs/ANALYTICS.md) */
  app.get('/overview', async (c) => c.json(await overview()));

  /**
   * 실시간 접속 현황 (D-134): 지금 연결된 실제 사람과 Room. 서버 메모리의 값이라 서버를 다시 켜면 0 에서 시작한다.
   * 누적 방문 수(gallery_daily_stats.visits)와는 다른 지표다 — 여기는 "지금 이 순간"이다. NPC 는 서버에 없어 세지 않는다.
   */
  app.get('/realtime', (c) => {
    const stats = realtime.stats();
    const mem = process.memoryUsage();
    const mb = (n: number) => Math.round((n / 1024 / 1024) * 10) / 10;
    return c.json({
      enabled: stats !== null,
      ...(stats ?? { connections: 0, players: 0, members: 0, guests: 0, rooms: [], sentMessages: 0, sentBytes: 0, receivedMessages: 0 }),
      memory: { rssMB: mb(mem.rss), heapUsedMB: mb(mem.heapUsed) },
      // 거리·광장 추천의 메모리 (방문 구성·최근 본 목록·후보 캐시 수, D-170) — 새로 고침이 늘어도 한도 안에 머무는지
      recommend: recommendStats(),
      uptimeSeconds: Math.round(process.uptime()),
    });
  });

  app.get('/users', zValidator('query', z.object({ ...paging, q, role: z.enum(['user', 'admin', 'operator']).optional() }), onInvalid), async (c) => c.json(await listUsers(c.req.valid('query'))));

  app.get(
    '/galleries',
    zValidator(
      'query',
      z.object({
        ...paging,
        q,
        kind: z.enum(['curator', 'member']).optional(),
        visibility: z.enum(VISIBILITIES).optional(),
        category: z.enum(CATEGORY_SLUGS).optional(),
        sort: z.enum(['recent', 'visits7', 'visits']).default('recent'),
      }),
      onInvalid,
    ),
    async (c) => c.json(await listGalleries(c.req.valid('query'))),
  );

  app.get(
    '/artworks',
    zValidator(
      'query',
      z.object({
        ...paging,
        q,
        status: z.enum(ARTWORK_STATUSES).optional(),
        media: z.enum(ARTWORK_KINDS).optional(),
        kind: z.enum(['curator', 'member']).optional(),
        galleryId: z.string().refine(isIdLike).optional(),
        reported: z.enum(['1', 'true']).optional().transform((v) => v !== undefined),
        sort: z.enum(['recent', 'views', 'reports']).default('recent'),
      }),
      onInvalid,
    ),
    async (c) => c.json(await listArtworks(c.req.valid('query'))),
  );

  /** 작품 숨김·삭제 처리·다시 공개. 사유는 필수이고 감사 로그에 남는다 */
  app.post(
    '/artworks/:id/moderation',
    zValidator('json', z.object({ action: z.enum(MODERATION_ACTIONS), reason, resolveReports: z.boolean().default(false) }), onInvalid),
    async (c) => {
      const { galleryId, ...result } = await moderateArtwork(currentUser(c), idParam(c), c.req.valid('json'));
      // 그 전시관에 들어와 있는 방문자의 화면에서도 바로 내린다 (또는 다시 건다) — 브라우저가 자기 권한으로 전시관을 다시 받는다 (D-144)
      realtimeHooks.galleryContentChanged(galleryId);
      return c.json(result);
    },
  );

  app.get('/reports', zValidator('query', z.object({ ...paging, status: z.enum([...REPORT_STATUSES, 'open']).optional() }), onInvalid), async (c) => c.json(await listReports(c.req.valid('query'))));

  /** 신고 처리 상태 바꾸기 (검토 중·조치 완료·기각). 작품을 숨기는 것은 작품 조치로 따로 한다 */
  app.patch(
    '/reports/:id',
    zValidator('json', z.object({ status: z.enum(['reviewing', 'resolved', 'rejected']), note: z.string().trim().max(MODERATION_REASON_MAX).default('') }), onInvalid),
    async (c) => c.json(await updateReport(currentUser(c), idParam(c), c.req.valid('json'))),
  );

  // ── 댓글·방명록 (D-116~D-118): 작품과 같은 흐름 — 목록, 숨김·다시 보이기(사유 필수), 신고 처리 ──
  const reportedFlag = z.enum(['1', 'true']).optional().transform((v) => v !== undefined);
  app.get(
    '/comments',
    zValidator(
      'query',
      z.object({ ...paging, q, kind: z.enum(COMMENT_KINDS).optional(), status: z.enum(COMMENT_STATUSES).optional(), galleryId: z.string().refine(isIdLike).optional(), reported: reportedFlag }),
      onInvalid,
    ),
    async (c) => c.json(await listAdminComments(c.req.valid('query'))),
  );

  app.post(
    '/comments/:id/moderation',
    zValidator('json', z.object({ action: z.enum(COMMENT_MODERATION_ACTIONS), reason, resolveReports: z.boolean().default(false) }), onInvalid),
    async (c) => c.json(await moderateComment(currentUser(c), idParam(c), c.req.valid('json'))),
  );

  app.get(
    '/comment-reports',
    zValidator('query', z.object({ ...paging, status: z.enum([...REPORT_STATUSES, 'open']).optional(), kind: z.enum(COMMENT_KINDS).optional() }), onInvalid),
    async (c) => c.json(await listCommentReports(c.req.valid('query'))),
  );

  app.patch(
    '/comment-reports/:id',
    zValidator('json', z.object({ status: z.enum(['reviewing', 'resolved', 'rejected']), note: z.string().trim().max(MODERATION_REASON_MAX).default('') }), onInvalid),
    async (c) => c.json(await updateCommentReport(currentUser(c), idParam(c), c.req.valid('json'))),
  );

  // ── 채팅 신고·이용 제한 (D-152, D-153): 사용자끼리의 차단과 별개로 운영자가 거는 제한 ──
  app.get('/chat-reports', zValidator('query', z.object({ ...paging, status: z.enum([...REPORT_STATUSES, 'open']).optional() }), onInvalid), async (c) => c.json(await listChatReports(c.req.valid('query'))));

  app.patch(
    '/chat-reports/:id',
    zValidator('json', z.object({ status: z.enum(['reviewing', 'resolved', 'rejected']), note: z.string().trim().max(MODERATION_REASON_MAX).default('') }), onInvalid),
    async (c) => c.json(await updateChatReport(currentUser(c), idParam(c), c.req.valid('json'))),
  );

  app.get(
    '/restrictions',
    zValidator('query', z.object({ ...paging, active: z.enum(['1', 'true']).optional().transform((v) => v !== undefined), userId: z.string().max(40).optional() }), onInvalid),
    async (c) => c.json(await listRestrictions(c.req.valid('query'))),
  );

  /** 채팅 이용 제한 걸기 (사유 필수). reportId 를 주면 그 신고를 조치 완료로 닫는다 */
  app.post(
    '/users/:id/restrictions',
    zValidator('json', z.object({ kind: z.literal('chat').default('chat'), duration: z.enum(Object.keys(RESTRICTION_DURATIONS) as [keyof typeof RESTRICTION_DURATIONS, ...(keyof typeof RESTRICTION_DURATIONS)[]]), reason, reportId: z.string().max(40).optional() }), onInvalid),
    async (c) => c.json(await restrictUser(currentUser(c), idParam(c), c.req.valid('json')), 201),
  );

  app.post('/restrictions/:id/lift', zValidator('json', z.object({ reason }), onInvalid), async (c) => c.json(await liftRestriction(currentUser(c), idParam(c), c.req.valid('json').reason)));

  /** 관리자 조치 이력 (모든 관리자의 것). 읽기만 할 수 있다 */
  app.get(
    '/actions',
    zValidator('query', z.object({ ...paging, targetType: z.enum(ADMIN_ACTION_TARGETS).optional(), targetId: z.string().max(80).optional() }), onInvalid),
    async (c) => c.json(await listActions(c.req.valid('query'))),
  );

  return app;
}
