import { zValidator } from '@hono/zod-validator';
import { count, eq, sql } from 'drizzle-orm';
import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { z } from 'zod';
import {
  autoPlace,
  CATEGORY_SLUGS,
  DECOR_KEYS,
  featuresWithFurniture,
  FLOOR_STYLES,
  FRAME_SIZES,
  FRAME_STYLES,
  framesForFurniture,
  FURNITURE_DATA_VERSION,
  FURNITURE_ID_PATTERN,
  FURNITURE_MAX_ITEMS,
  FURNITURE_SPECS,
  FURNITURE_TYPES,
  furnitureIssueText,
  LIMITS,
  normalizeFrame,
  normalizeFurniture,
  normalizeFurnitureItem,
  parseYouTubeVideoId,
  ROOM_SIZE,
  validateFurniture,
  VIDEO_ASPECT,
  VIDEO_CHECK_MESSAGES,
  WALL_COLORS,
  WALL_IDS,
  wallFeaturesOf,
  YOUTUBE_URL_MAX,
  type FramePlacement,
  type FurniturePlacement,
  type GalleryLayoutData,
  type Visibility,
} from '@gallery-town/shared';
import { db, type Tx } from '../db/client';
import { artworks, categories, galleries, galleryLayouts, users } from '../db/schema';
import { artworkOrder, loadGalleries, loadGalleryDto, publicGalleries, requireOwnedGallery, requireViewableGallery, storageKeysOf, toArtworkDtos } from '../galleryData';
import { recordEnter } from '../analytics';
import { realtimeHooks } from '../realtime/hooks';
import { relatedGalleries } from '../discovery';
import { randomHex, randomUrlSafe } from '../lib/crypto';
import { rateLimit } from '../lib/rateLimit';
import { viewerIdOf, viewerOf } from './discovery';
import { ApiError, badRequest, conflict, errorBody, notFound, payloadTooLarge } from '../lib/errors';
import { completeFrames, currentFrames, noWallSpace, rewriteLayout } from '../lib/frames';
import { processUploadedImage } from '../lib/images';
import { lowestFreeSlot, resolveSlots } from '../lib/slots';
import type { Storage } from '../lib/storage';
import type { VideoLookup } from '../lib/youtube';
import { currentUser, requireVerified, type AppEnv } from '../session';
import { artworkFields, galleryFields, onInvalid } from '../validation';

const createSchema = z.object({
  ...galleryFields,
  description: galleryFields.description.default(''),
  isPublic: galleryFields.isPublic.optional(),
  visibility: galleryFields.visibility.optional(),
  commentsEnabled: z.boolean().optional(),
  guestbookEnabled: z.boolean().optional(),
});
/** 공개 범위: visibility 가 있으면 그것, 없으면 isPublic(이전 클라이언트). 둘 다 없으면 undefined */
const visibilityOf = (input: { visibility?: Visibility; isPublic?: boolean }): Visibility | undefined =>
  input.visibility ?? (input.isPublic === undefined ? undefined : input.isPublic ? 'public' : 'private');
/** commentsEnabled·guestbookEnabled: 작품 댓글·방명록을 받을지 (D-115). 꺼도 기존 글은 지워지지 않는다 */
const patchSchema = z.object({ ...galleryFields, commentsEnabled: z.boolean(), guestbookEnabled: z.boolean() }).partial();
/** 액자 하나의 배치 (벽·크기·위치). 위치는 5cm 단위로 맞추고 모르는 필드는 버린다. 걸 수 있는 자리인지는 저장할 때 따로 본다 */
const frameSchema = z
  .object({
    wallId: z.enum(WALL_IDS),
    size: z.enum(FRAME_SIZES),
    position: z.object({ x: z.number().min(-ROOM_SIZE.halfD).max(ROOM_SIZE.halfD), y: z.number().min(0).max(ROOM_SIZE.height) }),
    rotation: z.literal(0).optional(),
    frameStyle: z.enum(FRAME_STYLES).nullable().optional(),
    aspect: z.number().positive().max(100).optional(),
  })
  .transform((v): FramePlacement => normalizeFrame(v)!);

