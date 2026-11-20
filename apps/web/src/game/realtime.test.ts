// 실시간 멀티플레이의 공유 규칙 (packages/shared 의 realtime.ts·spaces.ts): 메시지 검증, 이동 제한, 입장 자리, 움직임 보간
import { describe, expect, it } from 'vitest';
import {
  CLOSE_CODES,
  DEFAULT_AVATAR,
  LinkMonitor,
  MotionTrack,
  NO_RECONNECT,
  PLAZA,
  REALTIME_RULES,
  ROOM_SIZE,
  SPAWN_GAP,
  STREET_DIMS,
  closeReasonOf,
  deniedApplies,
  followPose,
  gallerySpace,
  guestName,
  isBlocked,
  limitMove,
  packState,
  parseClientMessage,
  pickSpawn,
  plazaSpace,
  reconnectDelay,
  roomBaseOf,
  settleInSpace,
  streetSpace,
  wrapYaw,
  type Collider,
  type MotionSample,
} from '@gallery-town/shared';
import { getGallery } from '../data/galleries';
import { galleryFrames } from './decorate';
import { buildGalleryLayout } from './layouts/galleryLayout';
import { buildPlazaLayout } from './layouts/plazaLayout';
import { buildStreetLayout } from './layouts/streetLayout';

const RESUME = 'abcdef0123456789abcdef';
const enter = (over: Record<string, unknown> = {}) => JSON.stringify({ t: 'enter', seq: 1, room: { kind: 'plaza' }, avatar: DEFAULT_AVATAR, x: 0, z: 13, yaw: 3.14, resume: RESUME, ...over });

describe('브라우저가 보낸 메시지 읽기', () => {
  it('입장·나가기·이동·외형만 받고, 모르는 필드는 버린다', () => {
    expect(parseClientMessage(JSON.stringify({ t: 'move', x: 1.5, z: -2, yaw: 0.3, m: 2, userId: 'u1', name: '운영팀' }))).toEqual({ t: 'move', x: 1.5, z: -2, yaw: 0.3, m: 2 });
    expect(parseClientMessage(enter({ avatar: { ...DEFAULT_AVATAR, extra: 1 }, kind: 'member', handle: 'admin', userId: 'u1' }))).toEqual({
      t: 'enter',
      seq: 1,
      room: { kind: 'plaza' },
      avatar: DEFAULT_AVATAR,
      x: 0,
      z: 13,
      yaw: 3.14,
      resume: RESUME,
    });
    expect(parseClientMessage(JSON.stringify({ t: 'leave', room: 'x' }))).toEqual({ t: 'leave' });
    expect(parseClientMessage(JSON.stringify({ t: 'avatar', avatar: { ...DEFAULT_AVATAR, hairStyle: 'long' } }))).toEqual({ t: 'avatar', avatar: { ...DEFAULT_AVATAR, hairStyle: 'long' } });
  });

  it('들어갈 곳은 광장 · 거리(배정 ID) · 전시관(ID) 셋이고, 이름으로 바꾸면 같은 곳끼리 같다', () => {
    const room = (r: unknown) => {
      const m = parseClientMessage(enter({ room: r }));
      return m && m.t === 'enter' ? m.room : null;
    };
    expect(room({ kind: 'plaza', instance: 7, admin: true })).toEqual({ kind: 'plaza' });
    expect(room({ kind: 'street', assignmentId: 'photo:20261120T12' })).toEqual({ kind: 'street', assignmentId: 'photo:20261120T12' });
    expect(room({ kind: 'gallery', galleryId: 'g_abc-123' })).toEqual({ kind: 'gallery', galleryId: 'g_abc-123' });
    expect(roomBaseOf({ kind: 'plaza' })).toBe('plaza');
    expect(roomBaseOf({ kind: 'street', assignmentId: 'photo:20261120T12' })).toBe('street:photo:20261120T12');
    expect(roomBaseOf({ kind: 'gallery', galleryId: 'g_abc' })).toBe('gallery:g_abc');
    // 모양이 틀린 곳: 배정 ID 가 아닌 거리(주제만, 임의의 글자), 경로처럼 생긴 전시관 ID, 모르는 종류, 방 이름을 직접 적은 것
    for (const bad of [{ kind: 'street', assignmentId: 'photo' }, { kind: 'street', assignmentId: 'photo:latest' }, { kind: 'street' }, { kind: 'gallery', galleryId: '../etc' }, { kind: 'gallery', galleryId: '' }, { kind: 'admin' }, 'plaza', 'gallery:g_abc#1', null]) {
      expect(room(bad), JSON.stringify(bad)).toBeNull();
    }
  });

  it.each([
    ['빈 글자', ''],
    ['JSON 이 아님', '{t:move}'],
    ['null', 'null'],
    ['배열', '[]'],
    ['글자', '"move"'],
    ['종류 없음', '{"x":1,"z":1,"yaw":0,"m":1}'],
    ['모르는 종류', '{"t":"chat","text":"hi"}'],
    ['예전 입장 메시지', JSON.stringify({ t: 'hello', avatar: DEFAULT_AVATAR, x: 0, z: 0, yaw: 0, resume: RESUME })],
    ['좌표가 글자', '{"t":"move","x":"1","z":0,"yaw":0,"m":1}'],
    ['좌표가 null', '{"t":"move","x":null,"z":0,"yaw":0,"m":1}'],
    ['무한대', '{"t":"move","x":1e999,"z":0,"yaw":0,"m":1}'],
    ['움직임이 범위 밖', '{"t":"move","x":0,"z":0,"yaw":0,"m":3}'],
    ['움직임이 글자', '{"t":"move","x":0,"z":0,"yaw":0,"m":"1"}'],
    ['팔레트 밖의 색', JSON.stringify({ t: 'avatar', avatar: { ...DEFAULT_AVATAR, hairColor: 'red' } })],
    ['외형이 글자(스크립트)', JSON.stringify({ t: 'avatar', avatar: '<script>' })],
    ['입장: 번호 없음', enter({ seq: undefined })],
    ['입장: 번호가 소수', enter({ seq: 1.5 })],
    ['입장: 번호가 음수', enter({ seq: -1 })],
    ['입장: resume 없음', enter({ resume: undefined })],
    ['입장: resume 이 짧음', enter({ resume: 'abc' })],
    ['입장: resume 에 다른 글자', enter({ resume: '<img src=x onerror=1>aaaa' })],
    ['입장: 팔레트 밖의 외형', enter({ avatar: { ...DEFAULT_AVATAR, topColor: '#000001' } })],
    ['입장: 좌표가 글자', enter({ x: '0' })],
    ['너무 긴 메시지', JSON.stringify({ t: 'move', x: 0, z: 0, yaw: 0, m: 0, pad: 'a'.repeat(REALTIME_RULES.maxMessageBytes) })],
  ])('거절: %s', (_name, raw) => {
    expect(parseClientMessage(raw)).toBeNull();
  });
});

