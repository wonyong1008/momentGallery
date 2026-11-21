import { readFileSync } from 'node:fs';
import { eq } from 'drizzle-orm';
import { beforeAll, describe, expect, it } from 'vitest';
import { seedFrames, validateFrames, wallFeaturesOf, type GalleryDto, type SeedGallery } from '@gallery-town/shared';
import { db } from '../src/db/client';
import { OPERATOR_NAME, OPERATOR_USER_ID, SEED_GALLERIES_PATH, runSeed } from '../src/db/seed';
import { artworks, authIdentities, categories, galleries, galleryLayouts, users } from '../src/db/schema';
import { ownerKeyOf } from '../src/lib/ownerKey';
import { Client, createGallery, errorCode, makeImage, makeTestApp, resetDb, signUp } from './helpers';

const { app } = makeTestApp();

const seedJson = JSON.parse(readFileSync(SEED_GALLERIES_PATH, 'utf8')) as { id: string; title: string; category: string; interiorTheme: string; artworks: { title: string }[] }[];
const expectedGalleries = seedJson.length; // 지금은 30
const expectedArtworks = seedJson.reduce((n, g) => n + g.artworks.length, 0);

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

  it('시드 JSON 은 전시관 30개이고 주제마다 5개씩이다', () => {
    expect(expectedGalleries).toBe(30);
    const perCategory = new Map<string, number>();
    for (const g of seedJson) perCategory.set(g.category, (perCategory.get(g.category) ?? 0) + 1);
    expect([...perCategory.values()]).toEqual([5, 5, 5, 5, 5, 5]);
    expect(new Set(seedJson.map((g) => g.id)).size).toBe(30);
  });

  it('액자를 배치한 큐레이터 전시관은 version 2 배치와 사진 경로로 들어가고, 다시 시드해도 그대로다', async () => {
    // 큐레이터 전시관 30곳이 모두 사진·그림과 액자 배치를 갖는다 (직접 그린 SVG 없음)
    const placed = (seedJson as unknown as SeedGallery[]).filter((g) => g.layout);
    expect(placed.length).toBe(expectedGalleries);
    const read = async (id: string) => (await (await new Client(app).get(`/api/galleries/${id}`)).json()) as GalleryDto;
    for (const source of placed) {
      const dto = await read(source.id);
      expect(dto.isOperator, source.id).toBe(true);
      expect(dto.layout.version, source.id).toBe(2);
      expect(Object.keys(dto.layout.frames ?? {}), source.id).toEqual(dto.artworks.map((a) => a.id));
      expect(dto.layout.frames, source.id).toEqual(seedFrames(source));
      expect(validateFrames(dto.layout.frames!, wallFeaturesOf(source.interiorTheme)), source.id).toBeNull();
      expect(dto.artworks.map((a) => a.imageUrl)).toEqual(source.artworks.map((_, i) => `/seed/${source.id}/${i + 1}.webp`));
      // 벽 색·바닥·액자는 회원이 꾸미기에서 고를 수 있는 값이다
      expect(dto.layout.wallColor).toBe(source.layout!.wallColor);
      expect(dto.layout.frameStyle).toBe(source.layout!.frameStyle);
      expect(dto.layout.floorStyle).toBe(source.layout!.floorStyle);
    }
    const before = await read(placed[0]!.id);
    await runSeed();
    expect(await read(placed[0]!.id)).toEqual(before);
    const [row] = await db.select().from(galleryLayouts).where(eq(galleryLayouts.galleryId, placed[0]!.id));
    expect(row!.layoutData).toEqual(before.layout);
  });

  it('운영자 전시관은 JSON 순서대로, 웹이 쓰던 ID·이미지 경로 그대로 나온다', async () => {
    const res = await new Client(app).get('/api/galleries');
    const list = ((await res.json()) as { galleries: GalleryDto[] }).galleries;
    expect(list.map((g) => g.id)).toEqual(seedJson.map((g) => g.id));

    const first = list[0]!;
    const source = seedJson[0]!;
    expect(first).toMatchObject({
      id: source.id,
      ownerKey: ownerKeyOf(OPERATOR_USER_ID),
      ownerName: OPERATOR_NAME,
      title: source.title,
      category: source.category,
      interiorTheme: source.interiorTheme,
      isPublic: true,
      isOperator: true,
      coverImageUrl: `/seed/${source.id}/1.webp`,
    });
    expect(first.artworks.map((a) => ({ id: a.id, imageUrl: a.imageUrl, slot: a.slot, title: a.title }))).toEqual(
      source.artworks.map((a, i) => ({ id: `${source.id}-a${i + 1}`, imageUrl: `/seed/${source.id}/${i + 1}.webp`, slot: i, title: a.title })),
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
    await db.insert(artworks).values({ id: `${id}-a99`, galleryId: id, title: '사라질 작품', imagePath: `/seed/${id}/99.webp`, sortOrder: 99 });
    await runSeed();
    const [row] = await db.select().from(galleries).where(eq(galleries.id, id));
    expect(row!.title).toBe(seedJson[0]!.title);
    expect(await db.$count(artworks, eq(artworks.id, `${id}-a99`))).toBe(0);
  });
});
