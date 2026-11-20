// 0.12.0 소셜: 작품 좋아요, 작품 댓글, 전시관 방명록, 주인의 허용 설정, 신고, 관리자 숨김·복원 (D-112~D-118).
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  COMMENT_RULES,
  type AdminActionRow,
  type AdminCommentReportRow,
  type AdminCommentRow,
  type AdminOverviewDto,
  type AdminPage,
  type ArtworkDto,
  type ArtworkSocialDto,
  type CommentDto,
  type CommentPageDto,
  type GalleryDto,
  type LikeResultDto,
} from '@gallery-town/shared';
import { db } from '../src/db/client';
import { analyticsEvents, artworkLikes, comments, galleryDailyStats, users } from '../src/db/schema';
import { rateLimit } from '../src/lib/rateLimit';
import { Client, createGallery, errorCode, makeImage, makeTestApp, resetDb, signUp } from './helpers';

const { app } = makeTestApp();
beforeEach(resetDb);

const json = async <T>(res: Response): Promise<T> => {
  if (!res.ok) throw new Error(`${res.status} ${await res.text()}`);
  return (await res.json()) as T;
};
const anon = () => new Client(app);

async function makeAdmin() {
  const s = await signUp(app, { nickname: '관리자' });
  await db.update(users).set({ role: 'admin' }).where(eq(users.id, s.user.id));
  return s;
}

/** 주인 한 명과 작품 n 점이 걸린 전시관 */
async function ownerGallery(overrides: Record<string, unknown> = {}, artworkCount = 2) {
  const { client, user } = await signUp(app, { nickname: '주인' });
  const gallery = await createGallery(client, overrides);
  const list: ArtworkDto[] = [];
  for (let i = 0; i < artworkCount; i++) list.push(await json<ArtworkDto>(await client.upload(gallery.id, await makeImage('png'), { title: `작품 ${i + 1}` })));
  return { client, user, gallery, artworks: list };
}

const social = async (client: Client, artworkId: string) => json<ArtworkSocialDto>(await client.get(`/api/artworks/${artworkId}/social`));
const commentsOf = async (client: Client, artworkId: string, query = '') => json<CommentPageDto>(await client.get(`/api/artworks/${artworkId}/comments${query}`));
const guestbookOf = async (client: Client, galleryId: string, query = '') => json<CommentPageDto>(await client.get(`/api/galleries/${galleryId}/guestbook${query}`));
const write = (client: Client, artworkId: string, body: string) => client.post(`/api/artworks/${artworkId}/comments`, { body });
const sign = (client: Client, galleryId: string, body: string) => client.post(`/api/galleries/${galleryId}/guestbook`, { body });

describe('작품 좋아요 (1~3)', () => {
  it('누르고 취소하면 수와 내 상태가 바뀌고, 다시 와도 그대로다', async () => {
    const { artworks } = await ownerGallery();
    const a = artworks[0]!.id;
    const { client: fan } = await signUp(app);

    expect(await social(fan, a)).toMatchObject({ likeCount: 0, liked: false, commentCount: 0, viewCount: 0, commentsEnabled: true });
    expect(await json<LikeResultDto>(await fan.put(`/api/artworks/${a}/like`))).toEqual({ liked: true, likeCount: 1 });
    // 다시 방문(새 요청)해도 눌러 둔 상태가 돌아온다
    expect(await social(fan, a)).toMatchObject({ likeCount: 1, liked: true });
    // 다른 사람에게는 수만 보이고 liked 는 false
    const { client: other } = await signUp(app);
    expect(await social(other, a)).toMatchObject({ likeCount: 1, liked: false });
    expect(await json<LikeResultDto>(await other.put(`/api/artworks/${a}/like`))).toEqual({ liked: true, likeCount: 2 });

    expect(await json<LikeResultDto>(await fan.delete(`/api/artworks/${a}/like`))).toEqual({ liked: false, likeCount: 1 });
    expect(await social(fan, a)).toMatchObject({ likeCount: 1, liked: false });
    // 다른 작품의 수는 그대로
    expect((await social(fan, artworks[1]!.id)).likeCount).toBe(0);
  });

  it('같은 사람이 여러 번(동시에도) 눌러도 하나만 남는다', async () => {
    const { artworks } = await ownerGallery();
    const a = artworks[0]!.id;
    const { client: fan } = await signUp(app);
    const results = await Promise.all(Array.from({ length: 6 }, () => fan.put(`/api/artworks/${a}/like`)));
    for (const r of results) expect(r.status).toBe(200);
    await fan.put(`/api/artworks/${a}/like`);
    expect(await db.$count(artworkLikes, eq(artworkLikes.artworkId, a))).toBe(1);
    expect((await social(fan, a)).likeCount).toBe(1);
    // 취소도 여러 번 보내면 한 번과 같다
    await fan.delete(`/api/artworks/${a}/like`);
    expect((await json<LikeResultDto>(await fan.delete(`/api/artworks/${a}/like`))).likeCount).toBe(0);
  });

  it('로그인하지 않으면 수는 보이지만 누를 수 없다', async () => {
    const { artworks } = await ownerGallery();
    const a = artworks[0]!.id;
    const { client: fan } = await signUp(app);
    await fan.put(`/api/artworks/${a}/like`);

    const guest = anon();
    expect(await social(guest, a)).toMatchObject({ likeCount: 1, liked: false });
    const res = await guest.put(`/api/artworks/${a}/like`);
    expect(res.status).toBe(401);
    expect(await errorCode(res)).toBe('UNAUTHORIZED');
    expect((await guest.delete(`/api/artworks/${a}/like`)).status).toBe(401);
    expect((await social(guest, a)).likeCount).toBe(1);
  });

  it('이메일 인증 전의 회원도 좋아요는 누를 수 있다 (댓글은 못 쓴다)', async () => {
    const { artworks } = await ownerGallery();
    const a = artworks[0]!.id;
    const { client } = await signUp(app, {}, { verified: false });
    expect((await client.put(`/api/artworks/${a}/like`)).status).toBe(200);
    const res = await write(client, a, '멋져요');
    expect(res.status).toBe(403);
    expect(await errorCode(res)).toBe('EMAIL_NOT_VERIFIED');
  });

  it('좋아요는 조회·방문 통계를 건드리지 않는다', async () => {
    const { artworks, gallery } = await ownerGallery();
    const { client: fan } = await signUp(app);
    await fan.put(`/api/artworks/${artworks[0]!.id}/like`);
    await write(fan, artworks[0]!.id, '좋아요');
    await sign(fan, gallery.id, '잘 봤습니다');
    expect(await db.$count(analyticsEvents)).toBe(0);
    expect(await db.$count(galleryDailyStats)).toBe(0);
    expect((await social(fan, artworks[0]!.id)).viewCount).toBe(0);
  });

  it('조회 수는 유효 조회만 센 값이다 (좋아요 수와 별개)', async () => {
    const { artworks, gallery } = await ownerGallery();
    const a = artworks[0]!.id;
    const { client: fan } = await signUp(app);
    await fan.post('/api/events', { type: 'gallery_enter', galleryId: gallery.id });
    await fan.post('/api/events', { type: 'artwork_view', galleryId: gallery.id, artworkId: a });
    expect(await social(anon(), a)).toMatchObject({ viewCount: 1, likeCount: 0 });
  });
});

