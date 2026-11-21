// 실시간 Room 의 상태와 규칙 (D-129~D-143). 전송 수단(WebSocket)과 DB 를 모른다 — 연결 ID 와 글자만 주고받으므로
// 소켓 없이 단위 테스트할 수 있고, 나중에 여러 서버로 나눌 때 이 안의 "Room 에 누가 있는가"만 공용 저장소로 옮기면 된다.
//
// - Room = 장면 하나(광장 · 거리 배정 하나 · 전시관 하나). 사람이 많으면 같은 Room 이 인스턴스(#1, #2 …)로 나뉘고,
//   같은 인스턴스의 사람에게만 서로의 위치를 보낸다. 빈 인스턴스는 바로 없앤다.
// - 연결 하나는 한 번에 한 Room 에만 있다. 다른 Room 에 들어가면 앞의 Room 에서는 나온다.
// - 접속자는 실제 사람뿐이다 (회원·손님). NPC 는 브라우저 안에만 있고 이곳에 등록되지 않는다.
// - 누구인지(회원 ID·이름)는 연결을 받을 때 서버가 세션에서 정한다. 브라우저가 보낸 메시지에서는 외형과 위치만 읽는다.
// - 들어가도 되는 곳인지(전시관의 공개 범위, 거리 배정)는 여기서 정하지 않는다 — socket.ts 가 DB 로 확인한 뒤 enter 를 부른다.
import {
  CHAT_RULES,
  CLOSE_CODES,
  FRIEND_RULES,
  REALTIME_RULES,
  chatTextOk,
  normalizeChatText,
  guestName,
  limitMove,
  packState,
  parseClientMessage,
  pickSpawn,
  roomBaseOf,
  wrapYaw,
  type AvatarCustomization,
  type ByeReason,
  type ChatError,
  type ChatMessage,
  type FriendUserDto,
  type InviteDto,
  type DeniedReason,
  type MoveMode,
  type PresencePlayer,
  type RoomTarget,
  type SceneKind,
  type SceneSpace,
  type ServerMessage,
} from '@gallery-town/shared';

/** 연결에 글자를 보내고 끊는 수단. 실제로는 WebSocket, 테스트에서는 기록만 하는 가짜 */
export interface Transport {
  send(connId: string, data: string): void;
  close(connId: string, code: number, reason: string): void;
}

/**
 * 연결을 받을 때 서버가 정한 신원. 브라우저가 보낸 값이 아니다. sessionId 는 그 회원의 로그인 세션(해시) — 세션이 끝나면 연결도 끝낸다.
 * verified 는 이메일 인증을 마쳤는지 (채팅을 쓸 수 있는지, D-151)
 */
export type Identity = { kind: 'member'; userId: string; sessionId: string; name: string; handle: string | null; verified?: boolean } | { kind: 'guest' };

/** 회원마다 서버가 들고 있는 것 (그 회원의 모든 연결이 함께 쓴다): 차단 관계와 운영자의 채팅 이용 제한 */
export interface MemberState {
  /** 이 회원이 차단했거나 이 회원을 차단한 회원 (양쪽 모두 서로의 채팅을 받지 않는다, D-148) */
  blocks: Iterable<string>;
  /** 채팅 이용 제한이 끝나는 시각(ms). 풀 때까지면 Infinity, 없으면 null (D-153) */
  chatUntil: number | null;
}

/** 서버 메모리에 잠깐 두는 채팅 글 (신고 확인용, D-152). DB 에 쓰지 않는다 */
export interface LoggedChat {
  id: string;
  base: string;
  instance: number;
  senderId: string;
  senderHandle: string | null;
  name: string;
  text: string;
  at: number;
  /** 이 글을 받은 회원 (신고는 받은 사람만 할 수 있다) */
  audience: Set<string>;
}

/** 따라가기·초대의 1회용 입장권 (D-155): 그 회원이 그 채널에 들어갈 때 한 번 쓴다. 쓸 때까지 자리 하나를 잡아 둔다 */
interface Ticket {
  token: string;
  userId: string;
  base: string;
  instance: number;
  /** 따라가는 사람 (그 사람이 채널에 남아 있어야 들어간다) */
  targetId: string;
  expiresAt: number;
}

interface Invite {
  id: string;
  fromId: string;
  from: FriendUserDto;
  toId: string;
  base: string;
  instance: number;
  place: InviteDto['place'];
  expiresAt: number;
}

export type TicketResult = { ok: true; ticket: string; expiresAt: number } | { ok: false; reason: 'moved' | 'full' };
export type InviteAnswer = TicketResult | { ok: false; reason: 'expired' };

/** 브라우저가 들어가겠다고 한 곳. socket.ts 가 권한을 확인한 뒤 enter 또는 deny 로 답한다 */
export interface EnterRequest {
  seq: number;
  room: RoomTarget;
}

