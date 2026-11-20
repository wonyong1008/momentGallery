// 실시간 멀티플레이 1단계 (D-129~D-136): 같은 전시관에 들어온 실제 사용자끼리 서로의 캐릭터를 본다.
// 웹(접속·전송·보간)과 API(Room·검증·중계)가 같은 규칙과 메시지 모양을 쓴다. 순수 함수뿐이라 양쪽에서 단위 테스트한다.
//
// - Room = 전시관 하나 (전시관의 고유 ID). 광장·전시 거리는 동기화하지 않는다.
// - 연결 하나 = 전시관 하나. 다른 전시관으로 가면 연결을 끊고 새로 맺는다.
// - 서버로 가는 것은 실제 사용자(회원·손님)뿐이다. NPC 는 브라우저 안의 시뮬레이션이고 서버는 NPC 를 모른다.
import { isValidAvatar, normalizeAvatar, type AvatarCustomization } from './index';
import { ROOM_SIZE } from './framing';

/** WebSocket 주소 (웹의 개발 서버가 API 로 넘겨준다). `?gallery=<전시관 ID>` 를 붙인다 */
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
  /** 벽에서 이만큼 안쪽까지만 설 수 있다 (m) */
  wallInset: 0.3,
  /** Room 하나의 최대 인원. 넘으면 새 연결은 받지 않는다 (그 사람은 혼자 관람한다) */
  roomCapacity: 30,
  /** 한 접속 주소가 동시에 맺을 수 있는 연결 수 */
  connectionsPerAddress: 24,
  /** 연결 하나가 보낼 수 있는 메시지: 한꺼번에 이만큼, 초당 이만큼 채워진다 */
  messageBurst: 30,
  messagesPerSecond: 20,
  /** 한도를 넘겨 버려진 메시지가 이만큼 쌓이면 연결을 끊는다 */
  maxDropped: 200,
  /** 메시지 하나의 최대 크기 (바이트) */
  maxMessageBytes: 2048,
  /** 연결한 뒤 이 시간 안에 입장(hello)하지 않으면 끊는다 */
  helloTimeoutMs: 8000,
  /** 서버가 살아 있는지 묻는 간격. 두 번 답이 없으면 끊는다 */
  heartbeatMs: 20_000,
  /** 끊겼을 때 다시 잇는 간격: 처음, 최대 (두 배씩 늘린다) */
  reconnectBaseMs: 1000,
  reconnectMaxMs: 15_000,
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
  /** 이 연결의 공개 ID (연결할 때마다 새로 만든다). 회원 ID 가 아니다 */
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

/** 서버가 연결을 끝내는 이유 */
export type ByeReason =
  /** 같은 사람이 같은 전시관에 다시 들어왔다 (다른 탭, 새로 고침) — 이전 연결을 끝낸다 */
  | 'replaced'
  /** 전시관이 지워졌거나 더는 볼 수 없게 됐다 */
  | 'gone'
  /** 메시지가 규칙에 맞지 않았다 */
  | 'invalid'
  /** 메시지를 너무 많이 보냈다 */
  | 'rate'
  /** 입장하지 않았거나 응답이 없다 */
  | 'idle';

/** 연결을 받지 않는 이유 (입장 전에 서버가 알려 준다) */
export type RejectReason = 'full' | 'busy';

// ── 메시지 ──────────────────────────────────────────────
export type ClientMessage =
  /** 입장: 내 외형과 서 있는 자리. resume 은 이 탭만 아는 값 — 다시 이을 때 이전 연결을 정리하는 데 쓴다 */
  | { t: 'hello'; avatar: AvatarCustomization; x: number; z: number; yaw: number; resume: string }
  | { t: 'move'; x: number; z: number; yaw: number; m: MoveMode }
  | { t: 'avatar'; avatar: AvatarCustomization };

/** 위치 묶음의 한 줄: [연결 ID, x, z, yaw, 움직임] */
export type StateRow = [id: string, x: number, z: number, yaw: number, m: MoveMode];

export type ServerMessage =
  | { t: 'welcome'; you: PresencePlayer; players: PresencePlayer[]; now: number }
  | { t: 'join'; player: PresencePlayer }
  | { t: 'leave'; id: string }
  | { t: 'state'; now: number; p: StateRow[] }
  | { t: 'avatar'; id: string; avatar: AvatarCustomization }
  | { t: 'bye'; reason: ByeReason };

/** WebSocket 닫기 코드 (4000번대는 앱이 정한다) */
export const CLOSE_CODES: Record<ByeReason | RejectReason, number> = { replaced: 4001, gone: 4002, invalid: 4003, rate: 4004, idle: 4005, full: 4006, busy: 4007 };
/** 닫기 코드 → 이유. 다시 잇지 않는 코드를 가리는 데 쓴다 */
export const closeReasonOf = (code: number): ByeReason | RejectReason | null =>
  (Object.entries(CLOSE_CODES).find(([, c]) => c === code)?.[0] as ByeReason | RejectReason | undefined) ?? null;
