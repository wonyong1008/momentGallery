// 베타 준비 보안 점검(0.17.0)에서 찾은 것의 재현 테스트
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { db } from '../src/db/client';
import { galleries, users } from '../src/db/schema';
import { rateLimit } from '../src/lib/rateLimit';
import { Client, GALLERY_INPUT, createGallery, makeImage, makeTestApp, resetDb, signUp } from './helpers';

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

  it('공개 응답에는 주인의 회원 ID(UUID)가 없고 가명(ownerKey)만 — 내 정보의 ownerKey 와 같으면 내 전시관 (D-164)', async () => {
    const owner = await signUp(app);
    const g = await createGallery(owner.client);
    await owner.client.upload(g.id, await makeImage('png'), { title: '하나' });
    const me = (await (await owner.client.get('/api/me')).json()) as { ownerKey: string };
    expect(me.ownerKey).toMatch(/^[A-Za-z0-9_-]{22}$/);
    const guest = new Client(app);
    for (const url of [`/api/galleries/${g.id}`, '/api/galleries', '/api/plaza', '/api/streets/photo', '/api/users/' + (owner.user.handle ?? 'x'), '/api/explore?q=' + encodeURIComponent(g.title)]) {
      const body = await (await guest.get(url)).text();
      expect(body, url).not.toContain(owner.user.id);
    }
    const dto = (await (await guest.get(`/api/galleries/${g.id}`)).json()) as { ownerKey: string; ownerId?: string };
    expect(dto.ownerKey).toBe(me.ownerKey);
    expect(dto.ownerId).toBeUndefined();
    // 다른 회원의 가명과는 다르다
    const other = await signUp(app);
    expect(((await (await other.client.get('/api/me')).json()) as { ownerKey: string }).ownerKey).not.toBe(me.ownerKey);
  });

  it('등록된 관리자 라우트는 모두 손님 401 · 일반 회원(인증 완료) 403 — 새 라우트가 requireAdmin 밖에 생기지 않게', async () => {
    const routes = app.routes.filter((r) => r.path.startsWith('/api/admin/') && r.method !== 'ALL');
    expect(routes.length).toBeGreaterThan(15);
    const member = await signUp(app);
    const guest = new Client(app);
    for (const r of routes) {
      const url = r.path.replace(/:[A-Za-z]+/g, '00000000-0000-4000-8000-000000000000');
      const opts = r.method === 'GET' ? {} : { json: {} };
      const asGuest = await guest.request(r.method, url, opts);
      const asMember = await member.client.request(r.method, url, opts);
      expect(asGuest.status, `${r.method} ${r.path}`).toBe(401);
      expect(asMember.status, `${r.method} ${r.path}`).toBe(403);
    }
  });
});
