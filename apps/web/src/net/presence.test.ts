// 브라우저의 실시간 접속 모듈을 가짜 소켓과 가짜 시계로 돌려 본다 (D-144, D-145):
// 응답 없는 서버 감지, 간격을 늘리는 다시 잇기와 연결 실패 안내, 같은 Room 재입장, 연결·타이머가 쌓이지 않는 것, 권한 취소 알림을 따를지.
// 실제 WebSocket·타이머·3D 는 쓰지 않는다. 모듈이 탭 하나의 상태를 가지므로 테스트마다 새로 불러온다.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { REALTIME_RULES, type RoomTarget, type ServerMessage } from '@gallery-town/shared';

type Handler = ((e: { data?: string; code?: number }) => void) | null;

/** 브라우저의 WebSocket 흉내. 서버가 하는 일(받아 주기·메시지·닫기)은 테스트가 직접 부른다 — 아무것도 부르지 않으면 "응답 없는 서버"다 */
class FakeSocket {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSING = 2;
  static readonly CLOSED = 3;
  static all: FakeSocket[] = [];
  readyState = FakeSocket.CONNECTING;
  sent: Record<string, unknown>[] = [];
  /** 브라우저 쪽에서 close() 를 불렀다 */
  released = false;
  onopen: Handler = null;
  onmessage: Handler = null;
  onclose: Handler = null;
  onerror: Handler = null;
  constructor(readonly url: string) {
    FakeSocket.all.push(this);
  }
  send(data: string): void {
    this.sent.push(JSON.parse(data) as Record<string, unknown>);
  }
  close(): void {
    this.released = true;
    this.readyState = FakeSocket.CLOSING;
  }
  // ── 서버가 하는 일 ──
  accept(): void {
    this.readyState = FakeSocket.OPEN;
    this.onopen?.({});
  }
  push(msg: ServerMessage): void {
    this.onmessage?.({ data: JSON.stringify(msg) });
  }
  serverClose(code: number): void {
    this.readyState = FakeSocket.CLOSED;
    this.onclose?.({ code });
  }
  of(t: string) {
    return this.sent.filter((m) => m.t === t);
  }
  lastEnter() {
    return this.of('enter').at(-1) as { seq: number; room: RoomTarget; resume: string } | undefined;
  }
}

const PLAZA: RoomTarget = { kind: 'plaza' };
const GALLERY: RoomTarget = { kind: 'gallery', galleryId: 'g_abc' };
const STREET: RoomTarget = { kind: 'street', assignmentId: 'photo:20261120T12' };
const you = { id: 'me', kind: 'guest' as const, name: '손님 1234', handle: null, avatar: {} as never, x: 0, z: 13, yaw: 0, m: 0 as const };
const other = { ...you, id: 'other', name: '손님 5678', x: 3 };

async function load() {
  vi.resetModules();
  const state = await import('../game/playerState');
  state.playerPlaced.ready = true;
  const presence = await import('./presence');
  const debug = () => (globalThis as unknown as { __rt: { debug: () => { socket: string | null; joined: boolean; seq: number; attempts: number; timers: Record<string, boolean> } } }).__rt.debug();
  /** 받아 주고 입장까지 시킨다 */
  const welcome = (socket: FakeSocket, room: string, players: (typeof you)[] = []) => {
    if (socket.readyState !== FakeSocket.OPEN) socket.accept();
    socket.push({ t: 'welcome', seq: socket.lastEnter()!.seq, room, instance: 1, you, players, now: 1000 });
  };
  /** 살아 있는(브라우저가 놓지 않은) 소켓 */
  const live = () => FakeSocket.all.filter((s) => !s.released);
  return { ...presence, debug, welcome, live, status: () => presence.usePresence.getState() };
}

