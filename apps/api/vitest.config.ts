import { tmpdir } from 'node:os';
import path from 'node:path';
import { defineConfig } from 'vitest/config';
import { testDatabaseUrl } from './test/testDb.ts';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['test/**/*.test.ts'],
    globalSetup: ['./test/globalSetup.ts'],
    // 모든 테스트 파일이 같은 테스트 DB 를 쓰므로 파일 단위로 차례대로 돌린다
    fileParallelism: false,
    testTimeout: 20_000,
    hookTimeout: 30_000,
    // 워커가 src/env.ts 를 읽기 전에 들어가는 값. 루트 .env 보다 우선한다.
    env: {
      NODE_ENV: 'test',
      DATABASE_URL: testDatabaseUrl(),
      // 두 번째 주소는 같은 Wi-Fi 의 기기로 여는 경우 (메일 링크가 요청한 출처를 따르는지 본다)
      WEB_ORIGIN: 'http://localhost:5173,http://192.168.0.10:5173',
      UPLOAD_DIR: path.join(tmpdir(), 'gallery-town-api-test-uploads'),
      SMTP_HOST: '',
    },
  },
});
