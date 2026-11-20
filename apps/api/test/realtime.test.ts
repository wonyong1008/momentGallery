// 0.14.0 실시간 멀티플레이 1단계: Room 허브(순수 로직)와 WebSocket 연결(출처·세션·공개 범위 확인) (D-129~D-136).
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { getRequestListener } from '@hono/node-server';
import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { CLOSE_CODES, DEFAULT_AVATAR, REALTIME_PATH, REALTIME_RULES, ROOM_LIMITS, type PresencePlayer, type ServerMessage } from '@gallery-town/shared';
import { db } from '../src/db/client';
import { analyticsEvents, users } from '../src/db/schema';
import { RealtimeHub, type Identity } from '../src/realtime/hub';
import { attachRealtime, realtime, type Realtime } from '../src/realtime/socket';
import { Client, createGallery, makeTestApp, resetDb, signUp, WEB_ORIGIN } from './helpers';

const { app } = makeTestApp();
beforeEach(resetDb);

const RESUME = (n: number) => `resume-token-${String(n).padStart(6, '0')}`;
const hello = (over: Record<string, unknown> = {}) => JSON.stringify({ t: 'hello', avatar: DEFAULT_AVATAR, x: 0, z: 5, yaw: 0, resume: RESUME(1), ...over });
const move = (x: number, z: number, m = 1, yaw = 0) => JSON.stringify({ t: 'move', x, z, yaw, m });

// ── 허브: 소켓 없이 ───────────────────────────────────────
function makeHub() {
  let now = 1_000_000;
  const sent = new Map<string, ServerMessage[]>();
  const closed = new Map<string, { code: number; reason: string }>();
  const hub = new RealtimeHub(
    {
      send: (id, data) => {
        const list = sent.get(id) ?? [];
        list.push(JSON.parse(data) as ServerMessage);
        sent.set(id, list);
      },
      close: (id, code, reason) => closed.set(id, { code, reason }),
    },
    () => now,
  );
  const member = (userId: string, name = '회원', handle: string | null = null): Identity => ({ kind: 'member', userId, name, handle });
  /** 연결하고 입장까지 */
  const enter = (connId: string, room: string, identity: Identity = { kind: 'guest' }, over: Record<string, unknown> = {}, address = '10.0.0.1') => {
    hub.connect(connId, room, identity, address);
    hub.receive(connId, hello({ resume: RESUME(connId.length * 1000 + connId.charCodeAt(connId.length - 1)), ...over }));
  };
  return {
    hub,
    sent,
    closed,
    member,
    enter,
    advance: (ms: number) => (now += ms),
    of: <T extends ServerMessage['t']>(id: string, t: T) => (sent.get(id) ?? []).filter((m): m is Extract<ServerMessage, { t: T }> => m.t === t),
    clear: () => sent.clear(),
  };
}