describe('장면의 공간: 웹의 배치와 서버의 검증이 같은 치수를 쓴다', () => {
  /** 서버의 장애물 하나가 웹 배치의 충돌체에 같은 자리·같은 크기로 들어 있는지 */
  const sameIn = (list: readonly Collider[], c: Collider) =>
    list.some(
      (o) =>
        o.type === c.type &&
        Math.abs(o.x - c.x) < 1e-6 &&
        Math.abs(o.z - c.z) < 1e-6 &&
        (o.type === 'circle' && c.type === 'circle' ? Math.abs(o.r - c.r) < 1e-6 : o.type === 'box' && c.type === 'box' && Math.abs(o.hw - c.hw) < 1e-6 && Math.abs(o.hd - c.hd) < 1e-6 && Math.abs(Math.sin(o.rot - c.rot)) < 1e-6),
    );

  it('광장: 범위가 같고, 서버가 아는 장애물(분수·기둥·건물·가로등·벤치·화단)이 모두 웹 배치에 있다', () => {
    const web = buildPlazaLayout();
    const server = plazaSpace();
    expect(server.bounds).toEqual(web.bounds);
    expect(server.bounds).toEqual({ type: 'circle', r: PLAZA.radius });
    for (const c of server.colliders) expect(sameIn(web.colliders, c), JSON.stringify(c)).toBe(true);
    // 분수 1 + 거리 입구 기둥 12 + 건물 6 + 가로등 6 + 벤치 6 + 화단 12
    expect(server.colliders).toHaveLength(43);
    // 웹은 그 밖에 건물 앞 소품·안내판을 더 안다 (서버는 모른다)
    expect(web.colliders.length).toBeGreaterThan(server.colliders.length);
  });

  it('거리: 걸어 다니는 띠가 같고(건물은 그 밖), 아치 기둥과 벤치가 같다', () => {
    const web = buildStreetLayout('photo');
    const server = streetSpace();
    expect(server.bounds).toEqual(web.bounds);
    expect(server.bounds).toEqual({ type: 'rect', minX: -STREET_DIMS.halfWidth, maxX: STREET_DIMS.halfWidth, minZ: STREET_DIMS.minZ, maxZ: STREET_DIMS.maxZ });
    for (const c of server.colliders) expect(sameIn(web.colliders, c), JSON.stringify(c)).toBe(true);
    expect(server.colliders).toHaveLength(2 + 6);
    // 건물의 앞면은 띠 밖이다: 띠 안에만 있으면 건물을 뚫을 수 없다
    expect(STREET_DIMS.buildingFrontX).toBeGreaterThan(STREET_DIMS.halfWidth);
  });

  it('전시관: 방·기본 벤치·화분·가구가 같다', () => {
    const gallery = getGallery('shores')!;
    const furniture = [
      { id: 'f1', type: 'sofa' as const, x: -3, z: 6, rotation: 90 },
      { id: 'f2', type: 'plantLarge' as const, x: 4, z: -6, rotation: 0 },
    ];
    const web = buildGalleryLayout(gallery.artworks, galleryFrames(gallery), { window: false }, furniture);
    const server = gallerySpace(furniture);
    expect(server.bounds).toEqual(web.bounds);
    for (const c of server.colliders) expect(sameIn(web.colliders, c), JSON.stringify(c)).toBe(true);
    expect(server.colliders).toHaveLength(2 + 4 + 2);
    expect(gallerySpace().colliders).toHaveLength(6);
  });
});