beforeEach(() => {
  FakeSocket.all = [];
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'performance', 'Date'] });
  vi.stubGlobal('window', globalThis);
  vi.stubGlobal('location', { protocol: 'http:', host: 'localhost:5173', search: '', pathname: '/' });
  vi.stubGlobal('document', { hidden: false, addEventListener: () => {} });
  vi.stubGlobal('addEventListener', () => {});
  // 앱의 다른 모듈(품질 설정)이 브라우저에 묻는 것
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }));
  vi.stubGlobal('WebSocket', FakeSocket);
  // 다시 잇는 간격의 흩뜨림을 가운데 값으로 (1·2·4·8·15·15초)
  vi.spyOn(Math, 'random').mockReturnValue(0.5);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('연결과 입장', () => {
  it('연결은 하나이고, 장면을 옮기면 같은 연결에서 Room 만 바꾼다', async () => {
    const p = await load();
    p.setRoom(PLAZA);
    expect(FakeSocket.all).toHaveLength(1);
    expect(p.status().status).toBe('connecting');
    const socket = FakeSocket.all[0]!;
    p.welcome(socket, 'plaza', [other]);
    expect(p.status()).toMatchObject({ status: 'online', count: 2, attempts: 0, lagging: false });
    expect(p.remotePlayers.size).toBe(1);

    p.setRoom(STREET);
    // 앞의 Room 의 사람은 바로 치운다
    expect(p.remotePlayers.size).toBe(0);
    p.setRoom(GALLERY);
    p.setRoom(GALLERY);
    expect(FakeSocket.all).toHaveLength(1);
    expect(socket.of('enter').map((m) => (m.room as RoomTarget).kind)).toEqual(['plaza', 'street', 'gallery']);
    // 늦게 온 앞 요청의 답은 버린다
    socket.push({ t: 'welcome', seq: 2, room: 'street:photo:20261120T12', instance: 1, you, players: [other], now: 2000 });
    expect(p.status().status).toBe('connecting');
    p.welcome(socket, 'gallery:g_abc');
    expect(p.status().status).toBe('online');
    // 걸려 있는 타이머: 연결을 살피는 것과 내 모습을 보내는 것뿐
    expect(p.debug().timers).toEqual({ retry: false, connect: false, watch: true, answer: false, enter: false, full: false, leave: false, sender: true });
  });
});