describe('작품 댓글 (4~5, 10, 14~15)', () => {
  it('쓰고, 읽고, 내 댓글을 지운다', async () => {
    const { artworks } = await ownerGallery();
    const a = artworks[0]!.id;
    const { client: fan, user } = await signUp(app, { nickname: '관람객' });
    await fan.patch('/api/me', { handle: 'viewer_1' });

    const res = await write(fan, a, '  색감이 정말 좋네요.  \r\n\r\n\r\n\r\n다음 전시도 기대할게요!  ');
    expect(res.status).toBe(201);
    const created = (await res.json()) as CommentDto;
    // 앞뒤 공백을 떼고 빈 줄은 한 줄까지만
    expect(created.body).toBe('색감이 정말 좋네요.\n\n다음 전시도 기대할게요!');
    expect(created).toMatchObject({ kind: 'artwork', mine: true, canDelete: true, byOwner: false, author: { nickname: '관람객', handle: 'viewer_1' } });
    // 내부 ID·이메일은 어디에도 없다
    const text = JSON.stringify(created);
    expect(text).not.toContain(user.id);
    expect(text).not.toContain(user.email);

    // 로그인하지 않아도 읽을 수 있다. 지울 수는 없다고 나온다
    const page = await commentsOf(anon(), a);
    expect(page).toMatchObject({ enabled: true, total: 1, nextCursor: null });
    expect(page.items[0]).toMatchObject({ id: created.id, mine: false, canDelete: false });
    expect((await social(anon(), a)).commentCount).toBe(1);

    expect((await fan.delete(`/api/comments/${created.id}`)).status).toBe(204);
    expect((await commentsOf(fan, a)).items).toEqual([]);
    expect((await social(fan, a)).commentCount).toBe(0);
    // 이미 지운 글은 없는 것
    expect((await fan.delete(`/api/comments/${created.id}`)).status).toBe(404);
  });

  it('로그인하지 않으면 쓸 수 없고, 빈 글·너무 긴 글은 거절한다', async () => {
    const { artworks } = await ownerGallery();
    const a = artworks[0]!.id;
    expect((await write(anon(), a, '안녕하세요')).status).toBe(401);
    const { client } = await signUp(app);
    expect((await write(client, a, '   \n  ')).status).toBe(400);
    expect((await write(client, a, '가'.repeat(COMMENT_RULES.bodyMax + 1))).status).toBe(400);
    expect((await write(client, a, '가'.repeat(COMMENT_RULES.bodyMax))).status).toBe(201);
    expect((await client.post(`/api/artworks/${a}/comments`, {})).status).toBe(400);
    expect((await write(client, 'a_does_not_exist', '안녕')).status).toBe(404);
  });

  it('요청에 다른 사람의 ID 를 넣어도 작성자는 로그인한 회원이다', async () => {
    const { artworks, user: owner } = await ownerGallery();
    const a = artworks[0]!.id;
    const { client, user } = await signUp(app, { nickname: '진짜작성자' });
    const res = await client.post(`/api/artworks/${a}/comments`, { body: '남의 이름으로?', userId: owner.id, authorId: owner.id, author: { nickname: '주인' } });
    expect(res.status).toBe(201);
    const dto = (await res.json()) as CommentDto;
    expect(dto.author.nickname).toBe('진짜작성자');
    expect(dto.byOwner).toBe(false);
    const [row] = await db.select().from(comments).where(eq(comments.id, dto.id));
    expect(row!.authorId).toBe(user.id);
  });

  it('남의 댓글은 지울 수 없고, 전시관 주인은 지울 수 있다', async () => {
    const { client: owner, artworks } = await ownerGallery();
    const a = artworks[0]!.id;
    const { client: writer } = await signUp(app);
    const { client: stranger } = await signUp(app);
    const c1 = await json<CommentDto>(await write(writer, a, '첫 댓글'));
    const c2 = await json<CommentDto>(await write(writer, a, '둘째 댓글'));

    const res = await stranger.delete(`/api/comments/${c1.id}`);
    expect(res.status).toBe(403);
    expect(await errorCode(res)).toBe('FORBIDDEN');
    expect((await anon().delete(`/api/comments/${c1.id}`)).status).toBe(401);
    expect((await commentsOf(anon(), a)).total).toBe(2);

    // 주인에게는 남의 글도 지울 수 있다고 나온다
    const ownerView = await commentsOf(owner, a);
    expect(ownerView.items.every((c) => c.canDelete && !c.mine)).toBe(true);
    expect((await owner.delete(`/api/comments/${c1.id}`)).status).toBe(204);
    const left = await commentsOf(anon(), a);
    expect(left.items.map((c) => c.id)).toEqual([c2.id]);
    const [row] = await db.select().from(comments).where(eq(comments.id, c1.id));
    expect(row!.deletedBy).toBe('owner');
    expect((await stranger.delete('/api/comments/not-a-uuid')).status).toBe(404);
  });

  it('주인이 쓴 댓글에는 주인 표시가 붙는다', async () => {
    const { client: owner, artworks } = await ownerGallery();
    const dto = await json<CommentDto>(await write(owner, artworks[0]!.id, '와 주셔서 고맙습니다'));
    expect(dto.byOwner).toBe(true);
  });

  it('HTML·스크립트는 글자 그대로 저장되고 그대로 돌아온다 (실행될 형태로 바뀌지 않는다)', async () => {
    const { artworks, gallery } = await ownerGallery();
    const { client } = await signUp(app);
    const evil = '<script>alert(1)</script><img src=x onerror="alert(2)"> &lt;b&gt; "따옴표" \'작은\'';
    const dto = await json<CommentDto>(await write(client, artworks[0]!.id, evil));
    expect(dto.body).toBe(evil);
    const res = await anon().get(`/api/artworks/${artworks[0]!.id}/comments`);
    expect(res.headers.get('content-type')).toContain('application/json');
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(((await res.json()) as CommentPageDto).items[0]!.body).toBe(evil);
    // 제어 문자·보이지 않는 방향 문자는 뺀다
    const hidden = await json<CommentDto>(await sign(client, gallery.id, '안\u0000녕\u202e하세요\u200b'));
    expect(hidden.body).toBe('안녕하세요');
  });

  it('최신순으로 한 쪽씩 읽고, 수는 실제 글 수와 같다', async () => {
    const { artworks } = await ownerGallery();
    const a = artworks[0]!.id;
    const writers = await Promise.all(Array.from({ length: 3 }, () => signUp(app)));
    const ids: string[] = [];
    for (let i = 0; i < 7; i++) ids.push((await json<CommentDto>(await write(writers[i % 3]!.client, a, `댓글 ${i + 1}`))).id);
    const newestFirst = [...ids].reverse();

    const p1 = await commentsOf(anon(), a, '?limit=3');
    expect(p1.items.map((c) => c.id)).toEqual(newestFirst.slice(0, 3));
    expect(p1.total).toBe(7);
    expect(p1.nextCursor).toBeTruthy();
    const p2 = await commentsOf(anon(), a, `?limit=3&cursor=${p1.nextCursor}`);
    expect(p2.items.map((c) => c.id)).toEqual(newestFirst.slice(3, 6));
    const p3 = await commentsOf(anon(), a, `?limit=3&cursor=${p2.nextCursor}`);
    expect(p3.items.map((c) => c.id)).toEqual(newestFirst.slice(6));
    expect(p3.nextCursor).toBeNull();

    // 하나를 지우면 수와 목록이 함께 줄어든다
    await writers[0]!.client.delete(`/api/comments/${ids[0]}`);
    expect((await commentsOf(anon(), a)).total).toBe(6);
    expect((await social(anon(), a)).commentCount).toBe(6);
    expect(await db.$count(comments, eq(comments.artworkId, a))).toBe(7); // 행은 남는다 (지운 표시)

    expect((await anon().get(`/api/artworks/${a}/comments?cursor=zzz`)).status).toBe(400);
    expect((await anon().get(`/api/artworks/${a}/comments?limit=500`)).status).toBe(400);
    // 다른 작품의 댓글과 섞이지 않는다
    expect((await commentsOf(anon(), artworks[1]!.id)).total).toBe(0);
  });
});