describe('서버의 이동 제한', () => {
  const room = gallerySpace();
  const plaza = plazaSpace();
  const street = streetSpace();

  it('걷기·달리기는 그대로, 그보다 빠른 것은 갈 수 있는 거리까지만', () => {
    // 초당 10번 보낼 때: 걷기 0.46m, 달리기 0.75m
    expect(limitMove(plaza, { x: 10, z: 10 }, { x: 10.46, z: 10 }, 100)).toEqual({ x: 10.46, z: 10, limited: false });
    expect(limitMove(plaza, { x: 10, z: 10 }, { x: 10, z: 10.75 }, 100)).toEqual({ x: 10, z: 10.75, limited: false });
    // 전송이 조금 늦거나 몰려 와도(간격 0) 여유 거리 안이면 받는다
    expect(limitMove(plaza, { x: 10, z: 10 }, { x: 10.5, z: 10 }, 0).limited).toBe(false);
    // 순간 이동: 0.1초에 광장 끝에서 끝으로
    const jump = limitMove(plaza, { x: -20, z: 8 }, { x: 20, z: 8 }, 100);
    expect(jump.limited).toBe(true);
    expect(jump.x + 20).toBeCloseTo(REALTIME_RULES.maxSpeed * 0.1 + REALTIME_RULES.speedSlack, 2);
    // 시간이 거꾸로 가도(음수) 여유 거리만
    expect(limitMove(plaza, { x: 10, z: 10 }, { x: 15, z: 10 }, -500).x).toBeCloseTo(10 + REALTIME_RULES.speedSlack, 3);
  });

  it('광장: 범위 밖과 분수·건물 속으로는 들어갈 수 없다', () => {
    // 광장 밖 (시간이 넉넉해도)
    const out = limitMove(plaza, { x: 0, z: 20 }, { x: 0, z: 500 }, 60_000);
    expect(Math.hypot(out.x, out.z)).toBeLessThanOrEqual(PLAZA.radius);
    expect(out.limited).toBe(true);
    // 분수 한가운데
    const fountain = limitMove(plaza, { x: 0, z: 6 }, { x: 0, z: 0.5 }, 60_000);
    expect(Math.hypot(fountain.x, fountain.z)).toBeGreaterThanOrEqual(PLAZA.fountainRadius);
    expect(fountain.limited).toBe(true);
    // 대표 전시관 건물 속 (30° 자리, 앞면에서 3m 안쪽)
    const a = Math.PI / 6;
    const inside = { x: Math.sin(a) * (PLAZA.buildingFrontRadius + 3), z: Math.cos(a) * (PLAZA.buildingFrontRadius + 3) };
    const pushed = limitMove(plaza, { x: Math.sin(a) * 22, z: Math.cos(a) * 22 }, inside, 60_000);
    expect(pushed.limited).toBe(true);
    expect(isBlocked(pushed.x, pushed.z, 0.15, plaza.colliders, plaza.bounds)).toBe(false);
    // 열린 곳은 그대로
    expect(limitMove(plaza, { x: 0, z: 13 }, { x: 2, z: 14 }, 1000)).toEqual({ x: 2, z: 14, limited: false });
  });

  it('거리: 띠 밖(건물 쪽)으로 나갈 수 없고, 전시관: 벽 밖과 벤치·가구 속으로 들어갈 수 없다', () => {
    const side = limitMove(street, { x: 5, z: 12 }, { x: 12, z: 12 }, 60_000);
    expect(side.x).toBeLessThanOrEqual(STREET_DIMS.halfWidth);
    expect(side.limited).toBe(true);
    expect(limitMove(street, { x: 0, z: 60 }, { x: 0, z: 200 }, 60_000).z).toBeLessThanOrEqual(STREET_DIMS.maxZ);

    const wall = limitMove(room, { x: 0, z: 0 }, { x: 99, z: -99 }, 60_000);
    expect(wall.x).toBeLessThanOrEqual(ROOM_SIZE.halfW);
    expect(wall.z).toBeGreaterThanOrEqual(-ROOM_SIZE.halfD);
    // 가운데 벤치 속
    const bench = limitMove(room, { x: 0, z: 1 }, { x: 0, z: 2.6 }, 60_000);
    expect(bench.limited).toBe(true);
    expect(isBlocked(bench.x, bench.z, 0.15, room.colliders, room.bounds)).toBe(false);
    // 주인이 놓은 가구(소파) 속
    const furnished = gallerySpace([{ id: 'f1', type: 'sofa', x: -3, z: 6, rotation: 0 }]);
    expect(limitMove(furnished, { x: -3, z: 4 }, { x: -3, z: 6 }, 60_000).limited).toBe(true);
    expect(limitMove(room, { x: -3, z: 4 }, { x: -3, z: 6 }, 60_000).limited).toBe(false);
    // 정상적인 브라우저가 벽·벤치에 붙어 선 자리(캐릭터 반지름 0.36)는 서버가 고치지 않는다
    expect(settleInSpace(room, ROOM_SIZE.halfW - 0.36, 0).moved).toBe(false);
    expect(settleInSpace(room, 1.4 + 0.36, 2.6).moved).toBe(false);
  });

  it('내보내는 값은 mm·0.001 라디안으로 줄이고 방향은 -π~π', () => {
    expect(packState('a', { x: 1.23456, z: -0.00049, yaw: Math.PI * 3, m: 1 })).toEqual(['a', 1.235, -0, 3.142, 1]);
    expect(wrapYaw(Math.PI * 2 + 0.5)).toBeCloseTo(0.5, 9);
    expect(wrapYaw(-Math.PI - 0.1)).toBeCloseTo(Math.PI - 0.1, 9);
  });

  it('손님의 이름은 "손님 ####", 닫기 코드는 이유로 되돌릴 수 있다', () => {
    for (const n of [0, 1, 8999, 9000, 123456, -5]) expect(guestName(n)).toMatch(/^손님 \d{4}$/);
    for (const [reason, code] of Object.entries(CLOSE_CODES)) expect(closeReasonOf(code)).toBe(reason);
    expect(closeReasonOf(1006)).toBeNull();
    // 로그인 상태가 바뀌어 끊긴 연결(session)은 다시 잇는다 — 새 쿠키로. 규칙을 어겨 끊긴 것은 잇지 않는다
    expect(NO_RECONNECT).toEqual(['invalid', 'rate']);
  });
});

