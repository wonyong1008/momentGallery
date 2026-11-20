// 친구·차단·접속 상태·따라가기·초대·Room 채팅·채팅 신고·이용 제한 (0.16.0, D-147~D-156).
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { getRequestListener } from '@hono/node-server';
import { eq, sql } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import {
  CHAT_RULES,
  DEFAULT_AVATAR,
  FRIEND_RULES,
  REALTIME_PATH,
  REALTIME_RULES,
  gallerySpace,
  normalizeChatText,
  parseClientMessage,
  plazaSpace,
  discoveryPeriod,
  previousPeriod,
  streetAssignmentId,
  type AdminChatReportRow,
  type AdminPage,
  type FriendRelationDto,
  type FriendsDto,
  type JoinTicketDto,
  type RoomTarget,
  type ServerMessage,
} from '@gallery-town/shared';
import { db } from '../src/db/client';
import { adminActions, chatReports, friendships, streetAssignments, userBlocks, users } from '../src/db/schema';
import { purgeChatEvidence } from '../src/chatModeration';
import { RealtimeHub, type Identity } from '../src/realtime/hub';
import { attachRealtime, type Realtime } from '../src/realtime/socket';
import { rateLimit } from '../src/lib/rateLimit';
import { Client, createGallery, errorCode, makeImage, makeTestApp, resetDb, signUp, WEB_ORIGIN } from './helpers';

const { app } = makeTestApp();
beforeEach(resetDb);

type Of<T extends ServerMessage['t']> = Extract<ServerMessage, { t: T }>;
const PLAZA: RoomTarget = { kind: 'plaza' };
const RESUME = (n: number) => `resume-token-${String(n).padStart(6, '0')}`;
const enterMsg = (seq: number, room: RoomTarget, over: Record<string, unknown> = {}) => JSON.stringify({ t: 'enter', seq, room, avatar: DEFAULT_AVATAR, x: 0, z: 13, yaw: Math.PI, resume: RESUME(seq), ...over });
const chatMsg = (cid: number, text: string) => JSON.stringify({ t: 'chat', cid, text });

/** 공개 ID 가 있는 인증 회원 */
async function member(nickname: string, handle: string, opts: { verified?: boolean } = {}) {
  const s = await signUp(app, { nickname }, { verified: opts.verified ?? true });
  await db.update(users).set({ handle }).where(eq(users.id, s.user.id));
  return { ...s, handle, id: s.user.id };
}
/** 두 사람을 친구로 만든다 (요청 → 수락) */
async function befriend(a: Awaited<ReturnType<typeof member>>, b: Awaited<ReturnType<typeof member>>): Promise<string> {
  const sent = (await (await a.client.post('/api/friends/requests', { handle: b.handle })).json()) as FriendRelationDto;
  const res = await b.client.post(`/api/friends/requests/${sent.id}/accept`);
  expect(res.status).toBe(200);
  return sent.id!;
}

// ── 공용 규칙 ───────────────────────────────────────────
describe('채팅 글 규칙', () => {
  it('글을 한 줄로 다듬고 제어 문자·보이지 않는 방향 문자를 뺀다. HTML 은 글자 그대로 둔다', () => {
    expect(normalizeChatText('  안녕\n\n하세요\t ')).toBe('안녕 하세요');
    expect(normalizeChatText('a‮b​c\u0007')).toBe('abc');
    expect(normalizeChatText('<img src=x onerror=alert(1)>')).toBe('<img src=x onerror=alert(1)>');
  });
  it('chat 메시지와 입장권의 모양을 검사한다', () => {
    expect(parseClientMessage(chatMsg(1, '안녕'))).toEqual({ t: 'chat', cid: 1, text: '안녕' });
    expect(parseClientMessage(JSON.stringify({ t: 'chat', cid: -1, text: 'x' }))).toBeNull();
    expect(parseClientMessage(JSON.stringify({ t: 'chat', cid: 1, text: 3 }))).toBeNull();
    expect(parseClientMessage(JSON.stringify({ t: 'chat', cid: 1, text: 'x'.repeat(CHAT_RULES.maxChars * 4 + 1) }))).toBeNull();
    // 브라우저가 이름·사용자 ID 를 붙여 보내도 읽지 않는다
    expect(parseClientMessage(JSON.stringify({ t: 'chat', cid: 2, text: 'hi', name: '관리자', userId: 'x' }))).toEqual({ t: 'chat', cid: 2, text: 'hi' });
    expect(parseClientMessage(enterMsg(1, PLAZA, { ticket: 'ticket-abcdefghijklmnop' }))).toMatchObject({ t: 'enter', ticket: 'ticket-abcdefghijklmnop' });
    expect(parseClientMessage(enterMsg(1, PLAZA, { ticket: 'short' }))).toBeNull();
    expect(parseClientMessage(enterMsg(1, PLAZA, { ticket: '<script>alert(1)</script>xxxx' }))).toBeNull();
  });
});

// ── 허브: 소켓 없이 ───────────────────────────────────────
function makeHub() {
  let now = 5_000_000;
  const sent = new Map<string, ServerMessage[]>();
  let token = 0;
  const hub = new RealtimeHub(
    {
      send: (id, data) => sent.set(id, [...(sent.get(id) ?? []), JSON.parse(data) as ServerMessage]),
      close: () => {},
    },
    () => now,
    (connId) => connId,
    (kind) => `${kind}-${String(++token).padStart(16, '0')}`,
  );
  const who = (userId: string, opts: { verified?: boolean; handle?: string | null } = {}): Identity => ({ kind: 'member', userId, sessionId: `s-${userId}`, name: `이름-${userId}`, handle: opts.handle === undefined ? userId : opts.handle, verified: opts.verified ?? true });
  let seq = 0;
  const go = (connId: string, base: string, over: Record<string, unknown> = {}) => {
    const s = ++seq;
    const room: RoomTarget = base === 'plaza' ? PLAZA : { kind: 'gallery', galleryId: base.slice(8) };
    const request = hub.receive(connId, enterMsg(s, room, { resume: RESUME(1000 + s), ...over }));
    expect(request).toMatchObject({ seq: s });
    hub.enter(connId, s, base, base === 'plaza' ? plazaSpace() : gallerySpace());
    return s;
  };
  const join = (connId: string, base: string, identity: Identity = { kind: 'guest' }, over: Record<string, unknown> = {}) => {
    hub.connect(connId, identity, `10.1.${seq % 250}.${(seq * 7) % 250}`, { blocks: [], chatUntil: null });
    return go(connId, base, over);
  };
  return {
    hub,
    join,
    go,
    advance: (ms: number) => (now += ms),
    now: () => now,
    of: <T extends ServerMessage['t']>(id: string, t: T) => (sent.get(id) ?? []).filter((m): m is Of<T> => m.t === t),
    last: <T extends ServerMessage['t']>(id: string, t: T) => (sent.get(id) ?? []).filter((m): m is Of<T> => m.t === t).at(-1),
    who,
    clear: () => sent.clear(),
  };
}