describe('응답 없는 서버 (D-145)', () => {
  it('조용하면 묻고, 잠깐의 지연은 "느림"으로만 표시하고 끊지 않는다', async () => {
    const p = await load();
    p.setRoom(PLAZA);
    const socket = FakeSocket.all[0]!;
    p.welcome(socket, 'plaza');
    vi.advanceTimersByTime(REALTIME_RULES.pingIntervalMs - 1000);
    expect(socket.of('ping')).toHaveLength(0);
    vi.advanceTimersByTime(1000);
    expect(socket.of('ping')).toHaveLength(1);
    expect(p.status().lagging).toBe(false);
    // 답이 없다: 8초부터 느림
    vi.advanceTimersByTime(REALTIME_RULES.slowAfterMs - REALTIME_RULES.pingIntervalMs);
    expect(p.status()).toMatchObject({ status: 'online', lagging: true });
    expect(socket.of('ping')).toHaveLength(2);
    // 12초째에 답이 온다: 느림이 풀리고 연결은 그대로다
    vi.advanceTimersByTime(4000);
    socket.push({ t: 'pong', now: 5000 });
    expect(p.status()).toMatchObject({ status: 'online', lagging: false, attempts: 0 });
    expect(FakeSocket.all).toHaveLength(1);
    expect(socket.released).toBe(false);
    // 다른 사람의 위치가 오고 있는 동안에는 묻지 않는다
    const pings = socket.of('ping').length;
    for (let i = 0; i < 20; i++) {
      vi.advanceTimersByTime(1000);
      socket.push({ t: 'state', now: 6000 + i * 1000, p: [] });
    }
    expect(socket.of('ping')).toHaveLength(pings);
  });

  it('16초 동안 아무 답이 없으면 스스로 끊고 다시 잇는다: 간격을 늘려 가며, 한 번에 연결 하나만', async () => {
    const p = await load();
    p.setRoom(GALLERY);
    const first = FakeSocket.all[0]!;
    p.welcome(first, 'gallery:g_abc', [other]);
    // 서버가 멈췄다: 닫힘 알림도 오지 않는다
    vi.advanceTimersByTime(REALTIME_RULES.deadAfterMs - 1000);
    expect(p.status().status).toBe('online');
    vi.advanceTimersByTime(1000);
    expect(p.status()).toMatchObject({ status: 'retrying', attempts: 1, count: 0, lagging: false });
    expect(p.presenceStats.deadLinks).toBe(1);
    // 죽은 연결은 놓았고, 걸어 둔 것도 뗐다 — 뒤늦게 닫힘 알림이 와도 아무 일도 없다
    expect(first.released).toBe(true);
    expect([first.onopen, first.onmessage, first.onclose, first.onerror]).toEqual([null, null, null, null]);
    expect(p.remotePlayers.size).toBe(0);
    expect(p.debug().timers).toMatchObject({ retry: true, watch: false, connect: false, answer: false });

    // 다시 잇는 시각: 1·2·4·8·15·15초 뒤. 응답 없는 서버에는 연결이 열리지 않아 8초를 기다리고 그만둔다
    const waits = [1000, 2000, 4000, 8000, 15_000, 15_000];
    for (let i = 0; i < waits.length; i++) {
      vi.advanceTimersByTime(waits[i]! - 1);
      expect(FakeSocket.all, `${i + 1}번째 전`).toHaveLength(1 + i);
      vi.advanceTimersByTime(1);
      expect(FakeSocket.all, `${i + 1}번째`).toHaveLength(2 + i);
      // 살아 있는 소켓은 언제나 하나
      expect(p.live()).toHaveLength(1);
      expect(p.status().status).toBe('retrying');
      vi.advanceTimersByTime(REALTIME_RULES.connectTimeoutMs);
      expect(p.live()).toHaveLength(0);
      expect(p.status().attempts).toBe(i + 2);
    }
    // 여섯 번을 다 써도 안 됐다: 연결 실패를 알리고, 그 뒤로는 1분에 한 번만 해 본다
    expect(p.status()).toMatchObject({ status: 'failed', attempts: 7 });
    const count = FakeSocket.all.length;
    vi.advanceTimersByTime(REALTIME_RULES.reconnectSlowMs - 1);
    expect(FakeSocket.all).toHaveLength(count);
    vi.advanceTimersByTime(1);
    expect(FakeSocket.all).toHaveLength(count + 1);
    expect(p.status().status).toBe('failed');

    // 서버가 돌아왔다: 같은 Room 에 다시 들어가고, 처음부터 다시 센다
    const back = FakeSocket.all.at(-1)!;
    back.accept();
    expect(back.lastEnter()).toMatchObject({ room: GALLERY, resume: first.lastEnter()!.resume });
    p.welcome(back, 'gallery:g_abc', [other]);
    expect(p.status()).toMatchObject({ status: 'online', attempts: 0, count: 2 });
    expect(p.remotePlayers.size).toBe(1);
    expect(p.live()).toEqual([back]);
    expect(p.debug().timers).toEqual({ retry: false, connect: false, watch: true, answer: false, enter: false, full: false, leave: false, sender: true });
    // 그동안 만든 연결 수 = 처음 1 + 다시 이은 7
    expect(p.presenceStats.connects).toBe(8);
  });

  it('서버가 닫아 준 연결(재시작)도 같은 길로 다시 잇고, 첫 시도에 되면 안내 없이 돌아온다', async () => {
    const p = await load();
    p.setRoom(PLAZA);
    const first = FakeSocket.all[0]!;
    p.welcome(first, 'plaza');
    first.serverClose(1001);
    expect(p.status()).toMatchObject({ status: 'retrying', attempts: 1 });
    // 닫힘 알림이 한 번 더 와도(브라우저마다 error·close 가 겹친다) 다시 잇기를 두 번 걸지 않는다
    first.serverClose(1006);
    vi.advanceTimersByTime(1000);
    expect(FakeSocket.all).toHaveLength(2);
    p.welcome(FakeSocket.all[1]!, 'plaza');
    expect(p.status()).toMatchObject({ status: 'online', attempts: 0 });
    // 걸어 둔 다시 잇기가 남아 있지 않다
    expect(p.debug().timers.retry).toBe(false);
    vi.advanceTimersByTime(3000);
    expect(FakeSocket.all).toHaveLength(2);
  });

  it('물음에는 답하지만 입장의 답이 없는 서버: 10초 뒤 그 연결을 버리고 다시 잇는다', async () => {
    const p = await load();
    p.setRoom(PLAZA);
    const socket = FakeSocket.all[0]!;
    socket.accept();
    for (let t = 0; t < REALTIME_RULES.enterTimeoutMs - 1000; t += 1000) {
      vi.advanceTimersByTime(1000);
      socket.push({ t: 'pong', now: t });
    }
    expect(p.status().status).toBe('connecting');
    expect(socket.released).toBe(false);
    vi.advanceTimersByTime(1000);
    expect(socket.released).toBe(true);
    expect(p.status()).toMatchObject({ status: 'retrying', attempts: 1 });
  });

  it('다시 잇기를 기다리는 동안: 장면을 옮겨도 안내가 그대로이고 새 Room 으로 들어가며, 기회가 오면(kick) 바로 해 본다', async () => {
    const p = await load();
    p.setRoom(PLAZA);
    p.welcome(FakeSocket.all[0]!, 'plaza');
    FakeSocket.all[0]!.serverClose(1006);
    vi.advanceTimersByTime(1000);
    FakeSocket.all[1]!.serverClose(1006);
    vi.advanceTimersByTime(2000);
    FakeSocket.all[2]!.serverClose(1006);
    expect(p.status()).toMatchObject({ status: 'retrying', attempts: 3 });
    // 기다리는 4초 사이에 거리로 갔다: 연결을 따로 만들지 않고 안내도 그대로
    p.setRoom(STREET);
    expect(p.status().status).toBe('retrying');
    expect(FakeSocket.all).toHaveLength(3);
    // 방금 해 본 직후의 재촉은 무시하고(2초에 한 번), 그 뒤에는 남은 시간을 기다리지 않고 바로 잇는다
    p.kickPresence();
    expect(FakeSocket.all).toHaveLength(3);
    vi.advanceTimersByTime(2500);
    p.kickPresence();
    expect(FakeSocket.all).toHaveLength(4);
    expect(p.debug().timers.retry).toBe(false);
    p.kickPresence();
    p.kickPresence();
    expect(FakeSocket.all).toHaveLength(4);
    // 걸어 두었던 다시 잇기 시각이 지나도 하나 더 만들지 않는다
    vi.advanceTimersByTime(2000);
    expect(FakeSocket.all).toHaveLength(4);
    const socket = FakeSocket.all[3]!;
    socket.accept();
    expect(socket.lastEnter()!.room).toEqual(STREET);
    p.welcome(socket, 'street:photo:20261120T12');
    expect(p.status().status).toBe('online');
    // 이어져 있을 때의 재촉은 아무것도 하지 않는다
    p.kickPresence();
    expect(FakeSocket.all).toHaveLength(4);
  });

  it('연결 실패 뒤 "다시 연결": 바로 한 번 해 보고, 또 안 되면 다시 실패로 알린다. 어디에도 있지 않게 되면 다시 잇기를 그만둔다', async () => {
    const p = await load();
    p.setRoom(PLAZA);
    // 처음부터 서버가 없다: 연결이 곧바로 닫힌다
    for (let i = 0; i < 7; i++) {
      FakeSocket.all.at(-1)!.serverClose(1006);
      vi.advanceTimersByTime(i < 6 ? 15_000 : 0);
    }
    expect(p.status()).toMatchObject({ status: 'failed', attempts: 7 });
    const count = FakeSocket.all.length;
    p.reconnectPresence();
    expect(p.status().status).toBe('connecting');
    expect(FakeSocket.all).toHaveLength(count + 1);
    // 잇는 중에 또 눌러도 연결을 더 만들지 않는다
    p.reconnectPresence();
    expect(FakeSocket.all).toHaveLength(count + 1);
    FakeSocket.all.at(-1)!.serverClose(1006);
    expect(p.status().status).toBe('failed');
    // 길을 잃은 화면처럼 Room 이 없는 곳으로 갔다: 타이머를 걷고 더 잇지 않는다
    p.setRoom(null);
    expect(p.status().status).toBe('off');
    expect(p.debug().timers.retry).toBe(false);
    vi.advanceTimersByTime(300_000);
    expect(FakeSocket.all).toHaveLength(count + 1);
  });
});