describe('Room 허브', () => {
  it('같은 전시관의 사람만 서로 보인다: 입장·목록·입장 알림·퇴장 알림', () => {
    const h = makeHub();
    h.enter('a', 'g1', h.member('u1', '가람', 'garam'));
    // 혼자 들어온 사람: 내 정보와 빈 목록
    expect(h.of('a', 'welcome')[0]).toMatchObject({ you: { id: 'a', kind: 'member', name: '가람', handle: 'garam', x: 0, z: 5, m: 0 }, players: [] });

    h.enter('b', 'g1');
    const welcome = h.of('b', 'welcome')[0]!;
    expect(welcome.players).toEqual([{ id: 'a', kind: 'member', name: '가람', handle: 'garam', avatar: DEFAULT_AVATAR, x: 0, z: 5, yaw: 0, m: 0 }]);
    // 손님의 이름은 서버가 정한다
    expect(welcome.you).toMatchObject({ kind: 'guest', handle: null, name: expect.stringMatching(/^손님 \d{4}$/) });
    expect(h.of('a', 'join')[0]!.player).toMatchObject({ id: 'b', kind: 'guest' });

    // 다른 전시관의 사람은 보이지도, 알림을 받지도 않는다
    h.enter('c', 'g2');
    expect(h.of('c', 'welcome')[0]!.players).toEqual([]);
    expect(h.of('a', 'join')).toHaveLength(1);
    expect(h.hub.count('g1')).toBe(2);
    expect(h.hub.count('g2')).toBe(1);

    h.hub.disconnect('b');
    expect(h.of('a', 'leave')).toEqual([{ t: 'leave', id: 'b' }]);
    expect(h.of('c', 'leave')).toEqual([]);
    // 마지막 사람이 나가면 Room 을 남기지 않는다
    h.hub.disconnect('a');
    h.hub.disconnect('c');
    h.hub.disconnect('c');
    expect(h.hub.stats()).toMatchObject({ connections: 0, players: 0, rooms: [] });
  });

  it('다른 사람에게 가는 정보에 회원 ID·접속 주소·resume 값이 없다', () => {
    const h = makeHub();
    h.enter('a', 'g1', h.member('user-secret-id', '가람'), { resume: 'secret-resume-value-0001' }, '203.0.113.9');
    h.enter('b', 'g1');
    const text = JSON.stringify([...h.sent.values()]);
    expect(text).not.toContain('user-secret-id');
    expect(text).not.toContain('secret-resume-value-0001');
    expect(text).not.toContain('203.0.113.9');
    expect(Object.keys(h.of('b', 'welcome')[0]!.players[0]!).sort()).toEqual(['avatar', 'handle', 'id', 'kind', 'm', 'name', 'x', 'yaw', 'z']);
  });

  it('위치는 틱마다 바뀐 것만 묶어 보내고, 자기 위치는 돌려받지 않는다', () => {
    const h = makeHub();
    h.enter('a', 'g1');
    h.enter('b', 'g1');
    h.enter('c', 'g1');
    h.clear();
    h.hub.tick();
    // 바뀐 것이 없으면 아무것도 보내지 않는다
    expect(h.sent.size).toBe(0);

    h.advance(100);
    h.hub.receive('a', move(0.4, 5, 1, 1.5));
    h.hub.receive('a', move(0.8, 5, 1, 1.5));
    // 틱 전에는 나가지 않는다 (받을 때마다 중계하지 않는다)
    expect(h.sent.size).toBe(0);
    h.hub.tick();
    expect(h.of('b', 'state')).toEqual([{ t: 'state', now: expect.any(Number), p: [['a', 0.8, 5, 1.5, 1]] }]);
    expect(h.of('c', 'state')).toHaveLength(1);
    expect(h.of('a', 'state')).toEqual([]);
    h.clear();
    // 같은 값을 다시 보내면 바뀐 것이 아니다
    h.advance(100);
    h.hub.receive('a', move(0.8, 5, 1, 1.5));
    h.hub.tick();
    expect(h.sent.size).toBe(0);
    // 혼자 있는 Room 은 보낼 사람이 없다
    h.enter('d', 'g9');
    h.clear();
    h.advance(100);
    h.hub.receive('d', move(1, 5));
    h.hub.tick();
    expect(h.sent.size).toBe(0);
  });

  it('비정상 좌표와 지나친 속도를 서버가 제한한다', () => {
    const h = makeHub();
    h.enter('a', 'g1');
    h.enter('b', 'g1');
    const seen = () => {
      h.clear();
      h.hub.tick();
      return h.of('b', 'state')[0]?.p[0];
    };
    // 0.1초에 6m: 갈 수 있는 거리(9.5m/s × 0.1s + 0.6m)까지만 받아들인다
    h.advance(100);
    h.hub.receive('a', move(6, 5));
    const first = seen()!;
    expect(first[1]).toBeCloseTo(REALTIME_RULES.maxSpeed * 0.1 + REALTIME_RULES.speedSlack, 2);
    expect(first[2]).toBe(5);
    // 방 밖의 좌표는 벽 안으로 (시간이 넉넉해도)
    h.advance(60_000);
    h.hub.receive('a', move(999, -999));
    expect(seen()).toEqual(['a', ROOM_LIMITS.maxX, -ROOM_LIMITS.maxZ, 0, 1]);
    // 보통 걸음(0.1초에 0.46m)은 그대로
    h.advance(100);
    h.hub.receive('a', move(ROOM_LIMITS.maxX - 0.46, -ROOM_LIMITS.maxZ, 1, 9.5));
    const walked = seen()!;
    expect(walked[1]).toBeCloseTo(ROOM_LIMITS.maxX - 0.46, 3);
    // 방향은 -π ~ π 로
    expect(walked[3]).toBeCloseTo(9.5 - Math.PI * 4, 2);
    // 입장할 때의 자리도 방 안으로
    h.enter('z', 'g1', { kind: 'guest' }, { x: 1e9, z: -1e9 });
    expect(h.of('z', 'welcome')[0]!.you).toMatchObject({ x: ROOM_LIMITS.maxX, z: -ROOM_LIMITS.maxZ });
  });

  it.each([
    ['JSON 이 아님', 'not json'],
    ['배열', '[1,2]'],
    ['모르는 종류', JSON.stringify({ t: 'chat', text: 'hi' })],
    ['숫자가 아닌 좌표', JSON.stringify({ t: 'move', x: '1', z: 0, yaw: 0, m: 1 })],
    ['NaN·무한대', '{"t":"move","x":1e999,"z":0,"yaw":0,"m":1}'],
    ['모르는 움직임', JSON.stringify({ t: 'move', x: 0, z: 0, yaw: 0, m: 7 })],
    ['팔레트 밖의 외형', JSON.stringify({ t: 'avatar', avatar: { ...DEFAULT_AVATAR, topColor: '#123456' } })],
    ['너무 큰 메시지', JSON.stringify({ t: 'move', x: 0, z: 0, yaw: 0, m: 1, pad: 'x'.repeat(REALTIME_RULES.maxMessageBytes) })],
    ['두 번째 입장', hello()],
  ])('규칙에 맞지 않는 메시지(%s)를 보내면 연결을 끊는다', (_name, raw) => {
    const h = makeHub();
    h.enter('a', 'g1');
    h.enter('b', 'g1');
    h.hub.receive('a', raw);
    expect(h.closed.get('a')).toEqual({ code: CLOSE_CODES.invalid, reason: 'invalid' });
    expect(h.of('a', 'bye')).toEqual([{ t: 'bye', reason: 'invalid' }]);
    expect(h.of('b', 'leave')).toEqual([{ t: 'leave', id: 'a' }]);
    expect(h.hub.count('g1')).toBe(1);
  });

  it('입장하기 전에는 Room 에 보이지 않고, 입장 메시지의 이름·ID·종류는 읽지 않는다', () => {
    const h = makeHub();
    h.enter('a', 'g1');
    h.hub.connect('b', 'g1', { kind: 'guest' }, '10.0.0.2');
    expect(h.hub.count('g1')).toBe(1);
    expect(h.of('a', 'join')).toEqual([]);
    // 입장 전의 이동은 받지 않는다
    h.hub.receive('b', move(1, 1));
    expect(h.closed.get('b')?.reason).toBe('invalid');

    // 사칭: 이름·공개 ID·회원 종류·연결 ID 를 넣어 보내도 서버가 정한 값만 나간다
    h.hub.connect('c', 'g1', { kind: 'guest' }, '10.0.0.3');
    h.hub.receive('c', hello({ name: '운영팀', handle: 'admin', kind: 'member', id: 'a', userId: 'u1', resume: RESUME(77) }));
    expect(h.of('a', 'join')[0]!.player).toMatchObject({ id: 'c', kind: 'guest', handle: null, name: expect.stringMatching(/^손님 \d{4}$/) });
    // 입장하지 않고 머무는 연결은 정리된다
    h.hub.connect('d', 'g1', { kind: 'guest' }, '10.0.0.4');
    h.advance(REALTIME_RULES.helloTimeoutMs + 1);
    h.hub.sweep();
    expect(h.closed.get('d')).toEqual({ code: CLOSE_CODES.idle, reason: 'idle' });
    expect(h.hub.stats().connections).toBe(2);
  });

  it('회원 한 명은 한 전시관에 캐릭터 하나: 다른 탭에서 다시 들어오면 앞의 연결이 물러난다 (다른 전시관은 따로)', () => {
    const h = makeHub();
    h.enter('watcher', 'g1');
    h.enter('tab1', 'g1', h.member('u1', '가람'));
    h.enter('other-room', 'g2', h.member('u1', '가람'));
    h.clear();
    h.enter('tab2', 'g1', h.member('u1', '가람'));
    expect(h.closed.get('tab1')).toEqual({ code: CLOSE_CODES.replaced, reason: 'replaced' });
    expect(h.closed.has('other-room')).toBe(false);
    // 지켜보는 사람에게는 앞의 캐릭터가 나가고 새 캐릭터가 들어온다 — 둘이 함께 보이는 순간이 없다
    expect((h.sent.get('watcher') ?? []).map((m) => m.t)).toEqual(['leave', 'join']);
    expect(h.of('tab2', 'welcome')[0]!.players.map((p) => p.id)).toEqual(['watcher']);
    expect(h.hub.count('g1')).toBe(2);
    expect(h.hub.stats()).toMatchObject({ players: 3, members: 2, guests: 1 });
    // 다른 회원은 밀어내지 않는다
    h.enter('u2', 'g1', h.member('u2', '나래'));
    expect(h.hub.count('g1')).toBe(3);
  });

  it('손님: 탭마다 한 사람으로 세고, 같은 탭이 다시 이으면(resume) 이전 연결을 정리한다', () => {
    const h = makeHub();
    h.enter('g-a', 'g1', { kind: 'guest' }, { resume: RESUME(1) });
    h.enter('g-b', 'g1', { kind: 'guest' }, { resume: RESUME(2) });
    expect(h.hub.count('g1')).toBe(2);
    // 끊긴 줄 모르고 남아 있던 연결 위로 같은 탭이 다시 들어온다
    h.enter('g-a2', 'g1', { kind: 'guest' }, { resume: RESUME(1) });
    expect(h.closed.get('g-a')?.reason).toBe('replaced');
    expect(h.hub.count('g1')).toBe(2);
    // 손님의 resume 값으로 회원을 밀어낼 수 없다
    h.enter('m', 'g1', h.member('u1'), { resume: RESUME(9) });
    h.enter('g-c', 'g1', { kind: 'guest' }, { resume: RESUME(9) });
    expect(h.closed.has('m')).toBe(false);
    expect(h.hub.count('g1')).toBe(4);
  });

  it('메시지를 너무 많이 보내면 버리고, 계속하면 끊는다', () => {
    const h = makeHub();
    h.enter('a', 'g1');
    h.enter('b', 'g1');
    h.clear();
    // 같은 순간에 500개: 한꺼번에 받는 양(30)까지만 처리한다
    for (let i = 0; i < 500; i++) h.hub.receive('a', move(i * 0.001, 5));
    expect(h.closed.get('a')).toEqual({ code: CLOSE_CODES.rate, reason: 'rate' });
    expect(h.of('b', 'leave')).toEqual([{ t: 'leave', id: 'a' }]);
    // 정상 속도(초당 10개)는 오래 보내도 끊기지 않는다
    for (let i = 0; i < 600; i++) {
      h.advance(100);
      h.hub.receive('b', move(Math.sin(i / 10), 5));
    }
    expect(h.closed.has('b')).toBe(false);
  });

  it('인원 한도: Room 이 차면 받지 않고, 한 주소의 연결 수도 제한한다', () => {
    const h = makeHub();
    for (let i = 0; i < REALTIME_RULES.roomCapacity; i++) h.enter(`p${i}`, 'g1', { kind: 'guest' }, { resume: RESUME(i) }, `10.0.${i}.1`);
    expect(h.hub.admission('g1', '10.9.9.9')).toBe('full');
    expect(h.hub.admission('g2', '10.9.9.9')).toBeNull();
    // 받은 뒤 입장 전에 찬 경우에도 넘지 않는다
    h.hub.connect('late', 'g1', { kind: 'guest' }, '10.9.9.9');
    h.hub.receive('late', hello({ resume: RESUME(999) }));
    expect(h.closed.get('late')).toEqual({ code: CLOSE_CODES.full, reason: 'full' });
    expect(h.hub.count('g1')).toBe(REALTIME_RULES.roomCapacity);

    for (let i = 0; i < REALTIME_RULES.connectionsPerAddress; i++) h.hub.connect(`same${i}`, `room${i}`, { kind: 'guest' }, '192.0.2.7');
    expect(h.hub.admission('g2', '192.0.2.7')).toBe('busy');
    h.hub.disconnect('same0');
    expect(h.hub.admission('g2', '192.0.2.7')).toBeNull();
  });

  it('외형을 바꾸면 같은 Room 의 다른 사람에게만 알린다', () => {
    const h = makeHub();
    h.enter('a', 'g1');
    h.enter('b', 'g1');
    h.enter('c', 'g2');
    h.clear();
    const avatar = { ...DEFAULT_AVATAR, bodyType: 'female', hairStyle: 'long', topColor: '#e4572e' };
    h.hub.receive('a', JSON.stringify({ t: 'avatar', avatar }));
    expect(h.of('b', 'avatar')).toEqual([{ t: 'avatar', id: 'a', avatar }]);
    expect(h.sent.has('a')).toBe(false);
    expect(h.sent.has('c')).toBe(false);
    // 나중에 들어온 사람은 바뀐 외형을 받는다
    h.enter('d', 'g1');
    expect(h.of('d', 'welcome')[0]!.players.find((p) => p.id === 'a')!.avatar).toEqual(avatar);
  });

  it('전시관을 더는 볼 수 없게 되면 그 Room 의 해당 연결만 내보낸다', async () => {
    const h = makeHub();
    h.enter('owner', 'g1', h.member('owner-id'));
    h.enter('guest', 'g1');
    h.enter('member', 'g1', h.member('other-id'));
    h.enter('elsewhere', 'g2');
    // 비공개로 바뀜: 주인만 남는다
    await h.hub.revalidate('g1', (userId) => userId === 'owner-id');
    expect(h.closed.get('guest')).toEqual({ code: CLOSE_CODES.gone, reason: 'gone' });
    expect(h.closed.get('member')?.reason).toBe('gone');
    expect(h.closed.has('owner')).toBe(false);
    expect(h.closed.has('elsewhere')).toBe(false);
    expect(h.hub.count('g1')).toBe(1);
  });
});

