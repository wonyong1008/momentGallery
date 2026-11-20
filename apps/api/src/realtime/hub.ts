// 실시간 Room 의 상태와 규칙 (D-129~D-134). 전송 수단(WebSocket)과 DB 를 모른다 — 연결 ID 와 글자만 주고받으므로
// 소켓 없이 단위 테스트할 수 있고, 나중에 여러 서버로 나눌 때 이 안의 "Room 에 누가 있는가"만 공용 저장소로 옮기면 된다.
//
// - Room = 전시관 하나. 같은 Room 의 사람에게만 서로의 위치를 보낸다.
// - 접속자는 실제 사람뿐이다 (회원·손님). NPC 는 브라우저 안에만 있고 이곳에 등록되지 않는다.
// - 누구인지(회원 ID·이름)는 연결을 받을 때 서버가 세션에서 정한다. 브라우저가 보낸 메시지에서는 외형과 위치만 읽는다.
// - 전시관의 내용(작품·배치)은 여기에 없다. 볼 수 있는 전시관인지는 연결을 받기 전에 socket.ts 가 DB 로 확인한다.
import {
  CLOSE_CODES,
  REALTIME_RULES,
  clampToRoom,
  guestName,
  limitMove,
  packState,
  parseClientMessage,
  wrapYaw,
  type AvatarCustomization,
  type ByeReason,
  type MoveMode,
  type PresencePlayer,
  type RejectReason,
  type ServerMessage,
} from '@gallery-town/shared';

/** 연결에 글자를 보내고 끊는 수단. 실제로는 WebSocket, 테스트에서는 기록만 하는 가짜 */
export interface Transport {
  send(connId: string, data: string): void;
  close(connId: string, code: number, reason: string): void;
}

/** 연결을 받을 때 서버가 정한 신원. 브라우저가 보낸 값이 아니다 */
export type Identity = { kind: 'member'; userId: string; name: string; handle: string | null } | { kind: 'guest' };

interface Conn {
  id: string;
  roomId: string;
  identity: Identity;
  address: string;
  /** 다른 사람에게 보이는 이름 (회원 = 별명, 손님 = 서버가 정한 "손님 ####") */
  name: string;
  /** 입장(hello)을 마쳤는지. 그 전에는 Room 의 누구에게도 보이지 않는다 */
  joined: boolean;
  resume: string | null;
  avatar: AvatarCustomization | null;
  x: number;
  z: number;
  yaw: number;
  m: MoveMode;
  /** 마지막으로 위치를 받아들인 시각 */
  movedAt: number;
  connectedAt: number;
  /** 메시지 한도 (토큰 버킷) */
  tokens: number;
  tokensAt: number;
  dropped: number;
  /** 서버가 속도·범위를 고쳐 받아들인 횟수 (관찰용) */
  limited: number;
}

interface Room {
  id: string;
  /** 입장을 마친 연결 */
  players: Map<string, Conn>;
  /** 지난 틱 뒤로 위치가 바뀐 연결 */
  dirty: Set<string>;
}

export interface HubStats {
  connections: number;
  /** 입장을 마친 실제 접속자 (모든 Room 의 합). NPC 는 서버에 없다 */
  players: number;
  members: number;
  guests: number;
  rooms: { id: string; players: number; members: number; guests: number }[];
  /** 지금까지 내보낸 메시지 수와 글자 수 */
  sentMessages: number;
  sentBytes: number;
  receivedMessages: number;
}

export class RealtimeHub {
  private conns = new Map<string, Conn>();
  private rooms = new Map<string, Room>();
  private perAddress = new Map<string, number>();
  private guestSeq = Math.floor(Math.random() * 9000);
  private sentMessages = 0;
  private sentBytes = 0;
  private receivedMessages = 0;

  constructor(
    private transport: Transport,
    private now: () => number = Date.now,
  ) {}

  // ── 연결 ──
  /** 새 연결을 받을 수 있는지 (주소별 연결 수, Room 인원). 받을 수 없으면 이유 */
  admission(roomId: string, address: string): RejectReason | null {
    if ((this.perAddress.get(address) ?? 0) >= REALTIME_RULES.connectionsPerAddress) return 'busy';
    if ((this.rooms.get(roomId)?.players.size ?? 0) >= REALTIME_RULES.roomCapacity) return 'full';
    return null;
  }

