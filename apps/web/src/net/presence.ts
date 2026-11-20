// 실시간 접속 (D-129~D-143): 지금 있는 장면(광장 · 전시 거리 · 전시관)의 Room 에 들어가 내 모습을 보내고 다른 사람의 모습을 받는다.
//
// - 연결은 이 탭에 하나다. 장면을 옮기면 연결은 그대로 두고 Room 만 바꾼다 (`setRoom`). 들어갈 때마다 서버가 권한을 다시 본다.
// - 보내는 것은 내 외형과 위치뿐이다. 내가 누구인지(회원·손님, 이름)는 서버가 세션 쿠키로 정한다.
// - 내 위치는 정해진 간격(초당 10번)으로만, 달라졌을 때만 보낸다 — 렌더링 프레임마다 보내지 않는다.
// - 다른 사람의 움직임은 React 상태가 아니라 이 모듈의 객체에 쌓는다. 화면은 사람이 들어오고 나갈 때만 다시 그려지고
//   (version), 걷는 동안에는 3D 루프가 이 객체를 읽을 뿐이다 — 영상 감상·댓글 입력 중에 화면이 다시 그려지지 않는다.
// - NPC 는 여기에 없다. 이 목록에 있는 것은 서버가 알려 준 실제 사람뿐이다.
import { useEffect } from 'react';
import { create } from 'zustand';
import {
  MotionTrack,
  NO_RECONNECT,
  REALTIME_PATH,
  REALTIME_RULES,
  closeReasonOf,
  roomBaseOf,
  type AvatarCustomization,
  type MoveMode,
  type PresencePlayer,
  type RoomTarget,
  type ServerMessage,
} from '@gallery-town/shared';
import { useAuth } from '../api/auth';
import { playerMotion, playerPlaced, playerPosition, playerWarp } from '../game/playerState';
import { useGame } from '../store';

export type PresenceStatus =
  /** 들어가 있는 Room 이 없다 (예시 데이터, 길을 잃은 화면) */
  | 'off'
  | 'connecting'
  /** Room 에 들어와 있다 */
  | 'online'
  /** 연결이 끊겨 다시 잇는 중 (서버가 내려갔거나 네트워크가 끊겼다) */
  | 'retrying'
  /** 같은 계정이 다른 탭에서 이 Room 에 들어와 이 탭이 물러났다 */
  | 'replaced'
  /** 이 Room 의 모든 방이 찼다 (혼자 본다. 자리가 나면 다시 들어간다) */
  | 'full'
  /** 들어갈 수 없는 곳 (볼 수 없게 된 전시관, 지난 거리 배정) */
  | 'gone';

interface PresenceState {
  status: PresenceStatus;
  /** 지금 이 Room(같은 방)에 있는 실제 사람 수 (나 포함). 들어와 있지 않으면 0. NPC 는 세지 않는다 */
  count: number;
  /** 사람이 들어오거나 나갈 때마다 1 씩 오른다 (화면이 목록을 다시 읽는 신호) */
  version: number;
  /** 서버가 정한 내 모습 (손님이면 "손님 ####") */
  me: PresencePlayer | null;
  /** 사람이 많아 Room 이 나뉘었을 때 몇 번째 방인지 (1부터) */
  instance: number;
  /** 잇지 못한 채 다시 시도한 횟수 (끊김 안내를 띄울지 정한다) */
  attempts: number;
}

export const usePresence = create<PresenceState>(() => ({ status: 'off', count: 0, version: 0, me: null, instance: 1, attempts: 0 }));

/** 다른 실제 사용자 한 명 */
export interface RemotePlayer {
  info: PresencePlayer;
  track: MotionTrack;
  /** 들어온 뒤 나타난 정도 0~1, 나가는 중이면 줄어든다 */
  fade: number;
  leaving: boolean;
}

/** 같은 Room 에 있는 다른 사람들 (공개 ID → 사람). 3D 루프가 매 프레임 읽는다 */
export const remotePlayers = new Map<string, RemotePlayer>();