interface Conn {
  id: string;
  identity: Identity;
  address: string;
  /** 다른 사람에게 보이는 이름 (회원 = 별명, 손님 = 서버가 정한 "손님 ####") */
  name: string;
  room: Room | null;
  /** 지금 Room 에서의 공개 ID (들어올 때마다 새로 만든다) */
  pid: string;
  /** 가장 최근에 받은 입장 요청의 번호. 이보다 앞선 요청의 답은 버린다 */
  seq: number;
  /** 입장 요청을 받아 권한을 확인하는 중 */
  entering: { avatar: AvatarCustomization; x: number; z: number; yaw: number; resume: string; base: string; prefer: number | null } | null;
  resume: string | null;
  avatar: AvatarCustomization | null;
  x: number;
  z: number;
  yaw: number;
  m: MoveMode;
  /** 마지막으로 위치를 받아들인 시각 */
  movedAt: number;
  /** 메시지 한도 (토큰 버킷) */
  tokens: number;
  tokensAt: number;
  dropped: number;
  /** 서버가 속도·범위를 고쳐 받아들인 횟수 (관찰용) */
  limited: number;
  /** 지금 Room 에 들어온 시각 (같은 회원이 여러 탭이면 가장 최근에 들어간 곳을 그 사람의 위치로 본다) */
  enteredAt: number;
  /** 입장권으로 들어오려는 중이면 그 입장권 */
  ticket: string | null;
  /** 채팅 한도 (토큰 버킷 + 최근 1분의 보낸 시각) */
  chatTokens: number;
  chatTokensAt: number;
  chatTimes: number[];
  /** 최근에 보낸 글 (되풀이 확인, 5분) */
  chatRecent: { text: string; at: number }[];
}

interface Room {
  /** `<이름>#<인스턴스>` */
  key: string;
  base: string;
  instance: number;
  space: SceneSpace;
  /** 입장을 마친 연결 */
  players: Map<string, Conn>;
  /** 지난 틱 뒤로 위치가 바뀐 연결 */
  dirty: Set<string>;
  /** 이 채널의 최근 채팅 (신고 확인용, 최대 CHAT_RULES.logPerRoom) */
  log: LoggedChat[];
}

export interface HubStats {
  connections: number;
  /** Room 에 들어와 있는 실제 접속자 (모든 Room 의 합). NPC 는 서버에 없다 */
  players: number;
  members: number;
  guests: number;
  rooms: { room: string; instance: number; kind: SceneKind; players: number; members: number; guests: number }[];
  /** 지금까지 내보낸 메시지 수와 글자 수 */
  sentMessages: number;
  sentBytes: number;
  receivedMessages: number;
  /** 채팅: 받아 중계한 글, 거절한 글, 신고 확인용으로 메모리에 둔 글 */
  chat: { accepted: number; rejected: number; kept: number };
  /** 잡아 둔 입장권과 처리 전 초대 */
  tickets: number;
  invites: number;
}

export class RealtimeHub {
  private conns = new Map<string, Conn>();
  private rooms = new Map<string, Room>();
  private perAddress = new Map<string, number>();
  private guestSeq = Math.floor(Math.random() * 9000);
  private sentMessages = 0;
  private sentBytes = 0;
  private receivedMessages = 0;
  /** 회원 ID → 그 회원의 연결들 */
  private byUser = new Map<string, Set<string>>();
  /** 회원 ID → 차단 관계 (연결된 회원만) */
  private blocks = new Map<string, Set<string>>();
  /** 회원 ID → 채팅 이용 제한이 끝나는 시각 */
  private chatBans = new Map<string, number>();
  /** 글 ID → 글 (신고 확인용, CHAT_RULES.evidenceMs 동안) */
  private messages = new Map<string, LoggedChat>();
  private tickets = new Map<string, Ticket>();
  private invites = new Map<string, Invite>();
  private chatAccepted = 0;
  private chatRejected = 0;

  constructor(
    private transport: Transport,
    private now: () => number = Date.now,
    /** Room 에 들어올 때 붙이는 공개 ID 를 만든다 (테스트에서는 정해진 값) */
    private newId: (connId: string) => string = () => Math.random().toString(36).slice(2, 12) + Math.random().toString(36).slice(2, 8),
    /** 입장권·초대·글의 ID 를 만든다 (실제로는 무작위 값, 테스트에서는 정해진 값) */
    private newToken: (kind: 'ticket' | 'invite' | 'chat') => string = (kind) => `${kind}-${Math.random().toString(36).slice(2, 14)}${Math.random().toString(36).slice(2, 14)}`,
  ) {}

  // ── 연결 ──
  /** 새 연결을 받을 수 있는지 (접속 주소별 연결 수) */
  admission(address: string): 'busy' | null {
    return (this.perAddress.get(address) ?? 0) >= REALTIME_RULES.connectionsPerAddress ? 'busy' : null;
  }

  /** 연결을 등록한다. 아직 어느 Room 에도 없다 — enter 로 들어간다. 회원이면 차단 관계와 채팅 제한을 함께 받는다 */
  connect(connId: string, identity: Identity, address: string, state?: MemberState): void {
    const at = this.now();
    if (identity.kind === 'member') {
      const set = this.byUser.get(identity.userId) ?? new Set<string>();
      set.add(connId);
      this.byUser.set(identity.userId, set);
      if (state) this.setMemberState(identity.userId, state);
    }
    this.conns.set(connId, {
      id: connId,
      identity,
      address,
      name: identity.kind === 'member' ? identity.name : guestName(this.guestSeq++),
      room: null,
      pid: '',
      seq: -1,
      entering: null,
      resume: null,
      avatar: null,
      x: 0,
      z: 0,
      yaw: 0,
      m: 0,
      movedAt: at,
      tokens: REALTIME_RULES.messageBurst,
      tokensAt: at,
      dropped: 0,
      limited: 0,
      enteredAt: 0,
      ticket: null,
      chatTokens: CHAT_RULES.burst,
      chatTokensAt: at,
      chatTimes: [],
      chatRecent: [],
    });
    this.perAddress.set(address, (this.perAddress.get(address) ?? 0) + 1);
  }