describe('서버가 Room 에 대해 알려 온 것 (D-144)', () => {
  it('볼 수 없게 된 곳: 지금 있으려는 곳의 알림만 듣는 쪽에 전한다 — 다른 곳으로 가는 사이에 온 것은 버린다', async () => {
    const p = await load();
    const gone: RoomTarget[] = [];
    const off = p.onRoomGone((room) => gone.push(room));
    p.setRoom(GALLERY);
    const socket = FakeSocket.all[0]!;
    p.welcome(socket, 'gallery:g_abc', [other]);
    const inGallery = socket.lastEnter()!.seq;

    // ① 전시관에서 나와 광장으로 가는 중에 그 전시관의 취소 알림이 뒤늦게 왔다
    p.setRoom(PLAZA);
    socket.push({ t: 'denied', seq: inGallery, reason: 'gone', room: 'gallery:g_abc' });
    expect(gone).toEqual([]);
    expect(p.status().status).toBe('connecting');
    // 번호만 같고 Room 이 다른 알림도 버린다
    socket.push({ t: 'denied', seq: socket.lastEnter()!.seq, reason: 'gone', room: 'gallery:g_abc' });
    expect(gone).toEqual([]);
    p.welcome(socket, 'plaza');
    expect(p.status().status).toBe('online');

    // ② 전시관에 있는 동안 주인이 비공개로 바꿨다
    p.setRoom(GALLERY);
    p.welcome(socket, 'gallery:g_abc', [other]);
    socket.push({ t: 'denied', seq: socket.lastEnter()!.seq, reason: 'gone', room: 'gallery:g_abc' });
    expect(gone).toEqual([GALLERY]);
    expect(p.status()).toMatchObject({ status: 'gone', count: 0 });
    expect(p.remotePlayers.size).toBe(0);
    // 연결은 그대로다 (다른 곳으로 갈 수 있다)
    expect(socket.released).toBe(false);
    // 내보내진 뒤에 늦게 온 위치·입장 알림은 버린다
    socket.push({ t: 'join', player: other });
    expect(p.remotePlayers.size).toBe(0);

    // ③ 다시 이은 뒤의 입장이 거절된 경우(서버가 내려간 사이 비공개가 됨)도 같다
    p.setRoom(null);
    p.setRoom(GALLERY);
    socket.push({ t: 'denied', seq: socket.lastEnter()!.seq, reason: 'gone', room: 'gallery:g_abc' });
    expect(gone).toEqual([GALLERY, GALLERY]);
    // 자리가 없어서(full)·다른 탭에 밀려서(replaced)는 "볼 수 없는 곳"이 아니다
    p.setRoom(PLAZA);
    socket.push({ t: 'denied', seq: socket.lastEnter()!.seq, reason: 'full', room: 'plaza' });
    expect(p.status().status).toBe('full');
    expect(gone).toHaveLength(2);
    off();
    expect(p.debug()).toMatchObject({ socket: 'open' });
  });

  it('전시관 내용이 바뀌었다는 알림: 그 전시관에 들어와 있을 때만 전한다', async () => {
    const p = await load();
    const refreshed: RoomTarget[] = [];
    p.onRoomRefresh((room) => refreshed.push(room));
    p.setRoom(GALLERY);
    const socket = FakeSocket.all[0]!;
    socket.accept();
    // 아직 들어가지 못했다
    socket.push({ t: 'refresh', room: 'gallery:g_abc' });
    expect(refreshed).toEqual([]);
    p.welcome(socket, 'gallery:g_abc');
    socket.push({ t: 'refresh', room: 'gallery:g_other' });
    expect(refreshed).toEqual([]);
    socket.push({ t: 'refresh', room: 'gallery:g_abc' });
    expect(refreshed).toEqual([GALLERY]);
    // 광장으로 간 뒤에 온 것은 버린다
    p.setRoom(PLAZA);
    p.welcome(socket, 'plaza');
    socket.push({ t: 'refresh', room: 'gallery:g_abc' });
    expect(refreshed).toHaveLength(1);
  });
});