/** 다른 사람들이 지금 그려지는 자리 (NPC 가 비켜 걷는 데 쓴다). three/RemotePlayers 가 매 프레임 채운다 */
export const remotePoints: { x: number; z: number }[] = [];

/** 주고받은 양과, 마지막 프레임에 그린 다른 사람 수 `shown` (개발 모드의 측정용) */
export const presenceStats = { sentMessages: 0, sentBytes: 0, receivedMessages: 0, receivedBytes: 0, connects: 0, enters: 0, shown: 0 };

/** 서버 시각 − 이 브라우저의 performance.now(). 가장 빨리 도착한 메시지를 기준으로 삼는다 */
let clockOffset = 0;
/** 지금의 서버 시각 추정 (ms) */
export const serverNow = (): number => performance.now() + clockOffset;

const liveCount = () => [...remotePlayers.values()].filter((r) => !r.leaving).length;
const bump = () => usePresence.setState((s) => ({ version: s.version + 1, count: s.me ? 1 + liveCount() : 0 }));

function addRemote(p: PresencePlayer, at: number, appear: boolean): void {
  remotePlayers.set(p.id, { info: p, track: new MotionTrack({ t: at, x: p.x, z: p.z, yaw: p.yaw, m: p.m }), fade: appear ? 0 : 1, leaving: false });
}

/** 나간 사람을 목록에서 뺀다 (사라지는 효과가 끝난 뒤 three/RemotePlayers 가 부른다) */
export function forgetRemote(id: string): void {
  if (remotePlayers.delete(id)) bump();
}

function clearRemotes(): void {
  remotePlayers.clear();
  remotePoints.length = 0;
}

/** 이 탭만 아는 값. 다시 이을 때 서버가 내 이전 입장을 정리하는 데 쓴다 (다른 사람에게 가지 않는다) */
const resumeToken = (() => {
  const bytes = new Uint8Array(18);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
})();

const round3 = (v: number) => Math.round(v * 1000) / 1000;

// ── 개발용: 느리고 끊기는 네트워크 흉내 ───────────────────
// 개발 모드에서 주소에 `?rtLag=150&rtJitter=80&rtLoss=0.2` 를 붙이면 받는 위치 메시지를 그만큼 늦추고(밀리초), 흔들고, 잃는다.
// 로컬에서는 지연이 거의 없어 보간이 늦은·빠진 메시지를 어떻게 넘기는지 볼 수 없기 때문이다. 배포 빌드에는 코드째 없다.
const SIM = (() => {
  if (!import.meta.env.DEV || typeof window === 'undefined') return null;
  const q = new URLSearchParams(window.location.search);
  const lag = Number(q.get('rtLag') ?? 0);
  const jitter = Number(q.get('rtJitter') ?? 0);
  const loss = Number(q.get('rtLoss') ?? 0);
  return lag > 0 || jitter > 0 || loss > 0 ? { lag, jitter, loss, dropped: 0, delayed: 0 } : null;
})();

// ── 연결 ────────────────────────────────────────────────
let ws: WebSocket | null = null;
/** 들어가 있으려는 곳. null 이면 어느 Room 에도 없다 */
let target: RoomTarget | null = null;
/** 입장 요청 번호. 답(welcome·denied)이 같은 번호를 달고 온다 — 그사이 다른 곳으로 갔으면 버린다 */
let seq = 0;
let joined = false;
let attempts = 0;
let retryTimer = 0;
let last: { x: number; z: number; yaw: number; m: MoveMode } | null = null;
let lastAvatar: AvatarCustomization | null = null;
let senderStarted = false;

function send(msg: unknown): void {
  if (!ws || ws.readyState !== WebSocket.OPEN) return;
  const data = JSON.stringify(msg);
  presenceStats.sentMessages++;
  presenceStats.sentBytes += data.length;
  ws.send(data);
}

let enterTimer = 0;

