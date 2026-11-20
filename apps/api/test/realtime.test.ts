// 실시간 멀티플레이: Room 허브(순수 로직)와 WebSocket 연결 (D-129~D-143).
// 0.14.0 전시관 Room → 0.15.0 광장·전시 거리 Room, 연결 하나로 Room 전환, 세션 무효화, 입장 자리, 공간별 이동 검증.
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { getRequestListener } from '@hono/node-server';
import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import {
  CLOSE_CODES,
  DEFAULT_AVATAR,
  PLAZA,
  REALTIME_PATH,
  REALTIME_RULES,
  ROOM_SIZE,
  SPAWN_GAP,
  discoveryPeriod,
  gallerySpace,
  plazaSpace,
  previousPeriod,
  streetAssignmentId,
  streetSpace,
  type ArtworkDto,
  type GalleryDto,
  type RoomTarget,
  type SceneSpace,
  type ServerMessage,
  type StreetAssignmentDto,
} from '@gallery-town/shared';
import { db } from '../src/db/client';
import { analyticsEvents, sessions, streetAssignments, users } from '../src/db/schema';
import { RealtimeHub, type Identity } from '../src/realtime/hub';
import { attachRealtime, realtime, type Realtime } from '../src/realtime/socket';
import { Client, createGallery, makeImage, makeTestApp, PASSWORD, resetDb, signUp, WEB_ORIGIN } from './helpers';

const { app } = makeTestApp();
beforeEach(resetDb);

const RESUME = (n: number) => `resume-token-${String(n).padStart(6, '0')}`;
const PLAZA_ROOM: RoomTarget = { kind: 'plaza' };
const enterMsg = (seq: number, room: RoomTarget, over: Record<string, unknown> = {}) => JSON.stringify({ t: 'enter', seq, room, avatar: DEFAULT_AVATAR, x: 0, z: 13, yaw: Math.PI, resume: RESUME(1), ...over });
const move = (x: number, z: number, m = 1, yaw = 0) => JSON.stringify({ t: 'move', x, z, yaw, m });
type Of<T extends ServerMessage['t']> = Extract<ServerMessage, { t: T }>;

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
    // 공개 ID 를 연결 ID 로 (테스트에서 읽기 쉽게)
    (connId) => connId,
  );
  const member = (userId: string, name = '회원', handle: string | null = null, sessionId = `session-of-${userId}`): Identity => ({ kind: 'member', userId, sessionId, name, handle });
  let seq = 0;
  let resume = 0;
  const SPACES: Record<string, SceneSpace> = { plaza: plazaSpace(), street: streetSpace(), gallery: gallerySpace() };
  const spaceOf = (base: string) => SPACES[base.split(':')[0]!]!;
  /** 권한 확인을 통과한 입장: 요청을 받고 → (서버가 확인했다 치고) 들여보낸다 */
  const go = (connId: string, base: string, over: Record<string, unknown> = {}, space = spaceOf(base)) => {
    const s = ++seq;
    const room: RoomTarget = base === 'plaza' ? PLAZA_ROOM : base.startsWith('street:') ? { kind: 'street', assignmentId: base.slice(7) } : { kind: 'gallery', galleryId: base.slice(8) };
    const request = hub.receive(connId, enterMsg(s, room, { resume: RESUME(1000 + ++resume), ...over }));
    expect(request).toEqual({ seq: s, room });
    hub.enter(connId, s, base, space);
    return s;
  };
  /** 연결하고 입장까지 */
  const enter = (connId: string, base: string, identity: Identity = { kind: 'guest' }, over: Record<string, unknown> = {}, address = `10.0.0.${1 + (connId.length % 200)}`) => {
    hub.connect(connId, identity, address);
    return go(connId, base, over);
  };
  return {
    hub,
    sent,
    closed,
    member,
    enter,
    go,
    advance: (ms: number) => (now += ms),
    of: <T extends ServerMessage['t']>(id: string, t: T) => (sent.get(id) ?? []).filter((m): m is Of<T> => m.t === t),
    last: <T extends ServerMessage['t']>(id: string, t: T) => (sent.get(id) ?? []).filter((m): m is Of<T> => m.t === t).at(-1)!,
    clear: () => sent.clear(),
  };
}