// ── WebSocket: 실제 연결 ─────────────────────────────────
describe('WebSocket 연결', () => {
  let server: Server;
  let rt: Realtime;
  let base: string;
  const open: WebSocket[] = [];

  beforeAll(async () => {
    server = createServer(getRequestListener(app.fetch));
    rt = attachRealtime(server);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    base = `ws://127.0.0.1:${(server.address() as AddressInfo).port}${REALTIME_PATH}`;
  });
  afterEach(async () => {
    for (const ws of open.splice(0)) ws.terminate();
    // 닫힘이 서버에 반영될 때까지
    for (let i = 0; i < 50 && rt.hub.stats().connections > 0; i++) await new Promise((r) => setTimeout(r, 10));
  });
  afterAll(async () => {
    await rt.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  /** 연결을 시도한다. 열리면 메시지를 모으는 소켓을, 거절되면 HTTP 상태를 돌려준다 */
  function connect(galleryId: string, opts: { client?: Client; origin?: string | null; cookie?: string } = {}) {
    const headers: Record<string, string> = {};
    if (opts.origin !== null) headers.origin = opts.origin ?? WEB_ORIGIN;
    const cookie = opts.cookie ?? (opts.client ? [...opts.client.cookies].map(([k, v]) => `${k}=${v}`).join('; ') : '');
    if (cookie) headers.cookie = cookie;
    const ws = new WebSocket(`${base}?gallery=${encodeURIComponent(galleryId)}`, { headers });
    open.push(ws);
    const messages: ServerMessage[] = [];
    const waiters: (() => void)[] = [];
    ws.on('message', (data) => {
      messages.push(JSON.parse(data.toString()) as ServerMessage);
      waiters.splice(0).forEach((w) => w());
    });
    const result = new Promise<{ status: 'open' } | { status: number }>((resolve) => {
      ws.on('open', () => resolve({ status: 'open' }));
      ws.on('unexpected-response', (_req, res) => resolve({ status: res.statusCode ?? 0 }));
      ws.on('error', () => resolve({ status: 0 }));
    });
    const closed = new Promise<{ code: number; reason: string }>((resolve) => ws.on('close', (code, reason) => resolve({ code, reason: reason.toString() })));
    /** 그 종류의 메시지가 올 때까지 */
    const next = async <T extends ServerMessage['t']>(t: T, timeoutMs = 2000): Promise<Extract<ServerMessage, { t: T }>> => {
      const until = Date.now() + timeoutMs;
      for (;;) {
        const found = messages.find((m): m is Extract<ServerMessage, { t: T }> => m.t === t);
        if (found) {
          messages.splice(messages.indexOf(found), 1);
          return found;
        }
        if (Date.now() > until) throw new Error(`${t} 메시지가 오지 않았습니다 (받은 것: ${messages.map((m) => m.t).join(', ') || '없음'})`);
        await Promise.race([new Promise<void>((r) => waiters.push(r)), new Promise((r) => setTimeout(r, 50))]);
      }
    };
    return { ws, result, closed, next, messages };
  }
  async function joined(galleryId: string, opts: Parameters<typeof connect>[1] = {}, resume = 1, at: { x?: number; z?: number } = {}) {
    const c = connect(galleryId, opts);
    expect(await c.result).toEqual({ status: 'open' });
    c.ws.send(hello({ resume: RESUME(resume), ...at }));
    return { ...c, welcome: await c.next('welcome') };
  }
  const status = async (galleryId: string, opts: Parameters<typeof connect>[1] = {}) => (await connect(galleryId, opts).result).status;

  it('두 사람이 같은 전시관에 들어오면 서로 보이고 움직임이 전해진다 (회원과 손님)', async () => {
    const owner = await signUp(app, { nickname: '주인' });
    const gallery = await createGallery(owner.client);
    const visitor = await signUp(app, { nickname: '가람' });
    await db.update(users).set({ handle: 'garam' }).where(eq(users.id, visitor.user.id));

    const a = await joined(gallery.id, { client: visitor.client }, 1, { x: -2, z: 4 });
    expect(a.welcome.you).toMatchObject({ kind: 'member', name: '가람', handle: 'garam', x: -2, z: 4 });
    expect(a.welcome.players).toEqual([]);

    const b = await joined(gallery.id, {}, 2);
    expect(b.welcome.you).toMatchObject({ kind: 'guest', handle: null });
    expect(b.welcome.players).toEqual([{ ...a.welcome.you }]);
    expect((await a.next('join')).player).toEqual(b.welcome.you);

    // A 가 걷는다 → B 가 본다. B 가 걷는다 → A 가 본다
    a.ws.send(move(-1.6, 4, 1, 1.57));
    expect((await b.next('state')).p).toEqual([[a.welcome.you.id, -1.6, 4, 1.57, 1]]);
    b.ws.send(move(0.3, 5, 2, -3));
    expect((await a.next('state')).p).toEqual([[b.welcome.you.id, 0.3, 5, -3, 2]]);
    // 멈춤도 전해진다
    a.ws.send(move(-1.6, 4, 0, 1.57));
    expect((await b.next('state')).p[0]![4]).toBe(0);

    // 회원의 내부 ID·이메일은 어디에도 없다
    const wire = JSON.stringify([b.welcome, a.welcome]);
    expect(wire).not.toContain(visitor.user.id);
    expect(wire).not.toContain(visitor.email);

    // 실시간으로 들어온 것은 방문 통계를 만들지 않는다 (방문은 POST /api/events 가 센다)
    expect(await db.$count(analyticsEvents)).toBe(0);
    expect(realtime.count(gallery.id)).toBe(2);

    // B 가 나간다 → A 에게 퇴장 알림, 서버에 남는 것이 없다
    b.ws.close();
    expect(await a.next('leave')).toEqual({ t: 'leave', id: b.welcome.you.id });
    a.ws.close();
    await a.closed;
    for (let i = 0; i < 50 && rt.hub.stats().connections > 0; i++) await new Promise((r) => setTimeout(r, 10));
    expect(rt.hub.stats()).toMatchObject({ connections: 0, players: 0, rooms: [] });
  });

  it('출처(Origin)가 허용 목록에 없거나 없으면 연결을 받지 않는다', async () => {
    const owner = await signUp(app);
    const gallery = await createGallery(owner.client);
    expect(await status(gallery.id, { origin: 'https://evil.example' })).toBe(403);
    expect(await status(gallery.id, { origin: null })).toBe(403);
    // 쿠키가 있어도 다른 출처면 받지 않는다 (다른 사이트의 페이지가 방문자의 세션으로 연결하지 못한다)
    expect(await status(gallery.id, { client: owner.client, origin: 'http://localhost:9999' })).toBe(403);
    expect(await status(gallery.id)).toBe('open');
  });

  it('비공개 전시관은 주인만, 링크 공개는 주소를 아는 사람, 없는 전시관은 404', async () => {
    const owner = await signUp(app, { nickname: '주인' });
    const hidden = await createGallery(owner.client, { visibility: 'private' });
    const other = await signUp(app);
    expect(await status(hidden.id)).toBe(404);
    expect(await status(hidden.id, { client: other.client })).toBe(404);
    // 가짜·만료된 세션 쿠키는 손님이다
    expect(await status(hidden.id, { cookie: 'gt_session=not-a-real-token' })).toBe(404);
    expect(await status(hidden.id, { client: owner.client })).toBe('open');
    expect(await status('g_missing')).toBe(404);
    expect(await status('../../etc/passwd')).toBe(404);
    expect(await status('')).toBe(404);

    // 링크 공개: 거리·탐색에는 없지만 주소를 알면 들어올 수 있다 (HTTP API 와 같은 정책)
    await owner.client.patch(`/api/galleries/${hidden.id}`, { visibility: 'unlisted' });
    expect(await status(hidden.id)).toBe('open');
    // 쿼리로 사용자·권한을 넣어도 읽지 않는다
    const c = connect(`${hidden.id}`, {});
    await c.result;
    c.ws.close();
    const forged = new WebSocket(`${base}?gallery=${hidden.id}&userId=${owner.user.id}&role=admin&owner=1`, { headers: { origin: WEB_ORIGIN } });
    open.push(forged);
    await new Promise((r) => forged.on('open', r));
    forged.send(hello({ resume: RESUME(5), userId: owner.user.id, kind: 'member', name: '주인' }));
    const welcome = await new Promise<ServerMessage>((r) => forged.once('message', (d) => r(JSON.parse(d.toString()) as ServerMessage)));
    expect(welcome).toMatchObject({ t: 'welcome', you: { kind: 'guest', handle: null } });
  });

  it('공개 범위를 비공개로 바꾸거나 전시관을 지우면 들어와 있던 다른 사람이 나가진다', async () => {
    const owner = await signUp(app, { nickname: '주인' });
    const gallery = await createGallery(owner.client);
    const mine = await joined(gallery.id, { client: owner.client }, 1);
    const guest = await joined(gallery.id, {}, 2);
    await mine.next('join');

    await owner.client.patch(`/api/galleries/${gallery.id}`, { visibility: 'private' });
    expect(await guest.closed).toEqual({ code: CLOSE_CODES.gone, reason: 'gone' });
    expect(await mine.next('leave')).toEqual({ t: 'leave', id: guest.welcome.you.id });
    expect(mine.ws.readyState).toBe(WebSocket.OPEN);
    // 다시 들어올 수 없다
    expect(await status(gallery.id)).toBe(404);

    await owner.client.delete(`/api/galleries/${gallery.id}`);
    expect(await mine.closed).toEqual({ code: CLOSE_CODES.gone, reason: 'gone' });
  });

  it('같은 회원이 다시 들어오면 이전 연결이 닫히고(새로 고침·다른 탭), 지켜보는 사람에게 한 명으로 남는다', async () => {
    const owner = await signUp(app);
    const gallery = await createGallery(owner.client);
    const member = await signUp(app, { nickname: '가람' });
    const watcher = await joined(gallery.id, {}, 1);
    const first = await joined(gallery.id, { client: member.client }, 2);
    await watcher.next('join');
    const second = await joined(gallery.id, { client: member.client }, 3);
    expect(await first.closed).toEqual({ code: CLOSE_CODES.replaced, reason: 'replaced' });
    expect(first.messages.some((m) => m.t === 'bye' && m.reason === 'replaced')).toBe(true);
    expect(await watcher.next('leave')).toEqual({ t: 'leave', id: first.welcome.you.id });
    expect((await watcher.next('join')).player.id).toBe(second.welcome.you.id);
    expect(realtime.count(gallery.id)).toBe(2);
    const names = (second.welcome.players as PresencePlayer[]).map((p) => p.kind);
    expect(names).toEqual(['guest']);
  });

  it('규칙에 맞지 않는 메시지와 이진 데이터는 연결을 끊고, 관리자만 접속 현황을 본다', async () => {
    const owner = await signUp(app);
    const gallery = await createGallery(owner.client);
    const bad = await joined(gallery.id, {}, 1);
    bad.ws.send('{"t":"move","x":"NaN"}');
    expect(await bad.closed).toEqual({ code: CLOSE_CODES.invalid, reason: 'invalid' });
    const binary = await joined(gallery.id, {}, 2);
    binary.ws.send(Buffer.from([1, 2, 3]));
    expect((await binary.closed).code).toBe(CLOSE_CODES.invalid);
    const big = await joined(gallery.id, {}, 3);
    big.ws.send('x'.repeat(REALTIME_RULES.maxMessageBytes + 100));
    // 너무 큰 프레임은 ws 가 1009 로 닫는다
    expect((await big.closed).code).toBe(1009);

    const guest = await joined(gallery.id, {}, 4);
    const admin = await signUp(app, { nickname: '관리자' });
    expect((await admin.client.get('/api/admin/realtime')).status).toBe(403);
    expect((await new Client(app).get('/api/admin/realtime')).status).toBe(401);
    await db.update(users).set({ role: 'admin' }).where(eq(users.id, admin.user.id));
    const stats = (await (await admin.client.get('/api/admin/realtime')).json()) as { enabled: boolean; players: number; guests: number; rooms: { id: string; players: number }[]; memory: { rssMB: number } };
    expect(stats).toMatchObject({ enabled: true, players: 1, guests: 1, rooms: [{ id: gallery.id, players: 1, members: 0, guests: 1 }] });
    expect(stats.memory.rssMB).toBeGreaterThan(0);
    guest.ws.close();
  });
});
