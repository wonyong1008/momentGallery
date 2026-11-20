// 베타 준비 보안 점검(0.17.0)에서 찾은 것의 재현 테스트
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { db } from '../src/db/client';
import { galleries, users } from '../src/db/schema';
import { rateLimit } from '../src/lib/rateLimit';
import { Client, GALLERY_INPUT, createGallery, makeTestApp, resetDb, signUp } from './helpers';

const { app, mails } = makeTestApp();

beforeEach(async () => {
  await resetDb();
  mails.length = 0;
});
afterEach(() => {
  rateLimit.reset();
  rateLimit.setEnabled(false);
});

describe('보안 점검 재현 (0.17.0)', () => {
  it('비밀번호 재설정 메일은 계정마다 시간당 3통 — 여러 주소에서 보내도 그 뒤로는 메일도 새 링크도 없이 같은 204', async () => {
    const { email } = await signUp(app);
    rateLimit.reset();
    rateLimit.setEnabled(true);
    const resetMails = () => mails.filter((m) => m.subject.includes('비밀번호'));
    // (주소·이메일 한도는 분당 5번 — 그 안에서 계정 한도가 먼저 걸리는지 본다)
    for (let i = 0; i < 5; i++) expect((await new Client(app).post('/api/auth/password-reset/request', { email })).status).toBe(204);
    expect(resetMails()).toHaveLength(3);
    // 받은 마지막 링크는 계속 쓸 수 있다 (넘친 요청이 토큰을 지우지 않는다)
    const token = new URL(resetMails()[2]!.text.match(/https?:\/\/\S+/)![0]).searchParams.get('token');
    rateLimit.setEnabled(false);
    expect((await new Client(app).post('/api/auth/password-reset/confirm', { token, newPassword: 'reset-password-123' })).status).toBe(204);
  });

  it("공개 프로필 주소에 '%' 가 있어도 500 이 아니라 404", async () => {
    const res = await new Client(app).get('/api/users/%25');
    expect(res.status).toBe(404);
    const { client } = await signUp(app);
    expect((await client.get('/api/friends/relation/%25')).status).toBe(404);
  });

  it('별명·전시관·작품 제목의 줄바꿈·제어 문자·방향 바꾸기·0폭 글자는 저장하지 않는다', async () => {
    const { client, user } = await signUp(app);
    expect((await client.patch('/api/me', { nickname: ' 운영‮팀​\n관리 ' })).status).toBe(200);
    const [row] = await db.select({ nickname: users.nickname }).from(users).where(eq(users.id, user.id));
    expect(row!.nickname).toBe('운영팀 관리');
    // 보이지 않는 글자만 있는 별명은 빈 값과 같다
    expect((await client.patch('/api/me', { nickname: '​‮​' })).status).toBe(400);

    const g = await createGallery(client, { ...GALLERY_INPUT, title: '제목\r\n둘째⁦줄', description: '첫 줄‮\n\n\n\n둘째 단락\t끝' });
    const [stored] = await db.select({ title: galleries.title, description: galleries.description }).from(galleries).where(eq(galleries.id, g.id));
    expect(stored).toEqual({ title: '제목 둘째줄', description: '첫 줄\n\n둘째 단락 끝' });
  });
});