describe('Room 허브', () => {
  it('같은 Room 의 사람만 서로 보인다: 입장·목록·입장 알림·퇴장 알림, 빈 Room 은 남기지 않는다', () => {
    const h = makeHub();
    const seq = h.enter('a', 'plaza', h.member('u1', '가람', 'garam'));
    expect(h.of('a', 'welcome')[0]).toMatchObject({ seq, room: 'plaza', instance: 1, you: { id: 'a', kind: 'member', name: '가람', handle: 'garam', x: 0, z: 13, m: 0 }, players: [] });

    h.enter('b', 'plaza', { kind: 'guest' }, { x: 5, z: 10 });
    const welcome = h.of('b', 'welcome')[0]!;
    expect(welcome.players).toEqual([{ id: 'a', kind: 'member', name: '가람', handle: 'garam', avatar: DEFAULT_AVATAR, x: 0, z: 13, yaw: expect.any(Number), m: 0 }]);
    // 손님의 이름은 서버가 정한다
    expect(welcome.you).toMatchObject({ kind: 'guest', handle: null, name: expect.stringMatching(/^손님 \d{4}$/) });
    expect(h.of('a', 'join')[0]!.player).toMatchObject({ id: 'b', kind: 'guest' });

    // 다른 Room(거리, 전시관)의 사람은 보이지도, 알림을 받지도 않는다
    h.enter('c', 'street:photo:20261120T12');
    h.enter('d', 'gallery:g1');
    expect(h.of('c', 'welcome')[0]!.players).toEqual([]);
    expect(h.of('d', 'welcome')[0]!.players).toEqual([]);
    expect(h.of('a', 'join')).toHaveLength(1);
    expect(h.hub.count('plaza')).toBe(2);
    expect(h.hub.stats().rooms.map((r) => [r.room, r.kind, r.players]).sort()).toEqual([
      ['gallery:g1', 'gallery', 1],
      ['plaza', 'plaza', 2],
      ['street:photo:20261120T12', 'street', 1],
    ]);

    h.hub.disconnect('b');
    expect(h.of('a', 'leave')).toEqual([{ t: 'leave', id: 'b' }]);
    expect(h.of('c', 'leave')).toEqual([]);
    for (const id of ['a', 'c', 'd', 'd']) h.hub.disconnect(id);
    expect(h.hub.stats()).toMatchObject({ connections: 0, players: 0, rooms: [] });
  });

  it('다른 사람에게 가는 정보에 회원 ID·세션·접속 주소·resume 값이 없다', () => {
    const h = makeHub();
    h.enter('a', 'plaza', h.member('user-secret-id', '가람', null, 'session-secret-hash'), { resume: 'secret-resume-value-0001' }, '203.0.113.9');
    h.enter('b', 'plaza', { kind: 'guest' }, { x: 4 });
    const text = JSON.stringify([...h.sent.values()]);
    for (const secret of ['user-secret-id', 'session-secret-hash', 'secret-resume-value-0001', '203.0.113.9']) expect(text).not.toContain(secret);
    expect(Object.keys(h.of('b', 'welcome')[0]!.players[0]!).sort()).toEqual(['avatar', 'handle', 'id', 'kind', 'm', 'name', 'x', 'yaw', 'z']);
  });

  it('연결 하나로 Room 을 옮긴다: 앞의 Room 에서는 나오고(남은 사람에게 퇴장 알림), 두 곳에 함께 있지 않는다', () => {
    const h = makeHub();
    h.enter('stay', 'plaza', { kind: 'guest' }, { x: 6 });
    h.enter('walker', 'plaza');
    h.enter('street-person', 'street:photo:20261120T12', { kind: 'guest' }, { x: 3, z: 8 });
    h.clear();

    // 광장 → 사진 거리: 요청을 받은 순간 광장에서 나온다 (서버가 권한을 확인하는 동안에도 두 곳에 있지 않는다)
    const req = h.hub.receive('walker', enterMsg(50, { kind: 'street', assignmentId: 'photo:20261120T12' }, { x: 0, z: 3, yaw: 0, resume: RESUME(77) }));
    expect(req).toEqual({ seq: 50, room: { kind: 'street', assignmentId: 'photo:20261120T12' } });
    expect(h.of('stay', 'leave')).toEqual([{ t: 'leave', id: 'walker' }]);
    expect(h.hub.count('plaza')).toBe(1);
    // 확인하는 동안의 이동은 조용히 버린다 (끊지 않는다)
    h.hub.receive('walker', move(1, 1));
    expect(h.closed.has('walker')).toBe(false);
    h.hub.enter('walker', 50, 'street:photo:20261120T12', streetSpace());
    expect(h.last('walker', 'welcome')).toMatchObject({ seq: 50, room: 'street:photo:20261120T12', players: [{ id: 'street-person' }] });
    expect(h.of('street-person', 'join')).toHaveLength(1);
    expect(h.of('stay', 'join')).toEqual([]);

    // 거리 → 전시관 → 거리 → 광장: 어디에도 같은 사람이 둘로 남지 않는다
    h.go('walker', 'gallery:g1');
    h.go('walker', 'street:photo:20261120T12');
    h.go('walker', 'plaza');
    expect(h.hub.stats()).toMatchObject({ connections: 3, players: 3 });
    expect(h.hub.count('plaza')).toBe(2);
    expect(h.hub.count('gallery:g1')).toBe(0);
    expect(h.hub.stats().rooms.map((r) => r.room).sort()).toEqual(['plaza', 'street:photo:20261120T12']);

    // 나가기(leave): 연결은 남고 Room 에서만 빠진다
    h.hub.receive('walker', JSON.stringify({ t: 'leave' }));
    expect(h.hub.stats()).toMatchObject({ connections: 3, players: 2 });
  });

  it('늦게 끝난 앞의 입장 확인은 버린다 (빠르게 장면을 옮길 때 엉뚱한 곳에 들어가지 않는다)', () => {
    const h = makeHub();
    h.hub.connect('a', { kind: 'guest' }, '10.0.0.1');
    h.hub.receive('a', enterMsg(1, PLAZA_ROOM));
    h.hub.receive('a', enterMsg(2, { kind: 'gallery', galleryId: 'g1' }));
    // 1번(광장)의 확인이 뒤늦게 끝났다 → 무시
    h.hub.enter('a', 1, 'plaza', plazaSpace());
    expect(h.hub.count('plaza')).toBe(0);
    expect(h.sent.get('a')).toBeUndefined();
    h.hub.deny('a', 1, 'gone');
    expect(h.sent.get('a')).toBeUndefined();
    h.hub.enter('a', 2, 'gallery:g1', gallerySpace());
    expect(h.last('a', 'welcome')).toMatchObject({ seq: 2, room: 'gallery:g1' });
    // 같은 번호로 두 번 들어갈 수 없다
    h.hub.enter('a', 2, 'gallery:g1', gallerySpace());
    expect(h.of('a', 'welcome')).toHaveLength(1);
    // 거절: 들어가지 못했다고 알리고 연결은 둔다
    h.hub.receive('a', enterMsg(3, { kind: 'gallery', galleryId: 'secret' }));
    h.hub.deny('a', 3, 'gone');
    expect(h.last('a', 'denied')).toEqual({ t: 'denied', seq: 3, reason: 'gone', room: 'gallery:secret' });
    expect(h.closed.has('a')).toBe(false);
    expect(h.hub.stats().players).toBe(0);
  });

  it('위치는 틱마다 바뀐 것만 묶어 보내고, 자기 위치는 돌려받지 않는다', () => {
    const h = makeHub();
    h.enter('a', 'plaza');
    h.enter('b', 'plaza', { kind: 'guest' }, { x: 5 });
    h.enter('c', 'plaza', { kind: 'guest' }, { x: -5 });
    h.clear();
    h.hub.tick();
    expect(h.sent.size).toBe(0);

    h.advance(100);
    h.hub.receive('a', move(0.4, 13, 1, 1.5));
    h.hub.receive('a', move(0.8, 13, 1, 1.5));
    // 틱 전에는 나가지 않는다 (받을 때마다 중계하지 않는다)
    expect(h.sent.size).toBe(0);
    h.hub.tick();
    expect(h.of('b', 'state')).toEqual([{ t: 'state', now: expect.any(Number), p: [['a', 0.8, 13, 1.5, 1]] }]);
    expect(h.of('c', 'state')).toHaveLength(1);
    expect(h.of('a', 'state')).toEqual([]);
    h.clear();
    // 같은 값을 다시 보내면 바뀐 것이 아니다
    h.advance(100);
    h.hub.receive('a', move(0.8, 13, 1, 1.5));
    h.hub.tick();
    expect(h.sent.size).toBe(0);
    // 혼자 있는 Room 은 보낼 사람이 없다
    h.enter('d', 'gallery:g9');
    h.clear();
    h.advance(100);
    h.hub.receive('d', move(1, 5));
    h.hub.tick();
    expect(h.sent.size).toBe(0);
  });

  it('서버가 장면마다 이동을 제한한다: 지나친 속도, 범위 밖, 분수·건물·벤치·가구 속', () => {
    const h = makeHub();
    const seen = (watcher: string) => {
      h.clear();
      h.hub.tick();
      return h.of(watcher, 'state')[0]?.p[0];
    };
    // 광장
    h.enter('a', 'plaza');
    h.enter('b', 'plaza', { kind: 'guest' }, { x: 8 });
    h.advance(100);
    h.hub.receive('a', move(6, 13));
    // 0.1초에 6m: 갈 수 있는 거리(9.5m/s × 0.1s + 0.6m)까지만
    expect(seen('b')![1]).toBeCloseTo(REALTIME_RULES.maxSpeed * 0.1 + REALTIME_RULES.speedSlack, 2);
    h.advance(60_000);
    h.hub.receive('a', move(0, 0.2));
    // 분수 한가운데로는 들어가지 못한다
    const atFountain = seen('b')!;
    expect(Math.hypot(atFountain[1], atFountain[2])).toBeGreaterThanOrEqual(PLAZA.fountainRadius);
    h.advance(60_000);
    h.hub.receive('a', move(999, -999));
    const edge = seen('b')!;
    expect(Math.hypot(edge[1], edge[2])).toBeLessThanOrEqual(PLAZA.radius);

    // 전시관: 벽 밖, 그리고 주인이 놓은 가구 속 (공간은 입장을 확인할 때 서버가 준다)
    const furnished = gallerySpace([{ id: 'f1', type: 'sofa', x: -3, z: 6, rotation: 0 }]);
    h.hub.connect('g1', { kind: 'guest' }, '10.1.1.1');
    h.go('g1', 'gallery:room', { x: 0, z: 5.2 }, furnished);
    h.hub.connect('g2', { kind: 'guest' }, '10.1.1.2');
    h.go('g2', 'gallery:room', { x: 3, z: 0 }, furnished);
    h.advance(60_000);
    h.hub.receive('g1', move(999, -999));
    const corner = seen('g2')!;
    expect(corner[1]).toBeLessThanOrEqual(ROOM_SIZE.halfW);
    expect(corner[2]).toBeGreaterThanOrEqual(-ROOM_SIZE.halfD);
    h.advance(60_000);
    h.hub.receive('g1', move(-3, 6));
    const bySofa = seen('g2')!;
    expect([bySofa[1], bySofa[2]]).not.toEqual([-3, 6]);
    // 가구가 치워지면(공간이 바뀌면) 그 자리에 설 수 있다
    h.hub.setSpace('gallery:room', gallerySpace());
    h.advance(60_000);
    h.hub.receive('g1', move(-3, 6));
    expect(seen('g2')).toEqual(['g1', -3, 6, 0, 1]);
  });

  it.each([
    ['JSON 이 아님', 'not json'],
    ['배열', '[1,2]'],
    ['모르는 종류', JSON.stringify({ t: 'chat', text: 'hi' })],
    ['숫자가 아닌 좌표', JSON.stringify({ t: 'move', x: '1', z: 0, yaw: 0, m: 1 })],
    ['NaN·무한대', '{"t":"move","x":1e999,"z":0,"yaw":0,"m":1}'],
    ['모르는 움직임', JSON.stringify({ t: 'move', x: 0, z: 0, yaw: 0, m: 7 })],
    ['팔레트 밖의 외형', JSON.stringify({ t: 'avatar', avatar: { ...DEFAULT_AVATAR, topColor: '#123456' } })],
    ['모양이 틀린 입장(없는 종류의 Room)', enterMsg(9, { kind: 'admin' } as unknown as RoomTarget)],
    ['배정 ID 가 아닌 거리', enterMsg(9, { kind: 'street', assignmentId: 'photo' })],
    ['너무 큰 메시지', JSON.stringify({ t: 'move', x: 0, z: 0, yaw: 0, m: 1, pad: 'x'.repeat(REALTIME_RULES.maxMessageBytes) })],
  ])('규칙에 맞지 않는 메시지(%s)를 보내면 연결을 끊는다', (_name, raw) => {
    const h = makeHub();
    h.enter('a', 'plaza');
    h.enter('b', 'plaza', { kind: 'guest' }, { x: 5 });
    expect(h.hub.receive('a', raw)).toBeNull();
    expect(h.closed.get('a')).toEqual({ code: CLOSE_CODES.invalid, reason: 'invalid' });
    expect(h.of('a', 'bye')).toEqual([{ t: 'bye', reason: 'invalid' }]);
    expect(h.of('b', 'leave')).toEqual([{ t: 'leave', id: 'a' }]);
    expect(h.hub.count('plaza')).toBe(1);
  });

  it('입장 메시지의 이름·ID·종류는 읽지 않는다 (사칭할 수 없다)', () => {
    const h = makeHub();
    h.enter('a', 'plaza');
    h.hub.connect('c', { kind: 'guest' }, '10.0.0.3');
    h.go('c', 'plaza', { x: 5, name: '운영팀', handle: 'admin', kind: 'member', id: 'a', userId: 'u1', sessionId: 's1' });
    expect(h.of('a', 'join')[0]!.player).toMatchObject({ id: 'c', kind: 'guest', handle: null, name: expect.stringMatching(/^손님 \d{4}$/) });
  });

  it('한 사람은 한 Room 에 캐릭터 하나: 다른 탭에서 같은 곳에 들어오면 앞의 탭이 물러난다 (연결은 남고, 다른 Room 은 따로)', () => {
    const h = makeHub();
    h.enter('watcher', 'plaza', { kind: 'guest' }, { x: 8 });
    const firstSeq = h.enter('tab1', 'plaza', h.member('u1', '가람'));
    h.enter('other-room', 'gallery:g1', h.member('u1', '가람'));
    h.clear();
    h.enter('tab2', 'plaza', h.member('u1', '가람'));
    // 앞의 탭: Room 에서 나왔다고 알리고(들어올 때의 번호), 연결은 끊지 않는다
    expect(h.of('tab1', 'denied')).toEqual([{ t: 'denied', seq: firstSeq, reason: 'replaced', room: 'plaza' }]);
    expect(h.closed.has('tab1')).toBe(false);
    expect(h.closed.has('other-room')).toBe(false);
    // 지켜보는 사람에게는 앞의 캐릭터가 나가고 새 캐릭터가 들어온다 — 둘이 함께 보이는 순간이 없다
    expect((h.sent.get('watcher') ?? []).map((m) => m.t)).toEqual(['leave', 'join']);
    expect(h.hub.count('plaza')).toBe(2);
    expect(h.hub.stats()).toMatchObject({ connections: 4, players: 3, members: 2, guests: 1 });
    // 밀려난 탭이 "여기서 다시 보기": 이번에는 다른 탭이 물러난다
    h.go('tab1', 'plaza');
    expect(h.last('tab2', 'denied').reason).toBe('replaced');
    expect(h.hub.count('plaza')).toBe(2);
    // 다른 회원은 밀어내지 않는다
    h.enter('u2', 'plaza', h.member('u2', '나래'), { x: -8 });
    expect(h.hub.count('plaza')).toBe(3);
  });

  it('손님: 탭마다 한 사람으로 세고, 같은 탭이 다시 이으면(resume) 이전 입장을 정리한다 — 회원을 밀어낼 수는 없다', () => {
    const h = makeHub();
    h.enter('g-a', 'plaza', { kind: 'guest' }, { resume: RESUME(1) });
    h.enter('g-b', 'plaza', { kind: 'guest' }, { resume: RESUME(2), x: 4 });
    expect(h.hub.count('plaza')).toBe(2);
    // 끊긴 줄 모르고 남아 있던 연결 위로 같은 탭이 다시 들어온다
    h.enter('g-a2', 'plaza', { kind: 'guest' }, { resume: RESUME(1) });
    expect(h.last('g-a', 'denied').reason).toBe('replaced');
    expect(h.hub.count('plaza')).toBe(2);
    h.enter('m', 'plaza', h.member('u1'), { resume: RESUME(9), x: -4 });
    h.enter('g-c', 'plaza', { kind: 'guest' }, { resume: RESUME(9), x: -8 });
    expect(h.of('m', 'denied')).toEqual([]);
    expect(h.hub.count('plaza')).toBe(4);
  });

  it('입장 자리: 서려던 자리에 누가 있으면 가까운 빈 자리로 옮겨 알려 준다 (30명이 한 문으로 들어와도 겹치지 않는다)', () => {
    const h = makeHub();
    for (let i = 0; i < 30; i++) h.enter(`p${i}`, 'gallery:g1', { kind: 'guest' }, { x: 0, z: 5.2, yaw: Math.PI }, `10.2.${i}.1`);
    const spots = Array.from({ length: 30 }, (_, i) => h.of(`p${i}`, 'welcome')[0]!.you);
    // 처음 사람은 서려던 자리 그대로
    expect([spots[0]!.x, spots[0]!.z]).toEqual([0, 5.2]);
    let nearest = Infinity;
    for (let i = 0; i < 30; i++) for (let j = i + 1; j < 30; j++) nearest = Math.min(nearest, Math.hypot(spots[i]!.x - spots[j]!.x, spots[i]!.z - spots[j]!.z));
    expect(nearest).toBeGreaterThanOrEqual(SPAWN_GAP - 0.01);
    // 다른 사람에게 알리는 자리도 옮긴 자리다
    expect(h.of('p0', 'join')[0]!.player).toMatchObject({ id: 'p1', x: spots[1]!.x, z: spots[1]!.z });
    // 문 앞 길목(문에서 1.7m)에는 세우지 않는다
    for (const s of spots.slice(1)) expect(Math.hypot(s.x, s.z - 8.4)).toBeGreaterThanOrEqual(1.7);
  });

  it('Room 이 차면 다음 인스턴스로 들어가고, 자리가 나면 앞 인스턴스부터 채운다. 인스턴스가 모두 차면 받지 않는다', () => {
    const h = makeHub();
    const cap = REALTIME_RULES.roomCapacity;
    for (let i = 0; i < cap; i++) h.enter(`p${i}`, 'plaza', { kind: 'guest' }, {}, `10.3.${i}.1`);
    expect(h.last('p0', 'welcome').instance).toBe(1);
    h.enter('over', 'plaza', { kind: 'guest' }, {}, '10.4.0.1');
    expect(h.last('over', 'welcome')).toMatchObject({ instance: 2, players: [] });
    expect(h.hub.count('plaza')).toBe(cap + 1);
    // 다른 인스턴스의 사람에게는 알리지 않는다
    expect(h.of('p0', 'join')).toHaveLength(cap - 1);
    // 1번에 자리가 나면 새로 오는 사람은 1번으로
    h.hub.disconnect('p3');
    h.enter('next', 'plaza', { kind: 'guest' }, {}, '10.4.0.2');
    expect(h.last('next', 'welcome').instance).toBe(1);
    // 2번이 비면 없어진다
    h.hub.disconnect('over');
    expect(h.hub.stats().rooms).toHaveLength(1);

    // 인스턴스 한도
    const full = makeHub();
    for (let i = 0; i < cap * REALTIME_RULES.maxInstances; i++) full.enter(`q${i}`, 'gallery:g1', { kind: 'guest' }, {}, `10.${5 + Math.floor(i / 200)}.${i % 200}.1`);
    expect(full.hub.stats().rooms).toHaveLength(REALTIME_RULES.maxInstances);
    full.hub.connect('late', { kind: 'guest' }, '10.9.9.9');
    const seq = full.go('late', 'gallery:g1');
    expect(full.last('late', 'denied')).toEqual({ t: 'denied', seq, reason: 'full', room: 'gallery:g1' });
    expect(full.closed.has('late')).toBe(false);

    // 한 접속 주소의 연결 수
    const busy = makeHub();
    for (let i = 0; i < REALTIME_RULES.connectionsPerAddress; i++) busy.hub.connect(`same${i}`, { kind: 'guest' }, '192.0.2.7');
    expect(busy.hub.admission('192.0.2.7')).toBe('busy');
    expect(busy.hub.admission('192.0.2.8')).toBeNull();
    busy.hub.disconnect('same0');
    expect(busy.hub.admission('192.0.2.7')).toBeNull();
  });

  it('메시지를 너무 많이 보내면 버리고, 계속하면 끊는다', () => {
    const h = makeHub();
    h.enter('a', 'plaza');
    h.enter('b', 'plaza', { kind: 'guest' }, { x: 5 });
    h.clear();
    for (let i = 0; i < 500; i++) h.hub.receive('a', move(i * 0.001, 13));
    expect(h.closed.get('a')).toEqual({ code: CLOSE_CODES.rate, reason: 'rate' });
    expect(h.of('b', 'leave')).toEqual([{ t: 'leave', id: 'a' }]);
    // 정상 속도(초당 10개)는 오래 보내도 끊기지 않는다
    for (let i = 0; i < 600; i++) {
      h.advance(100);
      h.hub.receive('b', move(5 + Math.sin(i / 10), 13));
    }
    expect(h.closed.has('b')).toBe(false);
  });

  it('세션이 끝나면 그 세션의 연결을 모두 끝내고, 다른 사람 화면에서 캐릭터가 사라진다', () => {
    const h = makeHub();
    h.enter('watcher', 'plaza', { kind: 'guest' }, { x: 8 });
    h.enter('tab-plaza', 'plaza', h.member('u1', '가람', null, 'session-A'));
    h.enter('tab-gallery', 'gallery:g1', h.member('u1', '가람', null, 'session-A'));
    h.enter('phone', 'gallery:g1', h.member('u1', '가람', null, 'session-B'), { x: 3, z: 0 });
    h.enter('other', 'plaza', h.member('u2', '나래', null, 'session-C'), { x: -8 });
    h.clear();
    // 로그아웃: 세션 A 의 연결만
    expect(h.hub.closeMembers((m) => m.sessionId === 'session-A')).toBe(2);
    for (const id of ['tab-plaza', 'tab-gallery']) {
      expect(h.closed.get(id)).toEqual({ code: CLOSE_CODES.session, reason: 'session' });
      expect(h.of(id, 'bye')).toEqual([{ t: 'bye', reason: 'session' }]);
    }
    expect(h.of('watcher', 'leave')).toEqual([{ t: 'leave', id: 'tab-plaza' }]);
    expect(h.closed.has('phone')).toBe(false);
    expect(h.closed.has('other')).toBe(false);
    expect(h.hub.memberSessions().sort()).toEqual(['session-B', 'session-C']);
    // 비밀번호 변경: 그 회원의 다른 세션들 (남겨 둔 세션 빼고)
    expect(h.hub.closeMembers((m) => m.userId === 'u1' && m.sessionId !== 'session-keep')).toBe(1);
    expect(h.closed.get('phone')?.reason).toBe('session');
    expect(h.hub.stats()).toMatchObject({ connections: 2, players: 2, members: 1, guests: 1 });
  });

  it('외형을 바꾸면 같은 Room 의 다른 사람에게만 알린다', () => {
    const h = makeHub();
    h.enter('a', 'plaza');
    h.enter('b', 'plaza', { kind: 'guest' }, { x: 5 });
    h.enter('c', 'gallery:g2');
    h.clear();
    const avatar = { ...DEFAULT_AVATAR, bodyType: 'female', hairStyle: 'long', topColor: '#e4572e' };
    h.hub.receive('a', JSON.stringify({ t: 'avatar', avatar }));
    expect(h.of('b', 'avatar')).toEqual([{ t: 'avatar', id: 'a', avatar }]);
    expect(h.sent.has('a')).toBe(false);
    expect(h.sent.has('c')).toBe(false);
    h.enter('d', 'plaza', { kind: 'guest' }, { x: -5 });
    expect(h.of('d', 'welcome')[0]!.players.find((p) => p.id === 'a')!.avatar).toEqual(avatar);
  });

  it('전시관을 더는 볼 수 없게 되면 그 Room 의 해당 사람만 내보낸다 (연결은 남는다)', async () => {
    const h = makeHub();
    h.enter('owner', 'gallery:g1', h.member('owner-id'));
    const guestSeq = h.enter('guest', 'gallery:g1', { kind: 'guest' }, { x: 3, z: 0 });
    h.enter('member', 'gallery:g1', h.member('other-id'), { x: -3, z: 0 });
    h.enter('elsewhere', 'gallery:g2');
    await h.hub.revalidate('gallery:g1', (userId) => userId === 'owner-id');
    expect(h.last('guest', 'denied')).toEqual({ t: 'denied', seq: guestSeq, reason: 'gone', room: 'gallery:g1' });
    expect(h.last('member', 'denied').reason).toBe('gone');
    expect(h.of('owner', 'denied')).toEqual([]);
    expect(h.of('elsewhere', 'denied')).toEqual([]);
    expect(h.closed.size).toBe(0);
    expect(h.hub.count('gallery:g1')).toBe(1);
    // 내보내진 사람은 광장으로 갈 수 있다
    h.go('guest', 'plaza');
    expect(h.last('guest', 'welcome').room).toBe('plaza');
  });

  it('권한 취소는 그 Room 에 아직 있는 사람에게만 간다: 이미 다른 곳으로 가겠다고 한 사람·다른 Room 의 사람에게는 가지 않는다 (D-144)', async () => {
    const h = makeHub();
    h.enter('stay', 'gallery:g1', { kind: 'guest' }, { x: 2, z: 0 });
    h.enter('leaving', 'gallery:g1', { kind: 'guest' }, { x: -2, z: 0 });
    h.enter('plaza-person', 'plaza');
    // leaving 은 거리로 가겠다고 했다 (서버가 권한을 확인하는 중 — 아직 답하지 않았다)
    const request = h.hub.receive('leaving', enterMsg(77, { kind: 'street', assignmentId: 'photo:20261120T12' }, { resume: RESUME(77) }))!;
    h.clear();
    await h.hub.revalidate('gallery:g1', () => false);
    expect(h.of('stay', 'denied')).toEqual([{ t: 'denied', seq: expect.any(Number), reason: 'gone', room: 'gallery:g1' }]);
    expect(h.of('leaving', 'denied')).toEqual([]);
    expect(h.of('plaza-person', 'denied')).toEqual([]);
    // 가려던 곳에는 그대로 들어간다
    h.hub.enter('leaving', request.seq, 'street:photo:20261120T12', streetSpace());
    expect(h.last('leaving', 'welcome')).toMatchObject({ seq: 77, room: 'street:photo:20261120T12' });
    // 거절의 답에도 Room 이름이 붙는다 — 브라우저는 번호와 이름이 모두 맞을 때만 따른다
    h.hub.receive('stay', enterMsg(78, { kind: 'gallery', galleryId: 'g1' }, { resume: RESUME(78) }));
    h.hub.deny('stay', 78, 'gone');
    expect(h.last('stay', 'denied')).toEqual({ t: 'denied', seq: 78, reason: 'gone', room: 'gallery:g1' });
    // 이미 나간 사람을 다시 확인해도 아무것도 보내지 않는다
    h.clear();
    await h.hub.revalidate('gallery:g1', () => false);
    expect(h.sent.size).toBe(0);
    expect(h.hub.count('gallery:g1')).toBe(0);
  });

  it('브라우저의 물음(ping)에 답한다 — Room 에 들어가기 전에도, 다른 사람에게는 가지 않는다 (D-145)', () => {
    const h = makeHub();
    h.hub.connect('a', { kind: 'guest' }, '10.0.0.1');
    h.enter('b', 'plaza');
    h.clear();
    h.advance(1234);
    expect(h.hub.receive('a', JSON.stringify({ t: 'ping' }))).toBeNull();
    expect(h.of('a', 'pong')).toEqual([{ t: 'pong', now: 1_001_234 }]);
    expect(h.sent.has('b')).toBe(false);
    expect(h.closed.size).toBe(0);
    // 물음도 메시지 한도에 든다 (물음으로 서버를 괴롭힐 수 없다)
    for (let i = 0; i < REALTIME_RULES.messageBurst + 5; i++) h.hub.receive('a', JSON.stringify({ t: 'ping' }));
    expect(h.of('a', 'pong').length).toBeLessThanOrEqual(REALTIME_RULES.messageBurst);
  });

  it('전시관의 내용이 바뀌면 그 전시관에 있는 사람에게만 다시 받으라고 알린다 (D-144)', () => {
    const h = makeHub();
    h.enter('owner', 'gallery:g1', h.member('owner-id'));
    h.enter('visitor', 'gallery:g1', { kind: 'guest' }, { x: 3, z: 0 });
    h.enter('other', 'gallery:g2');
    h.enter('plaza-person', 'plaza');
    h.clear();
    expect(h.hub.notifyChanged('gallery:g1')).toBe(2);
    expect(h.of('visitor', 'refresh')).toEqual([{ t: 'refresh', room: 'gallery:g1' }]);
    expect(h.of('owner', 'refresh')).toHaveLength(1);
    expect(h.sent.has('other')).toBe(false);
    expect(h.sent.has('plaza-person')).toBe(false);
    expect(h.hub.notifyChanged('gallery:nobody')).toBe(0);
  });

  it('오래된 거리 Room 은 사람이 있는 동안만 남고, 마지막 사람이 나가면(끊기면) 바로 없어진다 (D-146)', () => {
    const h = makeHub();
    const old = 'street:photo:20261120T00';
    h.enter('long1', old);
    h.enter('long2', old, { kind: 'guest' }, { x: 2, z: 30 });
    // 기간이 세 번 바뀔 만큼 시간이 흘러도 허브는 Room 을 스스로 없애지 않는다 — 있던 사람은 계속 서로를 본다
    h.advance(19 * 3600_000);
    h.clear();
    h.hub.receive('long1', move(0.3, 13.2));
    h.hub.tick();
    expect(h.last('long2', 'state').p).toHaveLength(1);
    expect(h.hub.stats().rooms.map((r) => r.room)).toEqual([old]);
    // 한 사람은 다른 곳으로, 한 사람은 연결이 끊겼다
    h.go('long1', 'plaza');
    expect(h.hub.count(old)).toBe(1);
    h.hub.dropIdle('long2');
    expect(h.closed.get('long2')).toEqual({ code: CLOSE_CODES.idle, reason: 'idle' });
    expect(h.hub.stats().rooms.map((r) => r.room)).toEqual(['plaza']);
    expect(h.hub.stats().connections).toBe(1);
  });
});

