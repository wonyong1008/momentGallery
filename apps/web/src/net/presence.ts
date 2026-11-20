// 실시간 접속 (D-129~D-143): 지금 있는 장면(광장 · 전시 거리 · 전시관)의 Room 에 들어가 내 모습을 보내고 다른 사람의 모습을 받는다.
//
// - 연결은 이 탭에 하나다. 장면을 옮기면 연결은 그대로 두고 Room 만 바꾼다 (`setRoom`). 들어갈 때마다 서버가 권한을 다시 본다.
// - 보내는 것은 내 외형과 위치뿐이다. 내가 누구인지(회원·손님, 이름)는 서버가 세션 쿠키로 정한다.
// - 내 위치는 정해진 간격(초당 10번)으로만, 달라졌을 때만 보낸다 — 렌더링 프레임마다 보내지 않는다.
// - 다른 사람의 움직임은 React 상태가 아니라 이 모듈의 객체에 쌓는다. 화면은 사람이 들어오고 나갈 때만 다시 그려지고
//   (version), 걷는 동안에는 3D 루프가 이 객체를 읽을 뿐이다 — 영상 감상·댓글 입력 중에 화면이 다시 그려지지 않는다.
// - NPC 는 여기에 없다. 이 목록에 있는 것은 서버가 알려 준 실제 사람뿐이다.
// - 연결이 살아 있는지는 브라우저도 살핀다 (D-145): 조용하면 `ping` 으로 묻고, 답이 없으면 스스로 끊고 간격을 늘려 가며 다시 잇는다.
//   서버가 응답 없이 멈추면 닫힘 알림이 오지 않기 때문이다. 다시 이으면 같은 Room 에 다시 들어간다 (서버가 이전 입장을 정리한다).
// - 볼 수 없게 된 곳(`denied gone`)과 전시관 내용의 변경(`refresh`)은 듣는 쪽에 알리기만 한다 (`onRoomGone`·`onRoomRefresh`).
// - 친구 따라가기·초대 (D-155): 서버가 준 1회용 입장권을 그 장면의 입장에 한 번 붙인다(`joinWithTicket`). 서버가 그 채널에 넣지 못하면
//   (친구가 떠남·가득 참·만료) 다른 채널로 들어가지 않고 `followIssue` 로 알린다 — 사용자가 "다시 시도"나 "다른 채널로 입장"을 고른다.
// - Room 채팅·초대·친구 목록 변경 알림 (D-150, D-156): 같은 연결로 오간다. 화면의 자료는 듣는 쪽(data/chat.ts·data/friends.ts)이 가진다.
import { useEffect } from 'react';
import { create } from 'zustand';
import {
  LinkMonitor,
  MotionTrack,
  NO_RECONNECT,
  REALTIME_PATH,
  REALTIME_RULES,
  closeReasonOf,
  deniedApplies,
  reconnectDelay,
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
  /** 정해진 횟수만큼 다시 이어도 되지 않았다 (D-145). 드문드문 계속 해 보고, 사용자가 "다시 연결"을 누를 수 있다 */
  | 'failed'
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
  /** 연결은 있지만 서버의 답이 늦다 (D-145). 잠깐의 지연이면 곧 풀리고, 계속되면 끊고 다시 잇는다 */
  lagging: boolean;
  /** 지금 들어와 있는 Room 의 이름 (`plaza` · `street:<배정 ID>` · `gallery:<ID>`). 들어와 있지 않으면 null */
  room: string | null;
  /**
   * 따라가기·초대로 들어가려다 안 된 이유 (D-155). 그동안 이 장소의 어느 채널에도 들어가지 않는다 —
   * 사용자가 "다시 시도"(retry) 또는 "다른 채널로 입장"(`enterAnyChannel`)을 고른다
   */
  followIssue: FollowIssue | null;
  /** 따라가기·초대로 친구가 있는 채널에 막 들어왔다 (안내를 잠깐 띄운다) */
  followed: { label: string; channel: number; at: number } | null;
}

export interface FollowIssue {
  reason: 'full' | 'moved' | 'expired';
  label: string;
  channel: number;
  /** 같은 친구를 다시 따라가 본다 (초대였으면 없음) */
  retry: (() => void) | null;
}

export const usePresence = create<PresenceState>(() => ({ status: 'off', count: 0, version: 0, me: null, instance: 1, attempts: 0, lagging: false, room: null, followIssue: null, followed: null }));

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
export const presenceStats = { sentMessages: 0, sentBytes: 0, receivedMessages: 0, receivedBytes: 0, connects: 0, enters: 0, shown: 0, pings: 0, deadLinks: 0 };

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

