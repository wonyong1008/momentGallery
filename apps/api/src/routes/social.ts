// 소셜 API: 작품 좋아요·댓글, 전시관 방명록, 글 지우기·신고 (D-112~D-118). /api 아래에 붙는다.
// 읽기는 누구나(전시관·작품을 볼 수 있으면), 좋아요는 로그인한 회원, 글쓰기·신고는 이메일 인증을 마친 회원.
import { zValidator } from '@hono/zod-validator';
import { Hono } from 'hono';
import { z } from 'zod';
import { COMMENT_REPORT_REASONS, COMMENT_RULES, REPORT_DETAIL_MAX } from '@gallery-town/shared';
import { requireViewableGallery } from '../galleryData';
import { artworkSocial, createComment, deleteComment, listComments, reportComment, requireArtworkTarget, setLike } from '../social';
import { conflict } from '../lib/errors';
import { currentUser, requireAuth, requireVerified, type AppEnv } from '../session';
import { onInvalid } from '../validation';

const pageQuery = z.object({
  cursor: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(COMMENT_RULES.pageSizeMax).default(COMMENT_RULES.pageSize),
});
// 길이는 다듬은 뒤(social.ts)에 다시 본다. 여기서는 터무니없이 긴 본문만 막는다
const bodySchema = z.object({ body: z.string({ error: '내용을 입력해 주세요.' }).max(COMMENT_RULES.bodyMax * 4, { error: `${COMMENT_RULES.bodyMax}자까지 쓸 수 있습니다.` }) });
const reportSchema = z.object({
  reason: z.enum(COMMENT_REPORT_REASONS, { error: '신고 사유를 골라 주세요.' }),
  detail: z.string().trim().max(REPORT_DETAIL_MAX, { error: `설명은 ${REPORT_DETAIL_MAX}자까지 쓸 수 있습니다.` }).default(''),
});

export function socialRoutes() {
  const app = new Hono<AppEnv>();

  /** 작품의 좋아요·댓글·조회 수와 내가 좋아요를 눌렀는지 */
  app.get('/artworks/:id/social', async (c) => {
    const user = c.get('user');
    return c.json(await artworkSocial(await requireArtworkTarget(c.req.param('id'), user), user));
  });

  /** 좋아요 누르기 / 취소. 여러 번 보내도 한 번 누른(취소한) 것과 같다 */
  app.put('/artworks/:id/like', requireAuth, async (c) => {
    const user = currentUser(c);
    return c.json(await setLike(await requireArtworkTarget(c.req.param('id'), user), user, true));
  });
  app.delete('/artworks/:id/like', requireAuth, async (c) => {
    const user = currentUser(c);
    return c.json(await setLike(await requireArtworkTarget(c.req.param('id'), user), user, false));
  });

  app.get('/artworks/:id/comments', zValidator('query', pageQuery, onInvalid), async (c) => {
    const user = c.get('user');
    const target = await requireArtworkTarget(c.req.param('id'), user);
    return c.json(await listComments({ kind: 'artwork', gallery: target.gallery, artworkId: target.artwork.id }, user, c.req.valid('query')));
  });

  app.post('/artworks/:id/comments', requireVerified, zValidator('json', bodySchema, onInvalid), async (c) => {
    const user = currentUser(c);
    const target = await requireArtworkTarget(c.req.param('id'), user);
    if (!target.active) throw conflict('ARTWORK_UNAVAILABLE', '숨겨진 작품에는 좋아요와 댓글을 남길 수 없습니다.');
    return c.json(await createComment({ kind: 'artwork', gallery: target.gallery, artworkId: target.artwork.id }, user, c.req.valid('json').body), 201);
  });

  /** 방명록: 전시관 전체에 남기는 글. 글을 남겨도 방문 수는 달라지지 않는다 (행동 이벤트를 만들지 않는다) */
  app.get('/galleries/:id/guestbook', zValidator('query', pageQuery, onInvalid), async (c) => {
    const user = c.get('user');
    const gallery = await requireViewableGallery(c.req.param('id'), user);
    return c.json(await listComments({ kind: 'guestbook', gallery, artworkId: null }, user, c.req.valid('query')));
  });

  app.post('/galleries/:id/guestbook', requireVerified, zValidator('json', bodySchema, onInvalid), async (c) => {
    const user = currentUser(c);
    const gallery = await requireViewableGallery(c.req.param('id'), user);
    return c.json(await createComment({ kind: 'guestbook', gallery, artworkId: null }, user, c.req.valid('json').body), 201);
  });

  /** 글 지우기: 작성자 또는 전시관 주인 */
  app.delete('/comments/:id', requireAuth, async (c) => {
    await deleteComment(c.req.param('id'), currentUser(c));
    return c.body(null, 204);
  });

  app.post('/comments/:id/reports', requireVerified, zValidator('json', reportSchema, onInvalid), async (c) => c.json(await reportComment(c.req.param('id'), currentUser(c), c.req.valid('json')), 201));

  return app;
}
