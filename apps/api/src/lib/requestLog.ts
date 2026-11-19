// 요청 로그: 요청 하나에 한 줄 (메서드, 경로, 상태, 걸린 시간).
// 쿼리 문자열·헤더·본문은 남기지 않는다 — 토큰이나 개인정보가 로그에 섞이지 않게 한다.
import type { MiddlewareHandler } from 'hono';

export function requestLog(write: (line: string) => void = console.log): MiddlewareHandler {
  return async (c, next) => {
    const started = performance.now();
    await next();
    write(`[api] ${c.req.method} ${c.req.path} ${c.res.status} ${Math.round(performance.now() - started)}ms`);
  };
}