// ── Room 에 대해 서버가 알려 온 것 ───────────────────────
// 이 모듈은 화면의 자료(전시관 목록, 거리 배정)를 모른다 — 듣는 쪽(data/roomEvents.ts)이 그것을 고친다.
type RoomListener = (room: RoomTarget) => void;
const goneListeners = new Set<RoomListener>();
const refreshListeners = new Set<RoomListener>();
/** 채팅·초대·친구 목록 알림을 듣는 쪽 */
export type SocialMessage = Extract<ServerMessage, { t: 'chat' | 'chatError' | 'invite' | 'inviteGone' | 'inviteAnswer' | 'social' }>;
const socialListeners = new Set<(msg: SocialMessage) => void>();
/** 채팅 글·초대·친구 목록 변경 알림을 듣는다. 돌려주는 함수로 그만 듣는다 */
export function onSocialMessage(fn: (msg: SocialMessage) => void): () => void {
  socialListeners.add(fn);
  return () => void socialListeners.delete(fn);
}
/** 지금 있으려는 곳을 서버가 받지 않았다: 볼 수 없게 된 전시관, 받지 않는 거리 배정 (D-144, D-146). 돌려주는 함수로 그만 듣는다 */
export function onRoomGone(fn: RoomListener): () => void {
  goneListeners.add(fn);
  return () => void goneListeners.delete(fn);
}
/** 들어와 있는 전시관의 내용이 바뀌었다 (작품이 숨겨지거나 지워짐, D-144) */
export function onRoomRefresh(fn: RoomListener): () => void {
  refreshListeners.add(fn);
  return () => void refreshListeners.delete(fn);
}

// ── 연결 ────────────────────────────────────────────────
let ws: WebSocket | null = null;
/** 들어가 있으려는 곳. null 이면 어느 Room 에도 없다 */
let target: RoomTarget | null = null;
/** 입장 요청 번호. 답(welcome·denied)이 같은 번호를 달고 온다 — 그사이 다른 곳으로 갔으면 버린다 */
let seq = 0;
let joined = false;
let attempts = 0;
let last: { x: number; z: number; yaw: number; m: MoveMode } | null = null;
let lastAvatar: AvatarCustomization | null = null;
let backgroundStarted = false;
/** 열린 연결이 살아 있는지 살핀다 (D-145). 연결마다 새로 만든다 */
let monitor: LinkMonitor | null = null;
let lastOpenAt = -Infinity;
/** 쓰지 못한 입장권을 브라우저가 들고 있는 시간. 서버의 유효 시간(30초)보다 길다 — 만료는 서버가 판단해 알려 준다 */
const TICKET_HOLD_MS = 120_000;
/** 다음 입장에 한 번 붙일 입장권 (그 Room 일 때만). 장면을 옮기는 동안 기다린다 */
let pendingTicket: { base: string; ticket: string; label: string; channel: number; retry: (() => void) | null; until: number } | null = null;
/** 지금 보낸 입장 요청에 붙인 입장권의 정보 (답이 오면 쓴다) */
let ticketInFlight: { seq: number; label: string; channel: number; retry: (() => void) | null } | null = null;
let chatSeq = 0;
/** 이 탭이 Room 마다 마지막으로 있던 채널 — 다시 들어갈 때 같은 채널을 바란다 (연결이 끊겼다 이어졌을 때 친구와 갈라지지 않게) */
const lastChannel = new Map<string, number>();

// 타이머는 모두 여기에 둔다 — 걸려 있는 것이 무엇인지 한눈에 보이고(__rt.debug()), 같은 것을 두 번 걸지 않는다
const timers = { retry: 0, connect: 0, watch: 0, answer: 0, enter: 0, full: 0, leave: 0, sender: 0 };
type TimerName = keyof typeof timers;
function stop(name: TimerName): void {
  if (!timers[name]) return;
  // setTimeout 과 setInterval 의 번호는 같은 곳에서 나온다 — 어느 쪽으로 지워도 된다
  window.clearTimeout(timers[name]);
  timers[name] = 0;
}
function after(name: TimerName, ms: number, fn: () => void): void {
  stop(name);
  timers[name] = window.setTimeout(() => {
    timers[name] = 0;
    fn();
  }, ms);
}

