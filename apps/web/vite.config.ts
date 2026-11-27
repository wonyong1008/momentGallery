import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import type { Plugin } from 'vite';
import { brandTokensCss, headTags, splashCss, splashHtml } from './src/brand/brand.ts';

/**
 * 아뜰(ATEL) 브랜드를 index.html 에 넣는다 (D-178): 제목·공유 미리보기 태그, 색 토큰(`--atel-*`), 그리고 번들을 받기 전부터 보이는 첫 화면.
 * 정의는 src/brand/brand.ts 한 곳이다. 도메인은 정해지지 않았으므로 적어 두지 않는다 — 빌드할 때 PUBLIC_ORIGIN(예: https://example.com)을
 * 주면 공유 미리보기의 주소가 절대 주소로 들어가고, 없으면 주소가 필요한 태그를 뺀다.
 */
function atelBrand(): Plugin {
  return {
    name: 'atel-brand',
    transformIndexHtml: (html) =>
      html
        .replace('<!--atel:head-->', headTags(process.env.PUBLIC_ORIGIN ?? ''))
        .replace('<!--atel:style-->', `<style>${brandTokensCss()}${splashCss()}</style>`)
        .replace('<!--atel:splash-->', splashHtml()),
  };
}

export default defineConfig({
  plugins: [react(), atelBrand()],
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
