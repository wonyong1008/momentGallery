import { readFileSync } from 'node:fs';
import { eq } from 'drizzle-orm';
import { beforeAll, describe, expect, it } from 'vitest';
import type { GalleryDto } from '@gallery-town/shared';
import { db } from '../src/db/client';
import { OPERATOR_NAME, OPERATOR_USER_ID, SEED_GALLERIES_PATH, runSeed } from '../src/db/seed';
import { artworks, authIdentities, categories, galleries, galleryLayouts, users } from '../src/db/schema';
import { Client, createGallery, errorCode, makeImage, makeTestApp, resetDb, signUp } from './helpers';

const { app } = makeTestApp();

const seedJson = JSON.parse(readFileSync(SEED_GALLERIES_PATH, 'utf8')) as { id: string; title: string; category: string; interiorTheme: string; artworks: { title: string }[] }[];
const expectedGalleries = seedJson.length; // 지금은 12
const expectedArtworks = seedJson.reduce((n, g) => n + g.artworks.length, 0); // 지금은 72

const counts = async () => ({
  categories: await db.$count(categories),
  operators: await db.$count(users, eq(users.role, 'operator')),
  operatorGalleries: await db.$count(galleries, eq(galleries.ownerId, OPERATOR_USER_ID)),
  artworks: await db.$count(artworks),
  layouts: await db.$count(galleryLayouts),
});

describe('시드', () => {
  beforeAll(resetDb);

  it('두 번 실행해도 운영자 전시관과 작품 수가 그대로다', async () => {
    await runSeed();
    const first = await counts();
    expect(first).toEqual({ categories: 6, operators: 1, operatorGalleries: expectedGalleries, artworks: expectedArtworks, layouts: expectedGalleries });
    const before = await db.select().from(galleries).orderBy(galleries.id);

    await runSeed();
    expect(await counts()).toEqual(first);
    expect(await db.select().from(galleries).orderBy(galleries.id)).toEqual(before);
  });

  it('시드 JSON 은 전시관 12개·작품 72개다', () => {
    expect([expectedGalleries, expectedArtworks]).toEqual([12, 72]);
  });

  it('운영자 전시관은 JSON 순서대로, 웹이 쓰던 ID·이미지 경로 그대로 나온다', async () => {
    const res = await new Client(app).get('/api/galleries');
    const list = ((await res.json()) as { galleries: GalleryDto[] }).galleries;
    expect(list.map((g) => g.id)).toEqual(seedJson.map((g) => g.id));

    const first = list[0]!;
    const source = seedJson[0]!;
    expect(first).toMatchObject({
      id: source.id,
      ownerId: OPERATOR_USER_ID,
      ownerName: OPERATOR_NAME,
      title: source.title,
      category: source.category,
      interiorTheme: source.interiorTheme,
      isPublic: true,
      isOperator: true,
      coverImageUrl: `/seed/${source.id}/1.svg`,
    });
    expect(first.artworks.map((a) => ({ id: a.id, imageUrl: a.imageUrl, slot: a.slot, title: a.title }))).toEqual(
      source.artworks.map((a, i) => ({ id: `${source.id}-a${i + 1}`, imageUrl: `/seed/${source.id}/${i + 1}.svg`, slot: i, title: a.title })),
    );

    const single = await new Client(app).get(`/api/galleries/${source.id}`);
    expect(await single.json()).toEqual(first);
  });

  it('운영팀 계정은 로그인 수단이 없고, 운영자 전시관은 API 로 고칠 수 없다', async () => {
    expect(await db.$count(authIdentities, eq(authIdentities.userId, OPERATOR_USER_ID))).toBe(0);
    const login = await new Client(app).post('/api/auth/login', { email: 'operator@gallery-town.invalid', password: 'anything-at-all' });
    expect(login.status).toBe(401);

    const { client } = await signUp(app);
    const id = seedJson[0]!.id;
    for (const res of [
      await client.patch(`/api/galleries/${id}`, { title: '내 것' }),
      await client.delete(`/api/galleries/${id}`),
      await client.put(`/api/galleries/${id}/layout`, { slots: {} }),
      await client.upload(id, await makeImage('png')),
      await client.patch(`/api/artworks/${id}-a1`, { title: '내 것' }),
      await client.delete(`/api/artworks/${id}-a1`),
    ]) {
      expect(res.status).toBe(403);
      expect(await errorCode(res)).toBe('FORBIDDEN');
    }
    expect(await db.$count(artworks, eq(artworks.galleryId, id))).toBe(seedJson[0]!.artworks.length);
  });

  it('다시 시드해도 회원이 만든 전시관은 그대로이고, 운영자 전시관 뒤에 나온다', async () => {
    const { client } = await signUp(app);
    const mine = await createGallery(client, { title: '회원 전시관' });
    const uploaded = await client.upload(mine.id, await makeImage('png'));
    expect(uploaded.status).toBe(201);
    const before = await (await client.get(`/api/galleries/${mine.id}`)).json();

    await runSeed();
    expect(await (await client.get(`/api/galleries/${mine.id}`)).json()).toEqual(before);
    expect((await counts()).operatorGalleries).toBe(expectedGalleries);
    expect(await db.$count(artworks)).toBe(expectedArtworks + 1);

    const list = ((await (await client.get('/api/galleries')).json()) as { galleries: GalleryDto[] }).galleries;
    expect(list).toHaveLength(expectedGalleries + 1);
    expect(list.at(-1)!.id).toBe(mine.id);
    expect(list.slice(0, expectedGalleries).every((g) => g.isOperator)).toBe(true);
  });

  it('시드에서 바뀐 내용은 반영하고, 빠진 작품은 지운다', async () => {
    const id = seedJson[0]!.id;
    await db.update(galleries).set({ title: '옛 제목' }).where(eq(galleries.id, id));
    await db.insert(artworks).values({ id: `${id}-a99`, galleryId: id, title: '사라질 작품', imagePath: `/seed/${id}/99.svg`, sortOrder: 99 });
    await runSeed();
    const [row] = await db.select().from(galleries).where(eq(galleries.id, id));
    expect(row!.title).toBe(seedJson[0]!.title);
    expect(await db.$count(artworks, eq(artworks.id, `${id}-a99`))).toBe(0);
  });
});
