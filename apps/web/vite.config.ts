import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    // 기본은 이 컴퓨터에서만 연다. 같은 Wi-Fi 의 휴대폰으로 확인할 때만 `npm run dev:lan`(DEV_HOST=0.0.0.0)으로 연다 —
    // 카페·회사 망에서 개발 서버가 저절로 다른 기기에 보이지 않게 (docs/DEVICE_TESTING.md)
    host: process.env.DEV_HOST ?? '127.0.0.1',
    // API 서버(apps/api)로 넘긴다. 브라우저에는 같은 출처로 보여 세션 쿠키가 그대로 쓰인다.
    // ws: 실시간 연결(/api/realtime 의 WebSocket)도 함께 넘긴다 — 같은 출처라 세션 쿠키와 Origin 이 그대로 간다 (D-129).
    proxy: { '/api': { target: process.env.API_URL ?? 'http://127.0.0.1:8787', changeOrigin: false, ws: true } },
  },
  build: { chunkSizeWarningLimit: 1500 },
  test: { environment: 'node', include: ['src/**/*.test.ts'] },
});