describe('작성 빈도·도배 (11)', () => {
  it('한 회원이 1분에 쓸 수 있는 수를 넘으면 429', async () => {
    const { artworks, gallery } = await ownerGallery();
    const { client } = await signUp(app);
    rateLimit.setEnabled(true);
    for (let i = 0; i < COMMENT_RULES.perMinute; i++) {
      const res = i % 2 ? await sign(client, gallery.id, `방명록 ${i}`) : await write(client, artworks[0]!.id, `댓글 ${i}`);
      expect(res.status, `${i}`).toBe(201);
    }
    const res = await write(client, artworks[0]!.id, '하나 더');
    expect(res.status).toBe(429);
    expect(await errorCode(res)).toBe('RATE_LIMITED');
    // 다른 회원은 쓸 수 있다
    const { client: other } = await signUp(app);
    expect((await write(other, artworks[0]!.id, '저는 처음이에요')).status).toBe(201);
  });

  it('같은 곳에 같은 글을 다시 쓰거나, 같은 글을 여러 곳에 되풀이하면 409', async () => {
    const { artworks, gallery } = await ownerGallery({}, 4);
    const { client } = await signUp(app);
    expect((await write(client, artworks[0]!.id, '잘 봤습니다!')).status).toBe(201);
    const again = await write(client, artworks[0]!.id, '  잘 봤습니다!  ');
    expect(again.status).toBe(409);
    expect(await errorCode(again)).toBe('DUPLICATE_COMMENT');
    // 다른 작품에는 같은 글을 몇 번까지는 쓸 수 있다
    expect((await write(client, artworks[1]!.id, '잘 봤습니다!')).status).toBe(201);
    expect((await sign(client, gallery.id, '잘 봤습니다!')).status).toBe(201);
    const spam = await write(client, artworks[2]!.id, '잘 봤습니다!');
    expect(spam.status).toBe(409);
    // 다른 내용은 된다
    expect((await write(client, artworks[2]!.id, '구도가 좋네요')).status).toBe(201);
    // 지우고 다시 써도 같은 글은 안 된다
    const page = await commentsOf(client, artworks[2]!.id);
    await client.delete(`/api/comments/${page.items[0]!.id}`);
    expect((await write(client, artworks[2]!.id, '구도가 좋네요')).status).toBe(409);
  });
});