  /** 연결이 끊겼다 (소켓이 닫힘). 여러 번 불러도 된다 */
  disconnect(connId: string): void {
    const conn = this.conns.get(connId);
    if (!conn) return;
    this.conns.delete(connId);
    const n = (this.perAddress.get(conn.address) ?? 1) - 1;
    if (n > 0) this.perAddress.set(conn.address, n);
    else this.perAddress.delete(conn.address);
    if (conn.identity.kind === 'member') {
      const userId = conn.identity.userId;
      const set = this.byUser.get(userId);
      set?.delete(connId);
      // 그 회원의 마지막 연결이면 회원 상태도 놓는다 (다시 이으면 DB 에서 새로 읽는다)
      if (set && set.size === 0) {
        this.byUser.delete(userId);
        this.blocks.delete(userId);
        this.chatBans.delete(userId);
      }
    }
    this.leaveRoom(conn);
  }

  /** Room 에서 나온다 (연결은 둔다). 남은 사람에게 알리고, 빈 인스턴스는 없앤다 */
  private leaveRoom(conn: Conn): void {
    const room = conn.room;
    if (!room) return;
    conn.room = null;
    room.players.delete(conn.id);
    room.dirty.delete(conn.id);
    if (room.players.size === 0) this.rooms.delete(room.key);
    else this.broadcast(room, { t: 'leave', id: conn.pid });
  }

  /** 이유를 알리고 연결을 끝낸다 */
  private drop(conn: Conn, reason: ByeReason): void {
    this.send(conn.id, { t: 'bye', reason });
    this.disconnect(conn.id);
    this.transport.close(conn.id, CLOSE_CODES[reason], reason);
  }

  /** Room 에서 내보낸다 (연결은 둔다): 같은 사람이 다시 들어왔거나, 더는 볼 수 없는 곳이 됐다 */
  private evict(conn: Conn, reason: DeniedReason): void {
    const room = conn.room;
    if (!room) return;
    this.leaveRoom(conn);
    // 번호와 Room 이름을 함께 보낸다 — 그사이 다른 곳으로 간 브라우저는 이 알림을 버린다 (D-144)
    this.send(conn.id, { t: 'denied', seq: conn.seq, reason, room: room.base });
  }

  // ── 메시지 ──
  /**
   * 브라우저가 보낸 글자를 처리한다. 입장 요청이면 그 내용을 돌려준다 — 부른 쪽(socket.ts)이 들어가도 되는 곳인지 확인하고
   * enter 또는 deny 를 부른다. 입장 요청을 받은 순간 앞의 Room 에서는 나온다 (확인하는 동안 두 곳에 있지 않는다).
   */
  receive(connId: string, raw: string): EnterRequest | null {
    const conn = this.conns.get(connId);
    if (!conn) return null;
    this.receivedMessages++;
    if (!this.allow(conn)) {
      if (++conn.dropped > REALTIME_RULES.maxDropped) this.drop(conn, 'rate');
      return null;
    }
    const msg = parseClientMessage(raw);
    if (!msg) {
      this.drop(conn, 'invalid');
      return null;
    }
    if (msg.t === 'enter') {
      this.leaveRoom(conn);
      conn.seq = msg.seq;
      conn.entering = { avatar: msg.avatar, x: msg.x, z: msg.z, yaw: msg.yaw, resume: msg.resume, base: roomBaseOf(msg.room), prefer: msg.prefer ?? null };
      conn.ticket = msg.ticket ?? null;
      return { seq: msg.seq, room: msg.room };
    }
    if (msg.t === 'chat') {
      this.chat(conn, msg.cid, msg.text);
      return null;
    }
    if (msg.t === 'ping') {
      // 브라우저가 서버가 살아 있는지 묻는다 (D-145). Room 에 있지 않아도 답한다
      this.send(conn.id, { t: 'pong', now: this.now() });
      return null;
    }
    if (msg.t === 'leave') {
      conn.entering = null;
      this.leaveRoom(conn);
      return null;
    }
    if (msg.t === 'avatar') {
      conn.avatar = msg.avatar;
      if (conn.room) this.broadcast(conn.room, { t: 'avatar', id: conn.pid, avatar: msg.avatar }, conn.id);
      return null;
    }
    // 이동: Room 에 있을 때만. 장면을 옮기는 사이에 온 것은 조용히 버린다
    const room = conn.room;
    if (!room) return null;
    const at = this.now();
    const next = limitMove(room.space, conn, msg, at - conn.movedAt);
    if (next.limited) conn.limited++;
    const yaw = wrapYaw(msg.yaw);
    if (next.x === conn.x && next.z === conn.z && yaw === conn.yaw && msg.m === conn.m) return null;
    conn.x = next.x;
    conn.z = next.z;
    conn.yaw = yaw;
    conn.m = msg.m;
    conn.movedAt = at;
    room.dirty.add(conn.id);
    return null;
  }

  private allow(conn: Conn): boolean {
    const at = this.now();
    conn.tokens = Math.min(REALTIME_RULES.messageBurst, conn.tokens + ((at - conn.tokensAt) / 1000) * REALTIME_RULES.messagesPerSecond);
    conn.tokensAt = at;
    if (conn.tokens < 1) return false;
    conn.tokens -= 1;
    return true;
  }

  /** 입장 요청을 거절한다 (없는 곳, 볼 수 없는 곳). 그사이 다른 요청이 왔으면 아무것도 하지 않는다 */
  deny(connId: string, seq: number, reason: DeniedReason): void {
    const conn = this.conns.get(connId);
    if (!conn || conn.seq !== seq || !conn.entering) return;
    const base = conn.entering.base;
    conn.entering = null;
    const follow = conn.ticket !== null;
    conn.ticket = null;
    this.send(connId, follow ? { t: 'denied', seq, reason, room: base, follow } : { t: 'denied', seq, reason, room: base });
  }