function send(msg: unknown): void {
  if (!ws || ws.readyState !== WebSocket.OPEN) return;
  const data = JSON.stringify(msg);
  presenceStats.sentMessages++;
  presenceStats.sentBytes += data.length;
  ws.send(data);
}

function sendEnter(): void {
  stop('enter');
  stop('full');
  if (!target) return;
  // 내 캐릭터가 이 장면의 시작 자리에 놓인 뒤에 들어간다 (장면이 아직 그려지지 않았으면 조금 뒤에 다시 본다)
  if (!playerPlaced.ready) {
    after('enter', 60, sendEnter);
    return;
  }
  const socket = ws;
  if (!socket || socket.readyState !== WebSocket.OPEN) return;
  joined = false;
  last = null;
  lastAvatar = useGame.getState().avatar;
  presenceStats.enters++;
  // 따라가기·초대의 입장권은 그 Room 에 들어갈 때 한 번만 붙인다.
  // - 다른 Room 에 들어가는 입장(장면을 옮기는 사이의 재입장·다시 잇기)에는 붙이지도 버리지도 않는다 — 버리면 그 Room 에
  //   입장권 없이 들어가 서버가 아무 채널에나 넣는다 (0.16.1)
  // - 만료(30초)는 서버가 판단한다: 장면이 늦게 떠도 입장권을 보내고, 서버가 거절하면 다른 채널에 들어가지 않고 사용자에게 묻는다.
  //   한참 지난 것(TICKET_HOLD_MS)만 여기서 버린다
  const base = roomBaseOf(target);
  if (pendingTicket && pendingTicket.until <= Date.now()) pendingTicket = null;
  const ticket = pendingTicket && pendingTicket.base === base ? pendingTicket : null;
  if (ticket) pendingTicket = null;
  const prefer = lastChannel.get(base);
  const msg = { t: 'enter', seq: ++seq, room: target, avatar: lastAvatar, x: round3(playerPosition.x), z: round3(playerPosition.z), yaw: round3(playerMotion.yaw), resume: resumeToken, ...(prefer && prefer > 1 ? { prefer } : {}) };
  ticketInFlight = ticket ? { seq, label: ticket.label, channel: ticket.channel, retry: ticket.retry } : null;
  send(ticket ? { ...msg, ticket: ticket.ticket } : msg);
  // 답이 오지 않으면(서버가 권한을 확인하다 멈춤) 이 연결을 버리고 다시 잇는다
  after('answer', REALTIME_RULES.enterTimeoutMs, () => lost(socket, null));
}

/** 연결에 걸어 둔 것(타이머·핸들러)을 모두 떼고 닫는다. 그 뒤에 늦게 오는 이벤트는 아무것도 하지 않는다 */
function release(socket: WebSocket): void {
  stop('connect');
  stop('watch');
  stop('answer');
  stop('enter');
  stop('full');
  monitor = null;
  socket.onopen = socket.onmessage = socket.onclose = socket.onerror = null;
  try {
    // 응답 없는 서버는 닫기에도 답하지 않는다 — 닫힘을 기다리지 않고 바로 놓는다
    socket.close();
  } catch {
    // 이미 닫힌 것
  }
}

/**
 * 연결을 잃었다: 서버가 닫았거나(code), 열리지 않았거나, 살펴보니 죽어 있었다(code = null).
 * 한 연결에 한 번만 처리한다 — 죽었다고 보고 버린 연결의 닫힘 알림이 뒤늦게 와도 다시 잇기를 두 번 걸지 않는다.
 */
function lost(socket: WebSocket, code: number | null): void {
  if (ws !== socket) return;
  ws = null;
  release(socket);
  joined = false;
  clearRemotes();
  const reason = code === null ? null : closeReasonOf(code);
  if (!target || (reason && NO_RECONNECT.includes(reason))) {
    usePresence.setState((s) => ({ status: 'off', me: null, room: null, count: 0, lagging: false, version: s.version + 1 }));
    return;
  }
  // 로그인 상태가 바뀌어 서버가 끝낸 연결은 바로 다시 잇는다 (지금의 쿠키로 — 로그아웃했으면 손님으로)
  const soon = reason === 'session';
  if (!soon) attempts++;
  // 정해진 횟수만큼 잇지 못했으면 "연결하지 못했다"고 알리고, 그 뒤로는 드문드문 다시 해 본다 (D-145)
  const gaveUp = attempts > REALTIME_RULES.reconnectGiveUpAttempts;
  usePresence.setState((s) => ({ status: soon ? 'connecting' : gaveUp ? 'failed' : 'retrying', me: null, room: null, count: 0, lagging: false, version: s.version + 1, attempts }));
  after('retry', soon ? 150 : gaveUp ? REALTIME_RULES.reconnectSlowMs : reconnectDelay(attempts, Math.random()), open);
}