describe('입장 자리 (D-138)', () => {
  const room = gallerySpace();
  const door = { x: 0, z: 5.2, yaw: Math.PI };

  it('비어 있으면 서려던 자리 그대로, 누가 있으면 떨어진 빈 자리', () => {
    expect(pickSpawn(room, door, [])).toEqual({ x: 0, z: 5.2 });
    const second = pickSpawn(room, door, [{ x: 0, z: 5.2 }]);
    expect(Math.hypot(second.x, second.z - 5.2)).toBeGreaterThanOrEqual(SPAWN_GAP);
    // 조금 떨어져 서 있는 사람은 상관없다
    expect(pickSpawn(room, door, [{ x: 3, z: 5.2 }])).toEqual({ x: 0, z: 5.2 });
  });

  it('차례로 들어온 30명이 서로 겹치지 않고, 벽·벤치·화분 속이나 문 앞 길목에 서지 않는다', () => {
    for (const [space, wanted] of [
      [room, door],
      [plazaSpace(), { x: 0, z: 13, yaw: Math.PI }],
      [streetSpace(), { x: 0, z: 3, yaw: 0 }],
    ] as const) {
      const placed: { x: number; z: number }[] = [];
      for (let i = 0; i < 30; i++) {
        const p = pickSpawn(space, wanted, placed);
        expect(isBlocked(p.x, p.z, 0.4, space.colliders, space.bounds), `${space.kind} ${i}`).toBe(false);
        if (i > 0) for (const c of space.clear) expect(Math.hypot(c.x - p.x, c.z - p.z), `${space.kind} ${i} 길목`).toBeGreaterThanOrEqual(c.r);
        placed.push(p);
      }
      let nearest = Infinity;
      for (let i = 0; i < placed.length; i++) for (let j = i + 1; j < placed.length; j++) nearest = Math.min(nearest, Math.hypot(placed[i]!.x - placed[j]!.x, placed[i]!.z - placed[j]!.z));
      expect(nearest, space.kind).toBeGreaterThanOrEqual(SPAWN_GAP - 1e-6);
    }
  });

  it('둘레가 가구로 막혀 있으면 가구 밖의 자리를 고르고, 자리가 없으면 서려던 자리에 선다', () => {
    const furnished = gallerySpace([
      { id: 'f1', type: 'sofa', x: -2.2, z: 5.2, rotation: 90 },
      { id: 'f2', type: 'sofa', x: 2.2, z: 5.2, rotation: 90 },
    ]);
    const p = pickSpawn(furnished, door, [{ x: 0, z: 5.2 }]);
    expect(isBlocked(p.x, p.z, 0.4, furnished.colliders, furnished.bounds)).toBe(false);
    expect(Math.hypot(p.x, p.z - 5.2)).toBeGreaterThanOrEqual(SPAWN_GAP);
    // 갈 곳이 전혀 없는 경우(둘레의 모든 자리에 사람이 있음): 겹치더라도 서려던 자리 — 벽 속이나 길목으로 보내지 않는다
    const crowd: { x: number; z: number }[] = [];
    for (let x = -7; x <= 7; x += 0.5) for (let z = -10; z <= 10; z += 0.5) crowd.push({ x, z });
    expect(pickSpawn(room, door, crowd)).toEqual({ x: 0, z: 5.2 });
    // 서려던 자리가 벽 밖이면 안으로 들인다
    for (const far of [{ x: 50, z: 0, yaw: 0 }, { x: 50, z: 50, yaw: 0 }, { x: -50, z: -50, yaw: 0 }]) {
      const fixed = pickSpawn(room, far, []);
      expect(isBlocked(fixed.x, fixed.z, 0.38, room.colliders, room.bounds), JSON.stringify(far)).toBe(false);
    }
  });
});

