// 공개 사용자 검색과 공개 프로필 (D-103). 로그인하지 않아도 쓸 수 있다.
// 다른 사람에게는 @아이디·별명·전체 공개 전시관만 보인다 — 이메일·내부 ID·인증 상태·링크 공개·비공개 전시관은 내보내지 않는다.
import { zValidator } from '@hono/zod-validator';
import { and, asc, count, desc, eq, inArray, like, ne, sql } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';
import { handleQuery, normalizeHandle, type PublicProfileDto, type PublicUserDto } from '@gallery-town/shared';
import { db } from '../db/client';
import { galleries, users } from '../db/schema';
import { toSummary } from '../discovery';
import { areFriends, loadGalleries } from '../galleryData';
import { clientIp } from '../lib/clientIp';
import { notFound } from '../lib/errors';
import { rateLimit } from '../lib/rateLimit';
import type { AppEnv } from '../session';
import { onInvalid } from '../validation';

/** 검색에 나오는 사용자: 공개 ID 가 있는 회원 (운영팀 계정은 빠진다 — 큐레이터 전시는 거리·탐색에서 본다) */
const searchable = and(sql`${users.handle} is not null`, ne(users.role, 'operator'));
// 한 테이블만 고를 때 drizzle 은 열 이름에 테이블을 붙이지 않으므로 하위 질의는 이름을 직접 적는다
const publicGalleryCount = sql<number>`(select count(*)::int from galleries g where g.owner_id = "users"."id" and g.visibility = 'public')`;
const userNotFound = () => notFound('그 공개 ID 의 사용자를 찾을 수 없습니다.');
/** LIKE 의 특수 문자를 글자 그대로 (공개 ID 에는 _ 가 들어갈 수 있다) */
const likeEscape = (text: string) => text.replace(/[\\%_]/g, (m) => `\\${m}`);

export function userRoutes() {
  const app = new Hono<AppEnv>();

  /** @아이디 검색: 앞부분이 맞는 사용자 (정확히 같은 것이 먼저). 최대 10명 */
  app.get('/', zValidator('query', z.object({ q: z.string().max(40) }), onInvalid), async (c) => {
    rateLimit.hit(`user-search:${clientIp(c)}`, 60);
    const q = handleQuery(c.req.valid('query').q);
    if (!q) return c.json({ users: [] as PublicUserDto[] });
    const rows = await db
      .select({ handle: users.handle, nickname: users.nickname, publicGalleryCount })
      .from(users)
      .where(and(searchable, like(users.handle, `${likeEscape(q)}%`)))
      .orderBy(desc(sql`${users.handle} = ${q}`), asc(users.handle))
      .limit(10);
    return c.json({ users: rows.map((r): PublicUserDto => ({ handle: r.handle!, nickname: r.nickname, publicGalleryCount: r.publicGalleryCount })) });
  });

  /**
   * 공개 프로필: 그 사람의 전체 공개 전시관 (최근에 공개한 것부터). 링크 공개·비공개는 서버가 뺀다.
   * 보는 사람이 그 사람의 **수락된 친구**면 친구 공개 전시관도 함께 (D-168). 공개 전시관 수(publicGalleryCount)는 누구에게나 같다
   */
  app.get('/:handle', async (c) => {
    // c.req.param 은 이미 한 번 풀어 준 값이다 — 다시 풀면 '%' 같은 글자에서 500 이 났다
    const handle = normalizeHandle(c.req.param('handle'));
    if (!handleQuery(handle)) throw userNotFound();
    const [user] = await db.select({ id: users.id, handle: users.handle, nickname: users.nickname }).from(users).where(and(searchable, eq(users.handle, handle))).limit(1);
    if (!user) throw userNotFound();
    const viewer = c.get('user');
    const friend = viewer ? await areFriends(viewer.id, user.id) : false;
    const shown = friend ? inArray(galleries.visibility, ['public', 'friends']) : eq(galleries.visibility, 'public');
    const list = await loadGalleries(and(eq(galleries.ownerId, user.id), shown));
    list.sort((a, b) => Date.parse(b.publishedAt ?? b.createdAt) - Date.parse(a.publishedAt ?? a.createdAt));
    const [{ n } = { n: 0 }] = await db.select({ n: count() }).from(galleries).where(and(eq(galleries.ownerId, user.id), eq(galleries.visibility, 'public')));
    const profile: PublicProfileDto = { handle: user.handle!, nickname: user.nickname, publicGalleryCount: n, galleries: list.map(toSummary) };
    return c.json(profile);
  });

  return app;
}
