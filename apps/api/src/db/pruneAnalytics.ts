// 보존 기간(90일)이 지난 행동 이벤트 원본과 이틀 지난 방문자 소금, 처리한 지 90일이 지난 채팅 신고의 글 내용을 지운다. 서버도 켤 때와 하루에 한 번 같은 일을 한다.
//   npm run analytics:prune
import { pruneAnalytics } from '../analytics';
import { purgeChatEvidence } from '../chatModeration';
import { pool } from './client';

try {
  const r = await pruneAnalytics();
  console.log(`지운 이벤트 ${r.events}건, 소금 ${r.salts}개`);
  // 처리한 지 90일이 지난 채팅 신고의 글 내용 (D-152)
  console.log(`지운 채팅 신고 증거 ${await purgeChatEvidence()}건`);
} finally {
  await pool.end();
}