describe('따라가기·초대의 입장권 (D-155)', () => {
  it('입장권은 그 Room 에 들어갈 때 한 번만 붙고, 들어가면 "친구가 있는 채널" 안내가 뜬다', async () => {
    const p = await load();
    p.setRoom(PLAZA);
    const socket = FakeSocket.all[0]!;
    p.welcome(socket, 'plaza');
    // 다른 Room 의 입장권은 광장 입장에 붙지 않는다 → 장면을 옮겨 그 Room 에 들어갈 때 붙는다
    p.joinWithTicket(GALLERY, 'ticket-0000000000000001', { label: '봄 정원', channel: 2 });
    expect(socket.of('enter')).toHaveLength(1);
    p.setRoom(GALLERY);
    expect(socket.lastEnter()).toMatchObject({ room: GALLERY, ticket: 'ticket-0000000000000001' });
    socket.push({ t: 'welcome', seq: socket.lastEnter()!.seq, room: 'gallery:g_abc', instance: 2, you, players: [other], now: 1000 });
    expect(p.status()).toMatchObject({ status: 'online', room: 'gallery:g_abc', instance: 2, followIssue: null, followed: { label: '봄 정원', channel: 2 } });
    // 다시 들어갈 때는 입장권이 없다 (1회용). 대신 같은 채널을 바란다
    p.setRoom(PLAZA);
    p.setRoom(GALLERY);
    expect(socket.lastEnter()).not.toHaveProperty('ticket');
    expect(socket.lastEnter()).toMatchObject({ prefer: 2 });
  });

  it('같은 Room 의 다른 채널로 따라가면 장면을 옮기지 않고 바로 다시 들어간다', async () => {
    const p = await load();
    p.setRoom(PLAZA);
    const socket = FakeSocket.all[0]!;
    p.welcome(socket, 'plaza');
    p.joinWithTicket(PLAZA, 'ticket-0000000000000002', { label: '메인 광장', channel: 3 });
    expect(socket.of('enter')).toHaveLength(2);
    expect(socket.lastEnter()).toMatchObject({ room: PLAZA, ticket: 'ticket-0000000000000002' });
  });

  it('그 채널에 들어가지 못하면(가득 참·떠남·만료) 다른 채널에 들어가지 않고 묻는다 — 고르기 전에는 다시 보내지 않는다', async () => {
    const p = await load();
    p.setRoom(PLAZA);
    const socket = FakeSocket.all[0]!;
    p.welcome(socket, 'plaza');
    const retry = vi.fn();
    p.joinWithTicket(GALLERY, 'ticket-0000000000000003', { label: '봄 정원', channel: 1, retry });
    p.setRoom(GALLERY);
    socket.push({ t: 'denied', seq: socket.lastEnter()!.seq, reason: 'full', room: 'gallery:g_abc', follow: true });
    expect(p.status()).toMatchObject({ status: 'off', followIssue: { reason: 'full', label: '봄 정원', channel: 1 } });
    // 일반 "가득 참" 과 달리 저절로 다시 들어가지 않는다 (연결은 살아 있게 서버가 답한다)
    for (let t = 0; t < REALTIME_RULES.reconnectMaxMs + 6000; t += 3000) {
      vi.advanceTimersByTime(3000);
      socket.push({ t: 'pong', now: t });
    }
    expect(p.live()).toEqual([socket]);
    expect(socket.of('enter')).toHaveLength(2);
    p.status().followIssue!.retry!();
    expect(retry).toHaveBeenCalledOnce();
    // "다른 채널로 입장" 은 입장권 없이
    p.enterAnyChannel();
    expect(socket.of('enter')).toHaveLength(3);
    expect(socket.lastEnter()).not.toHaveProperty('ticket');
    expect(p.status().followIssue).toBeNull();
    // 친구가 떠난 경우도 같은 흐름
    p.joinWithTicket(GALLERY, 'ticket-0000000000000004', { label: '봄 정원', channel: 1 });
    socket.push({ t: 'denied', seq: socket.lastEnter()!.seq, reason: 'moved', room: 'gallery:g_abc', follow: true });
    expect(p.status().followIssue).toMatchObject({ reason: 'moved', retry: null });
  });
});

