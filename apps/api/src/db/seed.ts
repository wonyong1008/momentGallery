// 기본 데이터 넣기: npm run db:seed
// 주제 6개, 운영팀 계정, 운영자 전시관(apps/web 의 시드 JSON)을 upsert 한다.
// 여러 번 실행해도 결과가 같고, 회원이 만든 데이터는 건드리지 않는다.
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { and, eq, notInArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import { CATEGORIES, CATEGORY_SLUGS, DEFAULT_AVATAR, EXTERIOR_STYLES, INTERIOR_THEMES, LIMITS } from '@gallery-town/shared';
import { REPO_ROOT } from '../env';
import { db, pool } from './client';
import { artworks, categories, galleries, galleryLayouts, users } from './schema';

export const OPERATOR_USER_ID = '00000000-0000-4000-8000-000000000001';
export const OPERATOR_NAME = 'Gallery Town 운영팀';
export const SEED_GALLERIES_PATH = path.join(REPO_ROOT, 'apps/web/src/data/seed/galleries.json');

/** 운영자 전시관의 목록 순서를 JSON 순서와 같게 하려고 created_at 을 1분 간격으로 고정한다. */
const SEED_BASE_TIME = Date.UTC(2026, 10, 18, 0, 0, 0);

const seedGallerySchema = z.object({
  id: z.string().regex(/^[a-z0-9-]{1,60}$/),
  title: z.string().min(1),
  category: z.enum(CATEGORY_SLUGS),
  description: z.string(),
  exterior: z.enum(EXTERIOR_STYLES),
  // 운영자 전시관은 회원용 팔레트 밖의 색도 쓴다
  exteriorColor: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  interiorTheme: z.enum(INTERIOR_THEMES),
  artworks: z.array(z.object({ title: z.string().min(1), description: z.string() })).max(LIMITS.artworksPerGallery),
});

export async function seedCategories(): Promise<void> {
  await db
    .insert(categories)
    .values(CATEGORIES.map((c, i) => ({ slug: c.slug, name: c.name, sortOrder: i })))
    .onConflictDoUpdate({ target: categories.slug, set: { name: sql`excluded.name`, sortOrder: sql`excluded.sort_order` } });
}

export async function runSeed(): Promise<{ galleries: number; artworks: number }> {
  const seed = z.array(seedGallerySchema).parse(JSON.parse(await readFile(SEED_GALLERIES_PATH, 'utf8')));

  await seedCategories();
  const categoryIds = new Map((await db.select().from(categories)).map((c) => [c.slug, c.id]));

  let artworkCount = 0;
  await db.transaction(async (tx) => {
    // 운영팀 계정: 로그인 수단(auth_identities)이 없으므로 로그인할 수 없다
    await tx
      .insert(users)
      .values({ id: OPERATOR_USER_ID, email: 'operator@gallery-town.invalid', nickname: OPERATOR_NAME, avatar: DEFAULT_AVATAR, role: 'operator' })
      .onConflictDoUpdate({ target: users.id, set: { nickname: OPERATOR_NAME, role: 'operator' } });

    for (const [index, g] of seed.entries()) {
      const createdAt = new Date(SEED_BASE_TIME + index * 60_000);
      const values = {
        id: g.id,
        ownerId: OPERATOR_USER_ID,
        title: g.title,
        description: g.description,
        categoryId: categoryIds.get(g.category)!,
        theme: g.interiorTheme,
        exterior: g.exterior,
        exteriorColor: g.exteriorColor,
        visibility: 'public' as const,
        createdAt,
      };
      const { id: _id, ownerId: _ownerId, ...updatable } = values;
      const upserted = await tx
        .insert(galleries)
        .values(values)
        .onConflictDoUpdate({ target: galleries.id, set: updatable, setWhere: eq(galleries.ownerId, OPERATOR_USER_ID) })
        .returning({ id: galleries.id });
      if (upserted.length === 0) throw new Error(`전시관 ID '${g.id}' 를 운영팀이 아닌 회원이 쓰고 있어 시드를 넣을 수 없습니다.`);

      const artworkValues = g.artworks.map((a, i) => ({
        id: `${g.id}-a${i + 1}`,
        galleryId: g.id,
        title: a.title,
        description: a.description,
        imagePath: `/seed/${g.id}/${i + 1}.svg`,
        sortOrder: i,
      }));
      const ids = artworkValues.map((a) => a.id);
      // JSON 에서 빠진 작품은 지운다 (운영자 전시관은 API 로 고칠 수 없으므로 시드가 전부다)
      await tx.delete(artworks).where(and(eq(artworks.galleryId, g.id), ids.length > 0 ? notInArray(artworks.id, ids) : undefined));
      if (artworkValues.length > 0) {
        await tx
          .insert(artworks)
          .values(artworkValues)
          .onConflictDoUpdate({
            target: artworks.id,
            set: { title: sql`excluded.title`, description: sql`excluded.description`, imagePath: sql`excluded.image_path`, sortOrder: sql`excluded.sort_order` },
            setWhere: eq(artworks.galleryId, g.id),
          });
      }
      artworkCount += artworkValues.length;

      const slots = Object.fromEntries(ids.map((id, i) => [id, i]));
      await tx
        .insert(galleryLayouts)
        .values({ galleryId: g.id, layoutData: { version: 1, slots } })
        // 이미 있는 배치의 다른 설정(frameStyle 등)은 두고 slots 만 맞춘다
        .onConflictDoUpdate({
          target: galleryLayouts.galleryId,
          set: { layoutData: sql`${galleryLayouts.layoutData} || ${JSON.stringify({ version: 1, slots })}::jsonb`, updatedAt: new Date() },
        });
    }
  });

  return { galleries: seed.length, artworks: artworkCount };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const result = await runSeed();
    console.log(`시드 완료: 주제 ${CATEGORIES.length}개, 운영자 전시관 ${result.galleries}개, 작품 ${result.artworks}개`);
  } finally {
    await pool.end();
  }
}
