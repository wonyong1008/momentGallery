import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { env } from '../env';
import * as schema from './schema';

export const pool = new pg.Pool({ connectionString: env.DATABASE_URL, max: 10 });

// DB 가 재시작되거나 연결이 끊기면 풀이 유휴 연결의 오류를 'error' 이벤트로 알린다.
// 받는 곳이 없으면 Node 가 프로세스를 죽이므로 기록만 남긴다. 풀은 끊긴 연결을 버리고 다음 요청 때 새로 연결한다.
pool.on('error', (err) => {
  console.error('[db] 유휴 연결이 끊겼습니다. 다음 요청에서 다시 연결합니다:', err.message);
});
export const db = drizzle(pool, { schema });

export type Db = typeof db;
/** 트랜잭션 안에서 받는 핸들 */
export type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];
