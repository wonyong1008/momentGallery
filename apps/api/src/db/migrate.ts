// 마이그레이션 실행: npm run db:migrate
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { db, pool } from './client';

export const MIGRATIONS_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../drizzle');

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    await migrate(db, { migrationsFolder: MIGRATIONS_DIR });
    console.log('마이그레이션을 적용했습니다.');
  } finally {
    await pool.end();
  }
}