describe('채팅과 초대 알림 (D-150, D-156)', () => {
  it('채팅은 지금 있는 채널의 것만 듣는 쪽에 넘기고, 초대·친구 알림은 Room 밖에서도 넘긴다', async () => {
    const p = await load();
    const got: string[] = [];
    p.onSocialMessage((m) => got.push(m.t));
    p.setRoom(PLAZA);
    const socket = FakeSocket.all[0]!;
    socket.accept();
    const m = { id: 'chat-1', pid: 'other', kind: 'member' as const, name: '나래', handle: 'narae', text: '안녕', at: 1 };
    // 입장 전에 온 (앞 채널의) 글은 버린다
    socket.push({ t: 'chat', m });
    socket.push({ t: 'invite', invite: { id: 'invite-1', from: { nickname: '가람', handle: 'garam' }, place: { kind: 'plaza', label: '메인 광장', channel: 1 }, expiresAt: 9e15 } });
    expect(got).toEqual(['invite']);
    p.welcome(socket, 'plaza');
    socket.push({ t: 'chat', m });
    socket.push({ t: 'social', kind: 'friends' });
    expect(got).toEqual(['invite', 'chat', 'social']);
    // 보낼 곳은 서버가 정한다: 글과 번호만 보낸다
    const cid = p.sendChat('반가워요');
    expect(socket.of('chat').at(-1)).toEqual({ t: 'chat', cid, text: '반가워요' });
  });
});