  /**
   * 권한 확인을 마친 입장. base 는 Room 의 이름(`plaza` · `street:<배정 ID>` · `gallery:<전시관 ID>`), space 는 그 장면의 공간이다.
   * 자리가 있는 가장 앞 인스턴스에 넣고, 서려던 자리에 누가 있으면 가까운 빈 자리로 옮겨 알려 준다.
   */
  enter(connId: string, seq: number, base: string, space: SceneSpace): void {
    const conn = this.conns.get(connId);
    // 그사이 다른 곳으로 가겠다고 했거나 끊겼으면 이 답은 버린다
    if (!conn || conn.seq !== seq || !conn.entering) return;
    const hello = conn.entering;
    conn.entering = null;
    const token = conn.ticket;
    conn.ticket = null;

    // 따라가기·초대의 입장권: 이 회원의 것이고, 이 Room 의 것이고, 만료되지 않았어야 한다 (D-155)
    let ticket: Ticket | null = null;
    if (token !== null) {
      const t = this.tickets.get(token);
      const userId = conn.identity.kind === 'member' ? conn.identity.userId : null;
      // 주인이 내민 입장권은 결과와 관계없이 쓴 것이다 (1회용). 들어가지 못했어도 잡아 둔 자리를 바로 놓는다 —
      // 거절된 입장권이 만료될 때까지 그 채널의 자리를 붙들고 있지 않게 (0.16.1)
      if (t && t.userId === userId) this.tickets.delete(token);
      if (!t || t.userId !== userId || t.base !== base || t.expiresAt <= this.now()) {
        this.send(connId, { t: 'denied', seq, reason: 'expired', room: base, follow: true });
        return;
      }
      ticket = t;
    }

    // 같은 사람의 이전 입장을 정리한다: 회원은 같은 계정, 손님은 같은 탭(resume 값)
    // — 한 사람은 한 Room 에 캐릭터 하나다 (다른 탭에서 같은 곳에 들어오면 앞의 탭이 물러난다)
    for (const room of this.instancesOf(base)) {
      for (const other of [...room.players.values()]) {
        if (other.id === conn.id) continue;
        const same =
          conn.identity.kind === 'member'
            ? other.identity.kind === 'member' && other.identity.userId === conn.identity.userId
            : other.identity.kind === 'guest' && other.resume === hello.resume;
        if (same) this.evict(other, 'replaced');
      }
    }

    let room: Room | null;
    if (ticket) {
      // 그 채널에만 넣는다. 친구가 떠났거나 자리가 없으면 다른 채널에 넣지 않고 알린다 — 브라우저가 사용자에게 묻는다
      const target = this.rooms.get(`${base}#${ticket.instance}`);
      if (!target || !this.userIn(target, ticket.targetId)) {
        this.send(connId, { t: 'denied', seq, reason: 'moved', room: base, follow: true });
        return;
      }
      if (target.players.size + this.reserved(target.key) >= REALTIME_RULES.roomCapacity) {
        this.send(connId, { t: 'denied', seq, reason: 'full', room: base, follow: true });
        return;
      }
      room = target;
    } else room = this.roomWithSpace(base, space, hello.prefer);
    if (!room) {
      this.send(connId, { t: 'denied', seq, reason: 'full', room: base });
      return;
    }
    const at = this.now();
    const spot = pickSpawn(room.space, hello, [...room.players.values()]);
    conn.x = Math.round(spot.x * 1000) / 1000;
    conn.z = Math.round(spot.z * 1000) / 1000;
    conn.yaw = wrapYaw(hello.yaw);
    conn.m = 0;
    conn.avatar = hello.avatar;
    conn.resume = hello.resume;
    conn.movedAt = at;
    conn.pid = this.newId(conn.id);
    conn.room = room;
    conn.enteredAt = at;
    const others = [...room.players.values()].map(toPlayer);
    room.players.set(conn.id, conn);
    this.send(conn.id, { t: 'welcome', seq, room: base, instance: room.instance, you: toPlayer(conn), players: others, now: at });
    this.broadcast(room, { t: 'join', player: toPlayer(conn) }, conn.id);
  }

  private instancesOf(base: string): Room[] {
    const out: Room[] = [];
    for (const room of this.rooms.values()) if (room.base === base) out.push(room);
    return out.sort((a, b) => a.instance - b.instance);
  }

  /** 자리가 있는 가장 앞 인스턴스. 없으면 빈 번호로 새로 만들고, 인스턴스가 한도까지 찼으면 null. 입장권이 잡아 둔 자리는 빈 자리로 치지 않는다 */
  private roomWithSpace(base: string, space: SceneSpace, prefer: number | null = null): Room | null {
    const list = this.instancesOf(base);
    const hasSpace = (r: Room) => r.players.size + this.reserved(r.key) < REALTIME_RULES.roomCapacity;
    // 다시 들어오는 사람이 바라는 채널 (연결이 잠깐 끊겼거나, 다녀온 곳으로 돌아왔을 때 같이 있던 사람과 다시 만나게). 없거나 찼으면 늘 하던 대로
    const preferred = prefer === null ? undefined : list.find((r) => r.instance === prefer && hasSpace(r));
    if (preferred) return preferred;
    const open = list.find(hasSpace);
    if (open) return open;
    if (list.length >= REALTIME_RULES.maxInstances) return null;
    const used = new Set(list.map((r) => r.instance));
    let instance = 1;
    while (used.has(instance)) instance++;
    const room: Room = { key: `${base}#${instance}`, base, instance, space, players: new Map(), dirty: new Set(), log: [] };
    this.rooms.set(room.key, room);
    return room;
  }

