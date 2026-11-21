// 리버스 프록시 뒤의 실제 클라이언트 주소 (D-163, 0.17.1).
// 실제 HTTP 서버를 띄워 TCP 상대(127.0.0.1)를 "프록시"로 믿거나 믿지 않게 바꿔 가며 확인한다.
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { getRequestListener } from '@hono/node-server';
import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { REALTIME_PATH, REALTIME_RULES } from '@gallery-town/shared';
import { db } from '../src/db/client';
import { analyticsEvents } from '../src/db/schema';
import { normalizeIp, parseTrustedProxies, resolveClientIp, setTrustedProxies } from '../src/lib/clientIp';
import { rateLimit } from '../src/lib/rateLimit';
import { attachRealtime, type Realtime } from '../src/realtime/socket';
import { createGallery, makeTestApp, resetDb, signUp, WEB_ORIGIN } from './helpers';

const { app } = makeTestApp();

describe('실제 클라이언트 주소 정하기 (순수 함수)', () => {
  const proxy = parseTrustedProxies('10.0.0.5,172.30.0.0/24,::1');

  it('믿지 않는 곳에서 온 요청의 X-Forwarded-For 는 무시한다 (프록시를 거치지 않고 API 에 바로 온 요청)', () => {
    expect(resolveClientIp('203.0.113.7', '1.2.3.4', proxy)).toBe('203.0.113.7');
    expect(resolveClientIp('203.0.113.7', undefined, proxy)).toBe('203.0.113.7');
    // 아무것도 믿지 않는 기본 설정
    expect(resolveClientIp('10.0.0.5', '1.2.3.4', parseTrustedProxies(''))).toBe('10.0.0.5');
  });

  it('믿는 프록시를 거치면 가장 가까운 믿지 않는 홉 — 사용자가 왼쪽에 끼워 넣은 값은 쓰지 않는다', () => {
    expect(resolveClientIp('10.0.0.5', '198.51.100.9', proxy)).toBe('198.51.100.9');
    // 공격자가 "X-Forwarded-For: 1.1.1.1" 을 보내면 프록시가 오른쪽에 실제 주소를 붙인다
    expect(resolveClientIp('10.0.0.5', '1.1.1.1, 198.51.100.9', proxy)).toBe('198.51.100.9');
    // 프록시가 둘(바깥 CDN 172.30.0.2 → 안쪽 10.0.0.5)이면 그 둘을 건너뛴다
    expect(resolveClientIp('10.0.0.5', '1.1.1.1, 198.51.100.9, 172.30.0.2', proxy)).toBe('198.51.100.9');
    // 헤더가 여러 줄로 온 경우
    expect(resolveClientIp('10.0.0.5', ['1.1.1.1', '198.51.100.9'], proxy)).toBe('198.51.100.9');
  });

  it('주소 모양이 아닌 값에서는 멈추고 마지막으로 확인한 홉을 쓴다, 헤더가 없거나 비면 프록시 주소', () => {
    expect(resolveClientIp('10.0.0.5', 'garbage', proxy)).toBe('10.0.0.5');
    expect(resolveClientIp('10.0.0.5', '198.51.100.9, unknown', proxy)).toBe('10.0.0.5');
    expect(resolveClientIp('10.0.0.5', '', proxy)).toBe('10.0.0.5');
    expect(resolveClientIp('10.0.0.5', undefined, proxy)).toBe('10.0.0.5');
    // 전부 믿는 프록시면 가장 왼쪽(가장 먼 프록시)
    expect(resolveClientIp('10.0.0.5', '172.30.0.9', proxy)).toBe('172.30.0.9');
  });

  it('IPv4 를 담은 IPv6 와 대소문자를 한 모양으로', () => {
    expect(normalizeIp('::ffff:10.0.0.5')).toBe('10.0.0.5');
    expect(resolveClientIp('::ffff:10.0.0.5', '::FFFF:198.51.100.9', proxy)).toBe('198.51.100.9');
    expect(resolveClientIp('::1', '2001:DB8::1', proxy)).toBe('2001:db8::1');
    expect(resolveClientIp(undefined, '1.2.3.4', proxy)).toBe('unknown');
  });

  it('잘못된 설정은 서버를 띄우지 않게 오류', () => {
    expect(() => parseTrustedProxies('not-an-ip')).toThrow();
    expect(() => parseTrustedProxies('10.0.0.0/33')).toThrow();
    expect(() => parseTrustedProxies('10.0.0.1, 2001:db8::/48')).not.toThrow();
  });
});

