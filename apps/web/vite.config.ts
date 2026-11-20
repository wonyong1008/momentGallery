import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    host: true,
    // API 서버(apps/api)로 넘긴다. 브라우저에는 같은 출처로 보여 세션 쿠키가 그대로 쓰인다.
    // ws: 실시간 연결(/api/realtime 의 WebSocket)도 함께 넘긴다 — 같은 출처라 세션 쿠키와 Origin 이 그대로 간다 (D-129).
    proxy: { '/api': { target: process.env.API_URL ?? 'http://127.0.0.1:8787', changeOrigin: false, ws: true } },
  },
  build: { chunkSizeWarningLimit: 1500 },
  test: { environment: 'node', include: ['src/**/*.test.ts'] },
});
