// 실시간 멀티플레이 (D-129~D-143): 같은 장면(Room)에 들어온 실제 사용자끼리 서로의 캐릭터를 본다.
// 웹(접속·전송·보간)과 API(Room·검증·중계)가 같은 규칙과 메시지 모양을 쓴다. 순수 함수뿐이라 양쪽에서 단위 테스트한다.
//
// - Room = 장면 하나: 메인 광장 · 주제별 전시 거리(거리 배정 ID 로 구분) · 전시관. 사람이 많으면 같은 Room 이 여러 인스턴스로 나뉜다.
// - 연결은 브라우저 하나에 하나. 장면을 옮기면 연결은 그대로 두고 Room 만 바꾼다 (들어갈 때마다 서버가 권한을 다시 본다).
// - 서버로 가는 것은 실제 사용자(회원·손님)뿐이다. NPC 는 브라우저 안의 시뮬레이션이고 서버는 NPC 를 모른다.
import { isValidAvatar, normalizeAvatar, type AvatarCustomization } from './index';
import { parseStreetAssignmentId } from './discovery';
import { settleInSpace, type SceneSpace } from './spaces';
import { CHAT_RULES, type ChatError, type ChatMessage } from './chat';
import type { InviteDto } from './friends';

/** WebSocket 주소 (웹의 개발 서버가 API 로 넘겨준다) */
export const REALTIME_PATH = '/api/realtime';

export const REALTIME_RULES = {
  /** 브라우저가 내 위치를 보내는 가장 짧은 간격 (초당 10번). 달라진 것이 없으면 보내지 않는다 */
  sendIntervalMs: 100,
  /** 서버가 Room 마다 바뀐 위치를 모아 내보내는 간격 */
  tickMs: 100,
  /** 다른 사람을 이만큼 과거의 모습으로 그린다 (그 사이의 두 위치를 잇는다) */
  interpolationDelayMs: 200,
  /** 새 위치가 늦을 때 마지막 속도로 이어 가는 최대 시간. 지나면 그 자리에 선다 */
  maxExtrapolateMs: 250,
  /** 한 번에 이보다 멀리 옮겨졌으면 걸어가지 않고 그 자리에 다시 나타난다 */
  teleportDistance: 4,
  /** 서버가 받아들이는 가장 빠른 이동 (m/s). 달리기 7.5 에 여유를 둔 값 */
  maxSpeed: 9.5,
  /** 속도 검사의 여유 거리 (m) — 전송 간격의 흔들림 몫 */
  speedSlack: 0.6,
  /** Room 인스턴스 하나의 최대 인원. 넘으면 같은 Room 의 다음 인스턴스로 들어간다 */
  roomCapacity: 30,
  /** 한 Room 이 나뉠 수 있는 인스턴스 수. 모두 차면 받지 않는다 (그 사람은 혼자 본다) */
  maxInstances: 12,
  /** 한 접속 주소가 동시에 맺을 수 있는 연결 수 */
  connectionsPerAddress: 40,
  /** 연결 하나가 보낼 수 있는 메시지: 한꺼번에 이만큼, 초당 이만큼 채워진다 */
  messageBurst: 30,
  messagesPerSecond: 20,
  /** 한도를 넘겨 버려진 메시지가 이만큼 쌓이면 연결을 끊는다 */
  maxDropped: 200,
  /** 메시지 하나의 최대 크기 (바이트) */
  maxMessageBytes: 2048,
  /** 서버가 살아 있는지 묻는 간격. 답이 없으면 끊는다 */
  heartbeatMs: 20_000,
  /** 서버가 맺어 둔 연결의 세션과 전시관 접근 권한을 다시 확인하는 간격 */
  revalidateMs: 60_000,
  /** 끊겼을 때 다시 잇는 간격: 처음, 최대 (두 배씩 늘린다) */
  reconnectBaseMs: 1000,
  reconnectMaxMs: 15_000,
  /** 이만큼 이어서 잇지 못하면 "연결하지 못했다"고 알리고, 그 뒤로는 reconnectSlowMs 마다 한 번씩만 다시 해 본다 (D-145) */
  reconnectGiveUpAttempts: 6,
  reconnectSlowMs: 60_000,
  /** 브라우저가 연결을 살피는 간격 */
  watchTickMs: 1000,
  /** 서버에게서 이만큼 아무것도 오지 않으면 브라우저가 묻는다 (`ping` → `pong`). 묻고도 조용하면 같은 간격으로 다시 묻는다 */
  pingIntervalMs: 4000,
  /** 이만큼 조용하면 "연결이 느리다"고 본다 (연결은 그대로 둔다) */
  slowAfterMs: 8000,
  /** 이만큼 조용하면 연결이 죽은 것으로 보고 브라우저가 스스로 끊고 다시 잇는다 */
  deadAfterMs: 16_000,
  /** 연결을 시작하고 이만큼 열리지 않으면 그만두고 다시 잇는다 */
  connectTimeoutMs: 8000,
  /** 입장을 요청하고 이만큼 답(welcome·denied)이 없으면 연결을 버리고 다시 잇는다 */
  enterTimeoutMs: 10_000,
  /** 나타나고 사라지는 데 걸리는 시간 (초) */
  fadeSeconds: 0.45,
} as const;

