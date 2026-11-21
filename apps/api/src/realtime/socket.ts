// 실시간 연결을 받는 곳 (D-129~D-143): HTTP 서버의 upgrade 요청을 WebSocket 으로 바꾸고 Room 허브에 잇는다.
//
// 연결을 받기 **전에**: ① 출처(Origin)가 허용 목록에 있는가 ② 세션 쿠키의 회원 (없으면 손님) ③ 접속 주소별 연결 수.
// Room 에 들어갈 **때마다** (연결은 하나를 계속 쓰지만 권한은 매번 다시 본다):
//   · 회원이면 그 세션이 아직 살아 있는가 (로그아웃·만료·무효화됐으면 연결을 끝낸다)
//   · 광장: 누구나 · 거리: 저장된 거리 배정이고 지금 또는 바로 전 기간의 것 · 전시관: HTTP API 와 같은 `canView`
// 맺어 둔 연결도 그대로 믿지 않는다: 로그아웃·비밀번호 변경은 바로(hooks), 그 밖의 만료·무효화와 전시관의 공개 범위는 1분마다 다시 확인한다.
// 전시관의 공개 범위가 바뀌면 바로(hooks) 그 Room 의 사람을 다시 확인해 볼 수 없게 된 사람을 내보내고(`denied gone`),
// 그 순간 들어오던 사람의 입장 확인도 다시 한다 (D-144). 거리 Room 은 다시 확인하지 않는다 — 있던 사람은 보던 배정에 그대로 남는다 (D-146).
// 브라우저가 보낸 사용자 ID·이름·권한은 어디에서도 읽지 않는다.
import { randomBytes } from 'node:crypto';
import type { IncomingMessage, Server } from 'node:http';
import type { Duplex } from 'node:stream';
import { and, eq, gt, inArray, isNull, or } from 'drizzle-orm';
import { WebSocketServer, type WebSocket } from 'ws';
import {
  CATEGORY_SLUGS,
  CLOSE_CODES,
  REALTIME_PATH,
  REALTIME_RULES,
  gallerySpace,
  normalizeFurniture,
  parseStreetAssignmentId,
  plazaSpace,
  streetPeriodOpen,
  roomBaseOf,
  streetSpace,
  type DeniedReason,
  type RoomTarget,
  type SceneSpace,
} from '@gallery-town/shared';
import { db } from '../db/client';
import { resolveClientIp, trustedProxies } from '../lib/clientIp';
import { galleries, galleryLayouts, userBlocks, userRestrictions } from '../db/schema';
import { env } from '../env';
import { acceptedFriendIds, canViewGallery, canViewKnowing } from '../galleryData';
import { SESSION_COOKIE, liveSessions, userOfSessionToken } from '../session';
import { RealtimeHub, type HubStats, type Identity, type MemberState } from './hub';
import { realtimeHooks } from './hooks';

/** 보내지 못하고 쌓인 양이 이만큼이면(느린 연결) 끊는다 */
const MAX_BUFFERED_BYTES = 512 * 1024;