describe('움직임 보간', () => {
  const walk = () => {
    // 100ms 마다 x 로 0.46m (걷기 4.6m/s)
    const track = new MotionTrack({ t: 1000, x: 0, z: 0, yaw: 0, m: 1 });
    for (let i = 1; i <= 5; i++) track.push({ t: 1000 + i * 100, x: 0.46 * i, z: 0, yaw: 0, m: 1 });
    return track;
  };

  it('두 위치 사이는 이어서 그린다 (틱 사이를 프레임마다 채운다)', () => {
    const track = walk();
    const p = track.at(1250);
    expect(p.x).toBeCloseTo(0.46 * 2.5, 5);
    expect(p.speed).toBeCloseTo(4.6, 3);
    expect(p.teleported).toBe(false);
    // 프레임마다 조금씩: 16ms 간격으로 물어도 뒤로 가지 않는다
    let last = -1;
    for (let t = 1000; t <= 1500; t += 16) {
      const x = track.at(t).x;
      expect(x).toBeGreaterThanOrEqual(last);
      last = x;
    }
  });

  it('방향은 가까운 쪽으로 돈다 (π 를 넘어갈 때 한 바퀴 돌지 않는다)', () => {
    const track = new MotionTrack({ t: 0, x: 0, z: 0, yaw: 3.0, m: 1 });
    track.push({ t: 100, x: 0.4, z: 0, yaw: -3.0, m: 1 });
    const yaw = track.at(50).yaw;
    expect(Math.abs(wrapYaw(yaw))).toBeGreaterThan(3.0);
  });

  it('새 위치가 늦으면 잠깐만 이어 가고 선다 (계속 미끄러지지 않는다)', () => {
    const track = walk();
    const ahead = track.at(1500 + 100);
    expect(ahead.x).toBeCloseTo(2.3 + 0.46, 2);
    expect(ahead.speed).toBeGreaterThan(4);
    const late = track.at(1500 + 5000);
    expect(late.x).toBeCloseTo(2.3 + 4.6 * (REALTIME_RULES.maxExtrapolateMs / 1000), 2);
    expect(late.speed).toBe(0);
  });

  it('멈춘 사람은 그 자리에 서 있는다', () => {
    const track = walk();
    track.push({ t: 1600, x: 2.5, z: 0, yaw: 0, m: 0 });
    expect(track.at(1600 + 3000)).toMatchObject({ x: 2.5, z: 0, speed: 0 });
  });

  it('오래 서 있다가 걷기 시작해도 그 사이에 천천히 미끄러지지 않는다', () => {
    const track = new MotionTrack({ t: 0, x: 1, z: 1, yaw: 0, m: 0 });
    // 5초 뒤에 첫 걸음
    track.push({ t: 5000, x: 1.4, z: 1, yaw: 0, m: 1 });
    expect(track.at(2500)).toMatchObject({ x: 1, z: 1, speed: 0 });
    expect(track.at(4899)).toMatchObject({ x: 1, speed: 0 });
    // 마지막 한 틱 동안만 옮긴다
    expect(track.at(4950).x).toBeCloseTo(1.2, 5);
    expect(track.at(4950).speed).toBeCloseTo(4, 3);
  });

  it('한 번에 멀리 옮겨지면 걸어가지 않고 그 자리에 다시 나타난다', () => {
    const track = walk();
    track.push({ t: 1600, x: -6, z: 8, yaw: 0, m: 0 });
    const p = track.at(1550);
    expect(p).toMatchObject({ x: -6, z: 8, teleported: true });
    // 표시는 한 번만
    expect(track.at(1560).teleported).toBe(false);
  });

  it('순서가 뒤바뀐 위치는 버리고, 기록은 쌓이지 않는다', () => {
    const track = walk();
    track.push({ t: 1200, x: 99, z: 99, yaw: 0, m: 1 });
    expect(track.latest().x).toBeCloseTo(2.3, 5);
    for (let i = 0; i < 1000; i++) track.push({ t: 2000 + i * 100, x: Math.sin(i / 20), z: 0, yaw: 0, m: 1 });
    expect((track as unknown as { samples: unknown[] }).samples.length).toBeLessThanOrEqual(16);
    // 아주 오래된 시각을 물어도 가진 것 중 가장 앞의 위치
    expect(Number.isFinite(track.at(0).x)).toBe(true);
  });
});

