// 요청을 보낸 곳의 주소. 요청 제한과 같은 사람의 중복 집계를 거르는 데만 쓰고 DB·로그에는 남기지 않는다.
//
// 리버스 프록시(Caddy 등) 뒤에서는 TCP 상대가 프록시라 모든 사람이 같은 주소로 보인다 — 그러면 로그인 한도와 WebSocket 의
// 주소당 연결 수를 전원이 나눠 쓴다. 그래서 **믿기로 정한 프록시(TRUSTED_PROXIES)에서 온 요청에서만** `X-Forwarded-For` 를 읽는다 (D-163).
// - 믿지 않는 곳에서 온 요청(프록시를 거치지 않고 API 에 바로 온 요청 포함)의 헤더는 무시한다 → 헤더로 다른 사람을 사칭하거나 한도를 피할 수 없다.
// - 헤더는 오른쪽(가장 가까운 홉)부터 읽어, 믿는 프록시를 건너뛴 첫 주소를 쓴다. 사용자가 보낸 왼쪽 값은 믿는 프록시 뒤에 있어도 쓰지 않는다.
// - 주소 모양이 아니면 거기서 멈추고 마지막으로 확인한 홉(믿는 프록시)을 쓴다.
import { BlockList, isIP } from 'node:net';
import { getConnInfo } from '@hono/node-server/conninfo';
import type { Context } from 'hono';

/** `::ffff:1.2.3.4` → `1.2.3.4`. 같은 사람이 두 모양으로 따로 세어지지 않게 */
export function normalizeIp(address: string): string {
  const a = address.trim();
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(a);
  return mapped ? mapped[1]! : a.toLowerCase();
}

/**
 * `TRUSTED_PROXIES` 의 값(쉼표로 나눈 주소 또는 CIDR, 예: `172.30.0.10,10.0.0.0/8,::1`)을 읽는다.
 * 빈 값이면 아무것도 믿지 않는다(기본). 잘못된 값이면 서버를 띄우지 않도록 오류를 던진다.
 */
export function parseTrustedProxies(value: string | undefined): BlockList {
  const list = new BlockList();
  for (const raw of (value ?? '').split(',').map((s) => s.trim()).filter(Boolean)) {
    const [addr, bits] = raw.split('/') as [string, string | undefined];
    const family = isIP(addr);
    if (!family) throw new Error(`TRUSTED_PROXIES: "${raw}" 은(는) 주소나 CIDR 가 아닙니다`);
    const type = family === 4 ? 'ipv4' : 'ipv6';
    if (bits === undefined) {
      list.addAddress(addr, type);
      continue;
    }
    const prefix = Number(bits);
    if (!Number.isInteger(prefix) || prefix < 0 || prefix > (family === 4 ? 32 : 128)) throw new Error(`TRUSTED_PROXIES: "${raw}" 의 길이가 올바르지 않습니다`);
    list.addSubnet(addr, prefix, type);
  }
  return list;
}

const trusts = (list: BlockList, address: string): boolean => {
  const family = isIP(address);
  return family !== 0 && list.check(address, family === 4 ? 'ipv4' : 'ipv6');
};

/**
 * 실제 클라이언트 주소를 정한다 (순수 함수 — 테스트 대상).
 * @param remote TCP 상대 주소 (소켓의 remoteAddress)
 * @param forwardedFor 받은 `X-Forwarded-For` 헤더 (여러 줄이면 이어 붙인 값)
 */
export function resolveClientIp(remote: string | undefined, forwardedFor: string | string[] | undefined, trusted: BlockList): string {
  if (!remote) return 'unknown';
  let current = normalizeIp(remote);
  if (!trusts(trusted, current) || !forwardedFor) return current;
  const hops = (Array.isArray(forwardedFor) ? forwardedFor.join(',') : forwardedFor)
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  // 오른쪽부터: 믿는 프록시가 붙인 값만 따라간다
  for (let i = hops.length - 1; i >= 0; i--) {
    const hop = normalizeIp(hops[i]!);
    if (!isIP(hop)) return current;
    current = hop;
    if (!trusts(trusted, hop)) return hop;
  }
  return current;
}

let trusted = new BlockList();
/** 서버를 띄울 때(env.ts) 한 번 정한다. 테스트는 바꿔 끼울 수 있다 */
export function setTrustedProxies(list: BlockList): void {
  trusted = list;
}
export const trustedProxies = (): BlockList => trusted;

/** Hono 요청의 실제 클라이언트 주소 */
export function clientIp(c: Context): string {
  let remote: string | undefined;
  try {
    remote = getConnInfo(c).remote.address;
  } catch {
    remote = undefined;
  }
  return resolveClientIp(remote, c.req.header('x-forwarded-for'), trusted);
}