describe('허브의 Room 채팅', () => {
  it('같은 채널에만 간다: 다른 채널·다른 Room 으로는 가지 않고, 보낸 사람에게는 cid 를 달아 돌려준다', () => {
    const h = makeHub();
    h.join('a', 'plaza', h.who('ua'));
    h.join('b', 'plaza', { kind: 'guest' }, { x: 4 });
    h.join('g', 'gallery:g1', h.who('ug'));
    // 광장을 30명 채워 둘째 채널을 만든다
    for (let i = 0; i < REALTIME_RULES.roomCapacity - 2; i++) h.join(`f${i}`, 'plaza', { kind: 'guest' }, { x: -20 + (i % 10) * 4, z: -10 + Math.floor(i / 10) * 4 });
    h.join('c2', 'plaza', h.who('uc'));
    expect(h.of('c2', 'welcome')[0]!.instance).toBe(2);
    h.clear();

    h.hub.receive('a', chatMsg(7, '  안녕하세요\n반가워요 '));
    const echoed = h.last('a', 'chat')!;
    expect(echoed).toMatchObject({ cid: 7, m: { pid: 'a', kind: 'member', name: '이름-ua', handle: 'ua', text: '안녕하세요 반가워요' } });
    expect(h.last('b', 'chat')).toEqual({ t: 'chat', m: echoed.m });
    expect(h.of('f0', 'chat')).toHaveLength(1);
    // 다른 채널(광장 2채널)·다른 Room(전시관)으로는 가지 않는다
    expect(h.of('c2', 'chat')).toEqual([]);
    expect(h.of('g', 'chat')).toEqual([]);
    expect(h.hub.stats().chat).toMatchObject({ accepted: 1 });
  });

  it('손님·인증 전 회원·Room 밖·이용 제한 회원은 보낼 수 없다 (읽기는 된다)', () => {
    const h = makeHub();
    h.join('guest', 'plaza');
    h.join('unverified', 'plaza', h.who('u1', { verified: false }), { x: 3 });
    h.join('ok', 'plaza', h.who('u2'), { x: -3 });
    h.hub.connect('outside', h.who('u3'), '10.9.9.9');
    h.hub.receive('guest', chatMsg(1, 'hi'));
    h.hub.receive('unverified', chatMsg(1, 'hi'));
    h.hub.receive('outside', chatMsg(1, 'hi'));
    expect(h.last('guest', 'chatError')).toMatchObject({ cid: 1, code: 'login' });
    expect(h.last('unverified', 'chatError')).toMatchObject({ code: 'verify' });
    expect(h.last('outside', 'chatError')).toMatchObject({ code: 'room' });
    // 인증하면 연결을 다시 맺지 않아도 된다
    h.hub.setVerified('u1');
    h.hub.receive('unverified', chatMsg(2, '이제 됩니다'));
    expect(h.last('guest', 'chat')?.m.text).toBe('이제 됩니다');
    // 운영자의 채팅 제한
    h.hub.setChatRestriction('u2', h.now() + 60_000);
    h.hub.receive('ok', chatMsg(3, '제한 중'));
    expect(h.last('ok', 'chatError')).toMatchObject({ code: 'restricted', retryMs: 60_000 });
    h.hub.setChatRestriction('u2', Infinity);
    h.hub.receive('ok', chatMsg(4, '제한 중'));
    expect(h.last('ok', 'chatError')).toEqual({ t: 'chatError', cid: 4, code: 'restricted' });
    h.hub.setChatRestriction('u2', null);
    h.hub.receive('ok', chatMsg(5, '풀렸어요'));
    expect(h.last('guest', 'chat')?.m.text).toBe('풀렸어요');
    // 빈 글·너무 긴 글
    h.hub.receive('ok', chatMsg(6, '   \n  '));
    h.hub.receive('ok', chatMsg(7, '가'.repeat(CHAT_RULES.maxChars + 1)));
    expect(h.of('ok', 'chatError').slice(-2).map((e) => e.code)).toEqual(['invalid', 'invalid']);
  });

  it('보내기 한도: 한꺼번에 3개 뒤로 1초에 하나, 1분에 20개. 같은 글 되풀이와 도배를 막는다', () => {
    const h = makeHub();
    h.join('a', 'plaza', h.who('ua'));
    for (let i = 1; i <= 4; i++) h.hub.receive('a', chatMsg(i, `글 ${i}`));
    expect(h.of('a', 'chat')).toHaveLength(3);
    expect(h.last('a', 'chatError')).toMatchObject({ cid: 4, code: 'rate' });
    h.advance(1000);
    h.hub.receive('a', chatMsg(5, '글 5'));
    expect(h.of('a', 'chat')).toHaveLength(4);
    // 1분에 20개
    for (let i = 6; i <= 30; i++) {
      h.advance(1000);
      h.hub.receive('a', chatMsg(i, `서로 다른 글 ${i}`));
    }
    expect(h.of('a', 'chat').length).toBe(CHAT_RULES.perMinute);
    h.advance(60_000);
    // 같은 글을 바로 다시
    h.hub.receive('a', chatMsg(40, '같은 말'));
    h.advance(2000);
    h.hub.receive('a', chatMsg(41, '같은 말'));
    expect(h.last('a', 'chatError')).toMatchObject({ cid: 41, code: 'duplicate' });
    // 사이에 다른 글을 끼워도 5분에 3번까지
    for (const [cid, text] of [
      [42, '다른 말'],
      [43, '같은 말'],
      [44, '또 다른 말'],
      [45, '같은 말'],
      [46, '하나 더'],
      [47, '같은 말'],
    ] as const) {
      h.advance(2000);
      h.hub.receive('a', chatMsg(cid, text));
    }
    expect(h.last('a', 'chatError')).toMatchObject({ cid: 47, code: 'duplicate' });
    expect(h.of('a', 'chat').filter((c) => c.m.text === '같은 말')).toHaveLength(3);
  });

  it('차단 관계인 두 사람은 서로의 글을 받지 않고, 신고 증거는 받은 사람만 찾는다', () => {
    const h = makeHub();
    h.join('a', 'plaza', h.who('ua'));
    h.join('b', 'plaza', h.who('ub'), { x: 4 });
    h.join('c', 'plaza', h.who('uc'), { x: -4 });
    h.hub.setBlocked('ua', 'ub', true);
    h.hub.receive('a', chatMsg(1, '첫 글'));
    h.advance(1500);
    h.hub.receive('a', chatMsg(2, '둘째 글'));
    expect(h.of('b', 'chat')).toEqual([]);
    expect(h.of('c', 'chat').map((m) => m.m.text)).toEqual(['첫 글', '둘째 글']);
    h.hub.receive('b', chatMsg(1, 'b 의 글'));
    expect(h.of('a', 'chat').map((m) => m.m.text)).toEqual(['첫 글', '둘째 글']);
    expect(h.of('c', 'chat').at(-1)!.m.text).toBe('b 의 글');

    const id = h.of('c', 'chat')[1]!.m.id;
    const ev = h.hub.chatEvidence(id, 'uc')!;
    expect(ev.message).toMatchObject({ senderId: 'ua', text: '둘째 글', base: 'plaza', instance: 1 });
    expect(ev.context.map((c) => c.text)).toEqual(['첫 글']);
    // 받지 않은 사람(차단 관계인 b)·보낸 사람 자신은 찾을 수 없다
    expect(h.hub.chatEvidence(id, 'ub')).toBeNull();
    expect(h.hub.chatEvidence(id, 'ua')).toBeNull();
    // 15분이 지나면 서버도 잊는다
    h.advance(CHAT_RULES.evidenceMs + 1);
    h.hub.sweep();
    expect(h.hub.chatEvidence(id, 'uc')).toBeNull();
    expect(h.hub.stats().chat.kept).toBe(0);
    // 차단을 풀면 다시 받는다
    h.hub.setBlocked('ua', 'ub', false);
    h.hub.receive('a', chatMsg(3, '다시'));
    expect(h.last('b', 'chat')?.m.text).toBe('다시');
  });

  it('서버가 들고 있는 글은 채널마다 최근 100개까지다 (밀려난 글은 신고할 수 없다)', () => {
    const h = makeHub();
    h.join('a', 'plaza', h.who('ua'));
    h.join('c', 'plaza', h.who('uc'), { x: 4 });
    for (let i = 0; i < CHAT_RULES.logPerRoom + 5; i++) {
      h.advance(3100);
      h.hub.receive('a', chatMsg(i + 1, `글 ${i}`));
    }
    const got = h.of('c', 'chat');
    expect(got).toHaveLength(CHAT_RULES.logPerRoom + 5);
    expect(h.hub.stats().chat.kept).toBe(CHAT_RULES.logPerRoom);
    expect(h.hub.chatEvidence(got[0]!.m.id, 'uc')).toBeNull();
    expect(h.hub.chatEvidence(got.at(-1)!.m.id, 'uc')).not.toBeNull();
  });

  it('(차단 해제 뒤) 다시 받는다', () => {
    const h = makeHub();
    h.join('a', 'plaza', h.who('ua'));
    h.join('b', 'plaza', h.who('ub'), { x: 4 });
    h.hub.setBlocked('ua', 'ub', true);
    h.hub.setBlocked('ua', 'ub', false);
    h.hub.receive('a', chatMsg(3, '다시'));
    expect(h.last('b', 'chat')?.m.text).toBe('다시');
  });
});

