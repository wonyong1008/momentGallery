import { zValidator } from '@hono/zod-validator';
import { eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';
import { db } from '../db/client';
import { artworks, galleryLayouts } from '../db/schema';
import { artworkOrder, requireOwnedArtwork, toArtworkDtos } from '../galleryData';
import { notFound } from '../lib/errors';
import { resolveSlots } from '../lib/slots';
import type { Storage } from '../lib/storage';
import { currentUser, requireVerified, type AppEnv } from '../session';
import { artworkFields, onInvalid } from '../validation';
import { lockGallery, touchGallery } from './galleries';

const patchSchema = z.object({
  title: artworkFields.title.optional(),
  description: artworkFields.description.optional(),
  sortOrder: z.number().int().min(0).max(10_000).optional(),
  slot: artworkFields.slot.optional(),
});

export function artworkRoutes(deps: { storage: Storage }) {
  const app = new Hono<AppEnv>();
  app.use(requireVerified);

  app.patch('/:id', zValidator('json', patchSchema, onInvalid), async (c) => {
    const { artwork, gallery } = await requireOwnedArtwork(c.req.param('id'), currentUser(c));
    const input = c.req.valid('json');
    const dto = await db.transaction(async (tx) => {
      await lockGallery(tx, gallery.id);
      const fields = {
        ...(input.title !== undefined ? { title: input.title } : {}),
        ...(input.description !== undefined ? { description: input.description } : {}),
        ...(input.sortOrder !== undefined ? { sortOrder: input.sortOrder } : {}),
      };
      if (Object.keys(fields).length > 0) await tx.update(artworks).set(fields).where(eq(artworks.id, artwork.id));

      const rows = await tx.select().from(artworks).where(eq(artworks.galleryId, gallery.id)).orderBy(...artworkOrder);
      const self = rows.find((r) => r.id === artwork.id);
      if (!self) throw notFound('작품을 찾을 수 없습니다.'); // 잠금을 기다리는 사이 지워진 경우
      const [layout] = await tx.select({ data: galleryLayouts.layoutData }).from(galleryLayouts).where(eq(galleryLayouts.galleryId, gallery.id));
      const slots = resolveSlots(rows.map((r) => r.id), layout?.data.slots ?? {});

      if (input.slot !== undefined && slots[self.id] !== input.slot) {
        // 그 슬롯에 다른 작품이 있으면 서로 자리를 바꾼다
        const occupant = Object.keys(slots).find((id) => slots[id] === input.slot);
        if (occupant) slots[occupant] = slots[self.id]!;
        slots[self.id] = input.slot;
        // 번호만 바꾸고 꾸미기 항목(액자·벽·바닥)과 액자 배치(frames)는 그대로 둔다.
        // 액자를 따로 배치한 전시관(version 2)에서는 번호가 순서일 뿐이라 액자가 움직이지 않는다 — 자리는 PUT layout 의 frames 로 옮긴다.
        const layoutData = { ...layout?.data, version: layout?.data.frames ? (2 as const) : (1 as const), slots };
        await tx
          .insert(galleryLayouts)
          .values({ galleryId: gallery.id, layoutData })
          .onConflictDoUpdate({ target: galleryLayouts.galleryId, set: { layoutData, updatedAt: new Date() } });
      }
      await touchGallery(tx, gallery.id);
      return toArtworkDtos(rows, slots).artworks.find((a) => a.id === self.id)!;
    });
    return c.json(dto);
  });

  app.delete('/:id', async (c) => {
    const { artwork, gallery } = await requireOwnedArtwork(c.req.param('id'), currentUser(c));
    await db.transaction(async (tx) => {
      await lockGallery(tx, gallery.id);
      await tx.delete(artworks).where(eq(artworks.id, artwork.id));
      const [layout] = await tx.select({ data: galleryLayouts.layoutData }).from(galleryLayouts).where(eq(galleryLayouts.galleryId, gallery.id));
      if (layout && (Object.hasOwn(layout.data.slots, artwork.id) || (layout.data.frames && Object.hasOwn(layout.data.frames, artwork.id)))) {
        const { [artwork.id]: _removed, ...slots } = layout.data.slots;
        const { [artwork.id]: _frame, ...frames } = layout.data.frames ?? {};
        const layoutData = { ...layout.data, slots, ...(layout.data.frames ? { frames } : {}) };
        await tx.update(galleryLayouts).set({ layoutData, updatedAt: new Date() }).where(eq(galleryLayouts.galleryId, gallery.id));
      }
      await touchGallery(tx, gallery.id);
    });
    if (!artwork.imagePath.startsWith('/')) {
      await deps.storage.delete(artwork.imagePath).catch((err: unknown) => console.error('[storage] 삭제 실패:', artwork.imagePath, err));
    }
    return c.body(null, 204);
  });

  return app;
}