function reject(socket: Duplex, status: number, text: string): void {
  socket.write(`HTTP/1.1 ${status} ${text}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
  socket.destroy();
}

function cookieOf(req: IncomingMessage, name: string): string | undefined {
  for (const part of (req.headers.cookie ?? '').split(';')) {
    const eqAt = part.indexOf('=');
    if (eqAt > 0 && part.slice(0, eqAt).trim() === name) return decodeURIComponent(part.slice(eqAt + 1).trim());
  }
  return undefined;
}

// 광장과 거리의 공간은 자료와 무관하게 늘 같다
const PLAZA_SPACE = plazaSpace();
const STREET_SPACE = streetSpace();

/** 전시관과 그 가구 (없으면 undefined) */
async function findGallery(id: string) {
  const [row] = await db
    .select({ id: galleries.id, ownerId: galleries.ownerId, visibility: galleries.visibility, layout: galleryLayouts.layoutData })
    .from(galleries)
    .leftJoin(galleryLayouts, eq(galleryLayouts.galleryId, galleries.id))
    .where(eq(galleries.id, id))
    .limit(1);
  return row;
}
const spaceOfGallery = (g: { layout: { furniture?: unknown } | null }): SceneSpace => gallerySpace(normalizeFurniture(g.layout?.furniture));

/**
 * 회원의 차단 관계(내가 건 것 + 나에게 걸린 것)와 지금 걸려 있는 채팅 이용 제한 (D-148, D-153).
 * 연결을 받을 때 한 번 읽고, 바뀌면 훅(blocksChanged·chatRestrictionChanged)으로 고친다.
 */
export async function memberStateOf(userId: string, now = new Date()): Promise<MemberState> {
  const rows = await db
    .select({ blocker: userBlocks.blockerId, blocked: userBlocks.blockedId })
    .from(userBlocks)
    .where(or(eq(userBlocks.blockerId, userId), eq(userBlocks.blockedId, userId)));
  const restrictions = await db
    .select({ endsAt: userRestrictions.endsAt })
    .from(userRestrictions)
    .where(and(eq(userRestrictions.userId, userId), eq(userRestrictions.kind, 'chat'), isNull(userRestrictions.liftedAt), or(isNull(userRestrictions.endsAt), gt(userRestrictions.endsAt, now))));
  const chatUntil = restrictions.length === 0 ? null : restrictions.some((r) => r.endsAt === null) ? Infinity : Math.max(...restrictions.map((r) => r.endsAt!.getTime()));
  return { blocks: rows.map((r) => (r.blocker === userId ? r.blocked : r.blocker)), chatUntil };
}

type Access = { ok: true; base: string; space: SceneSpace } | { ok: false; reason: DeniedReason };

/**
 * 들어가도 되는 곳인지 (Room 을 바꿀 때마다 부른다).
 * 거리: Room 키가 `<주제>:<기간>` 이고 지금 기간이거나 바로 전 기간의 것이어야 한다 — 기간이 바뀐 뒤에도 거리에 남아 있던 사람은
 * 보던 Room 에 다시 이을 수 있고, 더 오래된 키로는 Room 을 만들 수 없다. 건물 구성은 사람마다 다르고 Room 과 무관하다 (D-170).
 */
export async function authorize(target: RoomTarget, userId: string | null, now = new Date()): Promise<Access> {
  if (target.kind === 'plaza') return { ok: true, base: roomBaseOf(target), space: PLAZA_SPACE };
  if (target.kind === 'street') {
    const parsed = parseStreetAssignmentId(target.assignmentId);
    if (!parsed || !(CATEGORY_SLUGS as readonly string[]).includes(parsed.category)) return { ok: false, reason: 'gone' };
    if (!streetPeriodOpen(parsed.periodKey, now)) return { ok: false, reason: 'gone' };
    // 0.17.3 (D-170): 건물 구성은 사람마다 다르고 Room 키(`<주제>:<기간>`)와 무관하다 — 저장된 배정이 없어도 지금·앞 기간의 키면 들어간다
    return { ok: true, base: roomBaseOf(target), space: STREET_SPACE };
  }
  const gallery = await findGallery(target.galleryId);
  // 없는 전시관과 볼 수 없는 전시관은 같은 답
  if (!gallery || !(await canViewGallery(gallery, userId))) return { ok: false, reason: 'gone' };
  return { ok: true, base: roomBaseOf(target), space: spaceOfGallery(gallery) };
}

export interface Realtime {
  hub: RealtimeHub;
  /** 맺어 둔 연결의 세션과 전시관 접근 권한을 다시 확인한다 (타이머가 1분마다 부른다) */
  revalidate(): Promise<void>;
  /** 이 서버가 거리 배정의 기간을 정할 때 쓰는 시각 */
  now(): Date;
  /** 연결이 살아 있는지 묻고, 지난번 물음에 답하지 않은 연결을 끊는다 (타이머가 20초마다 부른다) */
  heartbeat(): void;
  close(): Promise<void>;
}

/** 지금 떠 있는 실시간 서버 (관리자 통계가 쓴다). HTTP 서버에 붙이기 전이나 테스트에서는 null */
let current: Realtime | null = null;
export const realtime = {
  stats: (): HubStats | null => current?.hub.stats() ?? null,
  /** 그 Room 에 지금 들어와 있는 실제 사람 수 (NPC 는 없다). 이름은 `plaza`·`street:<배정 ID>`·`gallery:<전시관 ID>` */
  count: (base: string): number => current?.hub.count(base) ?? 0,
  /** 친구·초대·채팅 신고가 쓰는 허브 (실시간 서버가 붙기 전이면 null — 모두 오프라인으로 본다) */
  hub: (): RealtimeHub | null => current?.hub ?? null,
  /** 실시간 서버의 시각 (거리 배정의 기간). 친구 목록이 입장 확인과 같은 시각으로 "따라갈 수 있는지"를 정한다 */
  now: (): Date => current?.now() ?? new Date(),
};

export interface RealtimeOptions {
  /** 지금 시각 (거리 배정의 기간을 정한다). 테스트가 6시간 경계를 기다리지 않고 넘기는 데 쓴다 */
  now?: () => Date;
}

export function attachRealtime(server: Server, options: RealtimeOptions = {}): Realtime {
  const clock = options.now ?? (() => new Date());
  const sockets = new Map<string, WebSocket>();
  const alive = new Map<string, boolean>();
  /**
   * 전시관의 접근 권한이 바뀔 때마다 오른다 (D-144). 입장 확인(DB 조회)을 하는 사이에 이 값이 바뀌었으면 확인을 다시 한다 —
   * "공개일 때 확인을 시작해 비공개가 된 뒤에 들어오는" 틈을 막는다. 훅은 DB 가 바뀐 뒤에 불리므로 다시 한 확인은 새 값을 본다
   */
  let accessEpoch = 0;
  const hub = new RealtimeHub(
    {
      send(connId, data) {
        const ws = sockets.get(connId);
        if (!ws || ws.readyState !== ws.OPEN) return;
        if (ws.bufferedAmount > MAX_BUFFERED_BYTES) return ws.terminate();
        ws.send(data);
      },
      close(connId, code, reason) {
        sockets.get(connId)?.close(code, reason);
      },
    },
    Date.now,
    () => randomBytes(8).toString('hex'),
    // 입장권·초대·글 ID 도 추측할 수 없는 값으로 (기본값은 테스트용 Math.random)
    (kind) => `${kind}-${randomBytes(12).toString('base64url')}`,
  );
  // 압축은 끈다 (메시지가 작고, 연결마다 압축 상태를 두면 메모리가 든다)
  const wss = new WebSocketServer({ noServer: true, maxPayload: REALTIME_RULES.maxMessageBytes, perMessageDeflate: false });

  const onUpgrade = (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    if (url.pathname !== REALTIME_PATH) return reject(socket, 404, 'Not Found');
    socket.on('error', () => socket.destroy());
    void (async () => {
      // ① 출처. 브라우저는 WebSocket 연결에 Origin 을 반드시 붙인다 — 없거나 목록 밖이면 받지 않는다
      const origin = req.headers.origin;
      if (!origin || !env.webOrigins.includes(origin)) return reject(socket, 403, 'Forbidden');
      // 주소별 연결 수를 DB 를 보기 전에 먼저 — 넘친 연결 요청이 세션 조회를 일으키지 않게 (아래에서 한 번 더 본다)
      // 실제 클라이언트 주소: 믿는 프록시를 거친 연결에서만 X-Forwarded-For 를 읽는다 (D-163)
      const address = resolveClientIp(req.socket.remoteAddress, req.headers['x-forwarded-for'], trustedProxies());
      if (hub.admission(address)) return wss.handleUpgrade(req, socket, head, (ws) => ws.close(CLOSE_CODES.busy, 'busy'));
      // ② 누구인가: 세션 쿠키로만 정한다 (없거나 틀리면 손님)
      const session = await userOfSessionToken(cookieOf(req, SESSION_COOKIE));
      const identity: Identity = session
        ? { kind: 'member', userId: session.user.id, sessionId: session.sessionId, name: session.user.nickname, handle: session.user.handle ?? null, verified: session.user.emailVerifiedAt !== null }
        : { kind: 'guest' };
      const state = session ? await memberStateOf(session.user.id) : undefined;
      const userId = session?.user.id ?? null;
      wss.handleUpgrade(req, socket, head, (ws) => {
        // ③ 주소별 연결 수: 이유를 알 수 있게 연결을 받은 뒤 바로 닫는다 (HTTP 로 거절하면 브라우저는 이유를 볼 수 없다)
        if (hub.admission(address)) return ws.close(CLOSE_CODES.busy, 'busy');
        const connId = randomBytes(8).toString('hex');
        sockets.set(connId, ws);
        alive.set(connId, true);
        hub.connect(connId, identity, address, state);
        // 다시 이은 탭도 아직 답하지 않은 초대를 받는다
        if (identity.kind === 'member') for (const invite of hub.pendingInvites(identity.userId)) ws.send(JSON.stringify({ t: 'invite', invite }));
        // 입장 요청은 온 순서대로 하나씩 확인한다 (앞의 확인이 늦게 끝나 뒤의 것을 덮어쓰지 않게)
        let chain: Promise<void> = Promise.resolve();
        ws.on('message', (data, isBinary) => {
          // 글자 메시지만 받는다
          if (isBinary) return ws.close(CLOSE_CODES.invalid, 'invalid');
          const request = hub.receive(connId, data.toString());
          if (!request) return;
          chain = chain
            .then(async () => {
              // 회원이면 Room 을 바꿀 때마다 세션이 살아 있는지 다시 본다
              if (identity.kind === 'member' && !(await liveSessions([identity.sessionId])).has(identity.sessionId)) {
                hub.closeMembers((m) => m.sessionId === identity.sessionId);
                return;
              }
              let access: Access;
              let tries = 0;
              for (;;) {
                const epoch = accessEpoch;
                access = await authorize(request.room, userId, clock());
                if (epoch === accessEpoch || !access.ok || request.room.kind !== 'gallery') break;
                // 확인하는 사이에 어느 전시관의 접근 권한이 바뀌었다: 다시 확인한다. 계속 바뀌기만 하면 들이지 않는다
                if (++tries >= 3) {
                  access = { ok: false, reason: 'gone' };
                  break;
                }
              }
              // 여기서부터 enter 까지는 한 번에 이어진다 (그사이에 권한이 바뀔 틈이 없다)
              if (access.ok) hub.enter(connId, request.seq, access.base, access.space);
              else hub.deny(connId, request.seq, access.reason);
            })
            .catch((err: unknown) => {
              console.error('[realtime] 입장을 확인하지 못했습니다:', err);
              hub.deny(connId, request.seq, 'gone');
            });
        });
        ws.on('pong', () => alive.set(connId, true));
        const gone = () => {
          sockets.delete(connId);
          alive.delete(connId);
          hub.disconnect(connId);
        };
        ws.on('close', gone);
        ws.on('error', () => ws.terminate());
      });
    })().catch((err: unknown) => {
      console.error('[realtime] 연결을 받지 못했습니다:', err);
      reject(socket, 500, 'Internal Server Error');
    });
  };
  server.on('upgrade', onUpgrade);

  /** 전시관이 지워졌거나 공개 범위·가구가 바뀐 뒤: 볼 수 없게 된 사람을 내보내고, 공간(이동 검증·입장 자리)을 새로 읽는다 */
  const galleryChanged = async (galleryId: string) => {
    const base = roomBaseOf({ kind: 'gallery', galleryId });
    if (hub.count(base) === 0) return;
    const gallery = await findGallery(galleryId);
    // 친구 공개면 주인의 친구 목록을 한 번 읽어 들어와 있는 사람마다 본다 (D-168)
    const friends = gallery?.visibility === 'friends' ? await acceptedFriendIds(gallery.ownerId) : new Set<string>();
    await hub.revalidate(base, (userId) => Boolean(gallery && canViewKnowing(gallery, userId, userId !== null && friends.has(userId))));
    if (gallery) hub.setSpace(base, spaceOfGallery(gallery));
  };

  /** 맺어 둔 연결을 다시 확인한다: 끝난 세션의 연결을 끊고, 전시관 Room 의 접근 권한을 다시 본다 */
  const revalidate = async () => {
    const sessionIds = hub.memberSessions();
    if (sessionIds.length) {
      const live = await liveSessions(sessionIds);
      hub.closeMembers((m) => !live.has(m.sessionId));
    }
    for (const base of hub.activeBases()) if (base.startsWith('gallery:')) await galleryChanged(base.slice('gallery:'.length));
  };

  const logError = (what: string) => (err: unknown) => console.error(`[realtime] ${what}:`, err);
  realtimeHooks.sessionEnded = (sessionId) => void hub.closeMembers((m) => m.sessionId === sessionId);
  realtimeHooks.userSessionsEnded = (userId, keep) => void hub.closeMembers((m) => m.userId === userId && m.sessionId !== keep);
  realtimeHooks.galleryChanged = (galleryId) => {
    accessEpoch++;
    void galleryChanged(galleryId).catch(logError('전시관 접근 다시 확인 실패'));
  };
  // 친구 관계가 끝났다(끊기·차단): 두 사람의 친구 공개 전시관에 들어와 있는 사람을 다시 확인한다 (D-168)
  realtimeHooks.friendshipEnded = (a, b) => {
    accessEpoch++;
    const open = hub.activeBases().filter((base) => base.startsWith('gallery:')).map((base) => base.slice('gallery:'.length));
    if (!open.length) return;
    void db
      .select({ id: galleries.id })
      .from(galleries)
      .where(and(inArray(galleries.id, open), inArray(galleries.ownerId, [a, b]), eq(galleries.visibility, 'friends')))
      .then((rows) => Promise.all(rows.map((r) => galleryChanged(r.id))))
      .catch(logError('친구 공개 전시관 다시 확인 실패'));
  };
  realtimeHooks.galleryContentChanged = (galleryId) => void hub.notifyChanged(roomBaseOf({ kind: 'gallery', galleryId }));
  realtimeHooks.blocksChanged = (a, b, blocked) => hub.setBlocked(a, b, blocked);
  realtimeHooks.chatRestrictionChanged = (userId, until) => hub.setChatRestriction(userId, until);
  realtimeHooks.memberVerified = (userId) => hub.setVerified(userId);
  realtimeHooks.accountDeleted = (userId) => void hub.forgetUser(userId);
  realtimeHooks.friendsChanged = (userIds) => {
    for (const id of userIds) hub.notifyUser(id, { t: 'social', kind: 'friends' });
  };

  // 바뀐 위치 내보내기 (인스턴스별로 묶어서)
  const ticker = setInterval(() => hub.tick(), REALTIME_RULES.tickMs);
  // 살아 있는지 확인 (프로토콜의 ping 프레임 — 브라우저는 알아서 pong 으로 답한다): 지난번 물음에 답이 없으면 끊는다.
  // 반쯤 끊긴 연결이 Room 에 남아 있지 않게 한다 — 그 사람이 마지막이었다면 Room 도 함께 없어진다.
  // 브라우저가 서버를 살피는 것은 이것과 별개다 (메시지 `ping` → `pong`, D-145)
  const beat = () => {
    hub.sweep();
    for (const [connId, ws] of sockets) {
      if (!alive.get(connId)) {
        hub.dropIdle(connId);
        ws.terminate();
        continue;
      }
      alive.set(connId, false);
      ws.ping();
    }
  };
  const heartbeat = setInterval(beat, REALTIME_RULES.heartbeatMs);
  const checker = setInterval(() => void revalidate().catch(logError('연결 다시 확인 실패')), REALTIME_RULES.revalidateMs);
  ticker.unref();
  heartbeat.unref();
  checker.unref();

  const self: Realtime = {
    hub,
    revalidate,
    now: clock,
    heartbeat: beat,
    async close() {
      clearInterval(ticker);
      clearInterval(heartbeat);
      clearInterval(checker);
      server.off('upgrade', onUpgrade);
      realtimeHooks.sessionEnded = () => {};
      realtimeHooks.userSessionsEnded = () => {};
      realtimeHooks.galleryChanged = () => {};
      realtimeHooks.galleryContentChanged = () => {};
      realtimeHooks.friendshipEnded = () => {};
      realtimeHooks.blocksChanged = () => {};
      realtimeHooks.chatRestrictionChanged = () => {};
      realtimeHooks.friendsChanged = () => {};
      realtimeHooks.memberVerified = () => {};
      realtimeHooks.accountDeleted = () => {};
      // 서버가 내려간다는 것을 알 수 있게 정상 종료 코드(1001)로 닫는다 — 브라우저는 다시 잇는다
      for (const ws of sockets.values()) ws.close(1001, 'server shutting down');
      await new Promise<void>((resolve) => wss.close(() => resolve()));
      for (const ws of sockets.values()) ws.terminate();
      if (current === self) current = null;
    },
  };
  current = self;
  return self;
}
