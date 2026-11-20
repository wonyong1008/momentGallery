// 실시간 멀티플레이의 공유 규칙 (packages/shared 의 realtime.ts): 메시지 검증, 이동 제한, 움직임 보간
import { describe, expect, it } from 'vitest';
import {
  CLOSE_CODES,
  DEFAULT_AVATAR,
  MotionTrack,
  NO_RECONNECT,
  REALTIME_RULES,
  ROOM_LIMITS,
  ROOM_SIZE,
  clampToRoom,
  closeReasonOf,
  guestName,
  limitMove,
  packState,
  parseClientMessage,
  wrapYaw,
} from '@gallery-town/shared';

const RESUME = 'abcdef0123456789abcdef';

describe('브라우저가 보낸 메시지 읽기', () => {
  it('입장·이동·외형만 받고, 모르는 필드는 버린다', () => {
    expect(parseClientMessage(JSON.stringify({ t: 'move', x: 1.5, z: -2, yaw: 0.3, m: 2, userId: 'u1', name: '운영팀' }))).toEqual({ t: 'move', x: 1.5, z: -2, yaw: 0.3, m: 2 });
    expect(parseClientMessage(JSON.stringify({ t: 'hello', avatar: { ...DEFAULT_AVATAR, extra: 1 }, x: 0, z: 5, yaw: 3.14, resume: RESUME, kind: 'member', handle: 'admin' }))).toEqual({
      t: 'hello',
      avatar: DEFAULT_AVATAR,
      x: 0,
      z: 5,
      yaw: 3.14,
      resume: RESUME,
    });
    expect(parseClientMessage(JSON.stringify({ t: 'avatar', avatar: { ...DEFAULT_AVATAR, hairStyle: 'long' } }))).toEqual({ t: 'avatar', avatar: { ...DEFAULT_AVATAR, hairStyle: 'long' } });
  });

  it.each([
    ['빈 글자', ''],
    ['JSON 이 아님', '{t:move}'],
    ['null', 'null'],
    ['배열', '[]'],
    ['글자', '"move"'],
    ['종류 없음', '{"x":1,"z":1,"yaw":0,"m":1}'],
    ['모르는 종류', '{"t":"chat","text":"hi"}'],
    ['좌표가 글자', '{"t":"move","x":"1","z":0,"yaw":0,"m":1}'],
    ['좌표가 null', '{"t":"move","x":null,"z":0,"yaw":0,"m":1}'],
    ['무한대', '{"t":"move","x":1e999,"z":0,"yaw":0,"m":1}'],
    ['움직임이 범위 밖', '{"t":"move","x":0,"z":0,"yaw":0,"m":3}'],
    ['움직임이 글자', '{"t":"move","x":0,"z":0,"yaw":0,"m":"1"}'],
    ['팔레트 밖의 색', JSON.stringify({ t: 'avatar', avatar: { ...DEFAULT_AVATAR, hairColor: 'red' } })],
    ['외형이 글자(스크립트)', JSON.stringify({ t: 'avatar', avatar: '<script>' })],
    ['resume 없음', JSON.stringify({ t: 'hello', avatar: DEFAULT_AVATAR, x: 0, z: 0, yaw: 0 })],
    ['resume 이 짧음', JSON.stringify({ t: 'hello', avatar: DEFAULT_AVATAR, x: 0, z: 0, yaw: 0, resume: 'abc' })],
    ['resume 에 다른 글자', JSON.stringify({ t: 'hello', avatar: DEFAULT_AVATAR, x: 0, z: 0, yaw: 0, resume: '<img src=x onerror=1>aaaa' })],
    ['너무 긴 메시지', JSON.stringify({ t: 'move', x: 0, z: 0, yaw: 0, m: 0, pad: 'a'.repeat(REALTIME_RULES.maxMessageBytes) })],
  ])('거절: %s', (_name, raw) => {
    expect(parseClientMessage(raw)).toBeNull();
  });
});

describe('서버의 이동 제한', () => {
  it('방 안으로 당긴다 (벽에서 0.3m 안쪽)', () => {
    expect(ROOM_LIMITS).toEqual({ maxX: ROOM_SIZE.halfW - 0.3, maxZ: ROOM_SIZE.halfD - 0.3 });
    expect(clampToRoom(100, -100)).toEqual({ x: ROOM_LIMITS.maxX, z: -ROOM_LIMITS.maxZ });
    expect(clampToRoom(1, 2)).toEqual({ x: 1, z: 2 });
  });

  it('걷기·달리기는 그대로, 그보다 빠른 것은 갈 수 있는 거리까지만', () => {
    // 초당 10번 보낼 때: 걷기 0.46m, 달리기 0.75m
    expect(limitMove({ x: 0, z: 0 }, { x: 0.46, z: 0 }, 100)).toEqual({ x: 0.46, z: 0, limited: false });
    expect(limitMove({ x: 0, z: 0 }, { x: 0, z: 0.75 }, 100)).toEqual({ x: 0, z: 0.75, limited: false });
    // 전송이 조금 늦거나 몰려 와도(간격 0) 여유 거리 안이면 받는다
    expect(limitMove({ x: 0, z: 0 }, { x: 0.5, z: 0 }, 0).limited).toBe(false);
    // 순간 이동: 0.1초에 방 끝에서 끝으로
    const jump = limitMove({ x: -6, z: -9 }, { x: 6, z: 9 }, 100);
    expect(jump.limited).toBe(true);
    expect(Math.hypot(jump.x + 6, jump.z + 9)).toBeCloseTo(REALTIME_RULES.maxSpeed * 0.1 + REALTIME_RULES.speedSlack, 2);
    // 방향은 보낸 쪽 그대로
    expect(jump.z / jump.x).toBeCloseTo((jump.z + 9 - 9) / (jump.x + 6 - 6), 5);
    // 오래 서 있다가(시간이 넉넉하면) 멀리 옮겨도 방 안이면 받는다 — 화면은 "다시 나타남"으로 그린다
    expect(limitMove({ x: -6, z: -9 }, { x: 6, z: 9 }, 10_000)).toEqual({ x: 6, z: 9, limited: false });
    // 시간이 거꾸로 가도(음수) 여유 거리만
    expect(limitMove({ x: 0, z: 0 }, { x: 5, z: 0 }, -500).x).toBeCloseTo(REALTIME_RULES.speedSlack, 3);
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
    // 다른 탭에 밀려났거나 전시관이 사라졌으면 스스로 다시 잇지 않는다. 가득 찬 경우는 잇는다
    expect(NO_RECONNECT).toEqual(expect.arrayContaining(['replaced', 'gone']));
    expect(NO_RECONNECT).not.toContain('full');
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