/** 열린 연결을 살핀다: 조용하면 묻고, 답이 늦으면 "느림"으로 표시하고, 끝내 답이 없으면 죽은 것으로 보고 다시 잇는다 */
function watch(socket: WebSocket): void {
  if (ws !== socket || !monitor) return;
  const now = performance.now();
  const action = monitor.tick(now);
  if (action === 'dead') {
    presenceStats.deadLinks++;
    lost(socket, null);
    return;
  }
  if (action === 'ping') {
    presenceStats.pings++;
    send({ t: 'ping' });
  }
  const lagging = monitor.slow(now);
  if (lagging !== usePresence.getState().lagging) usePresence.setState({ lagging });
}

function open(): void {
  stop('retry');
  if (ws || !target) return;
  const scheme = window.location.protocol === 'https:' ? 'wss' : 'ws';
  const socket = new WebSocket(`${scheme}://${window.location.host}${REALTIME_PATH}`);
  ws = socket;
  lastOpenAt = performance.now();
  presenceStats.connects++;
  // 응답 없는 서버에는 연결이 열리지도 닫히지도 않은 채 머문다 — 기다리는 시간을 정해 둔다
  after('connect', REALTIME_RULES.connectTimeoutMs, () => lost(socket, null));
  socket.onopen = () => {
    if (ws !== socket) return;
    stop('connect');
    monitor = new LinkMonitor(performance.now());
    stop('watch');
    timers.watch = window.setInterval(() => watch(socket), REALTIME_RULES.watchTickMs);
    sendEnter();
  };
  socket.onmessage = (e) => {
    if (ws !== socket || typeof e.data !== 'string') return;
    // 무엇이든 왔으면 연결은 살아 있다
    monitor?.heard(performance.now());
    if (usePresence.getState().lagging) usePresence.setState({ lagging: false });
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
  socket.onclose = (e) => lost(socket, e.code);
}

function handle(msg: ServerMessage): void {
  if (msg.t === 'pong') return;
  // 채팅·초대·친구 알림은 Room 에 들어가 있지 않아도 받는다 (초대는 어디에 있든 온다)
  if (msg.t === 'chat' || msg.t === 'chatError' || msg.t === 'invite' || msg.t === 'inviteGone' || msg.t === 'inviteAnswer' || msg.t === 'social') {
    // 채팅은 지금 들어와 있는 채널의 것만 (장면을 옮기는 사이에 온 앞 채널의 글은 버린다)
    if (msg.t === 'chat' && !joined) return;
    for (const fn of [...socialListeners]) fn(msg);
    return;
  }
  if (msg.t === 'welcome') {
    // 그사이 다른 곳으로 갔으면 앞 요청의 답은 버린다
    if (msg.seq !== seq) return;
    stop('answer');
    const viaTicket = ticketInFlight && ticketInFlight.seq === msg.seq ? ticketInFlight : null;
    ticketInFlight = null;
    lastChannel.set(msg.room, msg.instance);
    attempts = 0;
    joined = true;
    clockOffset = msg.now - performance.now();
    clearRemotes();
    for (const p of msg.players) addRemote(p, msg.now, false);
    // 서려던 자리에 누가 있어 서버가 옮겨 준 자리로 간다 (D-138)
    if (Math.hypot(msg.you.x - playerPosition.x, msg.you.z - playerPosition.z) > 0.05) playerWarp.to = { x: msg.you.x, z: msg.you.z };
    usePresence.setState((s) => ({
      status: 'online',
      me: msg.you,
      room: msg.room,
      instance: msg.instance,
      count: 1 + msg.players.length,
      version: s.version + 1,
      attempts: 0,
      followIssue: null,
      followed: viaTicket ? { label: viaTicket.label, channel: msg.instance, at: Date.now() } : s.followed,
    }));
    return;
  }
  if (msg.t === 'denied') {
    // 번호와 Room 이름이 지금 있으려는 곳의 것일 때만 따른다 — 다른 곳으로 가는 사이에 온 것은 버린다 (D-144)
    if (!deniedApplies(msg, seq, target)) return;
    const room = target!;
    stop('answer');
    joined = false;
    clearRemotes();
    const viaTicket = ticketInFlight && ticketInFlight.seq === msg.seq ? ticketInFlight : null;
    ticketInFlight = null;
    // 따라가기·초대로 그 채널에 들어가지 못했다: 다른 채널에 넣지 않고 묻는다 (D-155)
    if (msg.follow && (msg.reason === 'full' || msg.reason === 'moved' || msg.reason === 'expired')) {
      const reason = msg.reason;
      usePresence.setState((s) => ({ status: 'off', me: null, room: null, count: 0, version: s.version + 1, followIssue: { reason, label: viaTicket?.label ?? '', channel: viaTicket?.channel ?? 0, retry: viaTicket?.retry ?? null } }));
      return;
    }
    usePresence.setState((s) => ({ status: msg.reason as PresenceStatus, me: null, room: null, count: 0, version: s.version + 1 }));
    // 가득 찼으면 조금 뒤에 다시 들어가 본다
    if (msg.reason === 'full') {
      const at = seq;
      after('full', REALTIME_RULES.reconnectMaxMs, () => at === seq && target && sendEnter());
    }
    // 볼 수 없게 된 곳: 화면의 자료를 가진 쪽이 그 장면을 닫는다
    if (msg.reason === 'gone') for (const fn of [...goneListeners]) fn(room);
    return;
  }
  if (!joined) return;
  if (msg.t === 'refresh') {
    if (target && msg.room === roomBaseOf(target)) for (const fn of [...refreshListeners]) fn(target);
    return;
  }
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

/**
 * 다시 잇기를 기다리는 중이면 지금 해 본다 (네트워크가 돌아왔다, 탭이 다시 보인다, 서버에 다시 닿았다).
 * 상태 표시는 바꾸지 않는다 — 되면 `online`, 안 되면 하던 대로 기다린다. 잇달아 불려도 2초에 한 번만 한다.
 */
export function kickPresence(): void {
  if (ws || !target || !timers.retry) return;
  if (performance.now() - lastOpenAt < 2000) return;
  open();
}

/** 이 탭이 떠 있는 동안 한 번만 건다: 내 모습 보내기, 그리고 다시 이을 기회를 알려 주는 브라우저 이벤트 */
function startBackground(): void {
  if (backgroundStarted) return;
  backgroundStarted = true;
  // 내 모습 보내기: 초당 10번을 넘지 않게, 달라진 것이 있을 때만
  timers.sender = window.setInterval(() => {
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
  document.addEventListener('visibilitychange', () => {
    // 탭이 가려지면 3D 루프가 멈춘다 — 걷는 중이었다면 멈춘 것으로 알린다
    if (document.hidden) playerMotion.mode = 0;
    else kickPresence();
  });
  window.addEventListener('online', kickPresence);
}

/**
 * 들어가 있을 Room 을 정한다 (장면이 바뀔 때 App 이 부른다). 같은 곳이면 아무것도 하지 않는다.
 * 연결이 있으면 그대로 쓰고 Room 만 바꾼다 — 앞의 Room 에서는 서버가 내보내고, 그곳의 사람들은 이 화면에서 바로 치운다.
 * null 이면 어느 Room 에도 들어가지 않는다 (연결은 둔다).
 */
export function setRoom(next: RoomTarget | null): void {
  stop('leave');
  if ((next ? roomBaseOf(next) : null) === (target ? roomBaseOf(target) : null)) return;
  target = next;
  joined = false;
  clearRemotes();
  if (!next) {
    seq++;
    stop('answer');
    stop('enter');
    stop('full');
    stop('retry');
    send({ t: 'leave' });
    usePresence.setState((s) => ({ status: 'off', me: null, room: null, count: 0, version: s.version + 1, followIssue: null }));
    return;
  }
  startBackground();
  // 잇지 못해 기다리는 중이면(다시 잇는 중·연결 실패) 그 표시를 그대로 둔다 — 장면을 옮겼다고 안내가 사라졌다 나타나지 않게
  const waiting = !ws && timers.retry !== 0;
  if (!waiting) usePresence.setState((s) => ({ status: 'connecting', me: null, room: null, count: 0, version: s.version + 1, followIssue: null }));
  if (ws?.readyState === WebSocket.OPEN) sendEnter();
  else if (!waiting) open();
}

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
      after('leave', 0, () => setRoom(null));
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 같은 Room 이면 다시 들어가지 않는다
  }, [key]);
}

/**
 * 지금 Room 에 다시 들어간다: 다른 탭에 밀려난 뒤 "여기서 다시 보기"(그러면 그 탭이 물러난다),
 * 연결하지 못했다는 안내의 "다시 연결". 이미 잇는 중이면 그대로 둔다.
 */
export function reconnectPresence(): void {
  if (!target) return;
  if (ws && ws.readyState !== WebSocket.OPEN) return;
  usePresence.setState({ status: 'connecting' });
  if (ws) sendEnter();
  else open();
}

/**
 * 로그인 상태가 바뀌었다 (로그인·로그아웃): 연결을 끊고 새 쿠키로 다시 잇는다.
 * 로그아웃은 서버도 그 세션의 연결을 끝내지만(D-137), 이 탭은 기다리지 않고 바로 새 신원으로 들어간다.
 */
export function resetPresenceConnection(): void {
  stop('retry');
  const socket = ws;
  ws = null;
  joined = false;
  if (socket) release(socket);
  clearRemotes();
  attempts = 0;
  if (target) {
    usePresence.setState((s) => ({ status: 'connecting', me: null, count: 0, lagging: false, version: s.version + 1, attempts: 0 }));
    open();
  }
}

/**
 * 따라가기·초대의 입장권으로 그 Room 의 그 채널에 들어간다 (D-155). 장면을 옮기기 전에 부른다 — 장면이 그 Room 에 들어갈 때 입장권이 붙는다.
 * 이미 그 Room 에 있으면(같은 광장의 다른 채널) 바로 다시 들어간다. 입장권의 유효 시간(30초)은 서버가 본다.
 */
export function joinWithTicket(room: RoomTarget, ticket: string, info: { label: string; channel: number; retry?: (() => void) | null }): void {
  pendingTicket = { base: roomBaseOf(room), ticket, label: info.label, channel: info.channel, retry: info.retry ?? null, until: Date.now() + TICKET_HOLD_MS };
  usePresence.setState({ followIssue: null });
  if (target && roomBaseOf(target) === roomBaseOf(room)) {
    if (ws?.readyState === WebSocket.OPEN) sendEnter();
    else if (!ws) open();
  }
}

/** 따라가기가 안 된 뒤 "다른 채널로 입장": 이 장소의 자리가 있는 채널로 들어간다 */
export function enterAnyChannel(): void {
  pendingTicket = null;
  usePresence.setState({ followIssue: null, status: 'connecting' });
  if (!target) return;
  if (ws?.readyState === WebSocket.OPEN) sendEnter();
  else if (!ws) open();
}

/** "친구가 있는 채널에 들어왔다" 안내를 닫는다 */
export function dismissFollowed(): void {
  usePresence.setState({ followed: null });
}

/**
 * 채팅 글을 보낸다 (D-150). 보낼 곳은 서버가 정한다 — 이 연결이 지금 들어와 있는 채널이다.
 * 보낸 번호(cid)를 돌려준다: 서버가 같은 번호로 글을 돌려보내거나(chat) 거절한다(chatError). 연결이 없으면 null.
 */
export function sendChat(text: string): number | null {
  if (!ws || ws.readyState !== WebSocket.OPEN) return null;
  const cid = ++chatSeq;
  send({ t: 'chat', cid, text });
  return cid;
}

/** 지금 걸려 있는 것 (개발 모드의 확인용): 소켓의 상태와 타이머. 연결이 하나이고 타이머가 쌓이지 않는지 본다 */
const debug = () => ({
  socket: ws ? (['connecting', 'open', 'closing', 'closed'] as const)[ws.readyState] : null,
  joined,
  seq,
  attempts,
  timers: Object.fromEntries(Object.entries(timers).map(([k, v]) => [k, v !== 0])) as Record<TimerName, boolean>,
  listeners: { gone: goneListeners.size, refresh: refreshListeners.size, social: socialListeners.size },
  ticket: pendingTicket ? { base: pendingTicket.base, channel: pendingTicket.channel } : null,
});

// 개발 모드: 콘솔·자동 검증에서 접속 상태를 본다 (__rt.remotes, __rt.stats, __rt.status(), __rt.debug())
if (import.meta.env.DEV && typeof window !== 'undefined') {
  (window as unknown as { __rt?: unknown }).__rt = { remotes: remotePlayers, points: remotePoints, stats: presenceStats, status: () => usePresence.getState(), serverNow, target: () => target, sim: SIM, debug };
}
