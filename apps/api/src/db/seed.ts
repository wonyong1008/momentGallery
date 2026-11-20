// 기본 데이터 넣기: npm run db:seed
// 주제 6개, 운영팀 계정, 운영자 전시관(apps/web 의 시드 JSON)을 upsert 한다.
// 여러 번 실행해도 결과가 같고, 회원이 만든 데이터는 건드리지 않는다.
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { and, eq, notInArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import {
  CATEGORIES,
  CATEGORY_SLUGS,
  DEFAULT_AVATAR,
  EXTERIOR_STYLES,
  FLOOR_STYLES,
  FRAME_SIZES,
  FRAME_STYLES,
  INTERIOR_THEMES,
  LIMITS,
  placementIssueText,
  seedArtworkId,
  seedFrames,
  seedImagePath,
  validateFrames,
  WALL_COLORS,
  WALL_IDS,
  wallFeaturesOf,
  type GalleryLayoutData,
  type SeedGallery,
} from '@gallery-town/shared';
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
  artworks: z
    .array(z.object({ title: z.string().min(1).max(LIMITS.artworkTitleMax), description: z.string().max(LIMITS.artworkDescriptionMax), image: z.string().regex(/^[a-z0-9-]+\.webp$/).optional() }))
    .max(LIMITS.artworksPerGallery),
  // 액자 배치와 꾸미기 (회원이 꾸미기 모드에서 고를 수 있는 값만 쓴다 — 방문자가 따라 꾸밀 수 있게)
  layout: z
    .object({
      frames: z.array(
        z.object({
          wallId: z.enum(WALL_IDS),
          size: z.enum(FRAME_SIZES),
          x: z.number(),
          y: z.number().optional(),
          frameStyle: z.enum(FRAME_STYLES).optional(),
          aspect: z.number().positive().optional(),
        }),
      ),
      frameStyle: z.enum(FRAME_STYLES).optional(),
      wallColor: z.enum(WALL_COLORS).optional(),
      floorStyle: z.enum(FLOOR_STYLES).optional(),
    })
    .optional(),
});

/**
 * 시드 전시관의 layout_data. 배치가 있으면 version 2 로, 없으면 예전 자리 10곳(version 1)으로.
 * 배치는 회원의 꾸미기와 같은 규칙으로 검증한다 — 겹치거나 문·창을 가리면 시드를 넣지 않고 멈춘다.
 */
export function seedLayoutData(g: SeedGallery): GalleryLayoutData {
  const slots = Object.fromEntries(g.artworks.map((_, i) => [seedArtworkId(g.id, i), i]));
  const frames = seedFrames(g);
  if (!frames || !g.layout) return { version: 1, slots };
  if (g.layout.frames.length !== g.artworks.length || Object.keys(frames).length !== g.artworks.length) throw new Error(`시드 '${g.id}': 액자 배치의 수가 작품 수와 다릅니다.`);
  const bad = validateFrames(frames, wallFeaturesOf(g.interiorTheme));
  if (bad) throw new Error(`시드 '${g.id}' 의 ${bad.artworkId}: ${placementIssueText(bad.issue)}`);
  const { frames: _frames, ...decor } = g.layout;
  return { version: 2, slots, frames, ...decor } as GalleryLayoutData;
}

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
        // 큐레이터 전시는 처음부터 전체 공개다 ("새로 공개" 줄에는 회원 전시관만 들어가므로 노출 순서에는 영향이 없다)
        publishedAt: createdAt,
      };
      const { id: _id, ownerId: _ownerId, ...updatable } = values;
      const upserted = await tx
        .insert(galleries)
        .values(values)
        .onConflictDoUpdate({ target: galleries.id, set: updatable, setWhere: eq(galleries.ownerId, OPERATOR_USER_ID) })
        .returning({ id: galleries.id });
      if (upserted.length === 0) throw new Error(`전시관 ID '${g.id}' 를 운영팀이 아닌 회원이 쓰고 있어 시드를 넣을 수 없습니다.`);

      const artworkValues = g.artworks.map((a, i) => ({
        id: seedArtworkId(g.id, i),
        galleryId: g.id,
        title: a.title,
        description: a.description,
        imagePath: seedImagePath(g.id, i, a),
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

      // 운영자 전시관은 API 로 고칠 수 없으므로 배치도 시드가 전부다 (기존 값을 덮어쓴다)
      const layoutData = seedLayoutData(g);
      await tx
        .insert(galleryLayouts)
        .values({ galleryId: g.id, layoutData })
        .onConflictDoUpdate({ target: galleryLayouts.galleryId, set: { layoutData, updatedAt: new Date() } });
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