/** 움직임: 0 서 있음 · 1 걷기 · 2 달리기 */
export type MoveMode = 0 | 1 | 2;

/**
 * 접속자의 종류. NPC 는 여기에 없다 — 서버가 아는 것은 실제 사람뿐이다.
 * - member: 로그인한 회원. 이름은 별명, 공개 ID 가 있으면 함께
 * - guest: 로그인하지 않은 방문자. 이름은 서버가 정한 "손님 ####" 이고 스스로 정할 수 없다
 */
export type PresenceKind = 'member' | 'guest';

/** 다른 사람에게 보내는 접속자 정보. 회원의 내부 ID·이메일·세션은 담지 않는다 */
export interface PresencePlayer {
  /** 이 연결이 이 Room 에 들어올 때 받은 공개 ID (들어올 때마다 새로 만든다). 회원 ID 가 아니다 */
  id: string;
  kind: PresenceKind;
  name: string;
  /** 회원의 공개 ID(@ 없이). 정하지 않았거나 손님이면 null */
  handle: string | null;
  avatar: AvatarCustomization;
  x: number;
  z: number;
  yaw: number;
  m: MoveMode;
}

// ── Room ────────────────────────────────────────────────
/**
 * 들어가려는 곳. 브라우저는 "어디"만 말하고, 들어가도 되는지는 서버가 정한다.
 * - plaza: 메인 광장 (누구나)
 * - street: 주제별 전시 거리. **거리 배정 ID**(`<주제>:<기간>`, D-100)로 구분한다 — 같은 Room 의 사람은 같은 건물 배정을 본다
 * - gallery: 전시관. 공개 범위를 서버가 확인한다 (비공개는 주인만)
 */
export type RoomTarget = { kind: 'plaza' } | { kind: 'street'; assignmentId: string } | { kind: 'gallery'; galleryId: string };

/** Room 의 이름 (인스턴스 번호를 뺀 것). 같은 이름이면 같은 장면·같은 배정이다 */
export function roomBaseOf(target: RoomTarget): string {
  return target.kind === 'plaza' ? 'plaza' : target.kind === 'street' ? `street:${target.assignmentId}` : `gallery:${target.galleryId}`;
}

/** Room 의 이름에서 들어가려는 곳을 다시 만든다 (`roomBaseOf` 의 반대). 모양이 틀리면 null */
export function targetOfBase(base: string): RoomTarget | null {
  if (base === 'plaza') return { kind: 'plaza' };
  if (base.startsWith('street:')) return { kind: 'street', assignmentId: base.slice('street:'.length) };
  if (base.startsWith('gallery:')) return { kind: 'gallery', galleryId: base.slice('gallery:'.length) };
  return null;
}