describe('허브의 따라가기 입장권·초대', () => {
  it('입장권은 그 채널에만 넣는다: 친구가 떠났으면 moved, 가득 찼으면 full — 다른 채널에 넣지 않는다', () => {
    const h = makeHub();
    // 광장 1채널 30명(친구 A 포함), 2채널에 B
    h.join('A', 'plaza', h.who('ua'));
    for (let i = 0; i < REALTIME_RULES.roomCapacity - 1; i++) h.join(`f${i}`, 'plaza', { kind: 'guest' }, { x: -20 + (i % 10) * 4, z: -10 + Math.floor(i / 10) * 4 });
    h.join('B', 'plaza', h.who('ub'));
    expect(h.of('B', 'welcome')[0]!.instance).toBe(2);
    expect(h.hub.locate('ua')).toMatchObject({ base: 'plaza', instance: 1, full: true });
    expect(h.hub.issueTicket('ub', 'ua', 'plaza', 1)).toEqual({ ok: false, reason: 'full' });

    // 한 자리가 나면 입장권이 그 자리를 잡는다 — 그사이 들어오는 다른 사람은 2채널로
    h.hub.disconnect('f0');
    const t = h.hub.issueTicket('ub', 'ua', 'plaza', 1);
    expect(t.ok).toBe(true);
    h.join('late', 'plaza', { kind: 'guest' });
    expect(h.last('late', 'welcome')!.instance).toBe(2);
    // B 가 입장권으로 들어간다: 1채널, A 와 같은 곳
    h.go('B', 'plaza', { ticket: (t as { ticket: string }).ticket });
    const w = h.last('B', 'welcome')!;
    expect(w.instance).toBe(1);
    expect(w.players.some((p) => p.id === 'A')).toBe(true);
    // 입장권은 한 번만
    h.go('B', 'plaza', { ticket: (t as { ticket: string }).ticket });
    expect(h.last('B', 'denied')).toMatchObject({ reason: 'expired', follow: true });

    // 친구가 떠난 뒤의 입장권
    const t2 = h.hub.issueTicket('ub', 'ua', 'plaza', 1) as { ticket: string };
    h.go('A', 'gallery:g1');
    expect(h.hub.stats().tickets).toBe(1);
    h.go('B', 'plaza', { ticket: t2.ticket });
    expect(h.last('B', 'denied')).toMatchObject({ reason: 'moved', follow: true, room: 'plaza' });
    // 거절된 입장권은 바로 소모되어 잡아 둔 자리를 놓는다 (만료를 기다리지 않는다)
    expect(h.hub.stats().tickets).toBe(0);
    // 만료된 입장권, 남의 입장권
    const t3 = h.hub.issueTicket('ub', 'ua', 'gallery:g1', 1) as { ticket: string };
    h.advance(FRIEND_RULES.ticketMs + 1);
    h.go('B', 'gallery:g1', { ticket: t3.ticket });
    expect(h.last('B', 'denied')).toMatchObject({ reason: 'expired' });
    const t4 = h.hub.issueTicket('ub', 'ua', 'gallery:g1', 1) as { ticket: string };
    h.join('C', 'plaza', h.who('uc'), { x: 6 });
    h.go('C', 'gallery:g1', { ticket: t4.ticket });
    expect(h.last('C', 'denied')).toMatchObject({ reason: 'expired', follow: true });
    // 다른 Room 이름으로 쓰려 해도 안 된다
    h.go('B', 'plaza', { ticket: t4.ticket });
    expect(h.last('B', 'denied')).toMatchObject({ reason: 'expired' });
  });

  it('다시 들어올 때 바라는 채널(prefer)이 있고 자리가 있으면 그 채널로, 없거나 찼으면 늘 하던 대로', () => {
    const h = makeHub();
    for (let i = 0; i < REALTIME_RULES.roomCapacity; i++) h.join(`f${i}`, 'plaza', { kind: 'guest' }, { x: -20 + (i % 10) * 4, z: -10 + Math.floor(i / 10) * 4 });
    h.join('A', 'plaza', h.who('ua'));
    expect(h.last('A', 'welcome')!.instance).toBe(2);
    h.hub.disconnect('f0');
    // 연결이 끊겼다 다시 들어온 B 가 2채널을 바란다 → 1채널에 자리가 났어도 2채널
    h.join('B', 'plaza', h.who('ub'), { prefer: 2 });
    expect(h.last('B', 'welcome')!.instance).toBe(2);
    // 없는 채널을 바라면 늘 하던 대로 (자리가 있는 앞 채널)
    h.join('C', 'plaza', h.who('uc'), { prefer: 7 });
    expect(h.last('C', 'welcome')!.instance).toBe(1);
    expect(parseClientMessage(enterMsg(1, PLAZA, { prefer: 13 }))).toBeNull();
    expect(parseClientMessage(enterMsg(1, PLAZA, { prefer: 1.5 }))).toBeNull();
  });

  it('초대: 받은 사람의 모든 탭에 가고, 1회용이고, 받은 사람만 답할 수 있고, 2분 뒤 사라진다', () => {
    const h = makeHub();
    h.join('A', 'gallery:g1', h.who('ua'));
    h.join('B1', 'plaza', h.who('ub'));
    h.hub.connect('B2', h.who('ub'), '10.0.0.9');
    h.hub.connect('C', h.who('uc'), '10.0.0.8');
    const place = { kind: 'gallery' as const, label: '봄 정원', channel: 1 };
    const inv = h.hub.invite({ fromId: 'ua', from: { nickname: '가람', handle: 'garam' }, toId: 'ub', base: 'gallery:g1', instance: 1, place })!;
    expect(h.last('B1', 'invite')?.invite).toEqual(inv);
    expect(h.last('B2', 'invite')?.invite).toEqual(inv);
    expect(h.of('C', 'invite')).toEqual([]);
    // 다른 사람은 답할 수 없다
    expect(h.hub.answerInvite(inv.id, 'uc', true, 'C')).toEqual({ ok: false, reason: 'expired' });
    const answer = h.hub.answerInvite(inv.id, 'ub', true, '나래');
    expect(answer.ok).toBe(true);
    expect(h.last('A', 'inviteAnswer')).toMatchObject({ id: inv.id, accepted: true, name: '나래' });
    // 두 탭 모두에서 초대 카드가 사라진다
    expect(h.last('B2', 'inviteGone')).toEqual({ t: 'inviteGone', id: inv.id });
    // 다시 쓸 수 없다
    expect(h.hub.answerInvite(inv.id, 'ub', true, '나래')).toEqual({ ok: false, reason: 'expired' });
    // 입장권으로 같은 채널에
    h.go('B1', 'gallery:g1', { ticket: (answer as { ticket: string }).ticket });
    expect(h.last('B1', 'welcome')!.instance).toBe(1);

    // 만료, 보낸 사람이 떠난 뒤의 수락
    const inv2 = h.hub.invite({ fromId: 'ua', from: { nickname: '가람', handle: 'garam' }, toId: 'uc', base: 'gallery:g1', instance: 1, place })!;
    h.advance(FRIEND_RULES.inviteMs + 1);
    h.hub.sweep();
    expect(h.last('C', 'inviteGone')).toEqual({ t: 'inviteGone', id: inv2.id });
    expect(h.hub.answerInvite(inv2.id, 'uc', true, 'C')).toEqual({ ok: false, reason: 'expired' });
    const inv3 = h.hub.invite({ fromId: 'ua', from: { nickname: '가람', handle: 'garam' }, toId: 'uc', base: 'gallery:g1', instance: 1, place })!;
    h.go('A', 'plaza');
    expect(h.hub.answerInvite(inv3.id, 'uc', true, 'C')).toEqual({ ok: false, reason: 'moved' });
    // 차단하면 둘 사이의 초대를 거둔다
    const inv4 = h.hub.invite({ fromId: 'ua', from: { nickname: '가람', handle: 'garam' }, toId: 'uc', base: 'plaza', instance: 1, place: { kind: 'plaza', label: '메인 광장', channel: 1 } })!;
    h.hub.setBlocked('uc', 'ua', true);
    expect(h.last('C', 'inviteGone')).toEqual({ t: 'inviteGone', id: inv4.id });
    expect(h.hub.stats()).toMatchObject({ invites: 0 });
  });
});

// ── HTTP: 친구 요청·차단·공개 설정 ─────────────────────────
describe('친구 요청과 관계', () => {
  it('요청 → 받은 요청 → 수락 → 친구 목록. 다른 사람에게 보내는 것은 별명·공개 ID·관계 ID 뿐이다', async () => {
    const a = await member('가람', 'garam');
    const b = await member('나래', 'narae');
    const res = await a.client.post('/api/friends/requests', { handle: '@NaRae' });
    expect(res.status).toBe(201);
    const sent = (await res.json()) as FriendRelationDto;
    expect(sent.relation).toBe('outgoing');

    const bList = (await (await b.client.get('/api/friends')).json()) as FriendsDto;
    expect(bList.incoming).toEqual([{ id: sent.id, user: { nickname: '가람', handle: 'garam' }, createdAt: expect.any(String) }]);
    expect(JSON.stringify(bList)).not.toContain(a.id);
    expect(JSON.stringify(bList)).not.toContain(a.email);
    expect(((await (await a.client.get('/api/friends')).json()) as FriendsDto).outgoing).toHaveLength(1);
    expect(await (await a.client.get('/api/friends/relation/narae')).json()).toEqual({ relation: 'outgoing', id: sent.id });
    expect(await (await b.client.get('/api/friends/relation/garam')).json()).toEqual({ relation: 'incoming', id: sent.id });

    // 보낸 사람은 수락할 수 없다
    expect((await a.client.post(`/api/friends/requests/${sent.id}/accept`)).status).toBe(404);
    expect((await b.client.post(`/api/friends/requests/${sent.id}/accept`)).status).toBe(200);
    const aList = (await (await a.client.get('/api/friends')).json()) as FriendsDto;
    expect(aList.friends).toEqual([{ id: sent.id, user: { nickname: '나래', handle: 'narae' }, since: expect.any(String), online: false, place: null }]);
    expect(aList.outgoing).toEqual([]);

    // 친구 끊기 (어느 쪽이든)
    expect((await b.client.delete(`/api/friends/${sent.id}`)).status).toBe(204);
    expect(((await (await a.client.get('/api/friends')).json()) as FriendsDto).friends).toEqual([]);
  });

  it('막는 것: 나에게, 중복 요청, 이미 친구, 공개 ID 없는 보낸 사람, 인증 전·비회원, 운영팀 계정, 없는 사람', async () => {
    const a = await member('가람', 'garam');
    const b = await member('나래', 'narae');
    const unverified = await member('미인증', 'unverified1', { verified: false });
    const noHandle = await signUp(app, { nickname: '이름만' });
    await db.insert(users).values({ email: 'op@example.test', nickname: '운영팀', handle: 'opteam', role: 'operator', avatar: DEFAULT_AVATAR });

    expect(await errorCode(await a.client.post('/api/friends/requests', { handle: 'garam' }))).toBe('BAD_REQUEST');
    expect((await a.client.post('/api/friends/requests', { handle: 'nobody' })).status).toBe(404);
    expect((await a.client.post('/api/friends/requests', { handle: 'opteam' })).status).toBe(404);
    expect(await errorCode(await noHandle.client.post('/api/friends/requests', { handle: 'narae' }))).toBe('HANDLE_REQUIRED');
    expect(await errorCode(await unverified.client.post('/api/friends/requests', { handle: 'narae' }))).toBe('EMAIL_NOT_VERIFIED');
    expect((await new Client(app).post('/api/friends/requests', { handle: 'narae' })).status).toBe(401);
    expect((await new Client(app).get('/api/friends')).status).toBe(401);

    const first = (await (await a.client.post('/api/friends/requests', { handle: 'narae' })).json()) as FriendRelationDto;
    expect(await errorCode(await a.client.post('/api/friends/requests', { handle: 'narae' }))).toBe('ALREADY_REQUESTED');
    // 인증 전 회원은 받은 요청을 수락할 수 없다
    const toUnverified = (await (await a.client.post('/api/friends/requests', { handle: 'unverified1' })).json()) as FriendRelationDto;
    expect(await errorCode(await unverified.client.post(`/api/friends/requests/${toUnverified.id}/accept`))).toBe('EMAIL_NOT_VERIFIED');
    // 상대가 먼저 보낸 요청이 있으면 내 요청이 곧 수락이다
    expect(await (await b.client.post('/api/friends/requests', { handle: 'garam' })).json()).toEqual({ relation: 'friends', id: first.id });
    expect(await errorCode(await a.client.post('/api/friends/requests', { handle: 'narae' }))).toBe('ALREADY_FRIENDS');
    expect(await db.$count(friendships)).toBe(2);
  });

  it('서로 동시에 요청해도 관계는 하나이고, 상대의 수락 없이 친구가 되지 않는다', async () => {
    const a = await member('가람', 'garam');
    const b = await member('나래', 'narae');
    const results = await Promise.all([...Array(4)].flatMap(() => [a.client.post('/api/friends/requests', { handle: 'narae' }), b.client.post('/api/friends/requests', { handle: 'garam' })]));
    expect(results.every((r) => [201, 409].includes(r.status))).toBe(true);
    const rows = await db.select().from(friendships);
    expect(rows).toHaveLength(1);
    // 둘 다 보냈으므로 둘 다 원한 것 — 친구
    expect(rows[0]!.status).toBe('accepted');

    const c = await member('다솜', 'dasom');
    await Promise.all([...Array(6)].map(() => a.client.post('/api/friends/requests', { handle: 'dasom' })));
    const pending = await db.select().from(friendships).where(eq(friendships.requestedBy, a.id));
    expect(pending.filter((r) => r.status === 'pending')).toHaveLength(1);
    // 거절하면 지워지고, 다시 보낼 수 있다 (하루 3번까지)
    expect((await c.client.post(`/api/friends/requests/${pending.find((r) => r.status === 'pending')!.id}/decline`)).status).toBe(200);
    expect((await db.select().from(friendships).where(eq(friendships.requestedBy, a.id))).filter((r) => r.status === 'pending')).toHaveLength(0);
  });

  it('요청 빈도 제한: 같은 사람에게 하루 3번, 한 시간 20번', async () => {
    rateLimit.setEnabled(true);
    const a = await member('가람', 'garam');
    const b = await member('나래', 'narae');
    for (let i = 0; i < FRIEND_RULES.samePairPerDay; i++) {
      const sent = (await (await a.client.post('/api/friends/requests', { handle: 'narae' })).json()) as FriendRelationDto;
      expect((await a.client.delete(`/api/friends/requests/${sent.id}`)).status).toBe(204);
    }
    expect((await a.client.post('/api/friends/requests', { handle: 'narae' })).status).toBe(429);
    void b;
  });

  it('차단: 친구 관계·요청을 지우고, 양쪽 모두 새 요청을 막고, 상대에게는 차단했다고 알리지 않는다. 해제하면 다시 요청할 수 있다', async () => {
    const a = await member('가람', 'garam');
    const b = await member('나래', 'narae');
    await befriend(a, b);
    const res = await a.client.post('/api/blocks', { handle: 'narae' });
    expect(res.status).toBe(201);
    const block = (await res.json()) as { id: string; user: { handle: string } };
    expect(block.user).toEqual({ nickname: '나래', handle: 'narae' });
    expect(await db.$count(friendships)).toBe(0);
    expect(await errorCode(await a.client.post('/api/friends/requests', { handle: 'narae' }))).toBe('BLOCKED');
    // 차단당한 쪽: 이유를 알 수 없는 거절
    const blocked = await b.client.post('/api/friends/requests', { handle: 'garam' });
    expect(blocked.status).toBe(403);
    expect(await errorCode(blocked)).toBe('CANNOT_REQUEST');
    expect(await (await b.client.get('/api/friends/relation/garam')).json()).toEqual({ relation: 'none', id: null });
    expect(await (await a.client.get('/api/friends/relation/narae')).json()).toEqual({ relation: 'blocked', id: block.id });
    // 같은 사람을 두 번 차단해도 하나
    await a.client.post('/api/blocks', { handle: 'narae' });
    expect(await db.$count(userBlocks)).toBe(1);
    expect(((await (await a.client.get('/api/blocks')).json()) as { blocks: unknown[] }).blocks).toHaveLength(1);
    expect((await b.client.delete(`/api/blocks/${block.id}`)).status).toBe(404);
    expect((await a.client.delete(`/api/blocks/${block.id}`)).status).toBe(204);
    expect((await a.client.post('/api/friends/requests', { handle: 'narae' })).status).toBe(201);
    // 나를 차단할 수 없다
    expect((await a.client.post('/api/blocks', { handle: 'garam' })).status).toBe(400);
  });

  it('탈퇴(회원 삭제)하면 친구 관계·요청·차단이 함께 지워지고 남은 사람의 목록이 깨지지 않는다', async () => {
    const a = await member('가람', 'garam');
    const b = await member('나래', 'narae');
    const c = await member('다솜', 'dasom');
    await befriend(a, b);
    await c.client.post('/api/friends/requests', { handle: 'garam' });
    await b.client.post('/api/blocks', { handle: 'dasom' });
    await db.delete(users).where(eq(users.id, b.id));
    expect(await db.$count(friendships)).toBe(1);
    expect(await db.$count(userBlocks)).toBe(0);
    const list = (await (await a.client.get('/api/friends')).json()) as FriendsDto;
    expect(list.friends).toEqual([]);
    expect(list.incoming.map((r) => r.user.handle)).toEqual(['dasom']);
  });

  it('공개 설정을 읽고 바꾼다', async () => {
    const a = await member('가람', 'garam');
    expect(await (await a.client.get('/api/me/privacy')).json()).toEqual({ presenceVisible: true, locationShared: true });
    expect(await (await a.client.patch('/api/me/privacy', { locationShared: false })).json()).toEqual({ presenceVisible: true, locationShared: false });
    expect((await a.client.patch('/api/me/privacy', { presenceVisible: 'no' })).status).toBe(400);
  });
});