describe('방명록 (6)', () => {
  it('전시관에 글을 남기고, 읽고, 지운다. 작품 댓글과는 따로다', async () => {
    const { client: owner, gallery, artworks } = await ownerGallery();
    const { client: guest } = await signUp(app, { nickname: '방문자' });
    await guest.patch('/api/me', { handle: 'visitor' });
    const entry = await json<CommentDto>(await sign(guest, gallery.id, '전시관 분위기가 정말 좋네요. 사진 잘 봤습니다!'));
    expect(entry).toMatchObject({ kind: 'guestbook', mine: true, author: { nickname: '방문자', handle: 'visitor' } });
    await write(guest, artworks[0]!.id, '이 작품이 제일 좋아요');

    const page = await guestbookOf(anon(), gallery.id);
    expect(page).toMatchObject({ enabled: true, total: 1 });
    expect(page.items[0]!.body).toBe('전시관 분위기가 정말 좋네요. 사진 잘 봤습니다!');
    expect((await commentsOf(anon(), artworks[0]!.id)).total).toBe(1);

    expect((await sign(anon(), gallery.id, '비회원')).status).toBe(401);
    const { client: stranger } = await signUp(app);
    expect((await stranger.delete(`/api/comments/${entry.id}`)).status).toBe(403);

    // 주인이 답글처럼 남긴 글과 페이지 나누기
    await sign(owner, gallery.id, '들러 주셔서 고맙습니다');
    const p1 = await guestbookOf(anon(), gallery.id, '?limit=1');
    expect(p1.items[0]).toMatchObject({ byOwner: true });
    expect(p1.total).toBe(2);
    const p2 = await guestbookOf(anon(), gallery.id, `?limit=1&cursor=${p1.nextCursor}`);
    expect(p2.items[0]!.id).toBe(entry.id);
    expect(p2.nextCursor).toBeNull();

    expect((await guest.delete(`/api/comments/${entry.id}`)).status).toBe(204);
    expect((await guestbookOf(anon(), gallery.id)).total).toBe(1);
  });

  it('방명록을 남겨도 방문 수는 늘지 않는다', async () => {
    const { gallery } = await ownerGallery();
    const { client: guest } = await signUp(app);
    await guest.post('/api/events', { type: 'gallery_enter', galleryId: gallery.id });
    const before = await db.select().from(galleryDailyStats).where(eq(galleryDailyStats.galleryId, gallery.id));
    expect(before.reduce((n, r) => n + r.visits, 0)).toBe(1);
    const events = await db.$count(analyticsEvents);
    await sign(guest, gallery.id, '잘 보고 갑니다');
    await guestbookOf(guest, gallery.id);
    const after = await db.select().from(galleryDailyStats).where(eq(galleryDailyStats.galleryId, gallery.id));
    expect(after.reduce((n, r) => n + r.visits, 0)).toBe(1);
    expect(await db.$count(analyticsEvents)).toBe(events);
  });
});

