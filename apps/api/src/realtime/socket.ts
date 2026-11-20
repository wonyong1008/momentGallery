// 실시간 연결을 받는 곳 (D-129~D-134): HTTP 서버의 upgrade 요청을 WebSocket 으로 바꾸고 Room 허브에 잇는다.
// 연결을 받기 **전에** 서버가 확인하는 것:
//   ① 출처(Origin)가 허용 목록에 있는가 — 다른 사이트의 페이지가 방문자의 쿠키로 연결하지 못하게
//   ② 세션 쿠키의 회원 (없으면 손님). 브라우저가 보낸 사용자 ID·이름은 어디에서도 읽지 않는다
//   ③ 그 사람이 그 전시관을 볼 수 있는가 — HTTP API 와 같은 `canView` (비공개는 주인만, 링크 공개는 주소를 아는 사람)
//   ④ 접속 주소별 연결 수와 Room 인원
import { randomBytes } from 'node:crypto';
import type { IncomingMessage, Server } from 'node:http';
import type { Duplex } from 'node:stream';
import { eq } from 'drizzle-orm';
import { WebSocketServer, type WebSocket } from 'ws';
import { CLOSE_CODES, REALTIME_PATH, REALTIME_RULES } from '@gallery-town/shared';
import { db } from '../db/client';
import { galleries, type UserRow } from '../db/schema';
import { env } from '../env';
import { canView } from '../galleryData';
import { SESSION_COOKIE, userOfSessionToken } from '../session';
import { isIdLike } from '../validation';
import { RealtimeHub, type HubStats, type Identity } from './hub';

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

async function findGallery(id: string) {
  const [row] = await db.select({ id: galleries.id, ownerId: galleries.ownerId, visibility: galleries.visibility }).from(galleries).where(eq(galleries.id, id)).limit(1);
  return row;
}

export interface Realtime {
  hub: RealtimeHub;
  /** 전시관이 지워졌거나 공개 범위가 바뀐 뒤: 더는 볼 수 없는 연결을 내보낸다 */
  galleryChanged(galleryId: string): Promise<void>;
  close(): Promise<void>;
}

/** 지금 떠 있는 실시간 서버 (라우트와 관리자 통계가 쓴다). HTTP 서버에 붙이기 전이나 테스트에서는 null */
let current: Realtime | null = null;
export const realtime = {
  /** 전시관을 고치거나 지운 라우트가 부른다. 실시간 서버가 없으면 아무 일도 하지 않는다 */
  galleryChanged: (galleryId: string): void => {
    void current?.galleryChanged(galleryId).catch((err: unknown) => console.error('[realtime] 접근 다시 확인 실패:', err));
  },
  stats: (): HubStats | null => current?.hub.stats() ?? null,
  /** 그 전시관에 지금 들어와 있는 실제 사람 수 (NPC 는 없다) */
  count: (galleryId: string): number => current?.hub.count(galleryId) ?? 0,
};

export function attachRealtime(server: Server): Realtime {
  const sockets = new Map<string, WebSocket>();
  const alive = new Map<string, boolean>();
  const hub = new RealtimeHub({
    send(connId, data) {
      const ws = sockets.get(connId);
      if (!ws || ws.readyState !== ws.OPEN) return;
      if (ws.bufferedAmount > MAX_BUFFERED_BYTES) return ws.terminate();
      ws.send(data);
    },
    close(connId, code, reason) {
      sockets.get(connId)?.close(code, reason);
    },
  });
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
      // ② 누구인가: 세션 쿠키로만 정한다
      const galleryId = url.searchParams.get('gallery') ?? '';
      if (!isIdLike(galleryId)) return reject(socket, 404, 'Not Found');
      const user: UserRow | null = await userOfSessionToken(cookieOf(req, SESSION_COOKIE));
      // ③ 볼 수 있는 전시관인가 (없는 전시관과 볼 수 없는 전시관은 같은 답)
      const gallery = await findGallery(galleryId);
      if (!gallery || !canView(gallery, user)) return reject(socket, 404, 'Not Found');
      const address = req.socket.remoteAddress ?? 'unknown';
      const identity: Identity = user ? { kind: 'member', userId: user.id, name: user.nickname, handle: user.handle ?? null } : { kind: 'guest' };
      wss.handleUpgrade(req, socket, head, (ws) => {
        // ④ 인원: 이유를 알 수 있게 연결을 받은 뒤 바로 닫는다 (HTTP 로 거절하면 브라우저는 이유를 볼 수 없다)
        const full = hub.admission(gallery.id, address);
        if (full) return ws.close(CLOSE_CODES[full], full);
        const connId = randomBytes(8).toString('hex');
        sockets.set(connId, ws);
        alive.set(connId, true);
        hub.connect(connId, gallery.id, identity, address);
        ws.on('message', (data, isBinary) => {
          // 글자 메시지만 받는다
          if (isBinary) return ws.close(CLOSE_CODES.invalid, 'invalid');
          hub.receive(connId, data.toString());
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

  // 바뀐 위치 내보내기 (Room 별로 묶어서)
  const ticker = setInterval(() => hub.tick(), REALTIME_RULES.tickMs);
  // 살아 있는지 확인: 지난번 물음에 답이 없으면 끊는다. 입장하지 않은 연결도 여기서 정리한다
  const heartbeat = setInterval(() => {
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
  }, REALTIME_RULES.heartbeatMs);
  ticker.unref();
  heartbeat.unref();

  const self: Realtime = {
    hub,
    async galleryChanged(galleryId) {
      const gallery = await findGallery(galleryId);
      await hub.revalidate(galleryId, (userId) => Boolean(gallery && canView(gallery, userId ? { id: userId } : null)));
    },
    async close() {
      clearInterval(ticker);
      clearInterval(heartbeat);
      server.off('upgrade', onUpgrade);
      for (const ws of sockets.values()) ws.terminate();
      await new Promise<void>((resolve) => wss.close(() => resolve()));
      if (current === self) current = null;
    },
  };
  current = self;
  return self;
}