/** 서버가 연결을 끝내는 이유 (닫기 코드와 함께) */
export type ByeReason =
  /** 메시지가 규칙에 맞지 않았다 */
  | 'invalid'
  /** 메시지를 너무 많이 보냈다 */
  | 'rate'
  /** 응답이 없다 */
  | 'idle'
  /** 로그인 상태가 바뀌었다 (로그아웃, 세션 만료·무효화). 브라우저는 지금의 쿠키로 다시 잇는다 */
  | 'session'
  /** 이 접속 주소의 연결이 너무 많다 */
  | 'busy';

/** Room 에 들어가지 못했거나, 들어와 있던 Room 에서 나오게 된 이유 (연결은 그대로다) */
export type DeniedReason =
  /** 없는 곳이거나 볼 수 없는 곳 (비공개 전시관, 지워진 전시관, 지난 거리 배정) */
  | 'gone'
  /** 그 Room 의 모든 인스턴스가 찼다 */
  | 'full'
  /** 같은 사람이 같은 Room 에 다시 들어왔다 (다른 탭) — 이전 것이 물러난다 */
  | 'replaced'
  /** 따라가기·초대: 친구가 그 채널을 떠났다 (D-155). 다른 채널에 넣지 않는다 */
  | 'moved'
  /** 따라가기·초대: 입장권이 없거나 만료됐거나 이미 썼다 */
  | 'expired';

// ── 메시지 ──────────────────────────────────────────────
export type ClientMessage =
  /**
   * Room 에 들어간다 (이미 다른 Room 에 있으면 거기서는 나온다). seq 는 브라우저가 매기는 번호로, 답(welcome·denied)이 같은 번호를 달고 온다.
   * x·z·yaw 는 서려는 자리 — 누가 서 있으면 서버가 가까운 빈 자리로 옮겨 알려 준다. resume 은 이 탭만 아는 값.
   */
  | { t: 'enter'; seq: number; room: RoomTarget; avatar: AvatarCustomization; x: number; z: number; yaw: number; resume: string; ticket?: string; prefer?: number }
  /** 지금 Room 에서 나온다 (연결은 둔다) */
  | { t: 'leave' }
  | { t: 'move'; x: number; z: number; yaw: number; m: MoveMode }
  | { t: 'avatar'; avatar: AvatarCustomization }
  /**
   * 서버가 살아 있는지 묻는다 (D-145). 브라우저의 WebSocket 은 프로토콜의 ping 프레임을 보낼 수도, 서버가 보낸 것을 볼 수도 없어서
   * (서버의 ping 에는 브라우저가 알아서 pong 으로 답할 뿐이다) 메시지로 묻는다. 서버는 `pong` 으로 답한다
   */
  | { t: 'ping' }
  /** Room 채팅 (D-150). cid 는 브라우저가 매기는 번호 — 서버가 그 글을 돌려보내거나(chat) 거절할 때(chatError) 같은 번호를 단다 */
  | { t: 'chat'; cid: number; text: string };

/** 위치 묶음의 한 줄: [공개 ID, x, z, yaw, 움직임] */
export type StateRow = [id: string, x: number, z: number, yaw: number, m: MoveMode];