function sendEnter(): void {
  window.clearTimeout(enterTimer);
  if (!target) return;
  // 내 캐릭터가 이 장면의 시작 자리에 놓인 뒤에 들어간다 (장면이 아직 그려지지 않았으면 조금 뒤에 다시 본다)
  if (!playerPlaced.ready) {
    enterTimer = window.setTimeout(sendEnter, 60);
    return;
  }
  joined = false;
  last = null;
  lastAvatar = useGame.getState().avatar;
  presenceStats.enters++;
  send({ t: 'enter', seq: ++seq, room: target, avatar: lastAvatar, x: round3(playerPosition.x), z: round3(playerPosition.z), yaw: round3(playerMotion.yaw), resume: resumeToken });
}

function open(): void {
  window.clearTimeout(retryTimer);
  if (ws || !target) return;
  const scheme = window.location.protocol === 'https:' ? 'wss' : 'ws';
  const socket = new WebSocket(`${scheme}://${window.location.host}${REALTIME_PATH}`);
  ws = socket;
  presenceStats.connects++;
  socket.onopen = () => {
    if (ws === socket) sendEnter();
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
    if (SIM && msg.t === 'state') {
      if (Math.random() < SIM.loss) {
        SIM.dropped++;
        return;
      }
      SIM.delayed++;
      window.setTimeout(() => ws === socket && handle(msg), SIM.lag + Math.random() * SIM.jitter);
      return;
    }
    handle(msg);
  };
  socket.onclose = (e) => {
    if (ws !== socket) return;
    ws = null;
    joined = false;
    clearRemotes();
    if (!target) {
      usePresence.setState((s) => ({ status: 'off', me: null, count: 0, version: s.version + 1 }));
      return;
    }
    const reason = closeReasonOf(e.code);
    if (reason && NO_RECONNECT.includes(reason)) {
      usePresence.setState((s) => ({ status: 'off', me: null, count: 0, version: s.version + 1 }));
      return;
    }
    // 로그인 상태가 바뀌어 서버가 끝낸 연결은 바로 다시 잇는다 (지금의 쿠키로 — 로그아웃했으면 손님으로)
    const soon = reason === 'session';
    if (!soon) attempts++;
    usePresence.setState((s) => ({ status: soon ? 'connecting' : 'retrying', me: null, count: 0, version: s.version + 1, attempts }));
    retryTimer = window.setTimeout(open, soon ? 150 : Math.min(REALTIME_RULES.reconnectMaxMs, REALTIME_RULES.reconnectBaseMs * 2 ** Math.min(attempts - 1, 5)));
  };
}

function handle(msg: ServerMessage): void {
  if (msg.t === 'welcome') {
    // 그사이 다른 곳으로 갔으면 앞 요청의 답은 버린다
    if (msg.seq !== seq) return;
    attempts = 0;
    joined = true;
    clockOffset = msg.now - performance.now();
    clearRemotes();
    for (const p of msg.players) addRemote(p, msg.now, false);
    // 서려던 자리에 누가 있어 서버가 옮겨 준 자리로 간다 (D-138)
    if (Math.hypot(msg.you.x - playerPosition.x, msg.you.z - playerPosition.z) > 0.05) playerWarp.to = { x: msg.you.x, z: msg.you.z };
    usePresence.setState((s) => ({ status: 'online', me: msg.you, instance: msg.instance, count: 1 + msg.players.length, version: s.version + 1, attempts: 0 }));
    return;
  }
  if (msg.t === 'denied') {
    if (msg.seq !== seq) return;
    joined = false;
    clearRemotes();
    usePresence.setState((s) => ({ status: msg.reason, me: null, count: 0, version: s.version + 1 }));
    // 가득 찼으면 조금 뒤에 다시 들어가 본다
    if (msg.reason === 'full') {
      const at = seq;
      window.setTimeout(() => at === seq && target && sendEnter(), REALTIME_RULES.reconnectMaxMs);
    }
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
    // 같은 사람이 두 번 들어오지 않는다: 이미 목록에 있는 ID 면 자리만 새로 잡는다
    addRemote(msg.player, serverNow(), !remotePlayers.has(msg.player.id));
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
}

/** 내 모습 보내기: 초당 10번을 넘지 않게, 달라진 것이 있을 때만. 탭이 떠 있는 동안 한 번만 건다 */
function startSender(): void {
  if (senderStarted) return;
  senderStarted = true;
  window.setInterval(() => {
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
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) playerMotion.mode = 0;
  });
}