/** 이 이유로 끊겼으면 스스로 다시 잇지 않는다 (다시 이어도 같은 결과이거나, 다른 탭을 밀어내게 된다) */
export const NO_RECONNECT: readonly (ByeReason | RejectReason)[] = ['replaced', 'gone', 'invalid', 'rate'];

// ── 검증 ────────────────────────────────────────────────
const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const RESUME = /^[A-Za-z0-9_-]{16,64}$/;

/** yaw 를 -π ~ π 로 */
export const wrapYaw = (yaw: number): number => Math.atan2(Math.sin(yaw), Math.cos(yaw));
const round3 = (v: number) => Math.round(v * 1000) / 1000;

/** 전시관 안에서 설 수 있는 범위 (벽 안쪽). 방의 크기는 모든 전시관이 같다 */
export const ROOM_LIMITS = {
  maxX: ROOM_SIZE.halfW - REALTIME_RULES.wallInset,
  maxZ: ROOM_SIZE.halfD - REALTIME_RULES.wallInset,
} as const;

/** 좌표를 방 안으로 당긴다 */
export function clampToRoom(x: number, z: number): { x: number; z: number } {
  return { x: Math.max(-ROOM_LIMITS.maxX, Math.min(ROOM_LIMITS.maxX, x)), z: Math.max(-ROOM_LIMITS.maxZ, Math.min(ROOM_LIMITS.maxZ, z)) };
}

/**
 * 브라우저가 보낸 글자를 메시지로 읽는다. 모양이 맞지 않으면 null (그 연결은 끊는다).
 * 여기서 보는 것은 모양뿐이다 — 좌표가 방 안인지, 너무 빠르지 않은지는 서버가 `limitMove` 로 따로 본다.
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
  if (o.t === 'hello') {
    if (!num(o.x) || !num(o.z) || !num(o.yaw) || !isValidAvatar(o.avatar) || typeof o.resume !== 'string' || !RESUME.test(o.resume)) return null;
    return { t: 'hello', avatar: normalizeAvatar(o.avatar), x: o.x, z: o.z, yaw: o.yaw, resume: o.resume };
  }
  if (o.t === 'avatar') {
    if (!isValidAvatar(o.avatar)) return null;
    return { t: 'avatar', avatar: normalizeAvatar(o.avatar) };
  }
  return null;
}

/**
 * 받은 위치를 서버가 받아들일 위치로 만든다: 방 안으로 당기고, 지난 위치에서 그 시간 동안 갈 수 있는 거리(가장 빠른 속도 × 시간 + 여유)까지만 옮긴다.
 * 순간 이동이나 지나치게 빠른 이동을 보내도 다른 사람에게는 걸어갈 수 있는 만큼만 움직인 것으로 보인다.
 */
export function limitMove(prev: { x: number; z: number }, next: { x: number; z: number }, elapsedMs: number): { x: number; z: number; limited: boolean } {
  const target = clampToRoom(next.x, next.z);
  const dx = target.x - prev.x;
  const dz = target.z - prev.z;
  const dist = Math.hypot(dx, dz);
  const allowed = REALTIME_RULES.maxSpeed * (Math.max(0, elapsedMs) / 1000) + REALTIME_RULES.speedSlack;
  if (dist <= allowed) return { x: round3(target.x), z: round3(target.z), limited: target.x !== next.x || target.z !== next.z };
  const k = allowed / dist;
  return { x: round3(prev.x + dx * k), z: round3(prev.z + dz * k), limited: true };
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

/**
 * 한 사람의 움직임 기록. 서버가 보낸 위치(바뀐 때만 온다)를 쌓아 두고, 조금 과거의 시각을 물으면 그 앞뒤 두 위치를 이어 돌려준다.
 * - 서 있다가 걷기 시작한 경우: 두 위치 사이가 길어도 천천히 미끄러지지 않게, 뒤 위치의 한 틱 앞까지는 앞 위치에 서 있는다.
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
    // 오래 서 있다가 움직인 구간은 마지막 한 틱 동안만 옮긴다
    const start = b.t - a.t > REALTIME_RULES.tickMs * 2.5 ? b.t - REALTIME_RULES.tickMs : a.t;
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
    if (last.m === 0 || !prev || over <= 0 || last.t - prev.t > REALTIME_RULES.tickMs * 2.5) return { x: last.x, z: last.z, yaw: last.yaw, speed: 0, teleported };
    const span = (last.t - prev.t) / 1000;
    const vx = (last.x - prev.x) / span;
    const vz = (last.z - prev.z) / span;
    const speed = Math.hypot(vx, vz);
    const ahead = Math.min(over, REALTIME_RULES.maxExtrapolateMs) / 1000;
    const p = clampToRoom(last.x + vx * ahead, last.z + vz * ahead);
    return { x: p.x, z: p.z, yaw: last.yaw, speed: over < REALTIME_RULES.maxExtrapolateMs ? speed : 0, teleported };
  }
}
