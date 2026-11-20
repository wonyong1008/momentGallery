// 실시간 접속 (D-129~D-136): 지금 들어와 있는 전시관의 Room 에 WebSocket 하나로 이어, 내 모습을 보내고 다른 사람의 모습을 받는다.
//
// - 연결 하나 = 전시관 하나. 전시관을 떠나면 끊는다 (광장·거리는 잇지 않는다).
// - 보내는 것은 내 외형과 위치뿐이다. 내가 누구인지(회원·손님, 이름)는 서버가 세션 쿠키로 정한다.
// - 내 위치는 정해진 간격(초당 10번)으로만, 달라졌을 때만 보낸다 — 렌더링 프레임마다 보내지 않는다.
// - 다른 사람의 움직임은 React 상태가 아니라 이 모듈의 객체에 쌓는다. 화면은 사람이 들어오고 나갈 때만 다시 그려지고
//   (version), 걷는 동안에는 3D 루프가 이 객체를 읽을 뿐이다 — 영상 감상·댓글 입력 중에 화면이 다시 그려지지 않는다.
// - NPC 는 여기에 없다. 이 목록에 있는 것은 서버가 알려 준 실제 사람뿐이다.
import { create } from 'zustand';
import {
  CLOSE_CODES,
  MotionTrack,
  NO_RECONNECT,
  REALTIME_PATH,
  REALTIME_RULES,
  closeReasonOf,
  type AvatarCustomization,
  type MoveMode,
  type PresencePlayer,
  type ServerMessage,
} from '@gallery-town/shared';
import { playerMotion, playerPosition } from '../game/playerState';
import { useGame } from '../store';

export type PresenceStatus =
  /** 잇지 않음 (전시관 밖, 예시 데이터) */
  | 'off'
  | 'connecting'
  /** 입장함 */
  | 'online'
  /** 끊겨서 다시 잇는 중 */
  | 'retrying'
  /** 같은 계정이 다른 탭에서 이 전시관에 들어와 이 탭의 연결이 끝났다 */
  | 'replaced'
  /** 전시관이 가득 찼다 (혼자 관람한다. 자리가 나면 다시 잇는다) */
  | 'full'
  /** 전시관을 더는 볼 수 없다 */
  | 'gone';

interface PresenceState {
  status: PresenceStatus;
  /** 지금 이 전시관에 있는 실제 사람 수 (나 포함). 이어져 있지 않으면 0. NPC 는 세지 않는다 */
  count: number;
  /** 사람이 들어오거나 나갈 때마다 1 씩 오른다 (화면이 목록을 다시 읽는 신호) */
  version: number;
  /** 서버가 정한 내 모습 (손님이면 "손님 ####") */
  me: PresencePlayer | null;
  /** 사용자가 "다시 잇기"를 누를 때마다 오른다 (전시관 장면이 이 값을 보고 연결을 새로 맺는다) */
  retry: number;
}

export const usePresence = create<PresenceState>(() => ({ status: 'off', count: 0, version: 0, me: null, retry: 0 }));

/** 다른 탭에 밀려난 뒤 이 탭에서 다시 잇는다 (그러면 그 탭이 물러난다) */
export const reconnectPresence = (): void => usePresence.setState((s) => ({ retry: s.retry + 1 }));

/** 다른 실제 사용자 한 명 */
export interface RemotePlayer {
  info: PresencePlayer;
  track: MotionTrack;
  /** 들어온 뒤 나타난 정도 0~1, 나가는 중이면 줄어든다 */
  fade: number;
  leaving: boolean;
}

/** 같은 전시관에 있는 다른 사람들 (연결 ID → 사람). 3D 루프가 매 프레임 읽는다 */
export const remotePlayers = new Map<string, RemotePlayer>();

/** 다른 사람들이 지금 그려지는 자리 (NPC 가 비켜 걷는 데 쓴다). three/RemotePlayers 가 매 프레임 채운다 */
export const remotePoints: { x: number; z: number }[] = [];