  // ── 중계 ──
  /** 인스턴스마다 지난 틱 뒤로 바뀐 위치를 한 메시지로 묶어 내보낸다. 바뀐 것이 없으면 아무것도 보내지 않는다 */
  tick(): void {
    const at = this.now();
    for (const room of this.rooms.values()) {
      if (room.dirty.size === 0) continue;
      const rows = [...room.dirty].map((id) => {
        const c = room.players.get(id)!;
        return { conn: id, row: packState(c.pid, c) };
      });
      room.dirty.clear();
      // 혼자 있으면 보낼 사람이 없다
      if (room.players.size < 2) continue;
      for (const conn of room.players.values()) {
        // 자기 위치는 돌려보내지 않는다
        const mine = rows.filter((r) => r.conn !== conn.id).map((r) => r.row);
        if (mine.length) this.send(conn.id, { t: 'state', now: at, p: mine });
      }
    }
  }

  // ── 채팅 (D-150~D-153) ──
  /**
   * 채팅 글을 받는다. 같은 채널(인스턴스)의 사람에게만 보낸다 — 다른 채널·다른 Room 으로는 가지 않는다.
   * 보내는 곳은 브라우저가 정하지 않는다: 그 연결이 지금 들어와 있는 채널이다. 보낸 사람의 이름·공개 ID 는 서버가 연결을 받을 때 정한 것이다.
   * 차단 관계인 두 사람은 서로의 글을 받지 않는다. 글은 저장하지 않고 신고 확인용으로만 잠깐 메모리에 둔다.
   */
  private chat(conn: Conn, cid: number, raw: string): void {
    const reject = (code: ChatError, retryMs?: number) => {
      this.chatRejected++;
      this.send(conn.id, retryMs ? { t: 'chatError', cid, code, retryMs } : { t: 'chatError', cid, code });
    };
    const room = conn.room;
    if (!room) return reject('room');
    if (conn.identity.kind !== 'member') return reject('login');
    if (!conn.identity.verified) return reject('verify');
    const userId = conn.identity.userId;
    const at = this.now();
    const ban = this.chatBans.get(userId);
    if (ban !== undefined && ban > at) return reject('restricted', Number.isFinite(ban) ? ban - at : undefined);
    const text = normalizeChatText(raw);
    if (!chatTextOk(text)) return reject('invalid');
    // 한도: 한꺼번에 3개, 1초에 하나씩 채워짐 + 1분에 20개
    conn.chatTokens = Math.min(CHAT_RULES.burst, conn.chatTokens + ((at - conn.chatTokensAt) / 1000) * CHAT_RULES.perSecond);
    conn.chatTokensAt = at;
    conn.chatTimes = conn.chatTimes.filter((t) => at - t < 60_000);
    if (conn.chatTokens < 1) return reject('rate', Math.ceil(((1 - conn.chatTokens) / CHAT_RULES.perSecond) * 1000));
    if (conn.chatTimes.length >= CHAT_RULES.perMinute) return reject('rate', 60_000 - (at - conn.chatTimes[0]!));
    // 되풀이: 바로 앞 글과 같으면 30초 안에는 안 되고, 같은 글은 5분에 3번까지
    conn.chatRecent = conn.chatRecent.filter((r) => at - r.at < CHAT_RULES.repeatWindowMs);
    const key = text.toLowerCase();
    const lastOwn = conn.chatRecent.at(-1);
    if (lastOwn && lastOwn.text === key && at - lastOwn.at < CHAT_RULES.duplicateMs) return reject('duplicate');
    if (conn.chatRecent.filter((r) => r.text === key).length >= CHAT_RULES.repeatLimit) return reject('duplicate');
    conn.chatTokens -= 1;
    conn.chatTimes.push(at);
    conn.chatRecent.push({ text: key, at });
    if (conn.chatRecent.length > 20) conn.chatRecent.shift();

    const m: ChatMessage = { id: this.newToken('chat'), pid: conn.pid, kind: 'member', name: conn.name, handle: conn.identity.handle, text, at };
    const audience = new Set<string>();
    const blocked = this.blocks.get(userId);
    const data = JSON.stringify({ t: 'chat', m } satisfies ServerMessage);
    for (const other of room.players.values()) {
      if (other.id === conn.id) continue;
      const otherId = other.identity.kind === 'member' ? other.identity.userId : null;
      if (otherId && blocked?.has(otherId)) continue;
      if (otherId) audience.add(otherId);
      this.sentMessages++;
      this.sentBytes += data.length;
      this.transport.send(other.id, data);
    }
    // 보낸 사람에게는 번호를 붙여 돌려준다 (보낸 것이 받아들여졌다는 뜻)
    this.send(conn.id, { t: 'chat', m, cid });
    this.chatAccepted++;
    const logged: LoggedChat = { id: m.id, base: room.base, instance: room.instance, senderId: userId, senderHandle: conn.identity.handle, name: conn.name, text, at, audience };
    room.log.push(logged);
    this.messages.set(m.id, logged);
    // 채널마다 최근 100개, 서버 전체 2만 개까지만 둔다 (채널의 기록에서 밀려난 글은 신고할 수 없다)
    if (room.log.length > CHAT_RULES.logPerRoom) this.messages.delete(room.log.shift()!.id);
    if (this.messages.size > CHAT_RULES.logTotal) this.messages.delete(this.messages.keys().next().value!);
  }