describe('프록시 뒤의 요청 제한·WebSocket 연결 수·방문자 구분 (실제 서버)', () => {
  let server: Server;
  let rt: Realtime;
  let base: string;
  const open: WebSocket[] = [];

  beforeAll(async () => {
    server = createServer(getRequestListener(app.fetch));
    rt = attachRealtime(server);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    base = `127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  beforeEach(async () => {
    await resetDb();
    rateLimit.reset();
  });
  afterEach(async () => {
    setTrustedProxies(parseTrustedProxies(''));
    rateLimit.setEnabled(false);
    for (const ws of open.splice(0)) ws.terminate();
    for (let i = 0; i < 50 && rt.hub.stats().connections > 0; i++) await new Promise((r) => setTimeout(r, 10));
  });
  afterAll(async () => {
    await rt.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  // 시도마다 다른 이메일 — 같은 이메일의 "주소+이메일" 한도(분당 5)가 아니라 주소 한도(분당 10)를 본다
  let attempt = 0;
  const login = (xff?: string) =>
    fetch(`http://${base}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: WEB_ORIGIN, ...(xff ? { 'x-forwarded-for': xff } : {}) },
      body: JSON.stringify({ email: `nobody${++attempt}@example.test`, password: 'wrong-password-1' }),
    });

  it('믿는 프록시 뒤: 로그인 한도는 실제 주소마다 따로 — 한 사람이 넘쳐도 다른 사람은 들어온다', async () => {
    setTrustedProxies(parseTrustedProxies('127.0.0.1'));
    rateLimit.setEnabled(true);
    for (let i = 0; i < 10; i++) expect((await login('198.51.100.1')).status).toBe(401);
    expect((await login('198.51.100.1')).status).toBe(429);
    // 다른 사람 (프록시가 붙인 주소가 다름)
    expect((await login('198.51.100.2')).status).toBe(401);
    // 넘친 사람이 왼쪽에 다른 주소를 끼워 넣어도 프록시가 붙인 실제 주소로 센다
    expect((await login('203.0.113.50, 198.51.100.1')).status).toBe(429);
  });

  it('프록시를 거치지 않은 요청(믿지 않는 상대): X-Forwarded-For 를 바꿔 가며 보내도 한도를 피하지 못한다', async () => {
    rateLimit.setEnabled(true);
    for (let i = 0; i < 10; i++) expect((await login(`198.51.100.${i + 10}`)).status).toBe(401);
    expect((await login('198.51.100.99')).status).toBe(429);
    expect((await login()).status).toBe(429);
  });

  const connect = (xff?: string) =>
    new Promise<{ ws: WebSocket; closed: number | null }>((resolve) => {
      const ws = new WebSocket(`ws://${base}${REALTIME_PATH}`, { headers: { origin: WEB_ORIGIN, ...(xff ? { 'x-forwarded-for': xff } : {}) } });
      open.push(ws);
      const out = { ws, closed: null as number | null };
      // 거절된 연결은 받은 직후 4007(busy)로 닫힌다. 받아들인 연결은 열린 채로 남는다
      const timer = setTimeout(() => resolve(out), 150);
      ws.on('close', (code) => {
        out.closed = code;
        clearTimeout(timer);
        resolve(out);
      });
      ws.on('error', () => {});
    });

  it('WebSocket 의 주소당 연결 수: 믿는 프록시 뒤에서는 실제 주소마다 40, 다른 주소는 따로', async () => {
    setTrustedProxies(parseTrustedProxies('127.0.0.1'));
    const limit = REALTIME_RULES.connectionsPerAddress;
    for (let i = 0; i < limit; i++) expect((await connect('198.51.100.1')).closed).toBeNull();
    expect((await connect('198.51.100.1')).closed).toBe(4007);
    expect((await connect('198.51.100.2')).closed).toBeNull();
    // 왼쪽에 끼워 넣어도 실제 주소로 센다
    expect((await connect('203.0.113.9, 198.51.100.1')).closed).toBe(4007);
    expect(rt.hub.stats().connections).toBe(limit + 1);
  });

  it('WebSocket 에 프록시를 거치지 않고 바로 오면 헤더와 관계없이 TCP 주소로 센다', async () => {
    const limit = REALTIME_RULES.connectionsPerAddress;
    for (let i = 0; i < limit; i++) expect((await connect(`198.51.100.${i + 1}`)).closed).toBeNull();
    expect((await connect('198.51.100.200')).closed).toBe(4007);
  });

  it('비회원 방문자 구분도 같은 주소 규칙: 프록시 뒤의 다른 두 사람은 방문 2, 헤더만 바꾼 직접 요청은 방문 1', async () => {
    const owner = await signUp(app);
    const gallery = await createGallery(owner.client);
    const enter = (xff: string) =>
      fetch(`http://${base}/api/events`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: WEB_ORIGIN, 'x-forwarded-for': xff },
        body: JSON.stringify({ type: 'gallery_enter', galleryId: gallery.id }),
      }).then((r) => r.json() as Promise<{ counted: boolean }>);
    const visits = async () => (await db.select().from(analyticsEvents).where(eq(analyticsEvents.galleryId, gallery.id))).length;

    setTrustedProxies(parseTrustedProxies('127.0.0.1'));
    expect((await enter('198.51.100.1')).counted).toBe(true);
    expect((await enter('198.51.100.1')).counted).toBe(false); // 같은 사람 30분 안
    expect((await enter('198.51.100.2')).counted).toBe(true);
    expect(await visits()).toBe(2);

    // 믿지 않으면 헤더는 무시되고 모두 127.0.0.1 한 사람
    setTrustedProxies(parseTrustedProxies(''));
    await db.delete(analyticsEvents);
    expect((await enter('198.51.100.3')).counted).toBe(true);
    expect((await enter('198.51.100.4')).counted).toBe(false);
    expect(await visits()).toBe(1);
  });
});