/**
 * 들어가 있을 Room 을 정한다 (장면이 바뀔 때 App 이 부른다). 같은 곳이면 아무것도 하지 않는다.
 * 연결이 있으면 그대로 쓰고 Room 만 바꾼다 — 앞의 Room 에서는 서버가 내보내고, 그곳의 사람들은 이 화면에서 바로 치운다.
 * null 이면 어느 Room 에도 들어가지 않는다 (연결은 둔다).
 */
export function setRoom(next: RoomTarget | null): void {
  window.clearTimeout(leaveTimer);
  if ((next ? roomBaseOf(next) : null) === (target ? roomBaseOf(target) : null)) return;
  target = next;
  joined = false;
  clearRemotes();
  if (!next) {
    seq++;
    send({ t: 'leave' });
    usePresence.setState((s) => ({ status: 'off', me: null, count: 0, version: s.version + 1 }));
    return;
  }
  startSender();
  usePresence.setState((s) => ({ status: 'connecting', me: null, count: 0, version: s.version + 1 }));
  if (ws?.readyState === WebSocket.OPEN) sendEnter();
  else open();
}

let leaveTimer = 0;

/**
 * 장면(광장·거리·전시관)이 자기 Room 에 들어가 있게 한다 (D-141). 장면 컴포넌트 안에서 부른다 —
 * 내 캐릭터가 그 장면의 시작 자리에 놓인 것과 같은 때에 들어가야 서버에 보내는 자리가 맞기 때문이다.
 * 서버의 데이터를 보고 있고 로그인 확인이 끝난 뒤에만 들어간다 (예시 데이터를 보여 주는 동안에는 들어가지 않는다).
 * 장면을 떠나면 나온다. 바로 다음 장면이 들어가면 연결은 그대로 두고 Room 만 바뀐다.
 */
export function usePresenceRoom(room: RoomTarget | null): void {
  const source = useGame((s) => s.gallerySource);
  const authReady = useAuth((s) => s.ready);
  const key = room && source === 'server' && authReady ? roomBaseOf(room) : null;
  useEffect(() => {
    setRoom(key ? room : null);
    return () => {
      // 다음 장면이 곧바로 다른 Room 에 들어가면 이 "나가기"는 취소된다 (나갔다 들어오느라 깜빡이지 않게)
      window.clearTimeout(leaveTimer);
      leaveTimer = window.setTimeout(() => setRoom(null), 0);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 같은 Room 이면 다시 들어가지 않는다
  }, [key]);
}

/** 지금 Room 에 다시 들어간다 (다른 탭에 밀려난 뒤 "여기서 다시 보기" — 그러면 그 탭이 물러난다) */
export function reconnectPresence(): void {
  if (!target) return;
  usePresence.setState({ status: 'connecting' });
  if (ws?.readyState === WebSocket.OPEN) sendEnter();
  else open();
}

/**
 * 로그인 상태가 바뀌었다 (로그인·로그아웃): 연결을 끊고 새 쿠키로 다시 잇는다.
 * 로그아웃은 서버도 그 세션의 연결을 끝내지만(D-137), 이 탭은 기다리지 않고 바로 새 신원으로 들어간다.
 */
export function resetPresenceConnection(): void {
  window.clearTimeout(retryTimer);
  const socket = ws;
  ws = null;
  joined = false;
  socket?.close(1000, 'identity changed');
  clearRemotes();
  attempts = 0;
  if (target) {
    usePresence.setState((s) => ({ status: 'connecting', me: null, count: 0, version: s.version + 1 }));
    open();
  }
}

// 개발 모드: 콘솔·자동 검증에서 접속 상태를 본다 (__rt.remotes, __rt.stats, __rt.status())
if (import.meta.env.DEV && typeof window !== 'undefined') {
  (window as unknown as { __rt?: unknown }).__rt = { remotes: remotePlayers, points: remotePoints, stats: presenceStats, status: () => usePresence.getState(), serverNow, target: () => target, sim: SIM };
}