/** 주고받은 양 (개발 모드의 측정용) */
export const presenceStats = { sentMessages: 0, sentBytes: 0, receivedMessages: 0, receivedBytes: 0, connects: 0 };

/** 서버 시각 − 이 브라우저의 performance.now(). 가장 빨리 도착한 메시지를 기준으로 삼는다 */
let clockOffset = 0;
/** 지금의 서버 시각 추정 (ms) */
export const serverNow = (): number => performance.now() + clockOffset;

const bump = () => usePresence.setState((s) => ({ version: s.version + 1, count: s.me ? 1 + [...remotePlayers.values()].filter((r) => !r.leaving).length : 0 }));

function addRemote(p: PresencePlayer, at: number, appear: boolean): void {
  remotePlayers.set(p.id, { info: p, track: new MotionTrack({ t: at, x: p.x, z: p.z, yaw: p.yaw, m: p.m }), fade: appear ? 0 : 1, leaving: false });
}

/** 나간 사람을 목록에서 뺀다 (사라지는 효과가 끝난 뒤 three/RemotePlayers 가 부른다) */
export function forgetRemote(id: string): void {
  if (remotePlayers.delete(id)) bump();
}

function clearRemotes(): void {
  if (remotePlayers.size === 0) return;
  remotePlayers.clear();
  remotePoints.length = 0;
}

/** 이 탭만 아는 값. 다시 이을 때 서버가 내 이전 연결을 정리하는 데 쓴다 (다른 사람에게 가지 않는다) */
const resumeToken = (() => {
  const bytes = new Uint8Array(18);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
})();

const round3 = (v: number) => Math.round(v * 1000) / 1000;

/**
 * 전시관의 Room 에 잇는다. 돌려주는 함수를 부르면 끊는다 (전시관을 떠날 때).
 * 끊기면 간격을 늘려 가며 다시 잇는다 — 다른 탭에 밀려났거나 전시관이 사라졌을 때는 잇지 않는다.
 */
