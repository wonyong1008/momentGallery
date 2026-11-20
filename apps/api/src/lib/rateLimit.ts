// 프로세스 메모리에 두는 고정 창(fixed window) 요청 제한.
// 서버를 여러 대 띄우면 서버마다 따로 세므로, 그때는 공용 저장소(예: Redis)로 옮겨야 한다.
import { rateLimited } from './errors';

interface Bucket {
  count: number;
  resetAt: number;
}

const buckets = new Map<string, Bucket>();
let enabled = true;

const MAX_BUCKETS = 50_000;

export const rateLimit = {
  /** 한도를 넘으면 429 오류를 던진다. */
  hit(key: string, limit: number, windowMs = 60_000): void {
    if (!enabled) return;
    const now = Date.now();
    if (buckets.size >= MAX_BUCKETS) {
      for (const [k, b] of buckets) if (b.resetAt <= now) buckets.delete(k);
      // 그래도 가득 차 있으면(공격 상황) 전부 비우기보다 새 키를 거절한다
      if (buckets.size >= MAX_BUCKETS && !buckets.has(key)) throw rateLimited();
    }
    const bucket = buckets.get(key);
    if (!bucket || bucket.resetAt <= now) {
      buckets.set(key, { count: 1, resetAt: now + windowMs });
      return;
    }
    bucket.count += 1;
    if (bucket.count > limit) throw rateLimited();
  },
  /** hit 과 같지만 던지지 않고 허용 여부만 돌려준다 (한도를 넘어도 같은 응답을 줘야 하는 곳 — 가입 여부를 드러내지 않게) */
  allow(key: string, limit: number, windowMs = 60_000): boolean {
    try {
      rateLimit.hit(key, limit, windowMs);
      return true;
    } catch {
      return false;
    }
  },
  reset(): void {
    buckets.clear();
  },
  setEnabled(value: boolean): void {
    enabled = value;
  },
};
