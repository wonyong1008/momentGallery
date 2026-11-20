// 친구·차단·따라가기·초대·채팅 신고 API (D-147~D-156). /api 아래에 붙는다.
// /api 전체에 걸리지 않게 미들웨어는 라우트마다 건다 (app.use 를 쓰지 않는다).
// 친구 관계를 만드는 것(요청·수락)과 남에게 닿는 것(초대·채팅 신고)은 이메일 인증을 마친 회원만, 나를 지키는 것(거절·취소·끊기·차단)은 로그인만 있으면 된다.
import { zValidator } from '@hono/zod-validator';
import { Hono } from 'hono';
import { z } from 'zod';
import { CHAT_REPORT_REASONS, REPORT_DETAIL_MAX } from '@gallery-town/shared';
import { reportChat } from '../chatModeration';
import {
  acceptInvite,
  answerFriendRequest,
  blockUser,
  cancelFriendRequest,
  declineInvite,
  followFriend,
  inviteFriend,
  listBlocks,
  listFriends,
  relationTo,
  removeFriend,
  sendFriendRequest,
  unblockUser,
} from '../friends';
import { currentUser, requireAuth, requireVerified, type AppEnv } from '../session';
import { onInvalid } from '../validation';

const handleBody = z.object({ handle: z.string().trim().min(1, { error: '공개 ID 를 입력해 주세요.' }).max(40) });
const blockBody = z.union([handleBody, z.object({ messageId: z.string().min(1).max(80) })]);
const chatReportBody = z.object({
  messageId: z.string().min(1).max(80),
  reason: z.enum(CHAT_REPORT_REASONS, { error: '신고 사유를 골라 주세요.' }),
  detail: z.string().trim().max(REPORT_DETAIL_MAX, { error: `설명은 ${REPORT_DETAIL_MAX}자까지 쓸 수 있습니다.` }).default(''),
});
const inviteId = (id: string) => id.slice(0, 80);

export function friendRoutes() {
  const app = new Hono<AppEnv>();

  /** 친구 목록(접속 상태·있는 곳)과 받은·보낸 요청 */
  app.get('/friends', requireAuth, async (c) => c.json(await listFriends(currentUser(c))));

  /** @아이디로 친구 요청. 상대가 먼저 보낸 요청이 있으면 바로 친구가 된다 */
  app.post('/friends/requests', requireVerified, zValidator('json', handleBody, onInvalid), async (c) => c.json(await sendFriendRequest(currentUser(c), c.req.valid('json').handle), 201));
  app.post('/friends/requests/:id/accept', requireVerified, async (c) => c.json(await answerFriendRequest(currentUser(c), c.req.param('id'), true)));
  app.post('/friends/requests/:id/decline', requireAuth, async (c) => c.json(await answerFriendRequest(currentUser(c), c.req.param('id'), false)));
  /** 보낸 요청 취소 */
  app.delete('/friends/requests/:id', requireAuth, async (c) => {
    await cancelFriendRequest(currentUser(c), c.req.param('id'));
    return c.body(null, 204);
  });

  /** 공개 프로필에서 본 나와 그 사람의 관계 */
  app.get('/friends/relation/:handle', requireAuth, async (c) => c.json(await relationTo(currentUser(c), decodeURIComponent(c.req.param('handle')))));

  /** 친구 끊기 */
  app.delete('/friends/:id', requireAuth, async (c) => {
    await removeFriend(currentUser(c), c.req.param('id'));
    return c.body(null, 204);
  });

  /** 친구가 있는 채널로 따라가기: 그 채널의 1회용 입장권 (D-155) */
  app.post('/friends/:id/follow', requireAuth, async (c) => c.json(await followFriend(currentUser(c), c.req.param('id'))));

  /** 내가 있는 채널로 친구 초대 (D-156) */
  app.post('/friends/:id/invite', requireVerified, async (c) => c.json(await inviteFriend(currentUser(c), c.req.param('id')), 201));

  /** 받은 초대 수락(입장권)·거절 */
  app.post('/invites/:id/accept', requireAuth, async (c) => c.json(await acceptInvite(currentUser(c), inviteId(c.req.param('id')))));
  app.post('/invites/:id/decline', requireAuth, (c) => {
    declineInvite(currentUser(c), inviteId(c.req.param('id')));
    return c.body(null, 204);
  });

  /** 차단 목록·차단(공개 ID 또는 받은 채팅 글로)·해제 */
  app.get('/blocks', requireAuth, async (c) => c.json({ blocks: await listBlocks(currentUser(c)) }));
  app.post('/blocks', requireAuth, zValidator('json', blockBody, onInvalid), async (c) => c.json(await blockUser(currentUser(c), c.req.valid('json')), 201));
  app.delete('/blocks/:id', requireAuth, async (c) => {
    await unblockUser(currentUser(c), c.req.param('id'));
    return c.body(null, 204);
  });

  /** 채팅 신고: 받은 글만, 15분 안에 (D-152) */
  app.post('/chat/reports', requireVerified, zValidator('json', chatReportBody, onInvalid), async (c) => c.json(await reportChat(currentUser(c), c.req.valid('json')), 201));

  return app;
}
