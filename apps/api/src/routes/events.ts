// POST /api/events — 브라우저가 보내는 행동 이벤트 (D-107). 기준은 docs/ANALYTICS.md.
// 브라우저가 보낸 값은 종류와 대상 ID 만 쓰고, 나머지(시각·체류 시간·방문자·공개 여부)는 서버가 정한다.
import { zValidator } from '@hono/zod-validator';
import { eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';
import { CLIENT_EVENT_TYPES } from '@gallery-town/shared';
import { recordArtworkExpand, recordArtworkView, recordEnter, recordExit, recordVideoPlay } from '../analytics';
import { db } from '../db/client';
import { artworks } from '../db/schema';
import { requireViewableGallery } from '../galleryData';
import { badRequest, notFound } from '../lib/errors';
import { rateLimit } from '../lib/rateLimit';
import type { AppEnv } from '../session';
import { isIdLike, onInvalid } from '../validation';
import { streetEntryAllowed } from '../recommend';
import { viewerOf } from './discovery';

const id = z.string().refine(isIdLike, { error: 'ID 형식이 올바르지 않습니다.' });
const eventSchema = z.discriminatedUnion(
  'type',
  [
    // visitId: 거리의 문으로 들어왔을 때 그 방문 구성의 ID (선택). 유형은 받지 않는다 — 서버가 자기 기록에서 정한다 (D-172)
    z.object({ type: z.literal('gallery_enter'), galleryId: id, visitId: z.string().max(64).regex(/^[A-Za-z0-9_-]+$/).optional() }),
    z.object({ type: z.literal('gallery_exit'), galleryId: id }),
    z.object({ type: z.literal('artwork_view'), galleryId: id, artworkId: id }),
    z.object({ type: z.literal('artwork_expand'), galleryId: id, artworkId: id }),
    z.object({ type: z.literal('video_play'), galleryId: id, artworkId: id }),
  ],
  { error: `type 은 ${CLIENT_EVENT_TYPES.join(', ')} 중 하나여야 합니다.` },
);

export function eventRoutes() {
  const app = new Hono<AppEnv>();

  /**
   * 응답의 counted 는 이번 이벤트가 집계에 들어갔는지다 (중복·주인·운영 계정이면 false). 브라우저는 결과를 기다리지 않아도 된다.
   * 볼 수 없는 전시관(비공개, 없음)은 404 — 비공개 전시관의 통계는 밖에서 만들 수 없다.
   */
  app.post('/', zValidator('json', eventSchema, onInvalid), async (c) => {
    const viewer = viewerOf(c);
    rateLimit.hit(`events:${viewer.key}`, 300);
    const ev = c.req.valid('json');
    const gallery = await requireViewableGallery(ev.galleryId, c.get('user'));
    switch (ev.type) {
      case 'gallery_enter':
        return c.json(await recordEnter(gallery, viewer, new Date(), { fromStreet: ev.visitId !== undefined && streetEntryAllowed(ev.visitId, gallery.id, viewer) }));
      case 'gallery_exit':
        return c.json(await recordExit(gallery, viewer));
      case 'artwork_view':
      case 'artwork_expand':
      case 'video_play': {
        const [artwork] = await db
          .select({ id: artworks.id, galleryId: artworks.galleryId, kind: artworks.kind, ownerHidden: artworks.ownerHidden, moderation: artworks.moderation })
          .from(artworks)
          .where(eq(artworks.id, ev.artworkId))
          .limit(1);
        if (!artwork) throw notFound('작품을 찾을 수 없습니다.');
        if (artwork.galleryId !== gallery.id) throw badRequest('그 전시관의 작품이 아닙니다.');
        if (ev.type === 'artwork_view') return c.json(await recordArtworkView(artwork, gallery.ownerId, viewer));
        if (ev.type === 'video_play') {
          // 재생은 영상 작품에만 있다 — 사진 작품에 재생 수를 만들 수 없다
          if (artwork.kind !== 'youtube') throw badRequest('영상 작품이 아닙니다.');
          return c.json(await recordVideoPlay(artwork, gallery.ownerId, viewer));
        }
        const result = await recordArtworkExpand(artwork, gallery.ownerId, viewer);
        return c.json({ ...result.expand, view: result.view });
      }
    }
  });

  return app;
}
