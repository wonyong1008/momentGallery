// 운영 계정 지정: 가입한 회원을 관리자로 만들거나 일반 회원으로 되돌린다 (D-105).
// 관리자를 만드는 API 는 일부러 두지 않는다 — 서버와 DB 에 직접 접근할 수 있는 사람만 이 스크립트로 바꾼다.
//   npm run admin:grant -- someone@example.com
//   npm run admin:revoke -- someone@example.com
import { and, eq } from 'drizzle-orm';
import { db, pool } from './client';
import { authIdentities, sessions, users } from './schema';

const [mode, rawEmail] = process.argv.slice(2);
const email = rawEmail?.trim().toLowerCase();
if ((mode !== 'grant' && mode !== 'revoke') || !email) {
  console.error('사용법: npm run admin:grant -- <로그인 이메일>  /  npm run admin:revoke -- <로그인 이메일>');
  process.exit(1);
}

try {
  const [identity] = await db
    .select({ userId: authIdentities.userId, role: users.role, nickname: users.nickname })
    .from(authIdentities)
    .innerJoin(users, eq(users.id, authIdentities.userId))
    .where(and(eq(authIdentities.provider, 'email'), eq(authIdentities.providerUserId, email)))
    .limit(1);
  if (!identity) throw new Error(`그 이메일로 가입한 회원이 없습니다: ${email}`);
  if (identity.role === 'operator') throw new Error('운영팀 시스템 계정의 역할은 바꿀 수 없습니다.');
  const role = mode === 'grant' ? 'admin' : 'user';
  await db.update(users).set({ role, updatedAt: new Date() }).where(eq(users.id, identity.userId));
  // 권한을 거둘 때는 열려 있는 세션도 닫는다 (다음 요청부터 바로 일반 회원으로 동작하지만, 확실히 다시 로그인하게 한다)
  if (role === 'user') await db.delete(sessions).where(eq(sessions.userId, identity.userId));
  console.log(`${identity.nickname} (${email}): ${identity.role} → ${role}`);
} catch (err) {
  console.error((err as Error).message);
  process.exitCode = 1;
} finally {
  await pool.end();
}
