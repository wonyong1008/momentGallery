import { beforeEach, describe, expect, it } from 'vitest';
import type { GalleryDto } from '@gallery-town/shared';
import { db } from '../src/db/client';
import { galleries } from '../src/db/schema';
import { Client, GALLERY_INPUT, createGallery, errorCode, makeTestApp, resetDb, signUp } from './helpers';

const { app } = makeTestApp();

beforeEach(resetDb);

const listPublic = async (client: Client, query = '') => ((await (await client.get(`/api/galleries${query}`)).json()) as { galleries: GalleryDto[] }).galleries;
const listMine = async (client: Client) => ((await (await client.get('/api/me/galleries')).json()) as { galleries: GalleryDto[] }).galleries;

describe('전시관 만들기', () => {
  it('만든 전시관이 GalleryDto 모양으로 돌아온다', async () => {
    const { client, user } = await signUp(app, { nickname: '전시주인' });
    const res = await client.post('/api/galleries', GALLERY_INPUT);
    expect(res.status).toBe(201);
    const gallery = (await res.json()) as GalleryDto;
    expect(gallery).toEqual({
      id: expect.stringMatching(/^g_[A-Za-z0-9_-]{12}$/),
      ownerKey: user.ownerKey,
      ownerName: '전시주인',
      title: GALLERY_INPUT.title,
      description: GALLERY_INPUT.description,
      category: 'photo',
      interiorTheme: 'white',
      exterior: 'modern',
      exteriorColor: '#c5dff0',
      isPublic: true,
      visibility: 'public',
      isOperator: false,
      // 처음 전체 공개한 시각 (만들 때 전체 공개면 만든 시각)
      publishedAt: expect.any(String),
      coverImageUrl: null,
      artworks: [],
      layout: { version: 1, slots: {} },
      // 작품 댓글·방명록은 기본으로 받는다 (D-115)
      commentsEnabled: true,
      guestbookEnabled: true,
      createdAt: expect.any(String),
      updatedAt: expect.any(String),
    });

    const fetched = await new Client(app).get(`/api/galleries/${gallery.id}`);
    expect(fetched.status).toBe(200);
    expect(await fetched.json()).toEqual(gallery);
  });

  it('두 번째 전시관은 409 GALLERY_LIMIT (동시에 요청해도 하나만 만들어진다)', async () => {
    const { client } = await signUp(app);
    const results = await Promise.all([1, 2, 3, 4].map((n) => client.post('/api/galleries', { ...GALLERY_INPUT, title: `전시관 ${n}` })));
    const statuses = results.map((r) => r.status).sort();
    expect(statuses).toEqual([201, 409, 409, 409]);
    expect(await errorCode(results.find((r) => r.status === 409)!)).toBe('GALLERY_LIMIT');
    expect(await db.$count(galleries)).toBe(1);

    const later = await client.post('/api/galleries', GALLERY_INPUT);
    expect(later.status).toBe(409);
    expect(await errorCode(later)).toBe('GALLERY_LIMIT');
  });

  it('전시관을 지우면 다시 만들 수 있다', async () => {
    const { client } = await signUp(app);
    const first = await createGallery(client);
    expect((await client.delete(`/api/galleries/${first.id}`)).status).toBe(204);
    expect((await client.get(`/api/galleries/${first.id}`)).status).toBe(404);
    const second = await createGallery(client);
    expect(second.id).not.toBe(first.id);
  });

  it.each([
    ['빈 제목', { title: '   ' }],
    ['긴 제목', { title: '가'.repeat(41) }],
    ['긴 설명', { description: '가'.repeat(301) }],
    ['없는 주제', { category: 'cooking' }],
    ['없는 내부 테마', { interiorTheme: 'neon' }],
    ['없는 외관', { exterior: 'castle' }],
    ['팔레트 밖의 외벽 색', { exteriorColor: '#000000' }],
    ['불리언이 아닌 공개 여부', { isPublic: 'yes' }],
  ])('%s → 400', async (_name, override) => {
    const { client } = await signUp(app);
    const res = await client.post('/api/galleries', { ...GALLERY_INPUT, ...override });
    expect(res.status).toBe(400);
    expect(await errorCode(res)).toBe('BAD_REQUEST');
    expect(await db.$count(galleries)).toBe(0);
  });
});