// ── WebSocket: 접속 상태·따라가기·초대·채팅 ─────────────────
describe('실시간: 접속 상태·따라가기·초대·채팅', () => {
  let server: Server;
  let rt: Realtime;
  let wsBase: string;
  const open: WebSocket[] = [];
  let resumes = 0;
  /** 실시간 서버의 시각을 앞으로 돌린다 (거리 배정의 기간). 테스트가 끝날 때마다 0 으로 */
  let shiftMs = 0;

  beforeAll(async () => {
    server = createServer(getRequestListener(app.fetch));
    rt = attachRealtime(server, { now: () => new Date(Date.now() + shiftMs) });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    wsBase = `ws://127.0.0.1:${(server.address() as AddressInfo).port}${REALTIME_PATH}`;
  });
  afterEach(async () => {
    shiftMs = 0;
    for (const ws of open.splice(0)) ws.terminate();
    for (let i = 0; i < 50 && rt.hub.stats().connections > 0; i++) await new Promise((r) => setTimeout(r, 10));
  });
  afterAll(async () => {
    await rt.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  async function connect(client?: Client) {
    const headers: Record<string, string> = { origin: WEB_ORIGIN };
    if (client) headers.cookie = [...client.cookies].map(([k, v]) => `${k}=${v}`).join('; ');
    const ws = new WebSocket(wsBase, { headers });
    open.push(ws);
    const messages: ServerMessage[] = [];
    const waiters: (() => void)[] = [];
    ws.on('message', (data) => {
      messages.push(JSON.parse(data.toString()) as ServerMessage);
      waiters.splice(0).forEach((w) => w());
    });
    await new Promise<void>((resolve, reject) => {
      ws.on('open', () => resolve());
      ws.on('error', reject);
    });
    const next = async <T extends ServerMessage['t']>(t: T, match: (m: Of<T>) => boolean = () => true, timeoutMs = 2000): Promise<Of<T>> => {
      const until = Date.now() + timeoutMs;
      for (;;) {
        const found = messages.find((m): m is Of<T> => m.t === t && match(m as Of<T>));
        if (found) {
          messages.splice(messages.indexOf(found), 1);
          return found;
        }
        if (Date.now() > until) throw new Error(`${t} 메시지가 오지 않았습니다 (받은 것: ${messages.map((m) => m.t).join(', ') || '없음'})`);
        await Promise.race([new Promise<void>((r) => waiters.push(r)), new Promise((r) => setTimeout(r, 30))]);
      }
    };
    let seq = 0;
    // 탭마다 다른 resume 값 (같으면 같은 손님으로 보고 앞의 것을 내보낸다)
    const resume = RESUME(++resumes);
    const enter = async (room: RoomTarget, over: Record<string, unknown> = {}) => {
      const s = ++seq;
      ws.send(enterMsg(s, room, { resume, ...over }));
      return next('welcome', (m) => m.seq === s).catch(async () => {
        throw new Error('입장의 답이 welcome 이 아닙니다');
      });
    };
    const answer = async (room: RoomTarget, over: Record<string, unknown> = {}) => {
      const s = ++seq;
      ws.send(enterMsg(s, room, { resume, ...over }));
      const until = Date.now() + 2000;
      for (;;) {
        const found = messages.find((m): m is Of<'welcome'> | Of<'denied'> => (m.t === 'welcome' || m.t === 'denied') && m.seq === s);
        if (found) {
          messages.splice(messages.indexOf(found), 1);
          return found;
        }
        if (Date.now() > until) throw new Error('입장의 답이 오지 않았습니다');
        await new Promise((r) => setTimeout(r, 20));
      }
    };
    return { ws, next, enter, answer, messages };
  }
  const settle = async (ms = 60) => new Promise((r) => setTimeout(r, ms));
  const friendsOf = async (c: Client) => (await (await c.get('/api/friends')).json()) as FriendsDto;

  it('친구 목록의 온라인 상태와 있는 곳(채널)은 실시간 연결로 정해지고, 공개 설정을 따른다', async () => {
    const a = await member('가람', 'garam');
    const b = await member('나래', 'narae');
    await befriend(a, b);
    expect((await friendsOf(b.client)).friends[0]).toMatchObject({ online: false, place: null });
    const ca = await connect(a.client);
    await settle();
    // 연결만 있고 아직 어느 장소에도 없다
    expect((await friendsOf(b.client)).friends[0]).toMatchObject({ online: true, place: null });
    await ca.enter(PLAZA);
    expect((await friendsOf(b.client)).friends[0]).toMatchObject({ online: true, place: { kind: 'plaza', label: '메인 광장', channel: 1, followable: true, blocked: null, room: { kind: 'plaza' } } });
    // 새 요청을 받으면 연결된 탭에 "친구 목록이 바뀌었다"가 바로 온다 (무엇이 바뀌었는지는 담지 않는다)
    const c = await member('다솜', 'dasom');
    await c.client.post('/api/friends/requests', { handle: 'garam' });
    expect(await ca.next('social')).toEqual({ t: 'social', kind: 'friends' });
    // 위치를 숨기면 온라인만, 접속 상태를 숨기면 오프라인
    await a.client.patch('/api/me/privacy', { locationShared: false });
    expect((await friendsOf(b.client)).friends[0]).toMatchObject({ online: true, place: null });
    expect(await errorCode(await b.client.post(`/api/friends/${(await friendsOf(b.client)).friends[0]!.id}/follow`))).toBe('LOCATION_HIDDEN');
    await a.client.patch('/api/me/privacy', { presenceVisible: false, locationShared: true });
    expect((await friendsOf(b.client)).friends[0]).toMatchObject({ online: false, place: null });
    expect(await errorCode(await b.client.post(`/api/friends/${(await friendsOf(b.client)).friends[0]!.id}/follow`))).toBe('FRIEND_OFFLINE');
    await a.client.patch('/api/me/privacy', { presenceVisible: true });
    // 로그아웃하면 연결이 끝나 오프라인
    await a.client.post('/api/auth/logout');
    await settle(120);
    expect((await friendsOf(b.client)).friends[0]).toMatchObject({ online: false });
  });

  it('따라가기: 친구가 있는 정확한 채널(2채널)로 들어가 서로 보인다. 친구 아닌 사람·남의 입장권은 안 된다', async () => {
    const a = await member('가람', 'garam');
    const b = await member('나래', 'narae');
    const stranger = await member('낯선', 'stranger');
    const fid = await befriend(a, b);
    // 광장 1채널을 손님 30명으로 채운 뒤 A 가 들어간다 → A 는 2채널
    const fillers = await Promise.all([...Array(REALTIME_RULES.roomCapacity)].map(() => connect()));
    for (const [i, f] of fillers.entries()) await f.enter(PLAZA, { x: -20 + (i % 10) * 4, z: -10 + Math.floor(i / 10) * 4 });
    const ca = await connect(a.client);
    const wa = await ca.enter(PLAZA);
    expect(wa.instance).toBe(2);
    // 1채널에 한 자리를 비운다 — 그래도 B 는 A 가 있는 2채널로 가야 한다
    fillers[0]!.ws.close();
    await settle();
    const cb = await connect(b.client);
    await cb.enter({ kind: 'plaza' });
    expect((await friendsOf(b.client)).friends[0]!.place).toMatchObject({ kind: 'plaza', channel: 2, followable: true });
    const res = await b.client.post(`/api/friends/${fid}/follow`);
    expect(res.status).toBe(200);
    const ticket = (await res.json()) as JoinTicketDto;
    expect(ticket).toMatchObject({ room: { kind: 'plaza' }, channel: 2, label: '메인 광장', category: null });
    const wb = await cb.enter(PLAZA, { ticket: ticket.ticket });
    expect(wb.instance).toBe(2);
    expect(wb.players.map((p) => p.id)).toContain(wa.you.id);
    expect((await ca.next('join')).player.id).toBe(wb.you.id);

    // 친구가 아닌 사람은 따라갈 수 없고, 남의 입장권으로는 들어갈 수 없다
    expect((await stranger.client.post(`/api/friends/${fid}/follow`)).status).toBe(404);
    const t2 = (await (await b.client.post(`/api/friends/${fid}/follow`)).json()) as JoinTicketDto;
    const cs = await connect(stranger.client);
    expect(await cs.answer(PLAZA, { ticket: t2.ticket })).toMatchObject({ t: 'denied', reason: 'expired', follow: true });
  });

  it('따라가기: 친구의 채널이 가득 찼으면 CHANNEL_FULL 이고, 입장권이 잡아 둔 자리는 다른 사람에게 내주지 않는다', async () => {
    const a = await member('가람', 'garam');
    const b = await member('나래', 'narae');
    const c = await member('다솜', 'dasom');
    const fidB = await befriend(a, b);
    const fidC = await befriend(a, c);
    const ca = await connect(a.client);
    await ca.enter(PLAZA);
    const fillers = await Promise.all([...Array(REALTIME_RULES.roomCapacity - 2)].map(() => connect()));
    for (const [i, f] of fillers.entries()) await f.enter(PLAZA, { x: -20 + (i % 10) * 4, z: -10 + Math.floor(i / 10) * 4 });
    // 한 자리 남음 → B 의 입장권이 그 자리를 잡는다
    const ok = (await (await b.client.post(`/api/friends/${fidB}/follow`)).json()) as JoinTicketDto;
    expect(ok.channel).toBe(1);
    // 그사이 손님이 들어와도 잡아 둔 자리는 내주지 않는다 (손님은 2채널로)
    const late = await connect();
    expect((await late.enter(PLAZA)).instance).toBe(2);
    // C 에게는 가득 찬 채널로 보이고, 따라가기는 CHANNEL_FULL — 다른 채널의 입장권을 주지 않는다
    expect((await friendsOf(c.client)).friends[0]!.place).toMatchObject({ channel: 1, followable: false, blocked: 'full' });
    const full = await c.client.post(`/api/friends/${fidC}/follow`);
    expect(full.status).toBe(409);
    expect(await errorCode(full)).toBe('CHANNEL_FULL');
    // B 는 잡아 둔 자리로 들어간다
    const cb = await connect(b.client);
    expect((await cb.enter(PLAZA, { ticket: ok.ticket })).instance).toBe(1);
    // 이제 1채널은 30명: C 가 (입장권 없이) 그냥 들어가면 2채널
    const cc = await connect(c.client);
    expect((await cc.enter(PLAZA)).instance).toBe(2);
    expect(rt.hub.count('plaza')).toBe(REALTIME_RULES.roomCapacity + 2);
  });

  it('초대: 내 채널로 초대 → 친구의 모든 탭에 카드 → 수락하면 그 채널로. 비공개 전시관은 초대할 수 없고, 링크 공개는 된다', async () => {
    const a = await member('가람', 'garam');
    const b = await member('나래', 'narae');
    const fid = await befriend(a, b);
    // 전시관은 한 사람당 하나: 비공개는 A 의 것, 링크 공개·전체 공개는 다른 회원의 것
    const x = await member('엑스', 'xowner');
    const y = await member('와이', 'yowner');
    const priv = await createGallery(a.client, { title: '내 비밀', isPublic: false });
    const unlisted = await createGallery(x.client, { title: '링크만' });
    await x.client.patch(`/api/galleries/${unlisted.id}`, { visibility: 'unlisted' });
    const pub = await createGallery(y.client, { title: '봄 정원' });
    await y.client.upload(pub.id, await makeImage());

    const ca = await connect(a.client);
    const cb1 = await connect(b.client);
    const cb2 = await connect(b.client);
    await cb1.enter(PLAZA);
    // 아직 어디에도 없으면 초대할 수 없다
    expect(await errorCode(await a.client.post(`/api/friends/${fid}/invite`))).toBe('NOT_IN_PLACE');
    // 비공개 전시관: 친구라도 들어갈 권한이 없다
    await ca.enter({ kind: 'gallery', galleryId: priv.id });
    const denied = await a.client.post(`/api/friends/${fid}/invite`);
    expect(denied.status).toBe(403);
    expect(await errorCode(denied)).toBe('PLACE_PRIVATE');
    // 따라가기로도 안 된다 (위치에는 제목도 나오지 않는다)
    expect((await friendsOf(b.client)).friends[0]!.place).toEqual({ kind: 'gallery', label: '전시관', channel: 1, followable: false, blocked: 'private', room: null });
    expect(await errorCode(await b.client.post(`/api/friends/${fid}/follow`))).toBe('PLACE_PRIVATE');
    // 링크 공개: 초대는 된다 (링크를 보내는 것과 같다), 위치 공유로 따라가기는 안 된다
    await ca.enter({ kind: 'gallery', galleryId: unlisted.id });
    expect(await errorCode(await b.client.post(`/api/friends/${fid}/follow`))).toBe('PLACE_PRIVATE');
    expect((await a.client.post(`/api/friends/${fid}/invite`)).status).toBe(201);
    const unlistedInvite = (await cb1.next('invite')).invite;
    expect(unlistedInvite.place).toEqual({ kind: 'gallery', label: '링크만', channel: 1 });
    await b.client.post(`/api/invites/${unlistedInvite.id}/decline`);
    expect((await ca.next('inviteAnswer')).accepted).toBe(false);

    // 전체 공개 전시관으로 초대
    await ca.enter({ kind: 'gallery', galleryId: pub.id });
    const sent = await a.client.post(`/api/friends/${fid}/invite`);
    expect(sent.status).toBe(201);
    const card1 = (await cb1.next('invite', (m) => m.invite.place.label === '봄 정원')).invite;
    const card2 = (await cb2.next('invite', (m) => m.invite.place.label === '봄 정원')).invite;
    expect(card1).toEqual(card2);
    expect(card1).toMatchObject({ from: { nickname: '가람', handle: 'garam' }, place: { kind: 'gallery', label: '봄 정원', channel: 1 } });
    // 다른 사람은 수락할 수 없다
    const other = await member('다솜', 'dasom');
    expect(await errorCode(await other.client.post(`/api/invites/${card1.id}/accept`))).toBe('INVITE_EXPIRED');
    const accepted = await b.client.post(`/api/invites/${card1.id}/accept`);
    expect(accepted.status).toBe(200);
    const ticket = (await accepted.json()) as JoinTicketDto;
    expect(ticket).toMatchObject({ room: { kind: 'gallery', galleryId: pub.id }, channel: 1, label: '봄 정원' });
    // 두 탭 모두 카드를 치운다, 보낸 사람은 답을 받는다
    expect(await cb2.next('inviteGone', (m) => m.id === card1.id)).toEqual({ t: 'inviteGone', id: card1.id });
    expect(await ca.next('inviteAnswer', (m) => m.id === card1.id)).toMatchObject({ id: card1.id, accepted: true, name: '나래' });
    // 같은 초대를 다시 쓸 수 없다
    expect(await errorCode(await b.client.post(`/api/invites/${card1.id}/accept`))).toBe('INVITE_EXPIRED');
    const wb = await cb1.enter(ticket.room, { ticket: ticket.ticket });
    expect(wb).toMatchObject({ room: `gallery:${pub.id}`, instance: 1 });

    // 초대한 뒤 전시관이 비공개로 바뀌면 수락할 수 없다
    await cb1.enter(PLAZA);
    await a.client.post(`/api/friends/${fid}/invite`);
    const card3 = (await cb1.next('invite')).invite;
    await y.client.patch(`/api/galleries/${pub.id}`, { visibility: 'private' });
    expect((await b.client.post(`/api/invites/${card3.id}/accept`)).status).toBe(403);
  });

  it('채팅: 같은 Room 의 같은 채널끼리만 오가고, 서로 다른 Room 은 분리된다. 이름은 서버가 정한다', async () => {
    const a = await member('가람', 'garam');
    const b = await member('나래', 'narae');
    const c = await member('다솜', 'dasom');
    const g = await createGallery(c.client, { title: '다른 방' });
    const ca = await connect(a.client);
    const cb = await connect(b.client);
    const cc = await connect(c.client);
    const guest = await connect();
    await ca.enter(PLAZA);
    await cb.enter(PLAZA, { x: 4 });
    await guest.enter(PLAZA, { x: -4 });
    await cc.enter({ kind: 'gallery', galleryId: g.id });

    ca.ws.send(JSON.stringify({ t: 'chat', cid: 1, text: '<b>안녕</b> 광장!', name: '운영자', handle: 'admin' }));
    const mine = await ca.next('chat');
    expect(mine).toMatchObject({ cid: 1, m: { name: '가람', handle: 'garam', kind: 'member', text: '<b>안녕</b> 광장!' } });
    expect((await cb.next('chat')).m).toEqual(mine.m);
    // 손님은 읽을 수 있지만 쓸 수 없다
    expect((await guest.next('chat')).m.text).toBe('<b>안녕</b> 광장!');
    guest.ws.send(chatMsg(1, '손님도 말할래요'));
    expect(await guest.next('chatError')).toEqual({ t: 'chatError', cid: 1, code: 'login' });
    // 양방향
    cb.ws.send(chatMsg(1, '반가워요'));
    expect((await ca.next('chat')).m).toMatchObject({ name: '나래', text: '반가워요' });
    // 다른 Room 은 분리
    cc.ws.send(chatMsg(1, '전시관에서'));
    await cc.next('chat');
    await settle();
    expect([...ca.messages, ...cb.messages, ...guest.messages].some((m) => m.t === 'chat' && m.m.text === '전시관에서')).toBe(false);
    expect(cc.messages.some((m) => m.t === 'chat' && m.m.text !== '전시관에서')).toBe(false);
    // 회원 ID·이메일은 오가지 않는다
    const wire = JSON.stringify([...ca.messages, mine]);
    expect(wire).not.toContain(a.id);
    expect(wire).not.toContain(a.email);
    // 글은 DB 에 저장되지 않는다
    const tables = (await db.execute(sql`select count(*)::int as n from chat_reports`)).rows as { n: number }[];
    expect(tables[0]!.n).toBe(0);
  });

  it('채팅 신고·차단: 받은 글을 신고하면 그 글과 앞선 글만 증거로 남고, 글로 차단하면 서로의 글을 받지 않는다', async () => {
    const a = await member('가람', 'garam');
    const b = await member('나래', 'narae');
    const c = await member('다솜', 'dasom');
    const ca = await connect(a.client);
    const cb = await connect(b.client);
    const cc = await connect(c.client);
    await ca.enter(PLAZA);
    await cb.enter(PLAZA, { x: 4 });
    await cc.enter({ kind: 'gallery', galleryId: (await createGallery(c.client)).id });
    ca.ws.send(chatMsg(1, '평범한 글'));
    await settle(1100);
    ca.ws.send(chatMsg(2, '나쁜 글'));
    const bad = (await cb.next('chat', (m) => m.m.text === '나쁜 글')).m;
    cb.ws.send(chatMsg(1, '다른 사람 글'));
    await settle();

    // 받지 않은 사람(다른 Room)·보낸 사람 자신은 신고할 수 없다
    expect((await c.client.post('/api/chat/reports', { messageId: bad.id, reason: 'abuse' })).status).toBe(404);
    expect((await a.client.post('/api/chat/reports', { messageId: bad.id, reason: 'abuse' })).status).toBe(404);
    const rep = await b.client.post('/api/chat/reports', { messageId: bad.id, reason: 'abuse', detail: '욕설입니다' });
    expect(rep.status).toBe(201);
    expect(await errorCode(await b.client.post('/api/chat/reports', { messageId: bad.id, reason: 'abuse' }))).toBe('ALREADY_REPORTED');
    const [row] = await db.select().from(chatReports);
    expect(row).toMatchObject({ reportedUserId: a.id, reportedName: '가람', reportedHandle: 'garam', room: 'plaza', channel: 1, roomLabel: '메인 광장', messageBody: '나쁜 글', reason: 'abuse', detail: '욕설입니다' });
    // 증거에는 보낸 사람의 앞선 글만 — 다른 사람의 글은 없다
    expect(row!.context.map((x) => x.text)).toEqual(['평범한 글']);

    // 글로 차단 (공개 ID 를 몰라도)
    const blocked = await b.client.post('/api/blocks', { messageId: bad.id });
    expect(blocked.status).toBe(201);
    ca.ws.send(chatMsg(3, '차단된 뒤의 글'));
    await ca.next('chat', (m) => m.m.text === '차단된 뒤의 글');
    cb.ws.send(chatMsg(2, '차단한 쪽의 글'));
    await cb.next('chat', (m) => m.m.text === '차단한 쪽의 글');
    await settle();
    expect(cb.messages.some((m) => m.t === 'chat' && m.m.text === '차단된 뒤의 글')).toBe(false);
    expect(ca.messages.some((m) => m.t === 'chat' && m.m.text === '차단한 쪽의 글')).toBe(false);
  });

  it('관리자: 채팅 신고를 보고, 이용 제한을 걸면 연결된 채로 바로 채팅이 막히고, 풀면 다시 된다. 모든 조치가 이력에 남는다', async () => {
    const a = await member('가람', 'garam');
    const b = await member('나래', 'narae');
    const admin = await member('관리자', 'boss');
    await db.update(users).set({ role: 'admin' }).where(eq(users.id, admin.id));
    const ca = await connect(a.client);
    const cb = await connect(b.client);
    await ca.enter(PLAZA);
    await cb.enter(PLAZA, { x: 4 });
    ca.ws.send(chatMsg(1, '신고될 글'));
    const msg = (await cb.next('chat')).m;
    const { id: reportId } = (await (await b.client.post('/api/chat/reports', { messageId: msg.id, reason: 'spam' })).json()) as { id: string };

    // 일반 회원은 관리자 API 를 쓸 수 없다
    expect((await b.client.get('/api/admin/chat-reports')).status).toBe(403);
    expect((await b.client.post(`/api/admin/users/${a.id}/restrictions`, { duration: '1d', reason: '도배' })).status).toBe(403);

    const list = (await (await admin.client.get('/api/admin/chat-reports?status=open')).json()) as AdminPage<AdminChatReportRow>;
    expect(list.items[0]).toMatchObject({ id: reportId, reportedName: '가람', reportedUserId: a.id, reportedCount: 1, reportedRestriction: null, body: '신고될 글', roomLabel: '메인 광장', status: 'received', reporterName: '나래' });

    // 이용 제한 (사유 필수) — 신고도 함께 닫는다
    expect((await admin.client.post(`/api/admin/users/${a.id}/restrictions`, { duration: '1d', reason: '' })).status).toBe(400);
    const r = await admin.client.post(`/api/admin/users/${a.id}/restrictions`, { duration: '1d', reason: '광고 도배', reportId });
    expect(r.status).toBe(201);
    const restriction = (await r.json()) as { id: string; endsAt: string };
    ca.ws.send(chatMsg(2, '제한된 뒤'));
    expect(await ca.next('chatError')).toMatchObject({ cid: 2, code: 'restricted' });
    const after = (await (await admin.client.get('/api/admin/chat-reports')).json()) as AdminPage<AdminChatReportRow>;
    expect(after.items[0]).toMatchObject({ status: 'resolved', reportedRestriction: restriction.endsAt });
    // 관리자 계정에는 걸 수 없다
    expect((await admin.client.post(`/api/admin/users/${admin.id}/restrictions`, { duration: '1d', reason: '시험' })).status).toBe(400);
    // 풀기
    expect((await admin.client.post(`/api/admin/restrictions/${restriction.id}/lift`, { reason: '이의 제기 받아들임' })).status).toBe(200);
    ca.ws.send(chatMsg(3, '풀린 뒤'));
    expect((await ca.next('chat', (m) => m.m.text === '풀린 뒤')).cid).toBe(3);

    const actions = await db.select().from(adminActions).orderBy(adminActions.id);
    expect(actions.map((x) => [x.targetType, x.action])).toEqual([
      ['user', 'restrict_chat'],
      ['user', 'lift_restriction'],
    ]);
    // 조치 이력에 글 내용을 남기지 않는다 (이력은 지울 수 없으므로)
    expect(JSON.stringify(actions)).not.toContain('신고될 글');
    // 신고 처리 상태 바꾸기
    expect((await admin.client.patch(`/api/admin/chat-reports/${reportId}`, { status: 'rejected', note: '다시 봄' })).status).toBe(200);
    expect(await db.$count(adminActions)).toBe(3);
  });

  // ── 0.16.1: 따라가기의 정확성 (D-155) — 서버가 아는 실제 채널(hub.locate)까지 비교한다 ──
  /** 서버가 아는 그 회원의 채널 (`<Room 이름>#<인스턴스>`). 어느 채널에도 없으면 null */
  const channelOf = (userId: string) => {
    const at = rt.hub.locate(userId);
    return at ? `${at.base}#${at.instance}` : null;
  };
  const follow = async (c: Client, fid: string) => (await (await c.post(`/api/friends/${fid}/follow`)).json()) as JoinTicketDto;

  it('따라가기 ①⑨⑩: 친구가 자리가 넉넉한 광장 1채널에 있으면 (내가 2채널에 있었고 2채널을 바라더라도) 1채널에 들어가 서로 보이고 채팅이 오간다', async () => {
    const a = await member('가람', 'garam');
    const b = await member('나래', 'narae');
    const fid = await befriend(a, b);
    // A 가 1채널, 손님 29명으로 1채널을 채운 뒤 B 가 들어와 2채널
    const ca = await connect(a.client);
    expect((await ca.enter(PLAZA)).instance).toBe(1);
    const fillers = await Promise.all([...Array(REALTIME_RULES.roomCapacity - 1)].map(() => connect()));
    for (const [i, f] of fillers.entries()) await f.enter(PLAZA, { x: -20 + (i % 10) * 4, z: -10 + Math.floor(i / 10) * 4 });
    const cb = await connect(b.client);
    expect((await cb.enter(PLAZA)).instance).toBe(2);
    // 1채널에 자리가 넉넉해진다 (10명이 나감)
    for (const f of fillers.slice(0, 10)) f.ws.close();
    await settle(120);
    expect(channelOf(a.id)).toBe('plaza#1');
    expect(channelOf(b.id)).toBe('plaza#2');

    const ticket = await follow(b.client, fid);
    expect(ticket).toMatchObject({ room: { kind: 'plaza' }, channel: 1 });
    // 브라우저는 마지막에 있던 채널(2)을 바란다고 함께 보낸다 — 입장권이 앞선다
    const wb = await cb.enter(PLAZA, { ticket: ticket.ticket, prefer: 2 });
    expect(wb).toMatchObject({ room: 'plaza', instance: 1 });
    // 서버가 아는 두 사람의 채널이 같다
    expect(channelOf(b.id)).toBe('plaza#1');
    expect(channelOf(b.id)).toBe(channelOf(a.id));
    // ⑨ 서로 보인다
    const pa = (await ca.next('join', (m) => m.player.kind === 'member')).player;
    expect(pa).toMatchObject({ id: wb.you.id, name: '나래' });
    expect(wb.players.find((p) => p.kind === 'member')).toMatchObject({ name: '가람' });
    // ⑩ 같은 채널에서 채팅이 양쪽으로
    cb.ws.send(chatMsg(1, '따라왔어요'));
    expect((await ca.next('chat')).m).toMatchObject({ name: '나래', text: '따라왔어요', pid: wb.you.id });
    ca.ws.send(chatMsg(1, '어서 와요'));
    expect((await cb.next('chat', (m) => m.m.name === '가람')).m.text).toBe('어서 와요');
    // 친구 목록에도 같은 채널로 나온다
    expect((await friendsOf(a.client)).friends[0]!.place).toMatchObject({ kind: 'plaza', channel: 1 });
    expect((await friendsOf(b.client)).friends[0]!.place).toMatchObject({ kind: 'plaza', channel: 1 });
  });

  it('따라가기 ②: 친구의 채널이 가득 차면 입장권을 주지 않고, 나는 있던 곳에 그대로다 (다른 채널로 옮기지 않는다)', async () => {
    const a = await member('가람', 'garam');
    const b = await member('나래', 'narae');
    const fid = await befriend(a, b);
    const ca = await connect(a.client);
    await ca.enter(PLAZA);
    const fillers = await Promise.all([...Array(REALTIME_RULES.roomCapacity - 1)].map(() => connect()));
    for (const [i, f] of fillers.entries()) await f.enter(PLAZA, { x: -20 + (i % 10) * 4, z: -10 + Math.floor(i / 10) * 4 });
    const g = await createGallery(a.client, { title: '다른 곳' });
    const cb = await connect(b.client);
    await cb.enter({ kind: 'gallery', galleryId: g.id });
    const ticketsBefore = rt.hub.stats().tickets;
    const res = await b.client.post(`/api/friends/${fid}/follow`);
    expect(res.status).toBe(409);
    expect(await errorCode(res)).toBe('CHANNEL_FULL');
    await settle();
    // B 는 광장의 어느 채널에도 들어가지 않았다 (있던 전시관에 그대로), 입장권도 생기지 않았다
    expect(channelOf(b.id)).toBe(`gallery:${g.id}#1`);
    expect(rt.hub.count('plaza')).toBe(REALTIME_RULES.roomCapacity);
    expect(rt.hub.stats().tickets).toBe(ticketsBefore);
  });

  it('따라가기 ③: 친구가 이동한 직후 — 옮기는 중이면 FRIEND_NOWHERE, 입장권을 받은 뒤 떠났으면 moved 로 거절되고 어느 채널에도 들어가지 않는다', async () => {
    const a = await member('가람', 'garam');
    const b = await member('나래', 'narae');
    const fid = await befriend(a, b);
    const g = await createGallery(a.client, { title: '가람의 방' });
    const ca = await connect(a.client);
    const cb = await connect(b.client);
    await ca.enter(PLAZA);
    await cb.enter({ kind: 'gallery', galleryId: g.id });
    // 입장권을 받은 뒤 A 가 다른 곳으로
    const ticket = await follow(b.client, fid);
    expect(ticket.channel).toBe(1);
    await ca.enter({ kind: 'gallery', galleryId: g.id });
    const denied = await cb.answer(PLAZA, { ticket: ticket.ticket });
    expect(denied).toEqual({ t: 'denied', seq: expect.any(Number), reason: 'moved', room: 'plaza', follow: true });
    // 광장의 다른 채널에 넣지 않았다 — B 는 지금 어느 채널에도 없다
    expect(channelOf(b.id)).toBeNull();
    expect(rt.hub.count('plaza')).toBe(0);
    // 다시 따라가면 A 가 지금 있는 곳(전시관)으로
    const again = await follow(b.client, fid);
    expect(again).toMatchObject({ room: { kind: 'gallery', galleryId: g.id }, channel: 1 });
    await cb.enter(again.room, { ticket: again.ticket });
    expect(channelOf(b.id)).toBe(channelOf(a.id));
    // A 가 장면을 옮기는 중(앞 Room 에서 나왔고 아직 들어가지 않음)이면 FRIEND_NOWHERE
    ca.ws.send(JSON.stringify({ t: 'leave' }));
    await settle();
    expect(await errorCode(await b.client.post(`/api/friends/${fid}/follow`))).toBe('FRIEND_NOWHERE');
  });

  it('따라가기 ④: 친구가 로그아웃했으면 FRIEND_OFFLINE, 입장권을 받은 뒤 로그아웃했으면 moved', async () => {
    const a = await member('가람', 'garam');
    const b = await member('나래', 'narae');
    const fid = await befriend(a, b);
    const ca = await connect(a.client);
    const cb = await connect(b.client);
    await ca.enter(PLAZA);
    const ticket = await follow(b.client, fid);
    await a.client.post('/api/auth/logout');
    await settle(150);
    expect(await cb.answer(PLAZA, { ticket: ticket.ticket })).toMatchObject({ t: 'denied', reason: 'moved', follow: true });
    expect(channelOf(b.id)).toBeNull();
    const res = await b.client.post(`/api/friends/${fid}/follow`);
    expect(res.status).toBe(409);
    expect(await errorCode(res)).toBe('FRIEND_OFFLINE');
    expect((await friendsOf(b.client)).friends[0]).toMatchObject({ online: false, place: null });
    void ca;
  });

  it('따라가기 ⑤: 전시 거리 — 친구가 보는 거리 배정의 같은 채널로. 친구가 앞 기간의 배정에 남아 있으면 그 배정의 Room 으로 간다', async () => {
    const a = await member('가람', 'garam');
    const b = await member('나래', 'narae');
    const fid = await befriend(a, b);
    const current = (await (await a.client.get('/api/streets/photo')).json()) as { id: string };
    const ca = await connect(a.client);
    const cb = await connect(b.client);
    await ca.enter({ kind: 'street', assignmentId: current.id }, { x: 0, z: 3, yaw: 0 });
    await cb.enter(PLAZA);
    const t1 = await follow(b.client, fid);
    expect(t1).toMatchObject({ room: { kind: 'street', assignmentId: current.id }, channel: 1, category: 'photo', label: '사진 거리' });
    const w1 = await cb.enter(t1.room, { ticket: t1.ticket, x: 0, z: 3, yaw: 0 });
    expect(w1).toMatchObject({ room: `street:${current.id}`, instance: 1 });
    expect(channelOf(b.id)).toBe(channelOf(a.id));
    expect(w1.players.map((p) => p.name)).toEqual(['가람']);

    // 6시간 경계를 넘긴 친구: 앞 기간의 배정(저장되어 있음)의 Room 에 남아 있다 (D-139). 따라가면 그 Room 으로 — 지금 기간의 Room 이 아니다
    const prev = streetAssignmentId('photo', previousPeriod(new Date()).key);
    const [row] = await db.select().from(streetAssignments).where(eq(streetAssignments.id, current.id));
    await db.insert(streetAssignments).values({ ...row!, id: prev, periodStart: previousPeriod(new Date()).start, periodEnd: previousPeriod(new Date()).end });
    await ca.enter({ kind: 'street', assignmentId: prev }, { x: 0, z: 3, yaw: 0 });
    await cb.enter(PLAZA);
    const t2 = await follow(b.client, fid);
    expect(t2).toMatchObject({ room: { kind: 'street', assignmentId: prev }, channel: 1, category: 'photo' });
    // 그 배정을 받을 수 있어야 같은 건물이 선다
    expect((await b.client.get(`/api/streets/assignments/${encodeURIComponent(prev)}`)).status).toBe(200);
    const w2 = await cb.enter(t2.room, { ticket: t2.ticket, x: 0, z: 3, yaw: 0 });
    expect(w2.room).toBe(`street:${prev}`);
    expect(channelOf(b.id)).toBe(`street:${prev}#1`);
    expect(channelOf(b.id)).toBe(channelOf(a.id));
    // 입장권을 지금 기간의 거리 Room 에 쓰려 하면 거절 (다른 Room 이다)
    const t3 = await follow(b.client, fid);
    expect(await cb.answer({ kind: 'street', assignmentId: current.id }, { ticket: t3.ticket, x: 0, z: 3, yaw: 0 })).toMatchObject({ t: 'denied', reason: 'expired', follow: true });
  });

  it('따라가기 ⑤′: 친구가 두 기간 넘게 같은 거리에 머물면 목록에서 따라갈 수 없다고 보이고(따라가기·초대 모두 거절), 거리에 다시 들어오면 풀린다 (D-158)', async () => {
    const a = await member('가람', 'garam');
    const b = await member('나래', 'narae');
    const fid = await befriend(a, b);
    // 앞 기간의 배정(저장됨)에 친구가 들어가 있다 — 지금은 따라갈 수 있다
    const current = (await (await a.client.get('/api/streets/photo')).json()) as { id: string };
    const prev = streetAssignmentId('photo', previousPeriod(new Date()).key);
    const [row] = await db.select().from(streetAssignments).where(eq(streetAssignments.id, current.id));
    await db.insert(streetAssignments).values({ ...row!, id: prev, periodStart: previousPeriod(new Date()).start, periodEnd: previousPeriod(new Date()).end });
    const ca = await connect(a.client);
    const cb = await connect(b.client);
    await ca.enter({ kind: 'street', assignmentId: prev }, { x: 0, z: 3, yaw: 0 });
    await cb.enter(PLAZA);
    expect((await friendsOf(b.client)).friends[0]!.place).toMatchObject({ kind: 'street', label: '사진 거리', followable: true, blocked: null });

    // 한 기간(6시간)이 더 지났다: 친구는 그 Room 에 그대로 있지만(D-146) 그 배정으로는 새로 들어갈 수 없다
    shiftMs = 6 * 3600_000;
    const place = (await friendsOf(b.client)).friends[0]!.place;
    expect(place).toMatchObject({ kind: 'street', label: '사진 거리', channel: 1, followable: false, blocked: 'stale', room: null });
    const res = await b.client.post(`/api/friends/${fid}/follow`);
    expect(res.status).toBe(409);
    expect(await errorCode(res)).toBe('PLACE_EXPIRED');
    // 그 친구가 나를 그 Room 으로 부를 수도 없다 (비공개 전시관이라는 엉뚱한 안내가 아니다)
    const inv = await a.client.post(`/api/friends/${fid}/invite`);
    expect(inv.status).toBe(409);
    expect(await errorCode(inv)).toBe('INVITE_PLACE_EXPIRED');
    // 나는 있던 곳에 그대로
    expect(channelOf(b.id)).toBe('plaza#1');

    // 친구가 지금 기간의 거리에 다시 들어오면 정상으로 따라간다
    // (API 의 배정은 실제 시각으로 정해지므로 시험 시각의 지금 기간 배정을 저장해 둔다)
    const period = discoveryPeriod(new Date(Date.now() + shiftMs));
    const fresh = streetAssignmentId('photo', period.key);
    await db.insert(streetAssignments).values({ ...row!, id: fresh, periodStart: period.start, periodEnd: period.end }).onConflictDoNothing();
    await ca.enter({ kind: 'street', assignmentId: fresh }, { x: 0, z: 3, yaw: 0 });
    expect((await friendsOf(b.client)).friends[0]!.place).toMatchObject({ followable: true, blocked: null, room: { kind: 'street', assignmentId: fresh } });
    const t = await follow(b.client, fid);
    const w = await cb.enter(t.room, { ticket: t.ticket, x: 0, z: 3, yaw: 0 });
    expect(w.room).toBe(`street:${fresh}`);
    expect(channelOf(b.id)).toBe(channelOf(a.id));
  });

  it('따라가기 ⑥: 전체 공개 전시관 — 채널이 나뉘어 있어도 친구가 있는 채널로', async () => {
    const owner = await member('주인', 'owner1');
    const a = await member('가람', 'garam');
    const b = await member('나래', 'narae');
    const fid = await befriend(a, b);
    const g = await createGallery(owner.client, { title: '공개 전시' });
    await owner.client.upload(g.id, await makeImage());
    const room: RoomTarget = { kind: 'gallery', galleryId: g.id };
    const fillers = await Promise.all([...Array(REALTIME_RULES.roomCapacity)].map(() => connect()));
    for (const [i, f] of fillers.entries()) await f.enter(room, { x: -5 + (i % 6) * 2, z: -7 + Math.floor(i / 6) * 2.5 });
    const ca = await connect(a.client);
    expect((await ca.enter(room)).instance).toBe(2);
    fillers[0]!.ws.close();
    fillers[1]!.ws.close();
    await settle(120);
    const cb = await connect(b.client);
    await cb.enter(PLAZA);
    const ticket = await follow(b.client, fid);
    expect(ticket).toMatchObject({ room, channel: 2, label: '공개 전시' });
    const wb = await cb.enter(room, { ticket: ticket.ticket });
    expect(wb.instance).toBe(2);
    expect(channelOf(b.id)).toBe(`gallery:${g.id}#2`);
    expect(channelOf(a.id)).toBe(`gallery:${g.id}#2`);
    expect((await ca.next('join')).player.id).toBe(wb.you.id);
  });

  it('따라가기 ⑧: 초대를 수락하면 초대한 친구가 있는 채널(2채널)로 들어간다 — 1채널에 자리가 있어도', async () => {
    const a = await member('가람', 'garam');
    const b = await member('나래', 'narae');
    const fid = await befriend(a, b);
    const fillers = await Promise.all([...Array(REALTIME_RULES.roomCapacity)].map(() => connect()));
    for (const [i, f] of fillers.entries()) await f.enter(PLAZA, { x: -20 + (i % 10) * 4, z: -10 + Math.floor(i / 10) * 4 });
    const ca = await connect(a.client);
    expect((await ca.enter(PLAZA)).instance).toBe(2);
    for (const f of fillers.slice(0, 5)) f.ws.close();
    await settle(120);
    const cb = await connect(b.client);
    // B 는 광장 1채널(자리가 난 곳)에 들어와 있다
    expect((await cb.enter(PLAZA)).instance).toBe(1);
    expect((await a.client.post(`/api/friends/${fid}/invite`)).status).toBe(201);
    const card = (await cb.next('invite')).invite;
    expect(card.place).toEqual({ kind: 'plaza', label: '메인 광장', channel: 2 });
    const ticket = (await (await b.client.post(`/api/invites/${card.id}/accept`)).json()) as JoinTicketDto;
    expect(ticket).toMatchObject({ room: { kind: 'plaza' }, channel: 2 });
    const wb = await cb.enter(PLAZA, { ticket: ticket.ticket, prefer: 1 });
    expect(wb.instance).toBe(2);
    expect(channelOf(b.id)).toBe('plaza#2');
    expect(channelOf(a.id)).toBe('plaza#2');
    cb.ws.send(chatMsg(1, '초대 받고 왔어요'));
    expect((await ca.next('chat')).m.text).toBe('초대 받고 왔어요');
  });

  it('따라가기: 한 자리에 두 사람이 동시에 따라가면 한 명만 입장권을 받고, 그 한 명은 그 채널에 들어간다', async () => {
    const owner = await member('주인', 'owner2');
    const a = await member('가람', 'garam');
    const b = await member('나래', 'narae');
    const c = await member('다솜', 'dasom');
    const fidB = await befriend(a, b);
    const fidC = await befriend(a, c);
    // 다른 테스트의 입장권과 섞이지 않게 이 테스트만의 전시관에서 한다
    const g = await createGallery(owner.client, { title: '붐비는 전시' });
    const room: RoomTarget = { kind: 'gallery', galleryId: g.id };
    const ca = await connect(a.client);
    await ca.enter(room);
    const fillers = await Promise.all([...Array(REALTIME_RULES.roomCapacity - 2)].map(() => connect()));
    for (const [i, f] of fillers.entries()) await f.enter(room, { x: -5 + (i % 6) * 2, z: -7 + Math.floor(i / 6) * 2.5 });
    const before = rt.hub.stats().tickets;
    const [rb, rc] = await Promise.all([b.client.post(`/api/friends/${fidB}/follow`), c.client.post(`/api/friends/${fidC}/follow`)]);
    expect([rb.status, rc.status].sort()).toEqual([200, 409]);
    expect(rt.hub.stats().tickets).toBe(before + 1);
    const [winner, wres, loser] = rb.status === 200 ? [b, rb, c] : [c, rc, b];
    const ticket = (await wres.json()) as JoinTicketDto;
    const cw = await connect(winner.client);
    expect((await cw.enter(room, { ticket: ticket.ticket })).instance).toBe(1);
    expect(channelOf(winner.id)).toBe(channelOf(a.id));
    expect(channelOf(loser.id)).toBeNull();
    expect(rt.hub.stats().tickets).toBe(before);
  });

  it('처리한 지 90일이 지난 신고는 글 내용을 지우고, 처리 전 신고는 남긴다', async () => {
    const a = await member('가람', 'garam');
    const base = { reportedUserId: a.id, reportedName: '가람', room: 'plaza', channel: 1, roomLabel: '메인 광장', messageId: 'chat-x', messageAt: new Date(), reason: 'spam' };
    const old = new Date(Date.now() - 91 * 86_400_000);
    await db.insert(chatReports).values([
      { ...base, messageBody: '오래 처리된 글', context: [{ text: '앞 글', at: old.toISOString() }], status: 'resolved', handledAt: old },
      { ...base, messageId: 'chat-y', messageBody: '최근 처리', status: 'rejected', handledAt: new Date() },
      { ...base, messageId: 'chat-z', messageBody: '처리 전', status: 'received' },
    ]);
    expect(await purgeChatEvidence()).toBe(1);
    const rows = await db.select().from(chatReports).orderBy(chatReports.messageId);
    expect(rows.map((r) => [r.messageBody, r.context.length, r.evidencePurgedAt !== null])).toEqual([
      ['', 0, true],
      ['최근 처리', 0, false],
      ['처리 전', 0, false],
    ]);
  });
});