  /**
   * 신고·차단할 글 (D-152). 그 글을 실제로 받은 회원만 찾을 수 있고, 서버가 들고 있는 동안(15분)만이다.
   * context 는 같은 사람이 같은 채널에서 그 글 바로 앞에 쓴 글(5분 안, 최대 4개) — 다른 사람의 글은 담지 않는다.
   */
  chatEvidence(messageId: string, requesterId: string): { message: LoggedChat; context: { text: string; at: number }[] } | null {
    const message = this.messages.get(messageId);
    if (!message || this.now() - message.at > CHAT_RULES.evidenceMs || !message.audience.has(requesterId)) return null;
    const context = [...this.messages.values()]
      .filter((m) => m.senderId === message.senderId && m.base === message.base && m.instance === message.instance && m.at < message.at && message.at - m.at <= CHAT_RULES.contextMs)
      .sort((a, b) => a.at - b.at)
      .slice(-CHAT_RULES.contextCount)
      .map((m) => ({ text: m.text, at: m.at }));
    return { message, context };
  }

  // ── 회원 상태: 차단·채팅 제한 ──
  /** 연결된 회원의 차단 관계와 채팅 제한을 정한다 (연결을 받을 때 DB 에서 읽어 준다) */
  setMemberState(userId: string, state: MemberState): void {
    this.blocks.set(userId, new Set(state.blocks));
    if (state.chatUntil !== null) this.chatBans.set(userId, state.chatUntil);
    else this.chatBans.delete(userId);
  }

  /** 두 사람 사이의 차단이 생겼거나 풀렸다. 연결된 쪽의 상태만 고친다. 차단이면 둘 사이의 초대도 거둔다 */
  setBlocked(a: string, b: string, blocked: boolean): void {
    for (const [self, other] of [
      [a, b],
      [b, a],
    ] as const) {
      const set = this.blocks.get(self);
      if (!set) continue;
      if (blocked) set.add(other);
      else set.delete(other);
    }
    if (blocked) this.dropInvitesBetween(a, b);
  }

  /** 운영자의 채팅 이용 제한이 바뀌었다 (null = 풀림) */
  setChatRestriction(userId: string, until: number | null): void {
    if (!this.byUser.has(userId)) return;
    if (until === null) this.chatBans.delete(userId);
    else this.chatBans.set(userId, until);
  }

  // ── 접속 상태·따라가기·초대 (D-149, D-155, D-156) ──
  /** 그 회원의 실시간 연결이 있는지 (Room 에 들어가 있지 않아도) */
  online(userId: string): boolean {
    return (this.byUser.get(userId)?.size ?? 0) > 0;
  }

  /** 그 회원이 지금 있는 채널. 여러 탭이면 가장 최근에 들어간 곳. 어느 Room 에도 없으면 null */
  locate(userId: string): { base: string; instance: number; kind: SceneKind; players: number; full: boolean } | null {
    let best: Conn | null = null;
    for (const id of this.byUser.get(userId) ?? []) {
      const c = this.conns.get(id);
      if (c?.room && (!best || c.enteredAt > best.enteredAt)) best = c;
    }
    const room = best?.room;
    if (!room) return null;
    return { base: room.base, instance: room.instance, kind: room.space.kind, players: room.players.size, full: room.players.size + this.reserved(room.key) >= REALTIME_RULES.roomCapacity };
  }

  /** 그 회원의 모든 연결에 보낸다 (초대·친구 목록 변경 알림) */
  notifyUser(userId: string, msg: ServerMessage): number {
    const ids = this.byUser.get(userId);
    if (!ids) return 0;
    for (const id of ids) this.send(id, msg);
    return ids.size;
  }

  /**
   * 따라가기 입장권을 만든다: userId 가 targetId 가 지금 있는 채널(base#instance)에 들어갈 수 있게 자리 하나를 잡아 둔다.
   * 그 채널에 친구가 없으면 moved, 잡을 자리가 없으면 full (다른 채널을 고르지 않는다). 같은 회원의 앞선 입장권은 버린다.
   */
  issueTicket(userId: string, targetId: string, base: string, instance: number): TicketResult {
    this.sweep();
    for (const [token, t] of this.tickets) if (t.userId === userId) this.tickets.delete(token);
    const room = this.rooms.get(`${base}#${instance}`);
    if (!room || !this.userIn(room, targetId)) return { ok: false, reason: 'moved' };
    // 같은 회원이 이미 그 채널에 있으면(다른 탭) 그 자리를 이어받으므로 자리가 하나 덜 든다
    const own = [...room.players.values()].some((c) => c.identity.kind === 'member' && c.identity.userId === userId) ? 1 : 0;
    if (room.players.size - own + this.reserved(room.key) >= REALTIME_RULES.roomCapacity) return { ok: false, reason: 'full' };
    const token = this.newToken('ticket');
    const expiresAt = this.now() + FRIEND_RULES.ticketMs;
    this.tickets.set(token, { token, userId, base, instance, targetId, expiresAt });
    return { ok: true, ticket: token, expiresAt };
  }