describe('느리고 끊기는 네트워크 흉내 (D-143)', () => {
  /** 걷다가 방향을 바꾸는 사람의 실제 움직임: 100ms 마다의 서버 틱 */
  const truth = (n: number): MotionSample[] =>
    Array.from({ length: n }, (_, i) => {
      const t = i * 0.1;
      // 4.6m/s 로 x 방향 3초, 그다음 z 방향
      const x = Math.min(t, 3) * 4.6;
      const z = Math.max(0, t - 3) * 4.6;
      return { t: 10_000 + i * 100, x, z, yaw: t < 3 ? Math.PI / 2 : 0, m: 1 as const };
    });
  const at = (list: MotionSample[], time: number) => {
    const i = Math.max(0, Math.min(list.length - 2, Math.floor((time - list[0]!.t) / 100)));
    const a = list[i]!;
    const b = list[i + 1]!;
    const k = Math.max(0, Math.min(1, (time - a.t) / 100));
    return { x: a.x + (b.x - a.x) * k, z: a.z + (b.z - a.z) * k };
  };
  /** 결정적인 난수 */
  const rng = (seed: number) => () => ((seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296);

  /**
   * 서버 틱을 지연·흔들림·손실을 거쳐 받은 것처럼 재생한다. 받는 쪽은 16ms 마다(60fps) "지금 − 보간 지연" 의 모습을 그린다.
   * 돌려주는 것: 실제 움직임과의 가장 큰 차이(m), 한 프레임에 가장 크게 움직인 거리(m), 뒤로 간 횟수
   */
  function play(opts: { lag: number; jitter: number; loss: number; seed: number; reorder?: boolean }) {
    const samples = truth(60);
    const rand = rng(opts.seed);
    const arrivals = samples
      .slice(1)
      .filter(() => rand() >= opts.loss)
      .map((s) => ({ s, at: s.t + opts.lag + rand() * opts.jitter }));
    // 순서가 바뀌어 도착하는 경우: 도착 시각 순으로 처리한다 (흔들림이 틱 간격보다 크면 뒤바뀐다)
    arrivals.sort((a, b) => a.at - b.at);
    const track = new MotionTrack(samples[0]!);
    let next = 0;
    let maxError = 0;
    let maxStep = 0;
    let backwards = 0;
    let maxBack = 0;
    let prev: { x: number; z: number } | null = null;
    // 화면에 그리는 자리 (받은 모습을 부드럽게 따라간다 — three/RemotePlayers 와 같은 함수)
    const drawn = { x: samples[0]!.x, z: samples[0]!.z, yaw: samples[0]!.yaw };
    // 받는 쪽의 시계는 서버보다 lag 만큼 늦게 맞춰진다 (가장 빨리 온 메시지 기준)
    const end = samples[samples.length - 1]!.t;
    for (let now = samples[0]!.t + opts.lag; now <= end + opts.lag; now += 16) {
      while (next < arrivals.length && arrivals[next]!.at <= now) track.push(arrivals[next++]!.s);
      const renderAt = now - opts.lag - REALTIME_RULES.interpolationDelayMs;
      if (renderAt < samples[0]!.t) continue;
      followPose(drawn, track.at(renderAt), 0.016);
      const p = { x: drawn.x, z: drawn.z };
      const real = at(samples, renderAt);
      maxError = Math.max(maxError, Math.hypot(p.x - real.x, p.z - real.z));
      if (prev) {
        maxStep = Math.max(maxStep, Math.hypot(p.x - prev.x, p.z - prev.z));
        // 진행 방향(처음 3초는 +x, 그 뒤는 +z)의 반대로 3cm 넘게 밀리면 "뒤로 갔다"
        if (p.x < prev.x - 0.03 || p.z < prev.z - 0.03) backwards++;
        maxBack = Math.max(maxBack, prev.x - p.x, prev.z - p.z);
      }
      prev = p;
    }
    return { maxError, maxStep, backwards, maxBack, received: arrivals.length };
  }

  it('지연이 없으면 실제 움직임을 그대로 따라간다', () => {
    const r = play({ lag: 0, jitter: 0, loss: 0, seed: 1 });
    // 부드럽게 따라가느라 걷는 방향으로 0.2m 쯤(약 45ms) 뒤에 그려진다
    expect(r.maxError).toBeLessThan(0.3);
    expect(r.backwards).toBe(0);
    // 한 프레임(16ms)에 걷는 거리(약 7cm)만큼만 움직인다
    expect(r.maxStep).toBeLessThan(0.12);
  });

  it('지연 150ms + 흔들림 80ms: 보간 지연(200ms) 안이라 끊김 없이 따라간다', () => {
    for (const seed of [1, 2, 3, 4, 5]) {
      const r = play({ lag: 150, jitter: 80, loss: 0, seed });
      expect(r.maxError, `seed ${seed}`).toBeLessThan(0.35);
      expect(r.backwards, `seed ${seed}`).toBe(0);
      expect(r.maxStep, `seed ${seed}`).toBeLessThan(0.12);
    }
  });

  it('메시지 10% 손실: 빠진 틱은 앞뒤 위치를 이어 메운다 (순간 이동 없음)', () => {
    for (const seed of [1, 2, 3, 4, 5]) {
      const r = play({ lag: 60, jitter: 30, loss: 0.1, seed });
      // 방향을 바꾸는 순간의 틱이 빠지면 모서리를 질러간다 — 그때도 한 틱 거리(0.46m)를 넘지 않는다
      expect(r.maxError, `seed ${seed}`).toBeLessThan(0.6);
      expect(r.backwards, `seed ${seed}`).toBe(0);
      expect(r.maxStep, `seed ${seed}`).toBeLessThan(0.15);
    }
  });

  it('메시지 30% 손실 + 흔들림 150ms(순서가 뒤바뀜): 뒤로 가거나 튀지 않고, 늦어도 0.25초까지만 이어 간다', () => {
    for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
      const r = play({ lag: 100, jitter: 150, loss: 0.3, seed, reorder: true });
      expect(r.received).toBeLessThan(59);
      // 메시지가 연달아 빠진 동안은 잠깐(0.25초) 이어 가다 서서 기다린다 — 그 시간만큼 뒤처졌다가 걸어서 따라잡는다.
      // 뒤처진 거리는 "다시 나타나는 거리"(4m) 안이고, 따라잡을 때도 한 프레임에 0.35m 넘게 튀지 않는다
      expect(r.maxError, `seed ${seed}`).toBeLessThan(REALTIME_RULES.teleportDistance);
      expect(r.maxStep, `seed ${seed}`).toBeLessThan(0.35);
      // 늦은 메시지를 기다리며 앞질러 간 만큼 조금 되돌아오는 일이 있다: 몇 프레임, 한 프레임에 15cm 안쪽
      expect(r.backwards, `seed ${seed}`).toBeLessThanOrEqual(20);
      expect(r.maxBack, `seed ${seed}`).toBeLessThan(0.15);
    }
  });

  it('1초 동안 아무것도 오지 않다가(끊김) 다시 오면: 서 있다가 걸어서 따라잡거나, 멀면 그 자리에 다시 나타난다', () => {
    const samples = truth(60);
    const track = new MotionTrack(samples[0]!);
    for (const s of samples.slice(1, 11)) track.push(s);
    // 1.0초 지점까지 받은 뒤 끊김: 0.25초 이어 가고 선다
    const stalled = track.at(samples[10]!.t + 800);
    expect(stalled.speed).toBe(0);
    expect(stalled.x).toBeCloseTo(samples[10]!.x + 4.6 * 0.25, 1);
    // 1초 뒤(2.1초 지점)의 위치가 온다: 5m 떨어져 있다 → 걸어가지 않고 다시 나타난다
    track.push(samples[21]!);
    const back = track.at(samples[21]!.t);
    expect(back.teleported).toBe(true);
    expect(back.x).toBeCloseTo(samples[21]!.x, 5);
    // 짧게 끊긴 경우(0.3초, 1.4m)는 걸어서 따라잡는다
    const short = new MotionTrack(samples[0]!);
    for (const s of samples.slice(1, 11)) short.push(s);
    short.push(samples[13]!);
    expect(short.at(samples[13]!.t).teleported).toBe(false);
  });
});

