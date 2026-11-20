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
  CLOSE_CODES,
  REALTIME_RULES,
  guestName,
  limitMove,
  packState,
  parseClientMessage,
  pickSpawn,
  roomBaseOf,
  wrapYaw,
  type AvatarCustomization,
  type ByeReason,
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

/** 연결을 받을 때 서버가 정한 신원. 브라우저가 보낸 값이 아니다. sessionId 는 그 회원의 로그인 세션(해시) — 세션이 끝나면 연결도 끝낸다 */
export type Identity = { kind: 'member'; userId: string; sessionId: string; name: string; handle: string | null } | { kind: 'guest' };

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
  entering: { avatar: AvatarCustomization; x: number; z: number; yaw: number; resume: string; base: string } | null;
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
    /** Room 에 들어올 때 붙이는 공개 ID 를 만든다 (테스트에서는 정해진 값) */
    private newId: (connId: string) => string = () => Math.random().toString(36).slice(2, 12) + Math.random().toString(36).slice(2, 8),
  ) {}

  // ── 연결 ──
  /** 새 연결을 받을 수 있는지 (접속 주소별 연결 수) */
  admission(address: string): 'busy' | null {
    return (this.perAddress.get(address) ?? 0) >= REALTIME_RULES.connectionsPerAddress ? 'busy' : null;
  }

  /** 연결을 등록한다. 아직 어느 Room 에도 없다 — enter 로 들어간다 */
  connect(connId: string, identity: Identity, address: string): void {
    const at = this.now();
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
      conn.entering = { avatar: msg.avatar, x: msg.x, z: msg.z, yaw: msg.yaw, resume: msg.resume, base: roomBaseOf(msg.room) };
      return { seq: msg.seq, room: msg.room };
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
    this.send(connId, { t: 'denied', seq, reason, room: base });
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

    const room = this.roomWithSpace(base, space);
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

  /** 자리가 있는 가장 앞 인스턴스. 없으면 빈 번호로 새로 만들고, 인스턴스가 한도까지 찼으면 null */
  private roomWithSpace(base: string, space: SceneSpace): Room | null {
    const list = this.instancesOf(base);
    const open = list.find((r) => r.players.size < REALTIME_RULES.roomCapacity);
    if (open) return open;
    if (list.length >= REALTIME_RULES.maxInstances) return null;
    const used = new Set(list.map((r) => r.instance));
    let instance = 1;
    while (used.has(instance)) instance++;
    const room: Room = { key: `${base}#${instance}`, base, instance, space, players: new Map(), dirty: new Set() };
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