  /** 초대를 보낸다 (받는 사람의 모든 연결에). 같은 사람에게 보낸 앞선 초대는 거둔다. 보낸 사람이 그 채널에 있어야 한다 */
  invite(input: { fromId: string; from: FriendUserDto; toId: string; base: string; instance: number; place: InviteDto['place'] }): InviteDto | null {
    this.sweep();
    const room = this.rooms.get(`${input.base}#${input.instance}`);
    if (!room || !this.userIn(room, input.fromId)) return null;
    for (const inv of [...this.invites.values()]) if (inv.fromId === input.fromId && inv.toId === input.toId) this.dropInvite(inv);
    const invite: Invite = { id: this.newToken('invite'), ...input, expiresAt: this.now() + FRIEND_RULES.inviteMs };
    this.invites.set(invite.id, invite);
    const dto: InviteDto = { id: invite.id, from: invite.from, place: invite.place, expiresAt: invite.expiresAt };
    this.notifyUser(input.toId, { t: 'invite', invite: dto });
    return dto;
  }

  /**
   * 받은 초대에 답한다. 1회용이다 — 수락·거절하면 없어지고, 받은 사람이 아니면 찾을 수 없다(expired).
   * 수락하면 보낸 사람이 지금도 그 채널에 있을 때만 입장권을 준다 (떠났으면 moved, 자리가 없으면 full — 다른 채널로 바꾸지 않는다).
   */
  answerInvite(inviteId: string, userId: string, accept: boolean, name: string): InviteAnswer {
    this.sweep();
    const inv = this.invites.get(inviteId);
    if (!inv || inv.toId !== userId) return { ok: false, reason: 'expired' };
    this.dropInvite(inv);
    this.notifyUser(inv.fromId, { t: 'inviteAnswer', id: inv.id, accepted: accept, name });
    if (!accept) return { ok: false, reason: 'expired' };
    return this.issueTicket(userId, inv.fromId, inv.base, inv.instance);
  }

  /** 받은 사람의 처리 전 초대 (없거나 만료됐거나 다른 사람의 것이면 null) */
  peekInvite(inviteId: string, userId: string): { base: string; instance: number; place: InviteDto['place'] } | null {
    this.sweep();
    const inv = this.invites.get(inviteId);
    return inv && inv.toId === userId ? { base: inv.base, instance: inv.instance, place: inv.place } : null;
  }

  /** 그 회원이 이메일 인증을 마쳤다 (연결을 다시 맺지 않아도 채팅을 쓸 수 있게) */
  setVerified(userId: string): void {
    for (const id of this.byUser.get(userId) ?? []) {
      const c = this.conns.get(id);
      if (c?.identity.kind === 'member') c.identity = { ...c.identity, verified: true };
    }
  }

  /** 받은 사람이 볼 수 있는 처리 전 초대 (다시 이은 탭이 받아 간다) */
  pendingInvites(userId: string): InviteDto[] {
    this.sweep();
    return [...this.invites.values()].filter((i) => i.toId === userId).map((i) => ({ id: i.id, from: i.from, place: i.place, expiresAt: i.expiresAt }));
  }

  /** 두 사람 사이의 초대를 거둔다 (차단, 친구 끊기) */
  dropInvitesBetween(a: string, b: string): void {
    for (const inv of [...this.invites.values()]) if ((inv.fromId === a && inv.toId === b) || (inv.fromId === b && inv.toId === a)) this.dropInvite(inv);
  }

  private dropInvite(inv: Invite): void {
    if (!this.invites.delete(inv.id)) return;
    this.notifyUser(inv.toId, { t: 'inviteGone', id: inv.id });
  }

  /** 그 채널에 그 회원이 있는지 */
  private userIn(room: Room, userId: string): boolean {
    for (const c of room.players.values()) if (c.identity.kind === 'member' && c.identity.userId === userId) return true;
    return false;
  }

  /** 그 채널에 입장권이 잡아 둔 자리 수 (except 는 빼고 센다) */
  private reserved(key: string, except?: string): number {
    if (this.tickets.size === 0) return 0;
    const at = this.now();
    let n = 0;
    for (const t of this.tickets.values()) if (t.token !== except && t.expiresAt > at && `${t.base}#${t.instance}` === key) n++;
    return n;
  }

  /** 만료된 입장권·초대와 오래된 채팅 글을 치운다 (심장 박동마다, 그리고 입장권·초대를 다룰 때) */
  sweep(): void {
    const at = this.now();
    for (const [token, t] of this.tickets) if (t.expiresAt <= at) this.tickets.delete(token);
    for (const inv of [...this.invites.values()]) if (inv.expiresAt <= at) this.dropInvite(inv);
    for (const [id, m] of this.messages) {
      if (at - m.at <= CHAT_RULES.evidenceMs) break;
      this.messages.delete(id);
    }
    for (const room of this.rooms.values()) while (room.log.length && at - room.log[0]!.at > CHAT_RULES.evidenceMs) room.log.shift();
  }

  // ── 다시 확인 ──
  /**
   * 그 Room(모든 인스턴스)에 들어와 있는 사람을 다시 확인한다: 전시관이 지워졌거나 공개 범위가 바뀌었을 때.
   * stillAllowed 가 false 를 돌려준 사람만 내보낸다 (회원 ID 가 없으면 손님). 연결은 끊지 않는다.
   */
  async revalidate(base: string, stillAllowed: (userId: string | null) => boolean | Promise<boolean>): Promise<void> {
    for (const room of this.instancesOf(base)) {
      for (const conn of [...room.players.values()]) {
        const ok = await stillAllowed(conn.identity.kind === 'member' ? conn.identity.userId : null);
        if (!ok && conn.room === room) this.evict(conn, 'gone');
      }
    }
  }