describe('권한 취소 알림을 따를지 (D-144)', () => {
  const gallery = { kind: 'gallery' as const, galleryId: 'g_abc' };
  it('입장 번호와 Room 이름이 지금 있으려는 곳과 모두 같을 때만 따른다', () => {
    expect(deniedApplies({ seq: 5, room: 'gallery:g_abc' }, 5, gallery)).toBe(true);
    // 그사이 다른 곳으로 갔다 (번호가 올랐다)
    expect(deniedApplies({ seq: 5, room: 'gallery:g_abc' }, 6, { kind: 'plaza' })).toBe(false);
    // 번호가 우연히 같아도 다른 Room 의 알림이면 따르지 않는다
    expect(deniedApplies({ seq: 5, room: 'gallery:g_other' }, 5, gallery)).toBe(false);
    expect(deniedApplies({ seq: 5, room: 'street:photo:20261120T12' }, 5, gallery)).toBe(false);
    // 어디에도 있으려 하지 않는다 (예시 데이터, 길을 잃은 화면)
    expect(deniedApplies({ seq: 5, room: 'gallery:g_abc' }, 5, null)).toBe(false);
  });
});

describe('브라우저가 연결을 살핀다 (D-145)', () => {
  const { pingIntervalMs: PING, slowAfterMs: SLOW, deadAfterMs: DEAD, watchTickMs: TICK } = REALTIME_RULES;
  /** 1초마다 살피며 until 까지 간다. 그동안 나온 것 가운데 none 이 아닌 것을 [시각, 행동] 으로 모은다 */
  const run = (monitor: LinkMonitor, from: number, until: number, heard: (t: number) => boolean = () => false) => {
    const out: [number, string][] = [];
    for (let t = from + TICK; t <= until; t += TICK) {
      if (heard(t)) monitor.heard(t);
      const action = monitor.tick(t);
      if (action !== 'none') out.push([t - from, action]);
    }
    return out;
  };

  it('묻는 메시지(ping)를 받는다 — 프로토콜의 ping 프레임은 브라우저가 보낼 수 없다', () => {
    expect(parseClientMessage(JSON.stringify({ t: 'ping', n: 3, userId: 'u1' }))).toEqual({ t: 'ping' });
  });

  it('무엇이든 오고 있으면 묻지 않는다 (다른 사람의 위치가 오는 동안에는 추가 메시지가 없다)', () => {
    const m = new LinkMonitor(0);
    expect(run(m, 0, 60_000, () => true)).toEqual([]);
    expect(m.slow(60_000)).toBe(false);
  });

  it('조용하면 4초마다 묻고, 8초부터 느림, 16초에 죽은 것으로 본다', () => {
    const m = new LinkMonitor(0);
    expect(run(m, 0, DEAD)).toEqual([
      [PING, 'ping'],
      [PING * 2, 'ping'],
      [PING * 3, 'ping'],
      [DEAD, 'dead'],
    ]);
    const n = new LinkMonitor(0);
    run(n, 0, SLOW - TICK);
    expect(n.slow(SLOW - TICK)).toBe(false);
    expect(n.slow(SLOW)).toBe(true);
  });

  it('잠깐의 지연은 끊지 않는다: 죽었다고 보기 전에 답이 오면 처음부터 다시 잰다', () => {
    const m = new LinkMonitor(0);
    // 12초 동안 조용하다가(느림) 답이 온다
    const actions = run(m, 0, 40_000, (t) => t === 12_000 || t >= 24_000);
    expect(actions.some(([, a]) => a === 'dead')).toBe(false);
    expect(actions.filter(([t]) => t < 12_000).map(([, a]) => a)).toEqual(['ping', 'ping']);
    // 답이 온 뒤로 다시 4초 조용하면 묻는다 (16초 지점)
    expect(actions.find(([t]) => t > 12_000)).toEqual([16_000, 'ping']);
    const again = new LinkMonitor(0);
    run(again, 0, 11_000);
    expect(again.slow(11_000)).toBe(true);
    again.heard(11_500);
    expect(again.slow(12_000)).toBe(false);
  });

  it('타이머가 멈췄다 돌아오면(가려진 탭, 잠든 기기) 그동안의 조용함으로 끊지 않는다 — 바로 묻고 답을 기다린다', () => {
    const m = new LinkMonitor(0);
    run(m, 0, 3000, () => true);
    // 10분 동안 타이머가 돌지 않았다
    const woke = 3000 + 600_000;
    expect(m.tick(woke)).toBe('ping');
    expect(m.slow(woke)).toBe(false);
    // 깨어난 뒤에도 답이 없으면 12초 뒤 죽은 것으로 본다 (묻고 기다린 시간만 센다)
    const after = run(m, woke, woke + DEAD);
    expect(after.find(([, a]) => a === 'dead')).toEqual([DEAD - PING, 'dead']);
    // 깨어난 뒤 답이 오면 살아 있는 것이다
    const ok = new LinkMonitor(0);
    expect(ok.tick(600_000)).toBe('ping');
    ok.heard(600_300);
    expect(run(ok, 600_000, 603_000)).toEqual([]);
  });

  it('다시 잇는 간격: 1초에서 두 배씩 15초까지, ±15% 를 흩뜨린다 (무한히 빠르게 다시 잇지 않는다)', () => {
    expect([1, 2, 3, 4, 5, 6, 20].map((n) => reconnectDelay(n, 0.5))).toEqual([1000, 2000, 4000, 8000, 15_000, 15_000, 15_000]);
    for (let n = 1; n <= 8; n++) {
      const mid = reconnectDelay(n, 0.5);
      expect(reconnectDelay(n, 0)).toBe(Math.round(mid * 0.85));
      expect(reconnectDelay(n, 1)).toBe(Math.round(mid * 1.15));
      expect(reconnectDelay(n, 0)).toBeGreaterThanOrEqual(850);
    }
    // 잘못된 값이 와도 0 이 되거나 한도를 넘지 않는다
    expect(reconnectDelay(0, -3)).toBe(850);
    expect(reconnectDelay(1e9, 9)).toBe(17_250);
    // 포기하기 전까지 기다리는 시간의 합: 45초 안팎
    const total = Array.from({ length: REALTIME_RULES.reconnectGiveUpAttempts }, (_, i) => reconnectDelay(i + 1, 0.5)).reduce((a, b) => a + b, 0);
    expect(total).toBe(45_000);
  });
});
