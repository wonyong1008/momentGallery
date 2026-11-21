// 서버 기동: npm run dev:api
import { serve } from '@hono/node-server';
import { processFileDeletions, purgeWithdrawalHolds } from './account';
import { pruneAnalytics } from './analytics';
import { purgeChatEvidence } from './chatModeration';
import { createApp } from './app';
import { pool } from './db/client';
import { env } from './env';
import { createConsoleMailer, createSmtpMailer, withFallback, type Mailer } from './lib/mailer';
import { createLocalStorage } from './lib/storage';
import { createYouTubeLookup } from './lib/youtube';
import { attachRealtime } from './realtime/socket';

if (env.isProduction && !env.SMTP_HOST) {
  throw new Error('NODE_ENV=production 에서는 SMTP_HOST 가 필요합니다 (콘솔 메일러는 개발 전용).');
}

function createMailer(): Mailer {
  if (!env.SMTP_HOST) return createConsoleMailer();
  const smtp = createSmtpMailer({ host: env.SMTP_HOST, port: env.SMTP_PORT, from: env.MAIL_FROM });
  // 개발 중에는 Mailpit 이 꺼져 있어도 인증·재설정 링크를 콘솔에서 볼 수 있게 한다. 운영에서는 실패를 그대로 남긴다.
  return env.isProduction ? smtp : withFallback(smtp, createConsoleMailer());
}

const storage = createLocalStorage(env.uploadDir);
const app = createApp({ storage, mailer: createMailer(), videos: createYouTubeLookup() });

const server = serve({ fetch: app.fetch, hostname: env.HOST, port: env.PORT }, (info) => {
  console.log(`Gallery Town API — http://${info.address}:${info.port}  (${env.NODE_ENV}, 메일: ${env.SMTP_HOST ? `SMTP ${env.SMTP_HOST}:${env.SMTP_PORT}` : '콘솔 출력'})`);
});

// 실시간 Room: 같은 HTTP 서버가 /api/realtime 의 WebSocket 연결을 받는다 (D-129). 서버 한 대의 메모리에 둔다
const rt = attachRealtime(server as import('node:http').Server);

// 보존 기간이 지난 행동 이벤트 원본과 방문자 소금을 지운다: 켤 때 한 번, 그 뒤 하루에 한 번 (D-107)
const prune = () =>
  pruneAnalytics().then(
    (r) => (r.events || r.salts) && console.log(`[analytics] 보존 기간이 지난 이벤트 ${r.events}건, 소금 ${r.salts}개를 지웠습니다`),
    (err: unknown) => console.error('[analytics] 정리 실패:', err),
  );
// 처리한 지 90일이 지난 채팅 신고의 글 내용도 함께 지운다 (D-152)
const purgeChat = () =>
  purgeChatEvidence().then(
    (n) => n && console.log(`[chat] 보존 기간이 지난 채팅 신고 증거 ${n}건을 지웠습니다`),
    (err: unknown) => console.error('[chat] 신고 증거 정리 실패:', err),
  );
// 탈퇴한 회원의 파일 가운데 지우지 못하고 남은 것을 다시 지운다 (D-173)
const retryFiles = () =>
  processFileDeletions(storage).then(
    (n) => n && console.error(`[storage] 탈퇴 회원의 파일 ${n}개를 아직 지우지 못했습니다 (다음에 다시)`),
    (err: unknown) => console.error('[storage] 남은 파일 정리 실패:', err),
  );
// 기간이 지난 공개 ID 예약(30일)과 탈퇴 회원의 제재 기록을 지운다 (D-175)
const purgeHolds = () =>
  purgeWithdrawalHolds().then(
    (r) => (r.handles || r.restrictions) && console.log(`[account] 기간이 지난 공개 ID 예약 ${r.handles}개, 제재 기록 ${r.restrictions}개를 지웠습니다`),
    (err: unknown) => console.error('[account] 탈퇴 기록 정리 실패:', err),
  );
void prune();
void purgeChat();
void purgeHolds();
setInterval(() => void purgeHolds(), 24 * 3600_000).unref();
void retryFiles();
setInterval(() => void purgeChat(), 24 * 3600_000).unref();
setInterval(() => void retryFiles(), 3600_000).unref();
setInterval(() => void prune(), 24 * 3600_000).unref();

function shutdown() {
  void rt.close();
  server.close(() => {
    void pool.end().finally(() => process.exit(0));
  });
  setTimeout(() => process.exit(0), 3000).unref();
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