  /** 연결을 등록한다 (아직 Room 에 보이지 않는다 — hello 를 받아야 입장한다) */
  connect(connId: string, roomId: string, identity: Identity, address: string): void {
    const at = this.now();
    this.conns.set(connId, {
      id: connId,
      roomId,
      identity,
      address,
      name: identity.kind === 'member' ? identity.name : guestName(this.guestSeq++),
      joined: false,
      resume: null,
      avatar: null,
      x: 0,
      z: 0,
      yaw: 0,
      m: 0,
      movedAt: at,
      connectedAt: at,
      tokens: REALTIME_RULES.messageBurst,
      tokensAt: at,
      dropped: 0,
      limited: 0,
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
    this.leaveRoom(conn);
  }

  private leaveRoom(conn: Conn): void {
    if (!conn.joined) return;
    conn.joined = false;
    const room = this.rooms.get(conn.roomId);
    if (!room) return;
    room.players.delete(conn.id);
    room.dirty.delete(conn.id);
    // 빈 Room 은 남기지 않는다
    if (room.players.size === 0) this.rooms.delete(room.id);
    else this.broadcast(room, { t: 'leave', id: conn.id });
  }

  /** 이유를 알리고 연결을 끝낸다 */
  private drop(conn: Conn, reason: ByeReason): void {
    this.send(conn.id, { t: 'bye', reason });
    this.disconnect(conn.id);
    this.transport.close(conn.id, CLOSE_CODES[reason], reason);
  }

  // ── 메시지 ──
  receive(connId: string, raw: string): void {
    const conn = this.conns.get(connId);
    if (!conn) return;
    this.receivedMessages++;
    if (!this.allow(conn)) {
      if (++conn.dropped > REALTIME_RULES.maxDropped) this.drop(conn, 'rate');
      return;
    }
    const msg = parseClientMessage(raw);
    if (!msg) return this.drop(conn, 'invalid');
    if (msg.t === 'hello') {
      if (conn.joined) return this.drop(conn, 'invalid');
      return this.join(conn, msg);
    }
    // 입장하기 전에는 다른 메시지를 받지 않는다
    if (!conn.joined) return this.drop(conn, 'invalid');
    const room = this.rooms.get(conn.roomId)!;
    if (msg.t === 'move') {
      const at = this.now();
      const next = limitMove(conn, msg, at - conn.movedAt);
      if (next.limited) conn.limited++;
      const yaw = wrapYaw(msg.yaw);
      if (next.x === conn.x && next.z === conn.z && yaw === conn.yaw && msg.m === conn.m) return;
      conn.x = next.x;
      conn.z = next.z;
      conn.yaw = yaw;
      conn.m = msg.m;
      conn.movedAt = at;
      room.dirty.add(conn.id);
      return;
    }
    // 외형 바꾸기 (팔레트 안의 값만 통과한 것)
    conn.avatar = msg.avatar;
    this.broadcast(room, { t: 'avatar', id: conn.id, avatar: msg.avatar }, conn.id);
  }

  private allow(conn: Conn): boolean {
    const at = this.now();
    conn.tokens = Math.min(REALTIME_RULES.messageBurst, conn.tokens + ((at - conn.tokensAt) / 1000) * REALTIME_RULES.messagesPerSecond);
    conn.tokensAt = at;
    if (conn.tokens < 1) return false;
    conn.tokens -= 1;
    return true;
  }

  private join(conn: Conn, hello: { avatar: AvatarCustomization; x: number; z: number; yaw: number; resume: string }): void {
    let room = this.rooms.get(conn.roomId);
    // 같은 사람의 이전 연결을 정리한다: 회원은 같은 계정, 손님은 같은 탭(resume 값)
    // — 회원 한 명은 한 전시관에 캐릭터 하나다 (다른 탭에서 같은 전시관을 열면 앞의 탭이 물러난다)
    if (room) {
      for (const other of [...room.players.values()]) {
        const same =
          conn.identity.kind === 'member'
            ? other.identity.kind === 'member' && other.identity.userId === conn.identity.userId
            : other.identity.kind === 'guest' && other.resume === hello.resume;
        if (same) this.drop(other, 'replaced');
      }
      room = this.rooms.get(conn.roomId);
    }
    if (!room) {
      room = { id: conn.roomId, players: new Map(), dirty: new Set() };
      this.rooms.set(room.id, room);
    }
    // 연결을 받은 뒤 입장하기 전에 Room 이 찼을 수 있다
    if (room.players.size >= REALTIME_RULES.roomCapacity) {
      this.disconnect(conn.id);
      this.transport.close(conn.id, CLOSE_CODES.full, 'full');
      return;
    }
    const at = this.now();
    const p = clampToRoom(hello.x, hello.z);
    conn.x = p.x;
    conn.z = p.z;
    conn.yaw = wrapYaw(hello.yaw);
    conn.m = 0;
    conn.avatar = hello.avatar;
    conn.resume = hello.resume;
    conn.movedAt = at;
    conn.joined = true;
    const others = [...room.players.values()].map(toPlayer);
    room.players.set(conn.id, conn);
    this.send(conn.id, { t: 'welcome', you: toPlayer(conn), players: others, now: at });
    this.broadcast(room, { t: 'join', player: toPlayer(conn) }, conn.id);
  }

  // ── 중계 ──
  /** Room 마다 지난 틱 뒤로 바뀐 위치를 한 메시지로 묶어 내보낸다. 바뀐 것이 없는 Room 에는 아무것도 보내지 않는다 */
  tick(): void {
    const at = this.now();
    for (const room of this.rooms.values()) {
      if (room.dirty.size === 0) continue;
      const rows = [...room.dirty].map((id) => packState(id, room.players.get(id)!));
      room.dirty.clear();
      // 혼자 있으면 보낼 사람이 없다
      if (room.players.size < 2) continue;
      for (const conn of room.players.values()) {
        // 자기 위치는 돌려보내지 않는다
        const mine = rows.filter((r) => r[0] !== conn.id);
        if (mine.length) this.send(conn.id, { t: 'state', now: at, p: mine });
      }
    }
  }

  /** 입장한 뒤 정해진 시간 안에 hello 를 보내지 않은 연결을 끊는다 */
  sweep(): void {
    const at = this.now();
    for (const conn of [...this.conns.values()]) {
      if (!conn.joined && at - conn.connectedAt > REALTIME_RULES.helloTimeoutMs) this.drop(conn, 'idle');
    }
  }

  /**
   * 전시관이 지워졌거나 공개 범위가 바뀌었을 때: 더는 볼 수 없는 연결을 내보낸다.
   * stillAllowed 가 false 를 돌려준 연결만 끊는다 (회원 ID 가 없으면 손님).
   */
  async revalidate(roomId: string, stillAllowed: (userId: string | null) => boolean | Promise<boolean>): Promise<void> {
    for (const conn of [...this.conns.values()]) {
      if (conn.roomId !== roomId) continue;
      const ok = await stillAllowed(conn.identity.kind === 'member' ? conn.identity.userId : null);
      if (!ok && this.conns.has(conn.id)) this.drop(conn, 'gone');
    }
  }

  /** 응답이 없는 연결을 끊는다 (socket.ts 의 심장 박동이 부른다) */
  dropIdle(connId: string): void {
    const conn = this.conns.get(connId);
    if (conn) this.drop(conn, 'idle');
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
  /** 그 전시관에 지금 들어와 있는 실제 사람 수 (입장을 마친 연결). 회원은 계정당 하나, 손님은 탭당 하나다 */
  count(roomId: string): number {
    return this.rooms.get(roomId)?.players.size ?? 0;
  }

  stats(): HubStats {
    const rooms = [...this.rooms.values()].map((r) => {
      const members = [...r.players.values()].filter((c) => c.identity.kind === 'member').length;
      return { id: r.id, players: r.players.size, members, guests: r.players.size - members };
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
    };
  }
}

/** 다른 사람에게 보내는 모습. 회원 ID·접속 주소·resume 값은 담지 않는다 */
function toPlayer(c: Conn): PresencePlayer {
  return {
    id: c.id,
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