export type ServerMessage =
  /** 들어왔다. room 은 Room 의 이름, instance 는 몇 번째 인스턴스인지(1부터). you 의 자리는 서버가 정한 입장 자리다 */
  | { t: 'welcome'; seq: number; room: string; instance: number; you: PresencePlayer; players: PresencePlayer[]; now: number }
  /**
   * 들어가지 못했거나(seq = 그 요청), 들어와 있던 Room 에서 나오게 됐다(seq = 들어올 때의 번호). room 은 그 Room 의 이름 —
   * 브라우저는 번호와 이름이 지금 있으려는 곳과 같을 때만 따른다 (그사이 다른 곳으로 갔으면 버린다, `deniedApplies`)
   */
  | { t: 'denied'; seq: number; reason: DeniedReason; room: string; follow?: boolean }
  | { t: 'join'; player: PresencePlayer }
  | { t: 'leave'; id: string }
  | { t: 'state'; now: number; p: StateRow[] }
  | { t: 'avatar'; id: string; avatar: AvatarCustomization }
  /** `ping` 의 답. now 는 서버 시각 */
  | { t: 'pong'; now: number }
  /** 들어와 있는 전시관의 내용이 바뀌었다 (작품이 숨겨지거나 지워짐). 브라우저는 그 전시관을 자기 권한으로 다시 받는다 (D-144) */
  | { t: 'refresh'; room: string }
  /** 같은 채널의 채팅 글 (D-150). 보낸 사람에게는 cid 를 붙여 돌려보낸다 */
  | { t: 'chat'; m: ChatMessage; cid?: number }
  /** 보낸 글을 받지 않았다. retryMs 가 있으면 그만큼 뒤에 보낼 수 있다 (rate, restricted) */
  | { t: 'chatError'; cid: number; code: ChatError; retryMs?: number }
  /** 친구가 지금 있는 채널로 초대했다 (D-156) */
  | { t: 'invite'; invite: InviteDto }
  /** 받은 초대가 끝났다: 이 탭이나 다른 탭에서 수락·거절했거나, 만료됐거나, 보낸 사람이 거두었다 */
  | { t: 'inviteGone'; id: string }
  /** 내가 보낸 초대에 친구가 답했다 */
  | { t: 'inviteAnswer'; id: string; accepted: boolean; name: string }
  /** 친구 목록이 바뀌었다 (요청을 받음·수락됨·끊김). 무엇이 바뀌었는지는 담지 않는다 — 브라우저가 다시 받는다 */
  | { t: 'social'; kind: 'friends' }
  | { t: 'bye'; reason: ByeReason };

/** WebSocket 닫기 코드 (4000번대는 앱이 정한다) */
export const CLOSE_CODES: Record<ByeReason, number> = { invalid: 4003, rate: 4004, idle: 4005, busy: 4007, session: 4008 };
/** 닫기 코드 → 이유 */
export const closeReasonOf = (code: number): ByeReason | null => (Object.entries(CLOSE_CODES).find(([, c]) => c === code)?.[0] as ByeReason | undefined) ?? null;
/** 이 이유로 끊겼으면 스스로 다시 잇지 않는다 (다시 이어도 같은 결과다) */
export const NO_RECONNECT: readonly ByeReason[] = ['invalid', 'rate'];

/**
 * 받은 `denied` 가 지금 있으려는 곳의 것인지 (D-144). 입장 번호와 Room 이름이 모두 같아야 한다 —
 * 전시관에서 나와 다른 곳으로 가는 사이에 그 전시관이 비공개가 되어도, 뒤늦게 온 알림이 지금의 장면을 닫지 않는다.
 */
export function deniedApplies(msg: { seq: number; room: string }, seq: number, target: RoomTarget | null): boolean {
  return target !== null && msg.seq === seq && msg.room === roomBaseOf(target);
}

/**
 * n 번째로 다시 이을 때 기다리는 시간 (ms). 1초에서 두 배씩 15초까지, 여기에 ±15% 를 흩뜨린다 —
 * 서버가 돌아왔을 때 모든 브라우저가 같은 순간에 몰려오지 않게. rand 는 0~1.
 */
export function reconnectDelay(attempt: number, rand: number): number {
  const base = Math.min(REALTIME_RULES.reconnectMaxMs, REALTIME_RULES.reconnectBaseMs * 2 ** Math.min(Math.max(attempt, 1) - 1, 10));
  return Math.round(base * (0.85 + 0.3 * Math.min(Math.max(rand, 0), 1)));
}

/** 연결을 살핀 결과: 그대로 둔다 · 서버에 묻는다(`ping`) · 죽었다(끊고 다시 잇는다) */
export type LinkAction = 'none' | 'ping' | 'dead';