// ── WebSocket: 실제 연결 ─────────────────────────────────
describe('WebSocket 연결', () => {
  let server: Server;
  let rt: Realtime;
  let base: string;
  let clockSkewMs = 0;
  const open: WebSocket[] = [];

  beforeAll(async () => {
    server = createServer(getRequestListener(app.fetch));
    // 시계를 밀 수 있게 한다 (거리 배정의 6시간 경계를 기다리지 않고 넘긴다, D-146)
    rt = attachRealtime(server, { now: () => new Date(Date.now() + clockSkewMs) });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    base = `ws://127.0.0.1:${(server.address() as AddressInfo).port}${REALTIME_PATH}`;
  });
  afterEach(async () => {
    clockSkewMs = 0;
    for (const ws of open.splice(0)) ws.terminate();
    for (let i = 0; i < 50 && rt.hub.stats().connections > 0; i++) await new Promise((r) => setTimeout(r, 10));
  });
  afterAll(async () => {
    await rt.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  /** 연결을 시도한다. 열리면 메시지를 모으는 소켓을, 거절되면 HTTP 상태를 돌려준다 */
  function connect(opts: { client?: Client; origin?: string | null; cookie?: string; query?: string; autoPong?: boolean } = {}) {
    const headers: Record<string, string> = {};
    if (opts.origin !== null) headers.origin = opts.origin ?? WEB_ORIGIN;
    const cookie = opts.cookie ?? (opts.client ? [...opts.client.cookies].map(([k, v]) => `${k}=${v}`).join('; ') : '');
    if (cookie) headers.cookie = cookie;
    const ws = new WebSocket(`${base}${opts.query ?? ''}`, { headers, autoPong: opts.autoPong ?? true });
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
    const next = async <T extends ServerMessage['t']>(t: T, timeoutMs = 2000): Promise<Of<T>> => {
      const until = Date.now() + timeoutMs;
      for (;;) {
        const found = messages.find((m): m is Of<T> => m.t === t);
        if (found) {
          messages.splice(messages.indexOf(found), 1);
          return found;
        }
        if (Date.now() > until) throw new Error(`${t} 메시지가 오지 않았습니다 (받은 것: ${messages.map((m) => m.t).join(', ') || '없음'})`);
        await Promise.race([new Promise<void>((r) => waiters.push(r)), new Promise((r) => setTimeout(r, 50))]);
      }
    };
    let seq = 0;
    /** Room 에 들어가겠다고 한다. 답(welcome 또는 denied)을 돌려준다 */
    const enter = async (room: RoomTarget, over: Record<string, unknown> = {}) => {
      const s = ++seq;
      ws.send(enterMsg(s, room, { resume: RESUME(open.indexOf(ws) + 1), ...over }));
      const until = Date.now() + 2000;
      for (;;) {
        const found = messages.find((m): m is Of<'welcome'> | Of<'denied'> => (m.t === 'welcome' || m.t === 'denied') && m.seq === s);
        if (found) {
          messages.splice(messages.indexOf(found), 1);
          return found;
        }
        if (Date.now() > until) throw new Error(`입장의 답이 오지 않았습니다 (받은 것: ${messages.map((m) => m.t).join(', ') || '없음'})`);
        await Promise.race([new Promise<void>((r) => waiters.push(r)), new Promise((r) => setTimeout(r, 50))]);
      }
    };
    const welcome = async (room: RoomTarget, over: Record<string, unknown> = {}) => {
      const answer = await enter(room, over);
      if (answer.t !== 'welcome') throw new Error(`들어가지 못했습니다: ${answer.reason}`);
      return answer;
    };
    return { ws, result, closed, next, enter, welcome, messages };
  }
  async function opened(opts: Parameters<typeof connect>[0] = {}) {
    const c = connect(opts);
    expect(await c.result).toEqual({ status: 'open' });
    return c;
  }
  const status = async (opts: Parameters<typeof connect>[0] = {}) => (await connect(opts).result).status;
  const settle = async () => {
    for (let i = 0; i < 50 && rt.hub.stats().connections > 0; i++) await new Promise((r) => setTimeout(r, 10));
  };
  const street = async (client: Client, category = 'photo') => (await (await client.get(`/api/streets/${category}`)).json()) as StreetAssignmentDto;

  it('광장에서 회원과 손님이 만난다: 서로 보이고, 양쪽 이동과 멈춤이 전해지고, 방문 통계는 생기지 않는다', async () => {
    const visitor = await signUp(app, { nickname: '가람' });
    await db.update(users).set({ handle: 'garam' }).where(eq(users.id, visitor.user.id));

    const a = await opened({ client: visitor.client });
    const wa = await a.welcome(PLAZA_ROOM, { x: -2, z: 14 });
    expect(wa).toMatchObject({ room: 'plaza', instance: 1, you: { kind: 'member', name: '가람', handle: 'garam', x: -2, z: 14 }, players: [] });

    const b = await opened();
    const wb = await b.welcome(PLAZA_ROOM, { x: 3, z: 14 });
    expect(wb.you).toMatchObject({ kind: 'guest', handle: null });
    expect(wb.players).toEqual([{ ...wa.you }]);
    expect((await a.next('join')).player).toEqual(wb.you);

    a.ws.send(move(-1.6, 14, 1, 1.57));
    expect((await b.next('state')).p).toEqual([[wa.you.id, -1.6, 14, 1.57, 1]]);
    b.ws.send(move(3.3, 14.2, 2, -3));
    expect((await a.next('state')).p).toEqual([[wb.you.id, 3.3, 14.2, -3, 2]]);
    a.ws.send(move(-1.6, 14, 0, 1.57));
    expect((await b.next('state')).p[0]![4]).toBe(0);

    // 회원의 내부 ID·이메일은 어디에도 없다
    const wire = JSON.stringify([wb, wa]);
    expect(wire).not.toContain(visitor.user.id);
    expect(wire).not.toContain(visitor.email);
    // 광장에 있는 것은 방문 통계가 아니다 (전시관 방문은 POST /api/events 가 센다)
    expect(await db.$count(analyticsEvents)).toBe(0);
    expect(realtime.count('plaza')).toBe(2);

    b.ws.close();
    expect(await a.next('leave')).toEqual({ t: 'leave', id: wb.you.id });
    a.ws.close();
    await a.closed;
    await settle();
    expect(rt.hub.stats()).toMatchObject({ connections: 0, players: 0, rooms: [] });
  });

  it('광장 → 사진 거리 → 전시관 → 사진 거리 → 광장: 연결 하나로 옮겨 다니며 같은 곳에 있는 사람과만 만난다', async () => {
    const owner = await signUp(app, { nickname: '주인' });
    const gallery = await createGallery(owner.client, { category: 'photo' });
    await owner.client.upload(gallery.id, await (await import('./helpers')).makeImage('png'));
    const photo = await street(owner.client, 'photo');
    const travel = await street(owner.client, 'travel');
    expect(photo.id).toBe(streetAssignmentId('photo', discoveryPeriod(new Date()).key));

    const a = await opened();
    const b = await opened();
    const lone = await opened();
    await a.welcome(PLAZA_ROOM, { x: -3, z: 14 });
    const b1 = await b.welcome(PLAZA_ROOM, { x: 3, z: 14 });
    await lone.welcome({ kind: 'street', assignmentId: travel.id }, { x: 0, z: 3, yaw: 0 });
    await a.next('join');

    // B 가 사진 거리로: 광장의 A 에게 퇴장 알림
    const b2 = await b.welcome({ kind: 'street', assignmentId: photo.id }, { x: 0, z: 3, yaw: 0 });
    expect(b2).toMatchObject({ room: `street:${photo.id}`, players: [] });
    expect(await a.next('leave')).toEqual({ t: 'leave', id: b1.you.id });
    // A 가 같은 거리(같은 배정)로 따라간다 → 만난다. 다른 주제의 거리에 있는 사람과는 만나지 않는다
    const a2 = await a.welcome({ kind: 'street', assignmentId: photo.id }, { x: 0, z: 3, yaw: 0 });
    expect(a2.players.map((p) => p.id)).toEqual([b2.you.id]);
    expect((await b.next('join')).player.id).toBe(a2.you.id);
    // 같은 자리로 들어왔지만 겹쳐 서지 않는다
    expect(Math.hypot(a2.you.x - b2.you.x, a2.you.z - b2.you.z)).toBeGreaterThanOrEqual(SPAWN_GAP - 0.01);
    expect(lone.messages.filter((m) => m.t === 'join')).toEqual([]);

    // 같은 전시관으로: 다시 만난다
    const b3 = await b.welcome({ kind: 'gallery', galleryId: gallery.id }, { x: 0, z: 5.2 });
    const a3 = await a.welcome({ kind: 'gallery', galleryId: gallery.id }, { x: 0, z: 5.2 });
    expect(a3).toMatchObject({ room: `gallery:${gallery.id}`, players: [{ id: b3.you.id }] });
    // 거리를 거쳐 광장으로 돌아온다
    await a.welcome({ kind: 'street', assignmentId: photo.id }, { x: 0, z: 3, yaw: 0 });
    await b.welcome({ kind: 'street', assignmentId: photo.id }, { x: 0, z: 3, yaw: 0 });
    await a.welcome(PLAZA_ROOM);
    const back = await b.welcome(PLAZA_ROOM);
    expect(back.players).toHaveLength(1);
    // 연결은 그대로 셋, 사람도 셋 (어디에도 둘로 남지 않았다). 지나온 Room 은 비어 없어졌다
    expect(rt.hub.stats()).toMatchObject({ connections: 3, players: 3 });
    expect(rt.hub.stats().rooms.map((r) => [r.room, r.players]).sort()).toEqual([
      ['plaza', 2],
      [`street:${travel.id}`, 1],
    ]);
    // 장면을 옮겨 다닌 것만으로는 전시관 방문이 세어지지 않는다
    expect(await db.$count(analyticsEvents, eq(analyticsEvents.type, 'gallery_enter'))).toBe(0);
  });

  it('거리 Room 은 서버가 저장한 배정으로만 만들고, 기간이 바뀌어도 보던 배정에는 다시 들어갈 수 있다', async () => {
    const guest = new Client(app);
    const now = new Date();
    const current = await street(guest, 'photo');
    const c = await opened();
    expect((await c.enter({ kind: 'street', assignmentId: current.id })).t).toBe('welcome');

    // 저장되지 않은 배정(다른 주제의 지금 기간 — 아직 아무도 받지 않음), 없는 주제, 먼 과거·미래의 기간
    const key = discoveryPeriod(now).key;
    for (const id of [streetAssignmentId('pets', key), `nosuch:${key}`, 'photo:20200101T00', 'photo:20991231T18']) {
      expect(await c.enter({ kind: 'street', assignmentId: id }), id).toMatchObject({ t: 'denied', reason: 'gone' });
    }
    // 거절돼도 연결은 그대로다
    expect(c.ws.readyState).toBe(WebSocket.OPEN);
    expect(rt.hub.stats().rooms).toEqual([]);

    // 바로 전 기간의 배정: 그때 거리에 있던 사람이 받은 것(저장되어 있음)이면 들어갈 수 있다 — 구경 중인 건물이 바뀌지 않는다
    const prev = previousPeriod(now);
    const previousId = streetAssignmentId('photo', prev.key);
    expect(await c.enter({ kind: 'street', assignmentId: previousId })).toMatchObject({ t: 'denied', reason: 'gone' });
    await db.insert(streetAssignments).values({ id: previousId, category: 'photo', periodStart: prev.start, periodEnd: prev.end, plan: { lots: [], reserve: [] } });
    const old = await opened();
    expect(await old.enter({ kind: 'street', assignmentId: previousId })).toMatchObject({ t: 'welcome', room: `street:${previousId}` });
    // 새로 들어오는 사람은 지금 배정의 Room 으로 — 두 배정의 사람은 서로 다른 Room 에 있다
    const fresh = await opened();
    expect(await fresh.welcome({ kind: 'street', assignmentId: current.id })).toMatchObject({ room: `street:${current.id}`, players: [] });
    expect(rt.hub.stats().rooms.map((r) => r.room).sort()).toEqual([`street:${current.id}`, `street:${previousId}`].sort());
    // 그보다 오래된 배정은 저장되어 있어도 Room 을 만들 수 없다
    const older = previousPeriod(prev.start);
    const olderId = streetAssignmentId('photo', older.key);
    await db.insert(streetAssignments).values({ id: olderId, category: 'photo', periodStart: older.start, periodEnd: older.end, plan: { lots: [], reserve: [] } });
    expect(await c.enter({ kind: 'street', assignmentId: olderId })).toMatchObject({ t: 'denied', reason: 'gone' });
    // 떠나면 빈 Room 은 없어진다
    old.ws.close();
    fresh.ws.close();
    c.ws.close();
    await settle();
    expect(rt.hub.stats().rooms).toEqual([]);
  });

  it('출처(Origin)가 허용 목록에 없거나 없으면 연결을 받지 않는다', async () => {
    const owner = await signUp(app);
    expect(await status({ origin: 'https://evil.example' })).toBe(403);
    expect(await status({ origin: null })).toBe(403);
    // 쿠키가 있어도 다른 출처면 받지 않는다 (다른 사이트의 페이지가 방문자의 세션으로 연결하지 못한다)
    expect(await status({ client: owner.client, origin: 'http://localhost:9999' })).toBe(403);
    expect(await status()).toBe('open');
  });

  it('비공개 전시관은 주인만, 링크 공개는 주소를 아는 사람. Room 을 바꿀 때마다 다시 확인하고 쿼리·메시지의 신원은 읽지 않는다', async () => {
    const owner = await signUp(app, { nickname: '주인' });
    const hidden = await createGallery(owner.client, { visibility: 'private' });
    const other = await signUp(app);
    const target: RoomTarget = { kind: 'gallery', galleryId: hidden.id };

    const guest = await opened();
    // 광장에는 들어갈 수 있지만 비공개 전시관으로는 옮겨 갈 수 없다
    await guest.welcome(PLAZA_ROOM);
    expect(await guest.enter(target)).toMatchObject({ t: 'denied', reason: 'gone' });
    expect(guest.ws.readyState).toBe(WebSocket.OPEN);
    // 없는 전시관도 같은 답
    expect(await guest.enter({ kind: 'gallery', galleryId: 'g_missing' })).toMatchObject({ t: 'denied', reason: 'gone' });
    const member = await opened({ client: other.client });
    expect(await member.enter(target)).toMatchObject({ t: 'denied', reason: 'gone' });
    // 가짜 쿠키는 손님이고, 쿼리·메시지에 사용자·권한을 넣어도 읽지 않는다
    const forged = await opened({ cookie: 'gt_session=not-a-real-token', query: `?userId=${owner.user.id}&role=admin&owner=1` });
    expect(await forged.enter(target, { userId: owner.user.id, kind: 'member', name: '주인' })).toMatchObject({ t: 'denied', reason: 'gone' });
    expect((await forged.welcome(PLAZA_ROOM, { userId: owner.user.id, kind: 'member', name: '주인', x: 5 })).you).toMatchObject({ kind: 'guest', handle: null });

    const mine = await opened({ client: owner.client });
    expect(await mine.enter(target)).toMatchObject({ t: 'welcome', you: { kind: 'member', name: '주인' } });
    expect(rt.hub.count(`gallery:${hidden.id}`)).toBe(1);

    // 링크 공개: 거리·탐색에는 없지만 주소를 알면 들어올 수 있다 (HTTP API 와 같은 정책)
    await owner.client.patch(`/api/galleries/${hidden.id}`, { visibility: 'unlisted' });
    const inside = await guest.welcome(target);
    expect(inside.players).toHaveLength(1);
    await mine.next('join');
    // 다시 비공개로: 들어와 있던 다른 사람이 나가진다 (연결은 남고 광장으로는 갈 수 있다)
    await owner.client.patch(`/api/galleries/${hidden.id}`, { visibility: 'private' });
    expect(await guest.next('denied')).toMatchObject({ reason: 'gone', seq: inside.seq });
    expect(await mine.next('leave')).toEqual({ t: 'leave', id: inside.you.id });
    expect((await guest.enter(PLAZA_ROOM)).t).toBe('welcome');
    // 전시관을 지우면 주인도 나가진다
    await owner.client.delete(`/api/galleries/${hidden.id}`);
    expect(await mine.next('denied')).toMatchObject({ reason: 'gone' });
    expect(mine.ws.readyState).toBe(WebSocket.OPEN);
  });

  it('로그아웃하면 서버가 그 세션의 연결을 끝내고, 다른 사람 화면에서 캐릭터가 사라진다', async () => {
    const member = await signUp(app, { nickname: '가람' });
    const watcher = await opened();
    await watcher.welcome(PLAZA_ROOM, { x: 8 });
    // 같은 브라우저(같은 세션)의 탭 둘: 광장과 전시관
    const owner = await signUp(app);
    const gallery = await createGallery(owner.client);
    const tab1 = await opened({ client: member.client });
    const w1 = await tab1.welcome(PLAZA_ROOM);
    const tab2 = await opened({ client: member.client });
    await tab2.welcome({ kind: 'gallery', galleryId: gallery.id });
    await watcher.next('join');
    // 다른 기기(다른 세션)의 같은 회원
    const phone = new Client(app);
    expect((await phone.post('/api/auth/login', { email: member.email, password: PASSWORD })).status).toBe(200);
    const tab3 = await opened({ client: phone });
    await tab3.welcome({ kind: 'street', assignmentId: (await street(phone)).id });

    const cookieBefore = [...member.client.cookies].map(([k, v]) => `${k}=${v}`).join('; ');
    expect((await member.client.post('/api/auth/logout')).status).toBe(204);
    // 브라우저가 스스로 닫지 않아도 서버가 끝낸다
    expect(await tab1.closed).toEqual({ code: CLOSE_CODES.session, reason: 'session' });
    expect(await tab2.closed).toEqual({ code: CLOSE_CODES.session, reason: 'session' });
    expect(tab1.messages.some((m) => m.t === 'bye' && m.reason === 'session')).toBe(true);
    expect(await watcher.next('leave')).toEqual({ t: 'leave', id: w1.you.id });
    // 다른 기기의 세션은 그대로
    expect(tab3.ws.readyState).toBe(WebSocket.OPEN);
    // 로그아웃한 쿠키로 다시 이으면 손님이다 (끝난 세션으로는 회원이 될 수 없다)
    const again = await opened({ cookie: cookieBefore });
    expect((await again.welcome(PLAZA_ROOM)).you).toMatchObject({ kind: 'guest', handle: null });

    // 비밀번호를 바꾸면 다른 기기의 세션이 끝난다 (바꾼 기기는 남는다)
    const laptop = new Client(app);
    await laptop.post('/api/auth/login', { email: member.email, password: PASSWORD });
    const keep = await opened({ client: laptop });
    await keep.welcome(PLAZA_ROOM, { x: -8 });
    expect((await laptop.post('/api/me/password', { currentPassword: PASSWORD, newPassword: 'a-brand-new-password-1' })).status).toBe(204);
    expect(await tab3.closed).toEqual({ code: CLOSE_CODES.session, reason: 'session' });
    expect(keep.ws.readyState).toBe(WebSocket.OPEN);
  });

  it('만료되거나 DB 에서 지워진 세션: 주기적인 확인과 Room 을 옮기는 순간에 연결을 끝낸다', async () => {
    const m1 = await signUp(app, { nickname: '만료' });
    const m2 = await signUp(app, { nickname: '삭제' });
    const m3 = await signUp(app, { nickname: '정상' });
    const a = await opened({ client: m1.client });
    const b = await opened({ client: m2.client });
    const c = await opened({ client: m3.client });
    const wa = await a.welcome(PLAZA_ROOM, { x: -6 });
    await b.welcome(PLAZA_ROOM, { x: 0 });
    await c.welcome(PLAZA_ROOM, { x: 6 });

    // ① 만료: 서버가 1분마다 하는 확인을 직접 부른다
    await db.update(sessions).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(sessions.userId, m1.user.id));
    await rt.revalidate();
    expect(await a.closed).toEqual({ code: CLOSE_CODES.session, reason: 'session' });
    expect((await c.next('leave')).id).toBe(wa.you.id);
    expect(b.ws.readyState).toBe(WebSocket.OPEN);
    expect(c.ws.readyState).toBe(WebSocket.OPEN);

    // ② 지워진 세션(관리 도구가 지움 — 알림 없이): 다음 확인 전이라도 Room 을 옮기려는 순간 끊는다
    await db.delete(sessions).where(eq(sessions.userId, m2.user.id));
    b.ws.send(enterMsg(99, { kind: 'street', assignmentId: (await street(m3.client)).id }));
    expect(await b.closed).toEqual({ code: CLOSE_CODES.session, reason: 'session' });
    // 정상 세션은 옮겨 갈 수 있다
    expect((await c.enter({ kind: 'street', assignmentId: (await street(m3.client)).id })).t).toBe('welcome');
    expect(rt.hub.stats()).toMatchObject({ connections: 1, players: 1, members: 1 });
  });

  it('같은 회원이 다른 탭에서 같은 곳에 들어오면 앞의 탭이 물러나고(연결은 유지), 지켜보는 사람에게는 한 명으로 남는다', async () => {
    const member = await signUp(app, { nickname: '가람' });
    const watcher = await opened();
    await watcher.welcome(PLAZA_ROOM, { x: 8 });
    const first = await opened({ client: member.client });
    const w1 = await first.welcome(PLAZA_ROOM);
    await watcher.next('join');
    const second = await opened({ client: member.client });
    const w2 = await second.welcome(PLAZA_ROOM);
    expect(await first.next('denied')).toEqual({ t: 'denied', seq: w1.seq, reason: 'replaced', room: 'plaza' });
    expect(first.ws.readyState).toBe(WebSocket.OPEN);
    expect(await watcher.next('leave')).toEqual({ t: 'leave', id: w1.you.id });
    expect((await watcher.next('join')).player.id).toBe(w2.you.id);
    expect(realtime.count('plaza')).toBe(2);
    expect(w2.players.map((p) => p.kind)).toEqual(['guest']);
    // 밀려난 탭이 다른 곳(전시 거리)으로 가는 것은 된다
    expect((await first.enter({ kind: 'street', assignmentId: (await street(member.client)).id })).t).toBe('welcome');
  });

  it('주인이 가구를 놓으면 서버의 이동 검증에도 반영된다 (가구를 뚫고 지나간 것으로 보이지 않는다)', async () => {
    const owner = await signUp(app);
    const gallery = await createGallery(owner.client);
    const target: RoomTarget = { kind: 'gallery', galleryId: gallery.id };
    const walker = await opened();
    const w = await walker.welcome(target, { x: -3, z: 3.5 });
    const watcher = await opened({ client: owner.client });
    await watcher.welcome(target, { x: 3, z: 0 });
    // 걸어갈 시간을 둔다 (바로 2.5m 를 옮기면 속도 제한에 걸린다)
    const walk = () => new Promise((r) => setTimeout(r, 350));
    // 가구가 없을 때: 그 자리에 설 수 있다
    await walk();
    walker.ws.send(move(-3, 6));
    expect((await watcher.next('state')).p).toEqual([[w.you.id, -3, 6, 0, 1]]);
    await walk();
    walker.ws.send(move(-3, 3.5));
    await watcher.next('state');
    // 주인이 그 자리에 소파를 놓는다
    const saved = await owner.client.put(`/api/galleries/${gallery.id}/layout`, { furniture: [{ id: 'f_sofa1', type: 'sofa', x: -3, z: 6, rotation: 0 }] });
    expect(saved.status).toBe(200);
    await walk();
    walker.ws.send(move(-3, 6));
    const pushed = (await watcher.next('state')).p[0]!;
    expect([pushed[1], pushed[2]]).not.toEqual([-3, 6]);
    // 새로 들어오는 사람의 입장 자리도 가구 밖이다
    const late = await opened();
    const spot = (await late.welcome(target, { x: -3, z: 6 })).you;
    expect([spot.x, spot.z]).not.toEqual([-3, 6]);
  });

  it('규칙에 맞지 않는 메시지와 이진 데이터는 연결을 끊고, 관리자만 접속 현황을 본다', async () => {
    const bad = await opened();
    await bad.welcome(PLAZA_ROOM);
    bad.ws.send('{"t":"move","x":"NaN"}');
    expect(await bad.closed).toEqual({ code: CLOSE_CODES.invalid, reason: 'invalid' });
    const binary = await opened();
    binary.ws.send(Buffer.from([1, 2, 3]));
    expect((await binary.closed).code).toBe(CLOSE_CODES.invalid);
    const big = await opened();
    big.ws.send('x'.repeat(REALTIME_RULES.maxMessageBytes + 100));
    // 너무 큰 프레임은 ws 가 1009 로 닫는다
    expect((await big.closed).code).toBe(1009);
    // 0.14.0 의 주소(`?gallery=`)와 입장 메시지(hello)는 받지 않는다
    const old = await opened({ query: '?gallery=g_x' });
    old.ws.send(JSON.stringify({ t: 'hello', avatar: DEFAULT_AVATAR, x: 0, z: 0, yaw: 0, resume: RESUME(1) }));
    expect((await old.closed).code).toBe(CLOSE_CODES.invalid);

    const guest = await opened();
    await guest.welcome(PLAZA_ROOM);
    const admin = await signUp(app, { nickname: '관리자' });
    expect((await admin.client.get('/api/admin/realtime')).status).toBe(403);
    expect((await new Client(app).get('/api/admin/realtime')).status).toBe(401);
    await db.update(users).set({ role: 'admin' }).where(eq(users.id, admin.user.id));
    const stats = (await (await admin.client.get('/api/admin/realtime')).json()) as { enabled: boolean; players: number; rooms: unknown[]; memory: { rssMB: number } };
    expect(stats).toMatchObject({ enabled: true, players: 1, guests: 1, rooms: [{ room: 'plaza', instance: 1, kind: 'plaza', players: 1, members: 0, guests: 1 }] });
    expect(stats.memory.rssMB).toBeGreaterThan(0);
  });

  // ── 0.15.1: 권한 취소, 내용 변경 알림, 응답 없는 연결, 거리 배정 경계 ──
  const quiet = (ms = 150) => new Promise((r) => setTimeout(r, ms));

  it('주인이 전시관을 비공개로 바꾸면: 방문자는 Room 이름이 붙은 취소 알림을 받고, 전시관·이미지·작품 API 와 Room 재입장이 모두 막힌다 (D-144)', async () => {
    const owner = await signUp(app, { nickname: '주인' });
    const visitor = await signUp(app, { nickname: '방문자' });
    const gallery = await createGallery(owner.client);
    const artwork = (await (await owner.client.upload(gallery.id, await makeImage())).json()) as ArtworkDto;
    const target: RoomTarget = { kind: 'gallery', galleryId: gallery.id };
    const roomName = `gallery:${gallery.id}`;
    const anonymous = new Client(app);
    /** 방문자가 다시 받아 보려 할 만한 것들 */
    const probes = async (client: Client) => ({
      gallery: (await client.get(`/api/galleries/${gallery.id}`)).status,
      image: (await client.get(artwork.imageUrl)).status,
      social: (await client.get(`/api/artworks/${artwork.id}/social`)).status,
      comments: (await client.get(`/api/artworks/${artwork.id}/comments`)).status,
      guestbook: (await client.get(`/api/galleries/${gallery.id}/guestbook`)).status,
      related: (await client.get(`/api/galleries/${gallery.id}/related`)).status,
      event: (await client.post('/api/events', { type: 'gallery_enter', galleryId: gallery.id }, { headers: { origin: WEB_ORIGIN } })).status,
    });
    const allOk = { gallery: 200, image: 200, social: 200, comments: 200, guestbook: 200, related: 200, event: 200 };
    const allGone = { gallery: 404, image: 404, social: 404, comments: 404, guestbook: 404, related: 404, event: 404 };
    expect(await probes(visitor.client)).toEqual(allOk);

    const mine = await opened({ client: owner.client });
    const member = await opened({ client: visitor.client });
    const guest = await opened();
    const passerby = await opened();
    await mine.welcome(target, { x: 0, z: 0 });
    const wm = await member.welcome(target, { x: 3, z: 0 });
    const wg = await guest.welcome(target, { x: -3, z: 0 });
    // 지나간 사람: 전시관에 들어왔다가 이미 광장으로 갔다
    const wp = await passerby.welcome(target, { x: 0, z: 4 });
    await passerby.welcome(PLAZA_ROOM);
    expect((await mine.next('leave')).id).toBe(wp.you.id);
    expect(rt.hub.count(roomName)).toBe(3);

    expect((await owner.client.patch(`/api/galleries/${gallery.id}`, { visibility: 'private' })).status).toBe(200);
    // 그 Room 에 있던 방문자: 들어올 때의 번호와 Room 이름이 붙은 알림 (연결은 그대로)
    expect(await member.next('denied')).toEqual({ t: 'denied', seq: wm.seq, reason: 'gone', room: roomName });
    expect(await guest.next('denied')).toEqual({ t: 'denied', seq: wg.seq, reason: 'gone', room: roomName });
    expect(member.ws.readyState).toBe(WebSocket.OPEN);
    // 주인은 남고, 방문자들이 나간 것을 본다
    const left = [(await mine.next('leave')).id, (await mine.next('leave')).id].sort();
    expect(left).toEqual([wm.you.id, wg.you.id].sort());
    await quiet();
    expect(mine.messages.filter((m) => m.t === 'denied')).toEqual([]);
    // 이미 다른 Room 으로 간 사람에게는 아무것도 가지 않는다
    expect(passerby.messages.filter((m) => m.t === 'denied')).toEqual([]);
    expect(rt.hub.count(roomName)).toBe(1);
    expect(rt.hub.count('plaza')).toBe(1);

    // 다시 받으려는 요청은 서버가 막는다: 회원도 손님도, 새로 고침(전시관 조회)도 직접 주소(이미지)도
    expect(await probes(visitor.client)).toEqual(allGone);
    expect(await probes(anonymous)).toEqual(allGone);
    // 브라우저가 가진 사본을 확인하러 와도(If-None-Match) 내주지 않는다
    expect((await visitor.client.get(artwork.imageUrl, { headers: { 'if-none-match': '"anything"' } })).status).toBe(404);
    // Room 에도 다시 들어갈 수 없다 (같은 연결로도, 새 연결로도)
    expect(await member.enter(target)).toMatchObject({ t: 'denied', reason: 'gone', room: roomName });
    expect(await (await opened({ client: visitor.client })).enter(target)).toMatchObject({ t: 'denied', reason: 'gone' });
    // 주인에게는 그대로다
    expect((await probes(owner.client)).gallery).toBe(200);
    expect((await owner.client.get(artwork.imageUrl)).status).toBe(200);

    // 지우면 주인도 나가지고, 그 Room 은 없어진다
    await owner.client.delete(`/api/galleries/${gallery.id}`);
    expect(await mine.next('denied')).toMatchObject({ reason: 'gone', room: roomName });
    expect(rt.hub.stats().rooms.map((r) => r.room)).toEqual(['plaza']);
  });

  it('공개 범위가 바뀌는 순간에 들어오던 사람도 비공개 전시관의 Room 에 남지 않는다 (D-144)', async () => {
    const owner = await signUp(app, { nickname: '주인' });
    const gallery = await createGallery(owner.client);
    const target: RoomTarget = { kind: 'gallery', galleryId: gallery.id };
    const roomName = `gallery:${gallery.id}`;
    const mine = await opened({ client: owner.client });
    await mine.welcome(target, { x: 0, z: 0 });
    for (let i = 0; i < 6; i++) {
      await owner.client.patch(`/api/galleries/${gallery.id}`, { visibility: 'public' });
      const visitor = await opened();
      // 비공개로 바꾸는 요청과 입장 요청을 한꺼번에 낸다 (어느 쪽이 먼저 DB 에 닿을지는 정해져 있지 않다)
      const [, answer] = await Promise.all([owner.client.patch(`/api/galleries/${gallery.id}`, { visibility: 'private' }), visitor.enter(target, { x: 3, z: i - 3 })]);
      // 들어왔다면 곧바로 취소 알림이 와야 하고, 어느 경우든 끝에는 주인만 남는다
      if (answer.t === 'welcome') expect(await visitor.next('denied')).toMatchObject({ reason: 'gone', room: roomName, seq: answer.seq });
      for (let n = 0; n < 40 && rt.hub.count(roomName) !== 1; n++) await quiet(10);
      expect(rt.hub.count(roomName), `${i}번째`).toBe(1);
      visitor.ws.close();
    }
    await quiet();
    expect(rt.hub.stats().rooms).toMatchObject([{ room: roomName, players: 1, members: 1, guests: 0 }]);
  });

  it('작품을 숨기거나(주인·관리자) 지우면 그 전시관에 있는 사람에게만 "다시 받기"를 알리고, 다시 받은 전시관에는 그 작품이 없다 (D-144)', async () => {
    const owner = await signUp(app, { nickname: '주인' });
    const admin = await signUp(app, { nickname: '관리자' });
    await db.update(users).set({ role: 'admin' }).where(eq(users.id, admin.user.id));
    const gallery = await createGallery(owner.client);
    const first = (await (await owner.client.upload(gallery.id, await makeImage(), { title: '하나' })).json()) as ArtworkDto;
    const second = (await (await owner.client.upload(gallery.id, await makeImage(), { title: '둘' })).json()) as ArtworkDto;
    const third = (await (await owner.client.upload(gallery.id, await makeImage(), { title: '셋' })).json()) as ArtworkDto;
    const target: RoomTarget = { kind: 'gallery', galleryId: gallery.id };
    const roomName = `gallery:${gallery.id}`;
    const anonymous = new Client(app);
    const titles = async () => ((await (await anonymous.get(`/api/galleries/${gallery.id}`)).json()) as GalleryDto).artworks.map((a) => a.title);

    const visitor = await opened();
    const elsewhere = await opened();
    await visitor.welcome(target);
    await elsewhere.welcome(PLAZA_ROOM);
    expect(await titles()).toEqual(['하나', '둘', '셋']);

    // ① 주인이 비공개로
    expect((await owner.client.patch(`/api/artworks/${first.id}`, { hidden: true })).status).toBe(200);
    expect(await visitor.next('refresh')).toEqual({ t: 'refresh', room: roomName });
    expect(await titles()).toEqual(['둘', '셋']);
    expect((await anonymous.get(first.imageUrl)).status).toBe(404);
    // 제목만 고친 것은 알리지 않는다
    await owner.client.patch(`/api/artworks/${second.id}`, { title: '둘!' });
    // ② 관리자가 숨김
    expect((await admin.client.post(`/api/admin/artworks/${second.id}/moderation`, { action: 'hide', reason: '확인이 필요합니다' })).status).toBe(200);
    expect(await visitor.next('refresh')).toEqual({ t: 'refresh', room: roomName });
    expect(await titles()).toEqual(['셋']);
    expect((await anonymous.get(second.imageUrl)).status).toBe(404);
    // ③ 주인이 지움
    expect((await owner.client.delete(`/api/artworks/${third.id}`)).status).toBe(204);
    expect(await visitor.next('refresh')).toEqual({ t: 'refresh', room: roomName });
    expect(await titles()).toEqual([]);
    await quiet();
    // 알림은 세 번뿐이고(제목 수정은 없음), 다른 곳에 있는 사람에게는 가지 않았다
    expect(visitor.messages.filter((m) => m.t === 'refresh')).toEqual([]);
    expect(elsewhere.messages.filter((m) => m.t === 'refresh')).toEqual([]);
    // 응답에 조치의 내부 값(전시관 ID)을 더하지 않았다
    const again = (await (await admin.client.post(`/api/admin/artworks/${second.id}/moderation`, { action: 'restore', reason: '확인했습니다' })).json()) as Record<string, unknown>;
    expect(Object.keys(again).sort()).toEqual(['id', 'moderationReason', 'resolvedReportIds', 'status']);
  });

  it('브라우저의 물음(ping)에 pong 으로 답하고, 서버의 물음에 답이 없는 연결은 끊어 그 Room 을 비운다 (D-145)', async () => {
    const live = await opened();
    // Room 에 들어가기 전에도 답한다
    live.ws.send(JSON.stringify({ t: 'ping' }));
    const pong = await live.next('pong');
    expect(Math.abs(pong.now - Date.now())).toBeLessThan(5000);
    await live.welcome(PLAZA_ROOM);

    // 반쯤 끊긴 연결 흉내: 서버의 ping 에 답하지 않는 클라이언트가 혼자 전시관 Room 에 있다
    const owner = await signUp(app);
    const gallery = await createGallery(owner.client);
    const dead = await opened({ autoPong: false });
    await dead.welcome({ kind: 'gallery', galleryId: gallery.id });
    expect(rt.hub.stats().rooms.map((r) => r.room).sort()).toEqual([`gallery:${gallery.id}`, 'plaza']);

    rt.heartbeat(); // 묻는다
    await quiet(200); // 살아 있는 쪽의 답이 도착한다
    rt.heartbeat(); // 지난 물음에 답이 없는 연결을 끊는다
    // 이유(4005)를 알리고 끊는다 — 응답 없는 쪽에는 그 알림이 닿지 않을 수 있다(그러면 1006)
    expect([CLOSE_CODES.idle, 1006]).toContain((await dead.closed).code);
    await quiet(50);
    // 사람이 없어진 Room 은 남지 않고, 답한 연결은 그대로다
    expect(rt.hub.stats()).toMatchObject({ connections: 1, players: 1, rooms: [{ room: 'plaza', players: 1 }] });
    expect(live.ws.readyState).toBe(WebSocket.OPEN);
    rt.heartbeat();
    await quiet(200);
    rt.heartbeat();
    expect(live.ws.readyState).toBe(WebSocket.OPEN);
  });

  it('거리 배정의 6시간 경계: 있던 사람은 기간이 여러 번 바뀌어도 보던 배정의 Room 에 남아 움직이고, 새로 온 사람은 새 배정으로, 빈 옛 Room 은 없어진다 (D-146)', async () => {
    const PERIOD = 6 * 3600_000;
    const real = new Date();
    const owner = await signUp(app);
    const gallery = await createGallery(owner.client);
    // 기간 0: 지금. 두 사람이 사진 거리에 있다
    const p0 = await street(new Client(app), 'photo');
    const street0: RoomTarget = { kind: 'street', assignmentId: p0.id };
    const a = await opened();
    const b = await opened();
    await a.welcome(street0, { x: -2, z: 20 });
    const wb = await b.welcome(street0, { x: 2, z: 20 });
    expect(wb.players).toHaveLength(1);
    await a.next('join');
    /** 그 시각의 배정을 서버가 저장해 둔 것처럼 넣는다 (누군가 그 기간에 거리를 열었다) */
    const stored = async (at: Date) => {
      const period = discoveryPeriod(at);
      const id = streetAssignmentId('photo', period.key);
      await db.insert(streetAssignments).values({ id, category: 'photo', periodStart: period.start, periodEnd: period.end, plan: { lots: [], reserve: [] } }).onConflictDoNothing();
      return { kind: 'street' as const, assignmentId: id };
    };
    /** a 가 움직이면 b 에게 전해진다 — 둘이 아직 같은 Room 에 있다 */
    const stillTogether = async (z: number) => {
      b.messages.length = 0;
      a.ws.send(move(-2, z));
      const state = await b.next('state');
      expect(state.p[0]![2]).toBeCloseTo(z, 1);
      expect(rt.hub.count(`street:${p0.id}`)).toBe(2);
    };

    // 기간 1 (6시간 뒤): 주기적인 재확인이 돌아도 둘은 그대로다. 취소 알림도 없다
    clockSkewMs = PERIOD;
    const street1 = await stored(new Date(real.getTime() + PERIOD));
    expect(street1.assignmentId).not.toBe(p0.id);
    await rt.revalidate();
    await stillTogether(20.4);
    // 새로 온 사람은 새 배정의 Room 으로 — 옛 배정의 사람과 서로 보이지 않는다
    const c = await opened();
    expect(await c.welcome(street1)).toMatchObject({ room: `street:${street1.assignmentId}`, players: [] });
    // 경계 직전에 배정을 받아 둔 탭은 한 기간 동안은 옛 배정에 들어올 수 있다 (보던 건물 그대로)
    const late = await opened();
    expect((await late.welcome(street0, { x: 0, z: 30 })).players).toHaveLength(2);
    late.ws.close();
    await a.next('leave');

    // 기간 2·3 (12·18시간 뒤): 오래 머문 두 사람은 여전히 같은 Room 에서 서로를 본다
    for (const n of [2, 3]) {
      clockSkewMs = PERIOD * n;
      await stored(new Date(real.getTime() + PERIOD * n));
      await rt.revalidate();
      await stillTogether(20.4 + n * 0.4);
    }
    expect(a.messages.concat(b.messages).filter((m) => m.t === 'denied')).toEqual([]);
    // 이제 옛 배정으로 새로 들어올 수는 없다 (옛 Room 에 사람이 남아 있어도)
    const newcomer = await opened();
    expect(await newcomer.enter(street0)).toEqual({ t: 'denied', seq: 1, reason: 'gone', room: `street:${p0.id}` });
    expect(newcomer.ws.readyState).toBe(WebSocket.OPEN);

    // 오래 머문 사람이 전시관에 들어갔다가 거리로 돌아온다: 옛 배정은 받지 않고, 지금 배정으로는 들어간다 (오류 없이 연결 그대로)
    const street3 = await stored(new Date(real.getTime() + PERIOD * 3));
    expect((await a.enter({ kind: 'gallery', galleryId: gallery.id })).t).toBe('welcome');
    expect((await b.next('leave')).id).toBeTruthy();
    expect(await a.enter(street0)).toMatchObject({ t: 'denied', reason: 'gone', room: `street:${p0.id}` });
    expect(await a.enter(street3)).toMatchObject({ t: 'welcome', room: `street:${street3.assignmentId}` });
    expect(a.ws.readyState).toBe(WebSocket.OPEN);
    // 옛 Room 에는 b 만 남았다
    expect(rt.hub.count(`street:${p0.id}`)).toBe(1);
    // b 도 떠나면 옛 Room 은 서버 메모리에서 없어진다
    b.ws.close();
    for (let i = 0; i < 50 && rt.hub.count(`street:${p0.id}`) > 0; i++) await quiet(10);
    expect(rt.hub.stats().rooms.map((r) => r.room).sort()).toEqual([`street:${street1.assignmentId}`, `street:${street3.assignmentId}`].sort());
  });
});
