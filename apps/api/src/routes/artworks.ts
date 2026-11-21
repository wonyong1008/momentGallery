import { zValidator } from '@hono/zod-validator';
import { eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';
import { db } from '../db/client';
import { artworkStatusOf, REPORT_DETAIL_MAX, REPORT_REASONS } from '@gallery-town/shared';
import { artworkReports, artworks, galleries, galleryLayouts } from '../db/schema';
import { artworkOrder, canViewGallery, requireOwnedArtwork, storageKeysOf, toArtworkDtos } from '../galleryData';
import { badRequest, conflict, isUniqueViolation, notFound } from '../lib/errors';
import { rateLimit } from '../lib/rateLimit';
import { realtimeHooks } from '../realtime/hooks';
import { resolveSlots } from '../lib/slots';
import type { Storage } from '../lib/storage';
import { currentUser, requireVerified, type AppEnv } from '../session';
import { artworkFields, isIdLike, onInvalid } from '../validation';
import { lockGallery, touchGallery } from './galleries';

const patchSchema = z.object({
  title: artworkFields.title.optional(),
  description: artworkFields.description.optional(),
  sortOrder: z.number().int().min(0).max(10_000).optional(),
  slot: artworkFields.slot.optional(),
  /** 사용자 비공개: true 면 나만 본다. 관리자가 숨긴 작품은 이 값으로 풀리지 않는다 (D-106) */
  hidden: z.boolean().optional(),
});

const reportSchema = z.object({
  reason: z.enum(REPORT_REASONS, { error: '신고 사유를 골라 주세요.' }),
  detail: z.string().trim().max(REPORT_DETAIL_MAX, { error: `설명은 ${REPORT_DETAIL_MAX}자까지 쓸 수 있습니다.` }).default(''),
});
/** 신고 남용 제한: 한 사람이 한 시간에 10건, 하루에 30건 */
const REPORTS_PER_HOUR = 10;
const REPORTS_PER_DAY = 30;

export function artworkRoutes(deps: { storage: Storage }) {
  const app = new Hono<AppEnv>();
  // 이메일 인증은 라우트마다 건다. 이 경로 아래(/api/artworks/:id/…)에는 누구나 읽는 소셜 라우트(routes/social.ts)도 있어
  // 여기서 한꺼번에 걸면 그 요청까지 막힌다.

  app.patch('/:id', requireVerified, zValidator('json', patchSchema, onInvalid), async (c) => {
    const { artwork, gallery } = await requireOwnedArtwork(c.req.param('id'), currentUser(c));
    const input = c.req.valid('json');
    const dto = await db.transaction(async (tx) => {
      await lockGallery(tx, gallery.id);
      const fields = {
        ...(input.title !== undefined ? { title: input.title } : {}),
        ...(input.description !== undefined ? { description: input.description } : {}),
        ...(input.sortOrder !== undefined ? { sortOrder: input.sortOrder } : {}),
        ...(input.hidden !== undefined ? { ownerHidden: input.hidden } : {}),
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
      return toArtworkDtos(rows, slots, { withStatus: true }).artworks.find((a) => a.id === self.id)!;
    });
    // 숨기거나 다시 보이게 했으면 그 전시관에 들어와 있는 사람의 화면도 바로 맞춘다 (D-144)
    if (input.hidden !== undefined && input.hidden !== artwork.ownerHidden) realtimeHooks.galleryContentChanged(gallery.id);
    return c.json(dto);
  });

  /**
   * 작품 신고 (D-109). 이메일 인증을 마친 회원만, 볼 수 있는 남의 작품만. 처리 전인 같은 신고는 다시 받지 않는다 (409).
   * 신고만으로는 작품을 숨기지 않는다 — 관리자가 검토하고 조치한다.
   */
  app.post('/:id/reports', requireVerified, zValidator('json', reportSchema, onInvalid), async (c) => {
    const user = currentUser(c);
    const id = c.req.param('id');
    const artworkNotFound = () => notFound('작품을 찾을 수 없습니다.');
    if (!isIdLike(id)) throw artworkNotFound();
    const [row] = await db
      .select({ artwork: artworks, gallery: galleries })
      .from(artworks)
      .innerJoin(galleries, eq(galleries.id, artworks.galleryId))
      .where(eq(artworks.id, id))
      .limit(1);
    // 볼 수 없는 작품(비공개 전시관, 숨긴 작품)은 없는 것처럼
    if (!row || !(await canViewGallery(row.gallery, user.id)) || (row.gallery.ownerId !== user.id && artworkStatusOf(row.artwork) !== 'active')) throw artworkNotFound();
    if (row.gallery.ownerId === user.id) throw badRequest('내 작품은 신고할 수 없습니다. 고치거나 내리려면 내 전시관에서 하세요.');
    rateLimit.hit(`report-hour:${user.id}`, REPORTS_PER_HOUR, 3600_000);
    rateLimit.hit(`report-day:${user.id}`, REPORTS_PER_DAY, 86_400_000);
    const input = c.req.valid('json');
    try {
      const [created] = await db
        .insert(artworkReports)
        .values({ artworkId: row.artwork.id, galleryId: row.gallery.id, artworkTitle: row.artwork.title, reporterId: user.id, reason: input.reason, detail: input.detail })
        .returning({ id: artworkReports.id, status: artworkReports.status, createdAt: artworkReports.createdAt });
      return c.json({ id: created!.id, status: created!.status, createdAt: created!.createdAt.toISOString() }, 201);
    } catch (err) {
      if (isUniqueViolation(err)) throw conflict('ALREADY_REPORTED', '이미 신고한 작품입니다. 운영팀이 검토하고 있습니다.');
      throw err;
    }
  });

  app.delete('/:id', requireVerified, async (c) => {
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
    // 지운 작품이 방문자의 벽에 남아 있지 않게 한다 (D-144)
    realtimeHooks.galleryContentChanged(gallery.id);
    // 올린 사진만 파일이 있다 (영상 작품은 영상 ID 뿐이고, 큐레이터 사진은 웹의 정적 파일이다)
    for (const key of storageKeysOf([artwork])) {
      await deps.storage.delete(key).catch((err: unknown) => console.error('[storage] 삭제 실패:', key, err));
    }
    return c.body(null, 204);
  });

  return app;
}
