import { zValidator } from '@hono/zod-validator';
import { count, eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { z } from 'zod';
import { CATEGORY_SLUGS, DECOR_KEYS, FLOOR_STYLES, FRAME_STYLES, LIMITS, WALL_COLORS, type GalleryLayoutData } from '@gallery-town/shared';
import { db, type Tx } from '../db/client';
import { artworks, categories, galleries, galleryLayouts, users } from '../db/schema';
import { artworkOrder, loadGalleries, loadGalleryDto, publicGalleries, requireOwnedGallery, requireViewableGallery, storageKeysOf, toArtworkDtos } from '../galleryData';
import { randomHex, randomUrlSafe } from '../lib/crypto';
import { badRequest, conflict, errorBody, notFound, payloadTooLarge } from '../lib/errors';
import { processUploadedImage } from '../lib/images';
import { lowestFreeSlot, resolveSlots } from '../lib/slots';
import type { Storage } from '../lib/storage';
import { currentUser, requireVerified, type AppEnv } from '../session';
import { artworkFields, galleryFields, onInvalid } from '../validation';

const createSchema = z.object({ ...galleryFields, description: galleryFields.description.default(''), isPublic: galleryFields.isPublic.default(true) });
const patchSchema = z.object(galleryFields).partial();
/**
 * 전시관 꾸미기 저장. 보낸 항목만 바뀐다: slots 를 빼면 지금 배치를 그대로 두고,
 * 꾸미기 항목은 값을 주면 바꾸고 null 을 주면 지워서 내부 테마의 기본 모습으로 되돌린다.
 */
const layoutSchema = z
  .object({
    slots: z.record(z.string(), artworkFields.slot).optional(),
    frameStyle: z.enum(FRAME_STYLES).nullable().optional(),
    wallColor: z.enum(WALL_COLORS).nullable().optional(),
    floorStyle: z.enum(FLOOR_STYLES).nullable().optional(),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), { error: '바꿀 항목을 하나 이상 보내 주세요.' });

const uploadTooLarge = () => payloadTooLarge(`이미지는 ${Math.floor(LIMITS.uploadMaxBytes / 1024 / 1024)}MB 이하만 올릴 수 있습니다.`);
const artworkLimit = () => conflict('ARTWORK_LIMIT', `작품은 전시관마다 ${LIMITS.artworksPerGallery}개까지 올릴 수 있습니다.`);

async function categoryIdOf(slug: string, executor: Pick<typeof db, 'select'> = db): Promise<number> {
  const [row] = await executor.select({ id: categories.id }).from(categories).where(eq(categories.slug, slug)).limit(1);
  if (!row) throw new Error(`categories 테이블에 '${slug}' 가 없습니다. npm run db:seed 를 먼저 실행하세요.`);
  return row.id;
}

/** 전시관 행을 잠가 같은 전시관의 작품·배치 변경이 겹치지 않게 한다. 그 사이 전시관이 지워졌으면 404. */
export async function lockGallery(tx: Tx, galleryId: string): Promise<void> {
  const rows = await tx.select({ id: galleries.id }).from(galleries).where(eq(galleries.id, galleryId)).for('update');
  if (rows.length === 0) throw notFound('전시관을 찾을 수 없습니다.');
}

export async function touchGallery(tx: Tx, galleryId: string): Promise<void> {
  await tx.update(galleries).set({ updatedAt: new Date() }).where(eq(galleries.id, galleryId));
}

export function galleryRoutes(deps: { storage: Storage }) {
  const app = new Hono<AppEnv>();

  app.get('/', zValidator('query', z.object({ category: z.enum(CATEGORY_SLUGS).optional() }), onInvalid), async (c) => {
    const { category } = c.req.valid('query');
    const categoryId = category ? await categoryIdOf(category) : undefined;
    return c.json({ galleries: await loadGalleries(publicGalleries(categoryId)) });
  });

  app.get('/:id', async (c) => {
    const gallery = await requireViewableGallery(c.req.param('id'), c.get('user'));
    return c.json(await loadGalleryDto(gallery.id));
  });

  app.post('/', requireVerified, zValidator('json', createSchema, onInvalid), async (c) => {
    const user = currentUser(c);
    const input = c.req.valid('json');
    const id = `g_${randomUrlSafe(9)}`;
    await db.transaction(async (tx) => {
      // 회원 행을 잠근 뒤 개수를 센다 — 동시에 두 번 요청해도 한도를 넘지 않는다
      await tx.select({ id: users.id }).from(users).where(eq(users.id, user.id)).for('update');
      const [owned] = await tx.select({ n: count() }).from(galleries).where(eq(galleries.ownerId, user.id));
      if ((owned?.n ?? 0) >= LIMITS.galleriesPerUser) {
        throw conflict('GALLERY_LIMIT', `전시관은 한 사람당 ${LIMITS.galleriesPerUser}개까지 만들 수 있습니다.`);
      }
      await tx.insert(galleries).values({
        id,
        ownerId: user.id,
        title: input.title,
        description: input.description,
        categoryId: await categoryIdOf(input.category, tx),
        theme: input.interiorTheme,
        exterior: input.exterior,
        exteriorColor: input.exteriorColor,
        visibility: input.isPublic ? 'public' : 'private',
      });
      await tx.insert(galleryLayouts).values({ galleryId: id, layoutData: { version: 1, slots: {} } });
    });
    return c.json(await loadGalleryDto(id), 201);
  });

  app.patch('/:id', requireVerified, zValidator('json', patchSchema, onInvalid), async (c) => {
    const gallery = await requireOwnedGallery(c.req.param('id'), currentUser(c));
    const input = c.req.valid('json');
    await db
      .update(galleries)
      .set({
        ...(input.title !== undefined ? { title: input.title } : {}),
        ...(input.description !== undefined ? { description: input.description } : {}),
        ...(input.category !== undefined ? { categoryId: await categoryIdOf(input.category) } : {}),
        ...(input.interiorTheme !== undefined ? { theme: input.interiorTheme } : {}),
        ...(input.exterior !== undefined ? { exterior: input.exterior } : {}),
        ...(input.exteriorColor !== undefined ? { exteriorColor: input.exteriorColor } : {}),
        ...(input.isPublic !== undefined ? { visibility: input.isPublic ? ('public' as const) : ('private' as const) } : {}),
        updatedAt: new Date(),
      })
      .where(eq(galleries.id, gallery.id));
    return c.json(await loadGalleryDto(gallery.id));
  });

  app.delete('/:id', requireVerified, async (c) => {
    const gallery = await requireOwnedGallery(c.req.param('id'), currentUser(c));
    const keys = await db.transaction(async (tx) => {
      await lockGallery(tx, gallery.id);
      const rows = await tx.select({ imagePath: artworks.imagePath }).from(artworks).where(eq(artworks.galleryId, gallery.id));
      await tx.delete(galleries).where(eq(galleries.id, gallery.id)); // 작품·배치는 cascade 로 함께 지워진다
      return storageKeysOf(rows);
    });
    // DB 가 확정된 뒤에 파일을 지운다 (실패해도 요청은 성공 — 남은 파일은 고아 파일이 된다)
    await Promise.all(keys.map((key) => deps.storage.delete(key).catch((err: unknown) => console.error('[storage] 삭제 실패:', key, err))));
    return c.body(null, 204);
  });

  app.put('/:id/layout', requireVerified, zValidator('json', layoutSchema, onInvalid), async (c) => {
    const gallery = await requireOwnedGallery(c.req.param('id'), currentUser(c));
    const input = c.req.valid('json');
    await db.transaction(async (tx) => {
      await lockGallery(tx, gallery.id);
      const rows = await tx.select({ id: artworks.id }).from(artworks).where(eq(artworks.galleryId, gallery.id)).orderBy(...artworkOrder);
      const ids = rows.map((r) => r.id);
      if (input.slots) {
        const known = new Set(ids);
        const entries = Object.entries(input.slots);
        if (entries.some(([artworkId]) => !known.has(artworkId))) throw badRequest('이 전시관에 없는 작품이 배치에 들어 있습니다.');
        if (new Set(entries.map(([, slot]) => slot)).size !== entries.length) throw badRequest('한 액자에는 작품을 하나만 걸 수 있습니다.');
      }

      const [current] = await tx.select({ data: galleryLayouts.layoutData }).from(galleryLayouts).where(eq(galleryLayouts.galleryId, gallery.id));
      // 요청에 빠진 작품은 남은 슬롯 중 낮은 번호부터 채운다
      const layoutData: GalleryLayoutData = { ...current?.data, version: 1, slots: resolveSlots(ids, input.slots ?? current?.data.slots ?? {}) };
      for (const key of DECOR_KEYS) {
        const value = input[key];
        if (value === null) delete layoutData[key];
        else if (value !== undefined) Object.assign(layoutData, { [key]: value });
      }
      await tx
        .insert(galleryLayouts)
        .values({ galleryId: gallery.id, layoutData })
        .onConflictDoUpdate({ target: galleryLayouts.galleryId, set: { layoutData, updatedAt: new Date() } });
      await touchGallery(tx, gallery.id);
    });
    return c.json(await loadGalleryDto(gallery.id));
  });

  app.get('/:id/artworks', async (c) => {
    const gallery = await requireViewableGallery(c.req.param('id'), c.get('user'));
    return c.json({ artworks: (await loadGalleryDto(gallery.id)).artworks });
  });

  app.post(
    '/:id/artworks',
    requireVerified,
    // 본문을 읽는 동안 크기를 센다. 파일 외 필드와 multipart 구분선 몫으로 조금 여유를 둔다.
    bodyLimit({ maxSize: LIMITS.uploadMaxBytes + 64 * 1024, onError: (c) => c.json(errorBody('PAYLOAD_TOO_LARGE', uploadTooLarge().message), 413) }),
    async (c) => {
      const gallery = await requireOwnedGallery(c.req.param('id'), currentUser(c));

      let form: Record<string, string | File>;
      try {
        form = await c.req.parseBody();
      } catch (err) {
        if ((err as Error | null)?.name === 'BodyLimitError') throw uploadTooLarge();
        throw badRequest('multipart/form-data 형식으로 보내 주세요.');
      }
      const image = form.image;
      if (!(image instanceof File)) throw badRequest('image 필드에 이미지 파일을 넣어 주세요.');
      if (image.size > LIMITS.uploadMaxBytes) throw uploadTooLarge();
      const fields = z
        .object({
          title: artworkFields.title,
          description: artworkFields.description.default(''),
          slot: z.preprocess((v) => (v === '' || v === undefined ? undefined : Number(v)), artworkFields.slot.optional()),
        })
        .safeParse({ title: form.title, description: form.description, slot: form.slot });
      if (!fields.success) onInvalid(fields);
      const input = fields.data!;

      // 이미지를 처리하기 전에 한도를 먼저 본다 (아래 트랜잭션 안에서 다시 확인한다)
      const [before] = await db.select({ n: count() }).from(artworks).where(eq(artworks.galleryId, gallery.id));
      if ((before?.n ?? 0) >= LIMITS.artworksPerGallery) throw artworkLimit();

      const processed = await processUploadedImage(new Uint8Array(await image.arrayBuffer()));
      const key = `galleries/${gallery.id}/${randomHex(16)}.webp`;
      await deps.storage.put(key, processed.bytes, processed.contentType);

      const id = `a_${randomUrlSafe(12)}`;
      try {
        const dto = await db.transaction(async (tx) => {
          await lockGallery(tx, gallery.id);
          const rows = await tx.select().from(artworks).where(eq(artworks.galleryId, gallery.id)).orderBy(...artworkOrder);
          if (rows.length >= LIMITS.artworksPerGallery) throw artworkLimit();

          const [layout] = await tx.select({ data: galleryLayouts.layoutData }).from(galleryLayouts).where(eq(galleryLayouts.galleryId, gallery.id));
          const slots = resolveSlots(rows.map((r) => r.id), layout?.data.slots ?? {});
          const used = Object.values(slots);
          const slot = input.slot ?? lowestFreeSlot(used);
          if (slot === null) throw artworkLimit();
          if (used.includes(slot)) throw conflict('SLOT_TAKEN', '그 액자에는 이미 작품이 걸려 있습니다.');

          const sortOrder = rows.reduce((max, r) => Math.max(max, r.sortOrder), -1) + 1;
          const [created] = await tx.insert(artworks).values({ id, galleryId: gallery.id, title: input.title, description: input.description, imagePath: key, sortOrder }).returning();
          // 배치만 바꾸고 꾸미기 항목(액자·벽·바닥)은 그대로 둔다
          const layoutData = { ...layout?.data, version: 1 as const, slots: { ...slots, [id]: slot } };
          await tx
            .insert(galleryLayouts)
            .values({ galleryId: gallery.id, layoutData })
            .onConflictDoUpdate({ target: galleryLayouts.galleryId, set: { layoutData, updatedAt: new Date() } });
          await touchGallery(tx, gallery.id);
          return toArtworkDtos([created!], { [id]: slot }).artworks[0]!;
        });
        return c.json(dto, 201);
      } catch (err) {
        await deps.storage.delete(key).catch(() => {});
        throw err;
      }
    },
  );

  return app;
}