describe('주인의 허용 설정 (7)', () => {
  it('댓글을 끄면 새 댓글을 받지 않고 기존 댓글은 가려지지만 지워지지 않는다', async () => {
    const { client: owner, gallery, artworks } = await ownerGallery();
    const a = artworks[0]!.id;
    const { client: fan } = await signUp(app);
    await write(fan, a, '끄기 전의 댓글');
    await sign(fan, gallery.id, '방명록은 그대로');
    expect(gallery).toMatchObject({ commentsEnabled: true, guestbookEnabled: true });

    const off = await json<GalleryDto>(await owner.patch(`/api/galleries/${gallery.id}`, { commentsEnabled: false }));
    expect(off).toMatchObject({ commentsEnabled: false, guestbookEnabled: true });
    const res = await write(fan, a, '이제 못 쓴다');
    expect(res.status).toBe(403);
    expect(await errorCode(res)).toBe('COMMENTS_DISABLED');
    // 주인도 쓸 수 없다 (받지 않는 중)
    expect((await write(owner, a, '주인도')).status).toBe(403);
    expect(await commentsOf(fan, a)).toEqual({ enabled: false, items: [], total: 0, nextCursor: null });
    expect(await social(fan, a)).toMatchObject({ commentCount: 0, commentsEnabled: false });
    // 주인은 기존 댓글을 보고 지울 수 있다
    const ownerView = await commentsOf(owner, a);
    expect(ownerView).toMatchObject({ enabled: false, total: 1 });
    expect((await social(owner, a)).commentCount).toBe(1);
    // 방명록과 좋아요는 그대로 된다
    expect((await guestbookOf(fan, gallery.id)).total).toBe(1);
    expect((await fan.put(`/api/artworks/${a}/like`)).status).toBe(200);

    // 다시 켜면 기존 댓글이 돌아온다
    await owner.patch(`/api/galleries/${gallery.id}`, { commentsEnabled: true });
    expect((await commentsOf(anon(), a)).items[0]!.body).toBe('끄기 전의 댓글');
    expect((await write(fan, a, '다시 열렸네요')).status).toBe(201);
  });

  it('방명록을 끄면 방명록만 닫힌다. 남은 전시관의 설정은 바꿀 수 없다', async () => {
    const { client: owner, gallery, artworks } = await ownerGallery();
    const { client: fan } = await signUp(app);
    await sign(fan, gallery.id, '끄기 전');
    await owner.patch(`/api/galleries/${gallery.id}`, { guestbookEnabled: false });
    const res = await sign(fan, gallery.id, '닫힌 뒤');
    expect(res.status).toBe(403);
    expect(await errorCode(res)).toBe('GUESTBOOK_DISABLED');
    expect((await guestbookOf(fan, gallery.id)).enabled).toBe(false);
    expect((await guestbookOf(owner, gallery.id)).total).toBe(1);
    expect((await write(fan, artworks[0]!.id, '댓글은 된다')).status).toBe(201);
    // 설정을 바꿔도 제목 등 다른 값은 그대로
    const dto = await json<GalleryDto>(await owner.get(`/api/galleries/${gallery.id}`));
    expect(dto.title).toBe(gallery.title);
    // 남의 전시관 설정은 못 바꾼다
    expect((await fan.patch(`/api/galleries/${gallery.id}`, { guestbookEnabled: true })).status).toBe(403);
    expect((await owner.patch(`/api/galleries/${gallery.id}`, { commentsEnabled: 'no' })).status).toBe(400);
  });
});

