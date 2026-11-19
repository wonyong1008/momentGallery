// DB 가 재시작되거나 연결이 끊겼을 때의 동작
import pg from 'pg';
import { describe, expect, it } from 'vitest';
import { makeTestApp } from './helpers';
import { testDatabaseUrl } from './testDb';

describe('DB 연결 끊김', () => {
  it('유휴 연결이 끊겨도 서버가 죽지 않고 다음 요청에서 다시 연결한다', async () => {
    const { app } = makeTestApp();
    // 풀에 유휴 연결을 하나 만들어 둔다
    expect((await app.request('/api/categories')).status).toBe(200);

    // DB 재시작과 같은 상황: 서버 쪽에서 다른 연결을 모두 끊는다
    const admin = new pg.Client({ connectionString: testDatabaseUrl() });
    await admin.connect();
    await admin.query('select pg_terminate_backend(pid) from pg_stat_activity where datname = current_database() and pid <> pg_backend_pid()');
    await admin.end();
    // 끊긴 유휴 연결이 오류 이벤트를 낼 시간을 준다 (받는 곳이 없으면 여기서 프로세스가 죽는다)
    await new Promise((resolve) => setTimeout(resolve, 400));

    expect((await app.request('/api/categories')).status).toBe(200);
  });
});
