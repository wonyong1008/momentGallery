// 서버 기동: npm run dev:api
import { serve } from '@hono/node-server';
import { pruneAnalytics } from './analytics';
import { createApp } from './app';
import { pool } from './db/client';
import { env } from './env';
import { createConsoleMailer, createSmtpMailer, withFallback, type Mailer } from './lib/mailer';
import { createLocalStorage } from './lib/storage';
import { createYouTubeLookup } from './lib/youtube';

if (env.isProduction && !env.SMTP_HOST) {
  throw new Error('NODE_ENV=production 에서는 SMTP_HOST 가 필요합니다 (콘솔 메일러는 개발 전용).');
}

function createMailer(): Mailer {
  if (!env.SMTP_HOST) return createConsoleMailer();
  const smtp = createSmtpMailer({ host: env.SMTP_HOST, port: env.SMTP_PORT, from: env.MAIL_FROM });
  // 개발 중에는 Mailpit 이 꺼져 있어도 인증·재설정 링크를 콘솔에서 볼 수 있게 한다. 운영에서는 실패를 그대로 남긴다.
  return env.isProduction ? smtp : withFallback(smtp, createConsoleMailer());
}

const app = createApp({ storage: createLocalStorage(env.uploadDir), mailer: createMailer(), videos: createYouTubeLookup() });

const server = serve({ fetch: app.fetch, hostname: env.HOST, port: env.PORT }, (info) => {
  console.log(`Gallery Town API — http://${info.address}:${info.port}  (${env.NODE_ENV}, 메일: ${env.SMTP_HOST ? `SMTP ${env.SMTP_HOST}:${env.SMTP_PORT}` : '콘솔 출력'})`);
});

// 보존 기간이 지난 행동 이벤트 원본과 방문자 소금을 지운다: 켤 때 한 번, 그 뒤 하루에 한 번 (D-107)
const prune = () =>
  pruneAnalytics().then(
    (r) => (r.events || r.salts) && console.log(`[analytics] 보존 기간이 지난 이벤트 ${r.events}건, 소금 ${r.salts}개를 지웠습니다`),
    (err: unknown) => console.error('[analytics] 정리 실패:', err),
  );
void prune();
setInterval(() => void prune(), 24 * 3600_000).unref();

function shutdown() {
  server.close(() => {
    void pool.end().finally(() => process.exit(0));
  });
  setTimeout(() => process.exit(0), 3000).unref();
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