describe('공개 범위와 숨긴 작품 (8~9)', () => {
  it('비공개 전시관의 좋아요·댓글·방명록은 주인만 볼 수 있다', async () => {
    const { client: owner, gallery, artworks } = await ownerGallery();
    const a = artworks[0]!.id;
    const { client: fan } = await signUp(app);
    const c = await json<CommentDto>(await write(fan, a, '공개일 때 쓴 댓글'));
    await sign(fan, gallery.id, '공개일 때 쓴 방명록');
    await fan.put(`/api/artworks/${a}/like`);
    await owner.patch(`/api/galleries/${gallery.id}`, { visibility: 'private' });

    for (const client of [fan, anon()]) {
      for (const path of [`/api/artworks/${a}/social`, `/api/artworks/${a}/comments`, `/api/galleries/${gallery.id}/guestbook`]) {
        expect((await client.get(path)).status, path).toBe(404);
      }
    }
    expect((await fan.put(`/api/artworks/${a}/like`)).status).toBe(404);
    expect((await write(fan, a, '비공개인데')).status).toBe(404);
    expect((await sign(fan, gallery.id, '비공개인데')).status).toBe(404);
    const { client: reporter } = await signUp(app);
    expect((await reporter.post(`/api/comments/${c.id}/reports`, { reason: 'spam' })).status).toBe(404);
    expect((await reporter.delete(`/api/comments/${c.id}`)).status).toBe(404);
    // 주인은 그대로 본다. 작성자는 자기 글이면 지울 수 있다 (볼 수는 없어도 내 글은 내 것)
    expect((await commentsOf(owner, a)).total).toBe(1);
    expect((await guestbookOf(owner, gallery.id)).total).toBe(1);
    expect((await fan.delete(`/api/comments/${c.id}`)).status).toBe(204);
  });

  it('링크 공개 전시관은 주소를 아는 사람이면 읽고 쓸 수 있다', async () => {
    const { gallery, artworks } = await ownerGallery({ visibility: 'unlisted' });
    const { client: fan } = await signUp(app);
    expect((await write(fan, artworks[0]!.id, '링크로 왔어요')).status).toBe(201);
    expect((await sign(fan, gallery.id, '링크로 왔어요!')).status).toBe(201);
    expect((await commentsOf(anon(), artworks[0]!.id)).total).toBe(1);
    expect((await guestbookOf(anon(), gallery.id)).total).toBe(1);
  });

  it('관리자가 숨긴 작품은 다른 사람이 좋아요·댓글을 보거나 남길 수 없다. 복원하면 돌아온다', async () => {
    const { client: owner, artworks } = await ownerGallery();
    const a = artworks[0]!.id;
    const { client: fan } = await signUp(app);
    await write(fan, a, '숨기기 전');
    await fan.put(`/api/artworks/${a}/like`);
    const { client: admin } = await makeAdmin();
    await json(await admin.post(`/api/admin/artworks/${a}/moderation`, { action: 'hide', reason: '검토 중' }));

    for (const client of [fan, anon()]) {
      expect((await client.get(`/api/artworks/${a}/social`)).status).toBe(404);
      expect((await client.get(`/api/artworks/${a}/comments`)).status).toBe(404);
    }
    expect((await fan.put(`/api/artworks/${a}/like`)).status).toBe(404);
    expect((await fan.delete(`/api/artworks/${a}/like`)).status).toBe(404);
    expect((await write(fan, a, '숨긴 뒤')).status).toBe(404);
    // 주인은 읽을 수는 있지만 남길 수는 없다
    expect((await commentsOf(owner, a)).total).toBe(1);
    const res = await write(owner, a, '주인이');
    expect(res.status).toBe(409);
    expect(await errorCode(res)).toBe('ARTWORK_UNAVAILABLE');
    expect((await owner.put(`/api/artworks/${a}/like`)).status).toBe(409);

    // 복원하면 좋아요와 댓글이 그대로 돌아온다 (보존)
    await json(await admin.post(`/api/admin/artworks/${a}/moderation`, { action: 'restore', reason: '문제 없음' }));
    expect(await social(fan, a)).toMatchObject({ likeCount: 1, liked: true, commentCount: 1 });
  });

  it('주인이 숨긴 작품도 같고, 작품을 지우면 좋아요·댓글도 함께 지워진다', async () => {
    const { client: owner, artworks } = await ownerGallery();
    const a = artworks[0]!.id;
    const { client: fan } = await signUp(app);
    await write(fan, a, '댓글');
    await fan.put(`/api/artworks/${a}/like`);
    await owner.patch(`/api/artworks/${a}`, { hidden: true });
    expect((await fan.get(`/api/artworks/${a}/comments`)).status).toBe(404);
    await owner.patch(`/api/artworks/${a}`, { hidden: false });
    expect((await social(fan, a)).commentCount).toBe(1);

    expect((await owner.delete(`/api/artworks/${a}`)).status).toBe(204);
    expect(await db.$count(comments)).toBe(0);
    expect(await db.$count(artworkLikes)).toBe(0);
    expect((await fan.get(`/api/artworks/${a}/social`)).status).toBe(404);
  });
});