/**
 * 브라우저 쪽에서 연결이 살아 있는지 살핀다 (D-145). 닫힘 알림이 오지 않는 끊김(서버가 멈춤, 네트워크가 바뀜)은 조용함으로만 알 수 있다.
 * - 서버에게서 무엇이든 오면 살아 있는 것이다 (`heard`). 다른 사람의 위치가 오고 있으면 따로 묻지 않는다.
 * - pingIntervalMs 동안 조용하면 묻고(`ping`), slowAfterMs 가 되면 "느리다"(연결은 그대로), deadAfterMs 가 되면 "죽었다".
 *   잠깐의 지연은 그 안에 답이 오면 아무 일도 없었던 것이 된다.
 * - 살피는 타이머가 오래 멈췄다 돌아오면(가려진 탭, 잠든 기기) 그동안의 조용함을 서버 탓으로 치지 않는다 — 바로 묻고 그때부터 잰다.
 * 시각은 밖에서 준다 (ms). 타이머도 소켓도 모른다.
 */
export class LinkMonitor {
  private heardAt: number;
  private pingAt = -Infinity;
  private tickAt: number;

  constructor(now: number) {
    this.heardAt = now;
    this.tickAt = now;
  }

  /** 서버에게서 메시지가 왔다 */
  heard(now: number): void {
    this.heardAt = now;
  }

  /** 답이 늦고 있는가 (끊지는 않는다) */
  slow(now: number): boolean {
    return now - this.heardAt >= REALTIME_RULES.slowAfterMs;
  }

  /** watchTickMs 마다 부른다 */
  tick(now: number): LinkAction {
    const gap = now - this.tickAt;
    this.tickAt = now;
    if (gap > REALTIME_RULES.watchTickMs * 4) {
      this.heardAt = Math.max(this.heardAt, now - REALTIME_RULES.pingIntervalMs);
      this.pingAt = -Infinity;
    }
    const silence = now - this.heardAt;
    if (silence >= REALTIME_RULES.deadAfterMs) return 'dead';
    if (silence >= REALTIME_RULES.pingIntervalMs && now - this.pingAt >= REALTIME_RULES.pingIntervalMs) {
      this.pingAt = now;
      return 'ping';
    }
    return 'none';
  }
}

// ── 검증 ────────────────────────────────────────────────
const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const RESUME = /^[A-Za-z0-9_-]{16,64}$/;
/** 따라가기·초대 입장권 (서버가 만든 무작위 값) */
export const TICKET_PATTERN = /^[A-Za-z0-9_-]{16,64}$/;
const ID_LIKE = /^[A-Za-z0-9_-]{1,80}$/;

/** yaw 를 -π ~ π 로 */
export const wrapYaw = (yaw: number): number => Math.atan2(Math.sin(yaw), Math.cos(yaw));
const round3 = (v: number) => Math.round(v * 1000) / 1000;

/** 들어가려는 곳의 모양만 본다 (있는 곳인지·들어가도 되는지는 서버가 DB 로 확인한다) */
function parseRoomTarget(v: unknown): RoomTarget | null {
  if (typeof v !== 'object' || v === null) return null;
  const o = v as Record<string, unknown>;
  if (o.kind === 'plaza') return { kind: 'plaza' };
  if (o.kind === 'street') return typeof o.assignmentId === 'string' && o.assignmentId.length <= 40 && parseStreetAssignmentId(o.assignmentId) ? { kind: 'street', assignmentId: o.assignmentId } : null;
  if (o.kind === 'gallery') return typeof o.galleryId === 'string' && ID_LIKE.test(o.galleryId) ? { kind: 'gallery', galleryId: o.galleryId } : null;
  return null;
}