/** 가구 하나의 배치. 위치는 5cm, 회전은 15° 단위로 맞춘다. 색은 그 종류의 목록에 있어야 한다. 놓을 수 있는 자리인지는 저장할 때 따로 본다 */
const furnitureItemSchema = z
  .object({
    id: z.string().regex(FURNITURE_ID_PATTERN, { error: '가구 ID 형식이 올바르지 않습니다.' }),
    type: z.enum(FURNITURE_TYPES),
    x: z.number().min(-ROOM_SIZE.halfW).max(ROOM_SIZE.halfW),
    z: z.number().min(-ROOM_SIZE.halfD).max(ROOM_SIZE.halfD),
    rotation: z.number().min(-360).max(720),
    variant: z.string().nullable().optional(),
  })
  .refine((v) => v.variant == null || (FURNITURE_SPECS[v.type].variants as readonly string[]).includes(v.variant), { error: '그 가구에 없는 색입니다.' })
  .transform((v): FurniturePlacement => normalizeFurnitureItem(v)!);

/**
 * 전시관 꾸미기 저장. 보낸 항목만 바뀐다: slots 를 빼면 지금 순서를 그대로 두고,
 * frames(작품별 액자 배치)는 보낸 작품의 것만 바꾸고 null 을 주면 지워서 이전 형식(정해진 자리 10곳)으로 되돌린다.
 * 꾸미기 항목은 값을 주면 바꾸고 null 을 주면 지워서 내부 테마의 기본 모습으로 되돌린다.
 */
const layoutSchema = z
  .object({
    slots: z.record(z.string(), artworkFields.slot).optional(),
    frames: z.record(z.string(), frameSchema).nullable().optional(),
    frameStyle: z.enum(FRAME_STYLES).nullable().optional(),
    wallColor: z.enum(WALL_COLORS).nullable().optional(),
    floorStyle: z.enum(FLOOR_STYLES).nullable().optional(),
    /** 가구 전체 목록 (보낸 목록으로 바뀐다). null 이면 모두 치운다 */
    furniture: z
      .array(furnitureItemSchema)
      .max(FURNITURE_MAX_ITEMS, { error: `가구는 전시관마다 ${FURNITURE_MAX_ITEMS}개까지 둘 수 있습니다.` })
      .nullable()
      .optional(),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), { error: '바꿀 항목을 하나 이상 보내 주세요.' });

/** 영상 작품 등록: 주소(또는 영상 ID)와 제목. 주소가 YouTube 영상 하나를 가리키는지는 parseYouTubeVideoId 가 본다 */
const videoArtworkSchema = z.object({
  kind: z.literal('youtube', { error: 'kind 는 youtube 여야 합니다.' }),
  url: z.string({ error: 'YouTube 주소를 입력해 주세요.' }).max(YOUTUBE_URL_MAX, { error: '주소가 너무 깁니다.' }),
  title: artworkFields.title,
  description: artworkFields.description.default(''),
  slot: artworkFields.slot.optional(),
});
export const INVALID_VIDEO_URL_MESSAGE = 'YouTube 영상 주소가 아닙니다. youtube.com/watch?v=…, youtu.be/…, youtube.com/shorts/… 같은 영상 주소를 넣어 주세요.';
/** 한 회원이 1분에 YouTube 에 물어볼 수 있는 수 (미리 보기 + 등록) */
export const VIDEO_LOOKUPS_PER_MINUTE = 20;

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