describe('입장권을 잃지 않는다 (0.16.1)', () => {
  it('장면을 옮기는 사이 지금 Room 에 다시 들어가는 일이 생겨도(다시 잇기 등) 다른 Room 의 입장권은 남아 그 Room 에 들어갈 때 붙는다', async () => {
    const p = await load();
    p.setRoom(PLAZA);
    const socket = FakeSocket.all[0]!;
    p.welcome(socket, 'plaza');
    p.joinWithTicket(GALLERY, 'ticket-0000000000000011', { label: '봄 정원', channel: 2 });
    // 장면이 바뀌기 전에 광장에 다시 들어가는 일이 생긴다 ("여기서 다시 보기", 다시 이은 뒤의 재입장과 같은 길)
    p.reconnectPresence();
    expect(socket.lastEnter()).toMatchObject({ room: PLAZA });
    expect(socket.lastEnter()).not.toHaveProperty('ticket');
    p.welcome(socket, 'plaza');
    // 이제 전시관 장면이 뜬다: 입장권이 붙어야 한다 (없으면 서버가 아무 채널에나 넣는다)
    p.setRoom(GALLERY);
    expect(socket.lastEnter()).toMatchObject({ room: GALLERY, ticket: 'ticket-0000000000000011' });
  });

  it('장면이 늦게 떠 30초가 지났어도 입장권을 붙여 보낸다 — 만료는 서버가 판단하고, 거절되면 다른 채널에 들어가지 않고 묻는다', async () => {
    const p = await load();
    p.setRoom(PLAZA);
    const socket = FakeSocket.all[0]!;
    p.welcome(socket, 'plaza');
    p.joinWithTicket(GALLERY, 'ticket-0000000000000012', { label: '봄 정원', channel: 2 });
    // 전시관을 불러오는 데 40초가 걸렸다 (그동안 연결은 살아 있다)
    for (let t = 0; t < 40_000; t += 3000) {
      vi.advanceTimersByTime(3000);
      socket.push({ t: 'pong', now: t });
    }
    p.setRoom(GALLERY);
    expect(socket.lastEnter()).toMatchObject({ room: GALLERY, ticket: 'ticket-0000000000000012' });
    socket.push({ t: 'denied', seq: socket.lastEnter()!.seq, reason: 'expired', room: 'gallery:g_abc', follow: true });
    expect(p.status()).toMatchObject({ status: 'off', followIssue: { reason: 'expired', label: '봄 정원' } });
    // 한참 지난 입장권은 붙이지 않는다 (다음에 그 전시관에 그냥 들어갈 때 엉뚱한 안내가 뜨지 않게)
    p.setRoom(PLAZA);
    p.welcome(socket, 'plaza');
    p.joinWithTicket(GALLERY, 'ticket-0000000000000013', { label: '봄 정원', channel: 2 });
    for (let t = 0; t < 130_000; t += 3000) {
      vi.advanceTimersByTime(3000);
      socket.push({ t: 'pong', now: t });
    }
    p.setRoom(GALLERY);
    expect(socket.lastEnter()).not.toHaveProperty('ticket');
  });
});