describe('신고와 관리자 조치 (12~13)', () => {
  async function setup() {
    const g = await ownerGallery();
    const { client: writer } = await signUp(app, { nickname: '글쓴이' });
    const { client: reporter } = await signUp(app, { nickname: '신고자' });
    const { client: admin, user: adminUser } = await makeAdmin();
    const comment = await json<CommentDto>(await write(writer, g.artworks[0]!.id, '광고입니다 여기로 오세요'));
    const entry = await json<CommentDto>(await sign(writer, g.gallery.id, '방명록 광고'));
    return { ...g, writer, reporter, admin, adminUser, comment, entry };
  }

  it('댓글과 방명록을 신고한다. 같은 신고는 한 번만, 신고만으로는 숨겨지지 않는다', async () => {
    const { reporter, writer, comment, entry, artworks, gallery, admin } = await setup();
    const res = await reporter.post(`/api/comments/${comment.id}/reports`, { reason: 'spam', detail: '광고 글입니다' });
    expect(res.status).toBe(201);
    expect((await reporter.post(`/api/comments/${entry.id}/reports`, { reason: 'abuse' })).status).toBe(201);
    const dup = await reporter.post(`/api/comments/${comment.id}/reports`, { reason: 'other' });
    expect(dup.status).toBe(409);
    expect(await errorCode(dup)).toBe('ALREADY_REPORTED');

    expect((await anon().post(`/api/comments/${comment.id}/reports`, { reason: 'spam' })).status).toBe(401);
    expect((await writer.post(`/api/comments/${comment.id}/reports`, { reason: 'spam' })).status).toBe(400); // 내 글
    expect((await reporter.post(`/api/comments/${comment.id}/reports`, { reason: 'nope' })).status).toBe(400);
    const { client: unverified } = await signUp(app, {}, { verified: false });
    expect((await unverified.post(`/api/comments/${comment.id}/reports`, { reason: 'spam' })).status).toBe(403);

    // 신고만으로는 그대로 보인다
    expect((await commentsOf(anon(), artworks[0]!.id)).total).toBe(1);
    expect((await guestbookOf(anon(), gallery.id)).total).toBe(1);

    const reports = await json<AdminPage<AdminCommentReportRow>>(await admin.get('/api/admin/comment-reports?status=open'));
    expect(reports.total).toBe(2);
    const r = reports.items.find((x) => x.commentId === comment.id)!;
    expect(r).toMatchObject({ kind: 'artwork', body: '광고입니다 여기로 오세요', authorName: '글쓴이', reporterName: '신고자', reason: 'spam', detail: '광고 글입니다', status: 'received', commentStatus: 'visible', galleryId: gallery.id, artworkId: artworks[0]!.id, artworkTitle: '작품 1' });
    expect((await json<AdminPage<AdminCommentReportRow>>(await admin.get('/api/admin/comment-reports?kind=guestbook'))).items.map((x) => x.commentId)).toEqual([entry.id]);
    const overview = await json<AdminOverviewDto>(await admin.get('/api/admin/overview'));
    expect(overview.openCommentReports).toBe(2);
    expect(overview.social).toEqual({ likes: 0, comments: 1, guestbook: 1, hiddenComments: 0 });
  });

  it('한 사람이 한 시간에 낼 수 있는 신고 수를 넘으면 429', async () => {
    const { reporter, writer, artworks } = await setup();
    const ids: string[] = [];
    for (let i = 0; i <= COMMENT_RULES.reportsPerHour; i++) ids.push((await json<CommentDto>(await write(writer, artworks[1]!.id, `글 ${i}`))).id);
    rateLimit.setEnabled(true);
    for (let i = 0; i < COMMENT_RULES.reportsPerHour; i++) expect((await reporter.post(`/api/comments/${ids[i]}/reports`, { reason: 'spam' })).status).toBe(201);
    expect((await reporter.post(`/api/comments/${ids[COMMENT_RULES.reportsPerHour]}/reports`, { reason: 'spam' })).status).toBe(429);
  });

  it('관리자가 숨기면 누구에게도 보이지 않고 수에서 빠진다. 사유·이력이 남고, 복원하면 돌아온다', async () => {
    const { reporter, writer, admin, adminUser, comment, entry, artworks, gallery, client: owner } = await setup();
    await reporter.post(`/api/comments/${comment.id}/reports`, { reason: 'spam' });

    // 관리자가 아니면 조치할 수 없다
    expect((await writer.post(`/api/admin/comments/${comment.id}/moderation`, { action: 'hide', reason: '광고' })).status).toBe(403);
    expect((await anon().get('/api/admin/comments')).status).toBe(401);
    // 사유는 필수
    expect((await admin.post(`/api/admin/comments/${comment.id}/moderation`, { action: 'hide', reason: ' ' })).status).toBe(400);

    const hidden = await json<{ status: string; resolvedReportIds: string[] }>(await admin.post(`/api/admin/comments/${comment.id}/moderation`, { action: 'hide', reason: '광고성 글', resolveReports: true }));
    expect(hidden.status).toBe('hidden');
    expect(hidden.resolvedReportIds).toHaveLength(1);
    expect((await admin.post(`/api/admin/comments/${comment.id}/moderation`, { action: 'hide', reason: '광고성 글' })).status).toBe(409);

    for (const client of [anon(), writer, owner]) expect((await commentsOf(client, artworks[0]!.id)).total).toBe(0);
    expect((await social(anon(), artworks[0]!.id)).commentCount).toBe(0);
    // 숨긴 글은 신고·삭제 대상으로도 보이지 않는다 (작성자만 자기 글을 지울 수 있다)
    const { client: other } = await signUp(app);
    expect((await other.post(`/api/comments/${comment.id}/reports`, { reason: 'spam' })).status).toBe(404);

    const list = await json<AdminPage<AdminCommentRow>>(await admin.get('/api/admin/comments?status=hidden'));
    expect(list.items).toHaveLength(1);
    expect(list.items[0]).toMatchObject({ id: comment.id, kind: 'artwork', status: 'hidden', moderationReason: '광고성 글', authorName: '글쓴이', galleryId: gallery.id, artworkTitle: '작품 1', openReports: 0 });
    const reports = await json<AdminPage<AdminCommentReportRow>>(await admin.get('/api/admin/comment-reports?status=resolved'));
    expect(reports.items[0]).toMatchObject({ commentId: comment.id, status: 'resolved', commentStatus: 'hidden', handledByName: '관리자', resolutionNote: '광고성 글' });

    // 방명록 글도 같은 방식으로 숨긴다
    await json(await admin.post(`/api/admin/comments/${entry.id}/moderation`, { action: 'hide', reason: '방명록 광고' }));
    expect((await guestbookOf(anon(), gallery.id)).total).toBe(0);

    const restored = await json<{ status: string }>(await admin.post(`/api/admin/comments/${comment.id}/moderation`, { action: 'restore', reason: '다시 확인해 보니 문제 없음' }));
    expect(restored.status).toBe('visible');
    expect((await commentsOf(anon(), artworks[0]!.id)).items[0]!.id).toBe(comment.id);
    expect((await social(anon(), artworks[0]!.id)).commentCount).toBe(1);

    const actions = await json<AdminPage<AdminActionRow>>(await admin.get('/api/admin/actions?targetType=comment'));
    expect(actions.items.map((a) => a.action)).toEqual(['comment_restore', 'comment_hide', 'comment_hide']);
    const first = actions.items[2]!;
    expect(first).toMatchObject({ adminId: adminUser.id, adminName: '관리자', targetType: 'comment', targetId: comment.id, reason: '광고성 글' });
    expect(first.before).toMatchObject({ status: 'visible' });
    expect(first.after).toMatchObject({ status: 'hidden', kind: 'artwork' });
  });

  it('신고를 기각하거나 조치 완료로 닫고, 그 처리도 이력에 남는다', async () => {
    const { reporter, admin, comment, entry } = await setup();
    await reporter.post(`/api/comments/${comment.id}/reports`, { reason: 'spam' });
    await reporter.post(`/api/comments/${entry.id}/reports`, { reason: 'abuse' });
    const open = await json<AdminPage<AdminCommentReportRow>>(await admin.get('/api/admin/comment-reports?status=open'));
    const [a, b] = [open.items.find((r) => r.commentId === comment.id)!, open.items.find((r) => r.commentId === entry.id)!];

    expect((await json<{ status: string }>(await admin.patch(`/api/admin/comment-reports/${a.id}`, { status: 'reviewing' }))).status).toBe('reviewing');
    expect((await json<{ status: string }>(await admin.patch(`/api/admin/comment-reports/${a.id}`, { status: 'rejected', note: '문제 없는 글' }))).status).toBe('rejected');
    expect((await admin.patch(`/api/admin/comment-reports/${a.id}`, { status: 'rejected' })).status).toBe(409);
    expect((await json<{ status: string }>(await admin.patch(`/api/admin/comment-reports/${b.id}`, { status: 'resolved', note: '작성자에게 안내함' }))).status).toBe('resolved');
    expect((await reporter.patch(`/api/admin/comment-reports/${b.id}`, { status: 'rejected' })).status).toBe(403);

    expect((await json<AdminPage<AdminCommentReportRow>>(await admin.get('/api/admin/comment-reports?status=open'))).total).toBe(0);
    // 기각된 뒤에는 같은 사람이 다시 신고할 수 있다 (처리 전인 것만 한 번)
    expect((await reporter.post(`/api/comments/${comment.id}/reports`, { reason: 'spam' })).status).toBe(201);
    const actions = await json<AdminPage<AdminActionRow>>(await admin.get('/api/admin/actions?targetType=comment_report'));
    expect(actions.total).toBe(3);
    expect(actions.items[0]).toMatchObject({ action: 'report_status', reason: '작성자에게 안내함', after: { status: 'resolved', kind: 'guestbook' } });
  });

  it('작성자가 지운 글도 관리 목록에는 남고(지움), 신고에는 그때의 내용이 남는다', async () => {
    const { reporter, writer, admin, comment } = await setup();
    await reporter.post(`/api/comments/${comment.id}/reports`, { reason: 'spam' });
    await writer.delete(`/api/comments/${comment.id}`);
    const list = await json<AdminPage<AdminCommentRow>>(await admin.get('/api/admin/comments?status=deleted'));
    expect(list.items[0]).toMatchObject({ id: comment.id, status: 'deleted', deletedBy: 'author', openReports: 1 });
    const reports = await json<AdminPage<AdminCommentReportRow>>(await admin.get('/api/admin/comment-reports?status=open'));
    expect(reports.items[0]).toMatchObject({ commentId: comment.id, body: '광고입니다 여기로 오세요', commentStatus: 'deleted' });
    expect((await json<AdminPage<AdminCommentRow>>(await admin.get('/api/admin/comments?reported=1&kind=artwork&q=광고'))).total).toBe(1);
  });
});
