// 테스트 실행 전에 한 번: 테스트 DB 가 없으면 만들고 마이그레이션을 적용한다.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';
import { adminDatabaseUrl, databaseNameOf, testDatabaseUrl } from './testDb';

export default async function setup(): Promise<void> {
  const url = testDatabaseUrl();
  const name = databaseNameOf(url);
  if (!/^[a-z0-9_]+_test$/.test(name)) throw new Error(`테스트 DB 이름은 _test 로 끝나야 합니다: ${name}`);

  const admin = new pg.Client({ connectionString: adminDatabaseUrl() });
  try {
    await admin.connect();
  } catch (err) {
    throw new Error(`PostgreSQL 에 접속할 수 없습니다. 먼저 \`npm run db:up\` 을 실행하세요. (${(err as Error).message})`);
  }
  try {
    const exists = await admin.query('select 1 from pg_database where datname = $1', [name]);
    if (exists.rowCount === 0) await admin.query(`create database "${name}"`);
  } finally {
    await admin.end();
  }

  const pool = new pg.Pool({ connectionString: url, max: 1 });
  try {
    await migrate(drizzle(pool), { migrationsFolder: path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../drizzle') });
  } finally {
    await pool.end();
  }
}
