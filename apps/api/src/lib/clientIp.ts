// 요청을 보낸 곳의 주소. 요청 제한과 같은 사람의 중복 집계를 거르는 데만 쓰고 DB·로그에는 남기지 않는다.
import { getConnInfo } from '@hono/node-server/conninfo';
import type { Context } from 'hono';

/** 접속 주소. 프록시 헤더(X-Forwarded-For)는 믿지 않는다 — 운영에서 프록시 뒤에 둘 때 다시 정한다. */
export function clientIp(c: Context): string {
  try {
    return getConnInfo(c).remote.address ?? 'unknown';
  } catch {
    return 'unknown';
  }
}