export function galleryRoutes(deps: { storage: Storage; videos: VideoLookup }) {
  const app = new Hono<AppEnv>();

  app.get('/', zValidator('query', z.object({ category: z.enum(CATEGORY_SLUGS).optional() }), onInvalid), async (c) => {
    const { category } = c.req.valid('query');
    const categoryId = category ? await categoryIdOf(category) : undefined;
    return c.json({ galleries: await loadGalleries(publicGalleries(categoryId)) });
  });

  app.get('/:id', async (c) => {
    const gallery = await requireViewableGallery(c.req.param('id'), c.get('user'));
    return c.json(await loadGalleryDto(gallery.id, viewerIdOf(c)));
  });

  /**
   * 전시관에 들어온 것을 센다 (실제 방문, gallery_enter). 주인·운영 계정의 방문과 같은 사람의 30분 안 재방문은 세지 않는다 (D-101, D-107).
   * POST /api/events {type: 'gallery_enter'} 와 같다 — 이전 클라이언트를 위해 남겨 둔다.
   */
  app.post('/:id/visits', async (c) => {
    const gallery = await requireViewableGallery(c.req.param('id'), c.get('user'));
    const viewer = viewerOf(c);
    rateLimit.hit(`events:${viewer.key}`, 300);
    await recordEnter(gallery, viewer);
    return c.body(null, 204);
  });

  /** 이 전시관과 같은 주제의 다른 공개 전시관 (전시관 안의 "다른 전시관") */
  app.get('/:id/related', zValidator('query', z.object({ limit: z.coerce.number().int().min(1).max(12).default(3) }), onInvalid), async (c) => {
    const gallery = await requireViewableGallery(c.req.param('id'), c.get('user'));
    return c.json({ items: await relatedGalleries(gallery, c.req.valid('query').limit) });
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
        visibility: visibilityOf(input) ?? 'public',
        ...(input.commentsEnabled !== undefined ? { commentsEnabled: input.commentsEnabled } : {}),
        ...(input.guestbookEnabled !== undefined ? { guestbookEnabled: input.guestbookEnabled } : {}),
        // 처음 전체 공개한 시각 ("새로 공개" 노출 기간의 기준). 링크 공개·비공개로 만들면 나중에 전체 공개할 때 정해진다
        publishedAt: (visibilityOf(input) ?? 'public') === 'public' ? new Date() : null,
      });
      await tx.insert(galleryLayouts).values({ galleryId: id, layoutData: { version: 1, slots: {} } });
    });
    return c.json(await loadGalleryDto(id, { userId: user.id }), 201);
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
        ...(visibilityOf(input) !== undefined ? { visibility: visibilityOf(input)! } : {}),
        ...(input.commentsEnabled !== undefined ? { commentsEnabled: input.commentsEnabled } : {}),
        ...(input.guestbookEnabled !== undefined ? { guestbookEnabled: input.guestbookEnabled } : {}),
        // 처음 전체 공개할 때만 공개 시각을 정한다. 내렸다가 다시 올리거나 수정해도 바뀌지 않는다 (D-101)
        ...(visibilityOf(input) === 'public' ? { publishedAt: sql`coalesce(${galleries.publishedAt}, now())` } : {}),
        updatedAt: new Date(),
      })
      .where(eq(galleries.id, gallery.id));
    // 공개 범위가 좁아졌으면(비공개로) 그 전시관에 실시간으로 들어와 있던 다른 사람을 내보낸다 (D-131)
    if (visibilityOf(input) !== undefined && visibilityOf(input) !== gallery.visibility) realtimeHooks.galleryChanged(gallery.id);
    // 내부 테마에 따라 벽의 구조(안쪽 벽의 창)가 달라진다. 걸 수 없게 된 액자는 가까운 빈 자리로 옮겨 저장해 둔다.
    if (input.interiorTheme !== undefined && input.interiorTheme !== gallery.theme) {
      await db.transaction(async (tx) => {
        await lockGallery(tx, gallery.id);
        const [layout] = await tx.select({ data: galleryLayouts.layoutData }).from(galleryLayouts).where(eq(galleryLayouts.galleryId, gallery.id));
        if (!layout?.data.frames) return;
        const rows = await tx.select({ id: artworks.id }).from(artworks).where(eq(artworks.galleryId, gallery.id)).orderBy(...artworkOrder);
        const ids = rows.map((r) => r.id);
        const slots = resolveSlots(ids, layout.data.slots);
        // 옮길 자리를 찾을 때 가구가 놓인 감상 공간은 피한다
        const features = featuresWithFurniture(wallFeaturesOf(input.interiorTheme!), normalizeFurniture(layout.data.furniture));
        const layoutData = rewriteLayout(layout.data, slots, currentFrames(layout.data, ids, slots, features));
        await tx.update(galleryLayouts).set({ layoutData, updatedAt: new Date() }).where(eq(galleryLayouts.galleryId, gallery.id));
      });
    }
    return c.json(await loadGalleryDto(gallery.id, viewerIdOf(c)));
  });

  app.delete('/:id', requireVerified, async (c) => {
    const gallery = await requireOwnedGallery(c.req.param('id'), currentUser(c));
    const keys = await db.transaction(async (tx) => {
      await lockGallery(tx, gallery.id);
      const rows = await tx.select({ imagePath: artworks.imagePath }).from(artworks).where(eq(artworks.galleryId, gallery.id));
      await tx.delete(galleries).where(eq(galleries.id, gallery.id)); // 작품·배치는 cascade 로 함께 지워진다
      return storageKeysOf(rows);
    });
    // 지워진 전시관에 들어와 있던 실시간 연결을 끝낸다
    realtimeHooks.galleryChanged(gallery.id);
    // DB 가 확정된 뒤에 파일을 지운다 (실패해도 요청은 성공 — 남은 파일은 고아 파일이 된다)
    await Promise.all(keys.map((key) => deps.storage.delete(key).catch((err: unknown) => console.error('[storage] 삭제 실패:', key, err))));
    return c.body(null, 204);
  });

  app.put('/:id/layout', requireVerified, zValidator('json', layoutSchema, onInvalid), async (c) => {
    const gallery = await requireOwnedGallery(c.req.param('id'), currentUser(c));
    const input = c.req.valid('json');
    await db.transaction(async (tx) => {
      await lockGallery(tx, gallery.id);
      const rows = await tx.select({ id: artworks.id, title: artworks.title }).from(artworks).where(eq(artworks.galleryId, gallery.id)).orderBy(...artworkOrder);
      const ids = rows.map((r) => r.id);
      const known = new Set(ids);
      const foreign = () => badRequest('이 전시관에 없는 작품이 배치에 들어 있습니다.');
      if (input.slots) {
        const entries = Object.entries(input.slots);
        if (entries.some(([artworkId]) => !known.has(artworkId))) throw foreign();
        if (new Set(entries.map(([, slot]) => slot)).size !== entries.length) throw badRequest('한 액자에는 작품을 하나만 걸 수 있습니다.');
      }
      if (input.frames && Object.keys(input.frames).some((artworkId) => !known.has(artworkId))) throw foreign();

      const [current] = await tx.select({ data: galleryLayouts.layoutData }).from(galleryLayouts).where(eq(galleryLayouts.galleryId, gallery.id));
      // 요청에 빠진 작품은 남은 슬롯 중 낮은 번호부터 채운다
      const slots = resolveSlots(ids, input.slots ?? current?.data.slots ?? {});
      const wall = wallFeaturesOf(gallery.theme);
      // 가구: 보내면 그 목록으로 바꾸고, 빼면 저장된 것을 그대로 둔다
      const furniture = input.furniture === null ? [] : (input.furniture ?? normalizeFurniture(current?.data.furniture));
      if (new Set(furniture.map((f) => f.id)).size !== furniture.length) throw badRequest('같은 ID 의 가구가 두 번 들어 있습니다.');
      // 액자 배치: 보낸 작품의 것만 바꾸고, 전체가 서로 겹치지 않고 벽·문·창·가구 앞을 벗어나지 않는지 확인한 뒤 저장한다
      let frames = currentFrames(current?.data, ids, slots, wall);
      if (input.frames === null) frames = null;
      else if (input.frames) frames = completeFrames(rows, slots, { ...frames, ...input.frames }, featuresWithFurniture(wall, furniture));
      // 가구 또는 액자가 바뀌면 가구 전체를 다시 검사한다 (벽·기본 가구·출입구·작품 앞 감상 공간·겹침·통로)
      if (furniture.length && (input.furniture !== undefined || input.frames !== undefined || input.slots !== undefined)) {
        const bad = validateFurniture(furniture, { frames: frames ? Object.entries(frames) : framesForFurniture({ artworkIds: ids, slots, features: wall }) });
        if (bad) {
          const name = (id: string) => {
            const item = furniture.find((f) => f.id === id);
            return item ? FURNITURE_SPECS[item.type].name : undefined;
          };
          throw badRequest(
            `${name(bad.furnitureId) ?? '가구'}을(를) 그 자리에 둘 수 없습니다. ${furnitureIssueText(bad.issue, { artwork: (id) => rows.find((r) => r.id === id)?.title, furniture: name })}`,
          );
        }
      }
      const layoutData: GalleryLayoutData = rewriteLayout(current?.data, slots, frames);
      if (input.furniture !== undefined) {
        if (furniture.length) layoutData.furniture = { version: FURNITURE_DATA_VERSION, items: furniture };
        else delete layoutData.furniture;
      }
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
    // 가구가 바뀌었으면 실시간 서버가 그 전시관의 공간(이동 검증·입장 자리)을 새로 읽는다
    if (input.furniture !== undefined) realtimeHooks.galleryChanged(gallery.id);
    return c.json(await loadGalleryDto(gallery.id, viewerIdOf(c)));
  });

  app.get('/:id/artworks', async (c) => {
    const gallery = await requireViewableGallery(c.req.param('id'), c.get('user'));
    return c.json({ artworks: (await loadGalleryDto(gallery.id, viewerIdOf(c))).artworks });
  });

  /**
   * 새 작품을 전시관에 더한다 (사진·영상 공통): 한도 확인 → 순서·자리 정하기 → 행 넣기 → 배치 다시 쓰기.
   * 사진과 영상은 같은 작품 목록·같은 벽을 쓴다 — 한도(전시관마다 10점)와 자리 규칙이 같다 (D-121).
   */
  async function insertArtwork(
    gallery: { id: string; theme: string },
    id: string,
    input: { title: string; description: string; slot?: number },
    media: { kind: 'photo'; imagePath: string } | { kind: 'youtube'; videoId: string },
  ) {
    return db.transaction(async (tx) => {
      await lockGallery(tx, gallery.id);
      const rows = await tx.select().from(artworks).where(eq(artworks.galleryId, gallery.id)).orderBy(...artworkOrder);
      if (rows.length >= LIMITS.artworksPerGallery) throw artworkLimit();
      if (media.kind === 'youtube' && rows.some((r) => r.kind === 'youtube' && r.videoId === media.videoId)) {
        throw conflict('VIDEO_DUPLICATE', '이미 이 전시관에 걸려 있는 영상입니다.');
      }

      const [layout] = await tx.select({ data: galleryLayouts.layoutData }).from(galleryLayouts).where(eq(galleryLayouts.galleryId, gallery.id));
      const ids = rows.map((r) => r.id);
      const slots = resolveSlots(ids, layout?.data.slots ?? {});
      const used = Object.values(slots);
      const slot = input.slot ?? lowestFreeSlot(used);
      if (slot === null) throw artworkLimit();
      if (used.includes(slot)) throw conflict('SLOT_TAKEN', '그 액자에는 이미 작품이 걸려 있습니다.');

      const sortOrder = rows.reduce((max, r) => Math.max(max, r.sortOrder), -1) + 1;
      const [created] = await tx
        .insert(artworks)
        .values({ id, galleryId: gallery.id, title: input.title, description: input.description, sortOrder, ...media })
        .returning();
      // 액자를 따로 배치한 전시관이면 새 작품의 자리도 정해 둔다: 그 번호의 자리 → 가까운 빈 자리 → 작은 액자
      const frames = currentFrames(layout?.data, ids, slots, wallFeaturesOf(gallery.theme));
      // 가구가 놓인 감상 공간 앞에는 새 액자를 걸지 않는다
      const placed = frames ? autoPlace(Object.entries(frames), slot, featuresWithFurniture(wallFeaturesOf(gallery.theme), normalizeFurniture(layout?.data.furniture))) : null;
      if (frames && !placed) throw noWallSpace();
      // 배치만 바꾸고 꾸미기 항목(액자·벽·바닥)은 그대로 둔다. 영상 액자는 16:9 로 자리를 잡는다
      const frame = placed && media.kind === 'youtube' ? { ...placed, aspect: Math.round(VIDEO_ASPECT * 1000) / 1000 } : placed;
      const layoutData = rewriteLayout(layout?.data, { ...slots, [id]: slot }, frames && frame ? { ...frames, [id]: frame } : null);
      await tx
        .insert(galleryLayouts)
        .values({ galleryId: gallery.id, layoutData })
        .onConflictDoUpdate({ target: galleryLayouts.galleryId, set: { layoutData, updatedAt: new Date() } });
      await touchGallery(tx, gallery.id);
      return toArtworkDtos([created!], { [id]: slot }, { withStatus: true }).artworks[0]!;
    });
  }

  /**
   * YouTube 영상 작품 등록 (JSON 본문, D-121~D-123). 주소에서 영상 ID 만 꺼내 저장한다 — 받은 주소·HTML 은 저장하지 않고,
   * 영상 파일도 받지 않는다. YouTube 에 없는 영상·퍼갈 수 없는 영상은 이유와 함께 거절하고, 확인하지 못했으면(YouTube 에 닿지 않음) 받는다.
   */
  async function createVideoArtwork(c: Context<AppEnv>, gallery: { id: string; theme: string }) {
    const text = await c.req.text();
    if (text.length > 16 * 1024) throw payloadTooLarge('요청 본문이 너무 큽니다.');
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      throw badRequest('요청 형식이 올바르지 않습니다.');
    }
    const fields = videoArtworkSchema.safeParse(body);
    if (!fields.success) onInvalid(fields);
    const input = fields.data!;
    const videoId = parseYouTubeVideoId(input.url);
    if (!videoId) throw new ApiError(400, 'INVALID_VIDEO_URL', INVALID_VIDEO_URL_MESSAGE);

    const [before] = await db.select({ n: count() }).from(artworks).where(eq(artworks.galleryId, gallery.id));
    if ((before?.n ?? 0) >= LIMITS.artworksPerGallery) throw artworkLimit();

    rateLimit.hit(`video-lookup:${currentUser(c).id}`, VIDEO_LOOKUPS_PER_MINUTE);
    const check = await deps.videos(videoId);
    if (check.status === 'not_found') throw new ApiError(422, 'VIDEO_NOT_FOUND', VIDEO_CHECK_MESSAGES.not_found);
    if (check.status === 'not_embeddable') throw new ApiError(422, 'VIDEO_NOT_EMBEDDABLE', VIDEO_CHECK_MESSAGES.not_embeddable);

    const dto = await insertArtwork(gallery, `a_${randomUrlSafe(12)}`, input, { kind: 'youtube', videoId });
    // videoCheck: 'unknown' 이면 화면이 "확인하지 못했다"는 안내를 함께 보여 준다
    return c.json({ ...dto, videoCheck: check.status }, 201);
  }

  app.post(
    '/:id/artworks',
    requireVerified,
    // 본문을 읽는 동안 크기를 센다. 파일 외 필드와 multipart 구분선 몫으로 조금 여유를 둔다.
    bodyLimit({ maxSize: LIMITS.uploadMaxBytes + 64 * 1024, onError: (c) => c.json(errorBody('PAYLOAD_TOO_LARGE', uploadTooLarge().message), 413) }),
    async (c) => {
      const gallery = await requireOwnedGallery(c.req.param('id'), currentUser(c));
      // 본문 형식이 유형을 가른다: JSON 은 영상(주소), multipart 는 사진(파일)
      if ((c.req.header('content-type') ?? '').toLowerCase().startsWith('application/json')) return createVideoArtwork(c, gallery);
      // 사진 디코딩·다시 인코딩은 무겁다 — 올리고 지우기를 되풀이해 서버를 붙잡지 못하게 회원마다 분당 20장·시간당 200장
      rateLimit.hit(`upload:${currentUser(c).id}`, 20);
      rateLimit.hit(`upload-hour:${currentUser(c).id}`, 200, 3600_000);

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

      try {
        return c.json(await insertArtwork(gallery, `a_${randomUrlSafe(12)}`, input, { kind: 'photo', imagePath: key }), 201);
      } catch (err) {
        await deps.storage.delete(key).catch(() => {});
        throw err;
      }
    },
  );

  return app;
}