  /**
   * 그 Room(모든 인스턴스)에 있는 사람에게 내용이 바뀌었다고 알린다 (전시관의 작품이 숨겨지거나 지워졌을 때, D-144).
   * 무엇이 바뀌었는지는 보내지 않는다 — 받은 브라우저가 자기 권한으로 전시관을 다시 받는다. 알린 사람 수를 돌려준다
   */
  notifyChanged(base: string): number {
    let n = 0;
    for (const room of this.instancesOf(base)) {
      this.broadcast(room, { t: 'refresh', room: base });
      n += room.players.size;
    }
    return n;
  }

  /** 조건에 맞는 회원의 연결을 끝낸다 (로그아웃, 세션 만료·무효화). 끊은 수를 돌려준다 */
  closeMembers(match: (identity: Extract<Identity, { kind: 'member' }>) => boolean, reason: ByeReason = 'session'): number {
    let n = 0;
    for (const conn of [...this.conns.values()]) {
      if (conn.identity.kind === 'member' && match(conn.identity)) {
        this.drop(conn, reason);
        n++;
      }
    }
    return n;
  }

  /**
   * 탈퇴한 회원을 메모리에서 지운다 (D-173): 연결을 모두 끝내고(브라우저는 지금의 쿠키 — 없으면 손님으로 — 다시 잇는다),
   * 그 회원이 받거나 잡아 둔 입장권, 보내거나 받은 초대(받은 사람의 카드는 거둔다), 신고 확인용으로 들고 있던 그 회원의 채팅 글,
   * 다른 회원의 차단 목록에 든 그 회원, 채팅 제한을 지운다. 지운 것의 수를 돌려준다 (테스트·로그용)
   */
  forgetUser(userId: string): { connections: number; tickets: number; invites: number; messages: number } {
    const connections = this.closeMembers((m) => m.userId === userId);
    let tickets = 0;
    for (const [token, t] of this.tickets) {
      if (t.userId === userId || t.targetId === userId) {
        this.tickets.delete(token);
        tickets++;
      }
    }
    let invites = 0;
    for (const inv of [...this.invites.values()]) {
      if (inv.fromId === userId || inv.toId === userId) {
        this.dropInvite(inv);
        invites++;
      }
    }
    let messages = 0;
    for (const [id, m] of this.messages) {
      if (m.senderId === userId) {
        this.messages.delete(id);
        messages++;
      }
    }
    for (const room of this.rooms.values()) room.log = room.log.filter((m) => m.senderId !== userId);
    this.blocks.delete(userId);
    for (const set of this.blocks.values()) set.delete(userId);
    this.chatBans.delete(userId);
    return { connections, tickets, invites, messages };
  }

  /** 응답이 없는 연결을 끊는다 (socket.ts 의 심장 박동이 부른다) */
  dropIdle(connId: string): void {
    const conn = this.conns.get(connId);
    if (conn) this.drop(conn, 'idle');
  }

  /** 그 Room 의 공간을 바꾼다 (전시관의 가구가 바뀌었을 때). 이미 서 있는 사람은 옮기지 않는다 */
  setSpace(base: string, space: SceneSpace): void {
    for (const room of this.instancesOf(base)) room.space = space;
  }

  // ── 보내기 ──
  private send(connId: string, msg: ServerMessage): void {
    const data = JSON.stringify(msg);
    this.sentMessages++;
    this.sentBytes += data.length;
    this.transport.send(connId, data);
  }

  private broadcast(room: Room, msg: ServerMessage, except?: string): void {
    const data = JSON.stringify(msg);
    for (const id of room.players.keys()) {
      if (id === except) continue;
      this.sentMessages++;
      this.sentBytes += data.length;
      this.transport.send(id, data);
    }
  }

  // ── 조회 ──
  /** 그 Room(모든 인스턴스)에 지금 들어와 있는 실제 사람 수. 회원은 계정당 하나, 손님은 탭당 하나다 */
  count(base: string): number {
    return this.instancesOf(base).reduce((n, r) => n + r.players.size, 0);
  }

  /** 지금 연결된 회원의 세션들 (만료·무효화를 다시 확인하는 데 쓴다) */
  memberSessions(): string[] {
    const out = new Set<string>();
    for (const conn of this.conns.values()) if (conn.identity.kind === 'member') out.add(conn.identity.sessionId);
    return [...out];
  }

  /** 사람이 들어와 있는 Room 의 이름들 */
  activeBases(): string[] {
    return [...new Set([...this.rooms.values()].map((r) => r.base))];
  }

  stats(): HubStats {
    const rooms = [...this.rooms.values()].map((r) => {
      const members = [...r.players.values()].filter((c) => c.identity.kind === 'member').length;
      return { room: r.base, instance: r.instance, kind: r.space.kind, players: r.players.size, members, guests: r.players.size - members };
    });
    const sum = (k: 'players' | 'members' | 'guests') => rooms.reduce((n, r) => n + r[k], 0);
    return {
      connections: this.conns.size,
      players: sum('players'),
      members: sum('members'),
      guests: sum('guests'),
      rooms,
      sentMessages: this.sentMessages,
      sentBytes: this.sentBytes,
      receivedMessages: this.receivedMessages,
      chat: { accepted: this.chatAccepted, rejected: this.chatRejected, kept: this.messages.size },
      tickets: this.tickets.size,
      invites: this.invites.size,
    };
  }
}

/** 다른 사람에게 보내는 모습. 회원 ID·세션·접속 주소·resume 값은 담지 않는다 */
function toPlayer(c: Conn): PresencePlayer {
  return {
    id: c.pid,
    kind: c.identity.kind,
    name: c.name,
    handle: c.identity.kind === 'member' ? c.identity.handle : null,
    avatar: c.avatar!,
    x: c.x,
    z: c.z,
    yaw: c.yaw,
    m: c.m,
  };
}