export function connectRoom(galleryId: string): () => void {
  let ws: WebSocket | null = null;
  let stopped = false;
  let joined = false;
  let attempts = 0;
  let retryTimer = 0;
  let last: { x: number; z: number; yaw: number; m: MoveMode } | null = null;
  let lastAvatar: AvatarCustomization | null = null;

  const send = (msg: unknown) => {
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    const data = JSON.stringify(msg);
    presenceStats.sentMessages++;
    presenceStats.sentBytes += data.length;
    ws.send(data);
  };

  const open = () => {
    if (stopped) return;
    joined = false;
    last = null;
    usePresence.setState((s) => ({ status: s.status === 'retrying' || s.status === 'full' ? s.status : 'connecting' }));
    const scheme = window.location.protocol === 'https:' ? 'wss' : 'ws';
    const socket = new WebSocket(`${scheme}://${window.location.host}${REALTIME_PATH}?gallery=${encodeURIComponent(galleryId)}`);
    ws = socket;
    presenceStats.connects++;
    socket.onopen = () => {
      if (ws !== socket) return;
      lastAvatar = useGame.getState().avatar;
      send({ t: 'hello', avatar: lastAvatar, x: round3(playerPosition.x), z: round3(playerPosition.z), yaw: round3(playerMotion.yaw), resume: resumeToken });
    };
    socket.onmessage = (e) => {
      if (ws !== socket || typeof e.data !== 'string') return;
      presenceStats.receivedMessages++;
      presenceStats.receivedBytes += e.data.length;
      let msg: ServerMessage;
      try {
        msg = JSON.parse(e.data) as ServerMessage;
      } catch {
        return;
      }
      handle(msg);
    };
    socket.onclose = (e) => {
      if (ws !== socket) return;
      ws = null;
      joined = false;
      clearRemotes();
      if (stopped) return;
      const reason = closeReasonOf(e.code);
      if (reason && NO_RECONNECT.includes(reason)) {
        // 다시 이어도 같은 결과이거나(전시관이 사라짐), 다른 탭을 밀어내게 된다(같은 계정) — 잇지 않는다
        usePresence.setState((s) => ({ status: reason === 'replaced' ? 'replaced' : reason === 'gone' ? 'gone' : 'off', me: null, count: 0, version: s.version + 1 }));
        return;
      }
      attempts++;
      const full = e.code === CLOSE_CODES.full || e.code === CLOSE_CODES.busy;
      usePresence.setState((s) => ({ status: full ? 'full' : 'retrying', me: null, count: 0, version: s.version + 1 }));
      const delay = full ? REALTIME_RULES.reconnectMaxMs : Math.min(REALTIME_RULES.reconnectMaxMs, REALTIME_RULES.reconnectBaseMs * 2 ** Math.min(attempts - 1, 5));
      retryTimer = window.setTimeout(open, delay);
    };
  };

  const handle = (msg: ServerMessage) => {
    if (msg.t === 'welcome') {
      attempts = 0;
      joined = true;
      clockOffset = msg.now - performance.now();
      clearRemotes();
      for (const p of msg.players) addRemote(p, msg.now, false);
      usePresence.setState((s) => ({ status: 'online', me: msg.you, count: 1 + msg.players.length, version: s.version + 1 }));
      return;
    }
    if (!joined) return;
    if (msg.t === 'state') {
      // 가장 덜 늦게 온 메시지에 맞춰 시계를 조금씩 고친다 (늦게 온 것은 서버 시각이 더 과거로 보인다)
      clockOffset = Math.max(clockOffset - 0.2, msg.now - performance.now());
      for (const [id, x, z, yaw, m] of msg.p) remotePlayers.get(id)?.track.push({ t: msg.now, x, z, yaw, m });
      return;
    }
    if (msg.t === 'join') {
      addRemote(msg.player, serverNow(), true);
      bump();
      return;
    }
    if (msg.t === 'leave') {
      const r = remotePlayers.get(msg.id);
      // 바로 지우지 않고 사라지게 한다 (three/RemotePlayers 가 다 사라지면 forgetRemote 를 부른다)
      if (r && !r.leaving) {
        r.leaving = true;
        bump();
      }
      return;
    }
    if (msg.t === 'avatar') {
      const r = remotePlayers.get(msg.id);
      if (r) r.info = { ...r.info, avatar: msg.avatar };
    }
  };

  // 내 모습 보내기: 초당 10번을 넘지 않게, 달라진 것이 있을 때만
  const sender = window.setInterval(() => {
    if (!joined) return;
    const avatar = useGame.getState().avatar;
    if (avatar !== lastAvatar) {
      lastAvatar = avatar;
      send({ t: 'avatar', avatar });
    }
    const next = { x: round3(playerPosition.x), z: round3(playerPosition.z), yaw: round3(playerMotion.yaw), m: playerMotion.mode };
    if (last && next.m === last.m && Math.abs(next.x - last.x) < 0.004 && Math.abs(next.z - last.z) < 0.004 && Math.abs(next.yaw - last.yaw) < 0.02) return;
    last = next;
    send({ t: 'move', ...next });
  }, REALTIME_RULES.sendIntervalMs);

  // 탭이 가려지면 3D 루프가 멈춘다 — 걷는 중이었다면 멈춘 것으로 알린다
  const onHidden = () => {
    if (document.hidden) playerMotion.mode = 0;
  };
  document.addEventListener('visibilitychange', onHidden);

  open();

  return () => {
    stopped = true;
    window.clearInterval(sender);
    window.clearTimeout(retryTimer);
    document.removeEventListener('visibilitychange', onHidden);
    const socket = ws;
    ws = null;
    socket?.close(1000, 'leave');
    clearRemotes();
    usePresence.setState((s) => ({ status: 'off', me: null, count: 0, version: s.version + 1 }));
  };
}

// 개발 모드: 콘솔·자동 검증에서 접속 상태를 본다 (__rt.remotes, __rt.stats, __rt.status())
if (import.meta.env.DEV && typeof window !== 'undefined') {
  (window as unknown as { __rt?: unknown }).__rt = { remotes: remotePlayers, points: remotePoints, stats: presenceStats, status: () => usePresence.getState(), serverNow };
}