describe('전시관 고치기·지우기', () => {
  it('주인은 일부 항목만 고칠 수 있다', async () => {
    const { client } = await signUp(app);
    const gallery = await createGallery(client);
    const res = await client.patch(`/api/galleries/${gallery.id}`, { title: '새 이름', interiorTheme: 'sage', category: 'travel', isPublic: false });
    expect(res.status).toBe(200);
    const updated = (await res.json()) as GalleryDto;
    expect(updated).toMatchObject({ id: gallery.id, title: '새 이름', interiorTheme: 'sage', category: 'travel', isPublic: false });
    // 보내지 않은 항목은 그대로
    expect(updated).toMatchObject({ description: gallery.description, exterior: gallery.exterior, exteriorColor: gallery.exteriorColor });

    const invalid = await client.patch(`/api/galleries/${gallery.id}`, { exterior: 'castle' });
    expect(invalid.status).toBe(400);
  });

  it('남의 공개 전시관은 403, 남의 비공개 전시관은 404', async () => {
    const owner = await signUp(app);
    const stranger = await signUp(app);
    const gallery = await createGallery(owner.client);

    for (const res of [
      await stranger.client.patch(`/api/galleries/${gallery.id}`, { title: '빼앗음' }),
      await stranger.client.delete(`/api/galleries/${gallery.id}`),
      await stranger.client.put(`/api/galleries/${gallery.id}/layout`, { slots: {} }),
    ]) {
      expect(res.status).toBe(403);
      expect(await errorCode(res)).toBe('FORBIDDEN');
    }

    await owner.client.patch(`/api/galleries/${gallery.id}`, { isPublic: false });
    for (const res of [
      await stranger.client.patch(`/api/galleries/${gallery.id}`, { title: '빼앗음' }),
      await stranger.client.delete(`/api/galleries/${gallery.id}`),
      await stranger.client.put(`/api/galleries/${gallery.id}/layout`, { slots: {} }),
    ]) {
      expect(res.status).toBe(404);
      expect(await errorCode(res)).toBe('NOT_FOUND');
    }

    const [row] = await db.select().from(galleries);
    expect(row!.title).toBe(gallery.title);
  });

  it('없는 전시관은 404', async () => {
    const { client } = await signUp(app);
    expect((await client.get('/api/galleries/g_doesnotexist')).status).toBe(404);
    expect((await client.patch('/api/galleries/g_doesnotexist', { title: 'x' })).status).toBe(404);
    expect((await client.delete('/api/galleries/g_doesnotexist')).status).toBe(404);
    expect((await client.get('/api/galleries/' + encodeURIComponent("x' or 1=1 --"))).status).toBe(404);
  });
});

describe('비공개 전시관', () => {
  it('주인만 볼 수 있고, 다른 사람과 비로그인 방문자에게는 404', async () => {
    const owner = await signUp(app);
    const stranger = await signUp(app);
    const anon = new Client(app);
    const gallery = await createGallery(owner.client, { isPublic: false });
    expect(gallery.isPublic).toBe(false);

    expect((await owner.client.get(`/api/galleries/${gallery.id}`)).status).toBe(200);
    expect((await owner.client.get(`/api/galleries/${gallery.id}/artworks`)).status).toBe(200);
    for (const client of [stranger.client, anon]) {
      const res = await client.get(`/api/galleries/${gallery.id}`);
      expect(res.status).toBe(404);
      expect(await errorCode(res)).toBe('NOT_FOUND');
      expect((await client.get(`/api/galleries/${gallery.id}/artworks`)).status).toBe(404);
    }
    // 없는 전시관과 응답이 똑같다
    const hidden = await (await anon.get(`/api/galleries/${gallery.id}`)).json();
    const missing = await (await anon.get('/api/galleries/g_doesnotexist')).json();
    expect(hidden).toEqual(missing);
  });

  it('공개 목록에는 없고 내 전시관 목록에만 나온다', async () => {
    const owner = await signUp(app);
    const publicOwner = await signUp(app);
    const hidden = await createGallery(owner.client, { isPublic: false, category: 'travel' });
    const visible = await createGallery(publicOwner.client, { category: 'travel' });

    for (const client of [owner.client, publicOwner.client, new Client(app)]) {
      expect((await listPublic(client)).map((g) => g.id)).toEqual([visible.id]);
      expect((await listPublic(client, '?category=travel')).map((g) => g.id)).toEqual([visible.id]);
    }
    expect((await listMine(owner.client)).map((g) => g.id)).toEqual([hidden.id]);
    expect((await listMine(publicOwner.client)).map((g) => g.id)).toEqual([visible.id]);
    expect((await new Client(app).get('/api/me/galleries')).status).toBe(401);
  });
});

describe('목록', () => {
  it('주제로 거르고, 모르는 주제는 400', async () => {
    const a = await signUp(app);
    const b = await signUp(app);
    const photo = await createGallery(a.client, { category: 'photo' });
    const pets = await createGallery(b.client, { category: 'pets' });
    const anon = new Client(app);
    expect((await listPublic(anon, '?category=photo')).map((g) => g.id)).toEqual([photo.id]);
    expect((await listPublic(anon, '?category=pets')).map((g) => g.id)).toEqual([pets.id]);
    expect(await listPublic(anon, '?category=family')).toEqual([]);
    // 최신순
    expect((await listPublic(anon)).map((g) => g.id)).toEqual([pets.id, photo.id]);
    expect((await anon.get('/api/galleries?category=cooking')).status).toBe(400);
  });

  it('GET /api/categories 는 주제 6개를 순서대로 준다', async () => {
    const res = await new Client(app).get('/api/categories');
    expect(res.status).toBe(200);
    const body = (await res.json()) as { categories: { slug: string; name: string }[] };
    expect(body.categories.map((c) => c.slug)).toEqual(['photo', 'illustration', 'travel', 'pets', 'family', 'free']);
    expect(body.categories[0]).toEqual({ slug: 'photo', name: '사진' });
  });

  it('health', async () => {
    const res = await app.request('/api/health');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: 'ok', db: 'ok' });
    const missing = await app.request('/api/nope');
    expect(missing.status).toBe(404);
    expect(await errorCode(missing)).toBe('NOT_FOUND');
  });
});