/**
 * 브라우저가 보낸 글자를 메시지로 읽는다. 모양이 맞지 않으면 null (그 연결은 끊는다).
 * 여기서 보는 것은 모양뿐이다 — 들어가도 되는 곳인지, 좌표가 걸어 다닐 수 있는 곳인지, 너무 빠르지 않은지는 서버가 따로 본다.
 * 외형은 팔레트 안의 값만 받는다 (`isValidAvatar`). 모르는 필드는 버린다. 사용자 ID·이름·권한 같은 값은 읽지도 않는다.
 */
export function parseClientMessage(raw: string): ClientMessage | null {
  if (raw.length > REALTIME_RULES.maxMessageBytes) return null;
  let v: unknown;
  try {
    v = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  if (o.t === 'move') {
    if (!num(o.x) || !num(o.z) || !num(o.yaw) || (o.m !== 0 && o.m !== 1 && o.m !== 2)) return null;
    return { t: 'move', x: o.x, z: o.z, yaw: o.yaw, m: o.m };
  }
  if (o.t === 'enter') {
    const room = parseRoomTarget(o.room);
    if (!room || !num(o.seq) || !Number.isInteger(o.seq) || o.seq < 0 || o.seq > 1e9) return null;
    if (!num(o.x) || !num(o.z) || !num(o.yaw) || !isValidAvatar(o.avatar) || typeof o.resume !== 'string' || !RESUME.test(o.resume)) return null;
    if (o.ticket !== undefined && (typeof o.ticket !== 'string' || !TICKET_PATTERN.test(o.ticket))) return null;
    // 다시 들어갈 때 바라는 채널 (있고 자리가 있을 때만 서버가 따른다 — 보장하지 않는다)
    if (o.prefer !== undefined && (!num(o.prefer) || !Number.isInteger(o.prefer) || o.prefer < 1 || o.prefer > REALTIME_RULES.maxInstances)) return null;
    return {
      t: 'enter',
      seq: o.seq,
      room,
      avatar: normalizeAvatar(o.avatar),
      x: o.x,
      z: o.z,
      yaw: o.yaw,
      resume: o.resume,
      ...(typeof o.ticket === 'string' ? { ticket: o.ticket } : {}),
      ...(typeof o.prefer === 'number' ? { prefer: o.prefer } : {}),
    };
  }
  if (o.t === 'chat') {
    // 길이·내용은 서버가 다듬은 뒤에 본다 (chatError invalid). 여기서는 터무니없이 긴 것만 모양 오류로 끊는다
    if (!num(o.cid) || !Number.isInteger(o.cid) || o.cid < 0 || o.cid > 1e9 || typeof o.text !== 'string' || o.text.length > CHAT_RULES.maxChars * 4) return null;
    return { t: 'chat', cid: o.cid, text: o.text };
  }
  if (o.t === 'leave') return { t: 'leave' };
  if (o.t === 'ping') return { t: 'ping' };
  if (o.t === 'avatar') {
    if (!isValidAvatar(o.avatar)) return null;
    return { t: 'avatar', avatar: normalizeAvatar(o.avatar) };
  }
  return null;
}

/**
 * 받은 위치를 서버가 받아들일 위치로 만든다 (D-133, D-140):
 * ① 지난 위치에서 그 시간 동안 갈 수 있는 거리(가장 빠른 속도 × 시간 + 여유)까지만 옮기고
 * ② 그 장면에서 걸어 다닐 수 없는 곳(범위 밖, 분수·건물·벤치·가구 속)이면 가장 가까운 바깥으로 민다.
 * 순간 이동이나 벽을 뚫는 이동을 보내도 다른 사람에게는 걸어갈 수 있는 만큼, 갈 수 있는 곳까지만 움직인 것으로 보인다.
 */
export function limitMove(space: SceneSpace, prev: { x: number; z: number }, next: { x: number; z: number }, elapsedMs: number): { x: number; z: number; limited: boolean } {
  let x = next.x;
  let z = next.z;
  let limited = false;
  const dx = x - prev.x;
  const dz = z - prev.z;
  const dist = Math.hypot(dx, dz);
  const allowed = REALTIME_RULES.maxSpeed * (Math.max(0, elapsedMs) / 1000) + REALTIME_RULES.speedSlack;
  if (dist > allowed) {
    const k = allowed / dist;
    x = prev.x + dx * k;
    z = prev.z + dz * k;
    limited = true;
  }
  const settled = settleInSpace(space, x, z);
  return { x: round3(settled.x), z: round3(settled.z), limited: limited || settled.moved };
}

/** 내보내는 위치의 자릿수를 줄인다 (mm, 0.001 라디안) */
export const packState = (id: string, p: { x: number; z: number; yaw: number; m: MoveMode }): StateRow => [id, round3(p.x), round3(p.z), round3(wrapYaw(p.yaw)), p.m];

/** 손님의 이름. 서버가 연결마다 정한다 — 회원의 별명과 헷갈리지 않게 화면은 종류(kind)로 따로 표시한다 */
export const guestName = (n: number): string => `손님 ${String(1000 + (Math.abs(Math.trunc(n)) % 9000))}`;

// ── 보간 (웹) ───────────────────────────────────────────
export interface MotionSample {
  /** 서버 시각 (ms) */
  t: number;
  x: number;
  z: number;
  yaw: number;
  m: MoveMode;
}

export interface MotionPose {
  x: number;
  z: number;
  yaw: number;
  /** 지금 움직이는 빠르기 (m/s) — 걷기 애니메이션에 쓴다 */
  speed: number;
  /** 걸어서 갈 수 없는 거리를 건너뛰었다 (다시 나타나게 한다) */
  teleported: boolean;
}

const lerpYaw = (a: number, b: number, k: number) => a + wrapYaw(b - a) * k;
/** 뒤처진 자리를 따라잡는 가장 빠른 속도 (m/s) */
const CATCH_UP_SPEED = 15;

/**
 * 화면에 그리는 자리를 받은 모습(pose) 쪽으로 옮긴다. 메시지가 늦게 몰려 와 받은 모습이 한 번에 크게 달라져도
 * 그리는 자리는 0.1초쯤에 걸쳐 따라가고, 많이 뒤처졌으면 빠르게 달려서 따라잡는다 (튀지 않는다). 건너뛴 경우(teleported)와 아주 먼 경우는 바로 옮긴다.
 * dt 는 지난 프레임부터의 시간(초).
 */
export function followPose(drawn: { x: number; z: number; yaw: number }, pose: MotionPose, dt: number): void {
  const dist = Math.hypot(pose.x - drawn.x, pose.z - drawn.z);
  if (pose.teleported || dist > REALTIME_RULES.teleportDistance) {
    drawn.x = pose.x;
    drawn.z = pose.z;
    drawn.yaw = pose.yaw;
    return;
  }
  const k = 1 - Math.exp(-Math.max(0, dt) * 22);
  // 많이 뒤처졌을 때도 한 번에 끌려오지 않게, 따라잡는 빠르기를 달리기의 두 배쯤으로 묶는다
  const step = Math.min(dist * k, CATCH_UP_SPEED * Math.max(0, dt));
  if (dist > 1e-6) {
    drawn.x += ((pose.x - drawn.x) / dist) * step;
    drawn.z += ((pose.z - drawn.z) / dist) * step;
  }
  drawn.yaw = lerpYaw(drawn.yaw, pose.yaw, k);
}

/**
 * 한 사람의 움직임 기록. 서버가 보낸 위치(바뀐 때만 온다)를 쌓아 두고, 조금 과거의 시각을 물으면 그 앞뒤 두 위치를 이어 돌려준다.
 * - 서 있다가 걷기 시작한 경우: 두 위치 사이가 길어도 천천히 미끄러지지 않게, 뒤 위치의 한 틱 앞까지는 앞 위치에 서 있는다.
 * - 걷는 중에 메시지가 빠진 경우: 빠진 틱은 앞뒤 위치를 그대로 이어 메운다.
 * - 새 위치가 늦는 경우: 걷는 중이었으면 마지막 속도로 잠깐(maxExtrapolateMs) 이어 가고 선다.
 * - 한 번에 멀리 옮겨진 경우: 잇지 않고 새 위치로 옮긴다 (teleported).
 */
export class MotionTrack {
  private samples: MotionSample[] = [];
  private jumpAt = -Infinity;

  constructor(first: MotionSample) {
    this.samples.push(first);
  }

  push(s: MotionSample): void {
    const last = this.samples[this.samples.length - 1]!;
    // 순서가 뒤바뀐(더 오래된) 것은 버린다
    if (s.t <= last.t) return;
    if (Math.hypot(s.x - last.x, s.z - last.z) > REALTIME_RULES.teleportDistance) {
      this.samples = [s];
      this.jumpAt = s.t;
      return;
    }
    this.samples.push(s);
    if (this.samples.length > 16) this.samples.shift();
  }

  /** 가장 최근에 받은 위치 */
  latest(): MotionSample {
    return this.samples[this.samples.length - 1]!;
  }

  /** time(서버 시각)의 모습. 건너뛴 표시(teleported)는 한 번만 돌려준다 */
  at(time: number): MotionPose {
    const list = this.samples;
    const teleported = this.jumpAt !== -Infinity;
    this.jumpAt = -Infinity;
    const first = list[0]!;
    if (list.length === 1) return this.after(first, time, teleported);
    if (time <= first.t) return { x: first.x, z: first.z, yaw: first.yaw, speed: 0, teleported };
    const last = list[list.length - 1]!;
    if (time >= last.t) return this.after(last, time, teleported);
    let i = list.length - 2;
    while (i > 0 && list[i]!.t > time) i--;
    const a = list[i]!;
    const b = list[i + 1]!;
    // 서 있다가 움직인 구간은 마지막 한 틱 동안만 옮긴다 (서 있는 동안에는 위치가 오지 않아 두 위치 사이가 길다).
    // 걷는 중에 사이가 긴 것은 메시지가 빠진 것이다 — 그때는 사이 전체를 이어 그린다 (뒤늦게 한꺼번에 튀지 않게)
    const start = a.m === 0 && b.t - a.t > REALTIME_RULES.tickMs * 2.5 ? b.t - REALTIME_RULES.tickMs : a.t;
    if (time <= start) return { x: a.x, z: a.z, yaw: a.yaw, speed: 0, teleported };
    const span = b.t - start;
    const k = (time - start) / span;
    const dist = Math.hypot(b.x - a.x, b.z - a.z);
    return { x: a.x + (b.x - a.x) * k, z: a.z + (b.z - a.z) * k, yaw: lerpYaw(a.yaw, b.yaw, k), speed: dist / (span / 1000), teleported };
  }

  /** 마지막 위치 뒤: 걷는 중이었으면 잠깐 이어 가고, 아니면 그 자리 */
  private after(last: MotionSample, time: number, teleported: boolean): MotionPose {
    const prev = this.samples.length > 1 ? this.samples[this.samples.length - 2]! : null;
    const over = time - last.t;
    if (last.m === 0 || !prev || over <= 0) return { x: last.x, z: last.z, yaw: last.yaw, speed: 0, teleported };
    // 서 있다가 막 움직인 경우의 속도는 마지막 한 틱으로 잰다 (그 사이의 긴 시간으로 나누면 거의 0 이 된다)
    const span = (prev.m === 0 ? Math.min(last.t - prev.t, REALTIME_RULES.tickMs) : last.t - prev.t) / 1000;
    const vx = (last.x - prev.x) / span;
    const vz = (last.z - prev.z) / span;
    const speed = Math.hypot(vx, vz);
    const ahead = Math.min(over, REALTIME_RULES.maxExtrapolateMs) / 1000;
    return { x: last.x + vx * ahead, z: last.z + vz * ahead, yaw: last.yaw, speed: over < REALTIME_RULES.maxExtrapolateMs ? speed : 0, teleported };
  }
}
