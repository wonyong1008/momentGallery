// 테스트 전용 데이터베이스 주소. 개발 DB 와 같은 서버에 `gallery_town_test` 를 따로 둔다.
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DEFAULT_DATABASE_URL = 'postgres://gallery_town:gallery_town_dev@127.0.0.1:5432/gallery_town';
export const TEST_DATABASE_NAME = 'gallery_town_test';

function baseDatabaseUrl(): string {
  if (!process.env.DATABASE_URL) {
    const dotenv = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../.env');
    if (existsSync(dotenv)) process.loadEnvFile(dotenv);
  }
  return process.env.DATABASE_URL || DEFAULT_DATABASE_URL;
}

/** TEST_DATABASE_URL 이 있으면 그대로, 없으면 DATABASE_URL 의 DB 이름만 바꿔 쓴다. */
export function testDatabaseUrl(): string {
  if (process.env.TEST_DATABASE_URL) return process.env.TEST_DATABASE_URL;
  const url = new URL(baseDatabaseUrl());
  if (url.pathname === `/${TEST_DATABASE_NAME}`) return url.toString();
  url.pathname = `/${TEST_DATABASE_NAME}`;
  return url.toString();
}

/** 테스트 DB 를 만들 때 접속할 관리용 주소 (같은 서버의 기본 DB) */
export function adminDatabaseUrl(): string {
  const url = new URL(testDatabaseUrl());
  url.pathname = '/postgres';
  return url.toString();
}

export function databaseNameOf(connectionString: string): string {
  return decodeURIComponent(new URL(connectionString).pathname.slice(1));
}
