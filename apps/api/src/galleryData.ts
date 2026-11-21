// 전시관 조회와 GalleryDto 조립, 소유권 확인.
import { and, asc, desc, eq, inArray, sql, type SQL } from 'drizzle-orm';
import {
  artworkStatusOf,
  FURNITURE_DATA_VERSION,
  REMOVED_ARTWORK_IMAGE,
  normalizeDecor,
  normalizeFurniture,
  wallFeaturesOf,
  youtubeThumbUrl,
  type ArtworkDto,
  type CategoryId,
  type ExteriorStyle,
  type GalleryDto,
  type GalleryLayoutData,
  type InteriorTheme,
} from '@gallery-town/shared';
import { db } from './db/client';
import { ownerKeyOf } from './lib/ownerKey';
import { artworks, categories, friendships, galleries, galleryLayouts, users, type ArtworkRow, type GalleryRow, type UserRow } from './db/schema';
import { forbidden, notFound } from './lib/errors';
import { currentFrames } from './lib/frames';
import { resolveSlots } from './lib/slots';
import { isIdLike } from './validation';

/** image_path → 클라이언트가 쓰는 URL */
export const imageUrlOf = (imagePath: string): string => (imagePath.startsWith('/') ? imagePath : `/api/files/${imagePath}`);

/**
 * 작품을 벽·목록에 보여 줄 그림의 주소. 사진은 그 이미지, 영상은 YouTube 가 주는 썸네일이다 (D-122).
 * 영상의 썸네일은 서버에 두지 않으므로 파일 라우트를 지나지 않는다 — 숨긴 영상은 응답에 작품 자체를 담지 않아 막는다.
 */
export const artworkThumbOf = (row: Pick<ArtworkRow, 'kind' | 'imagePath' | 'videoId'>): string =>
  row.kind === 'youtube' && row.videoId ? youtubeThumbUrl(row.videoId, 'thumb') : imageUrlOf(row.imagePath ?? '');

/** 업로드 파일(Storage 키)인 image_path 만 고른다. 영상 작품(파일 없음)과 웹의 정적 경로는 빠진다 */
export const storageKeysOf = (rows: readonly { imagePath: string | null }[]): string[] =>
  rows.map((r) => r.imagePath).filter((p): p is string => typeof p === 'string' && !p.startsWith('/'));

/** 다른 사람에게 보이는 작품(정상 공개)만 고르는 SQL 조건 (D-106) */
export const visibleArtworkSql = sql`${artworks.ownerHidden} = false and ${artworks.moderation} = 'none'`;

/**
 * 작품 DTO. withStatus 는 주인에게 보내는 응답이다 — 공개 상태·관리자 조치 사유를 함께 주고,
 * 삭제 처리된 작품은 이미지 대신 빈 액자 그림을 준다 (주인도 원본을 받지 않는다 — 영상이면 영상 ID 도 주지 않는다).
 */
export function toArtworkDtos(rows: readonly ArtworkRow[], slots: Readonly<Record<string, unknown>>, opts: { withStatus?: boolean } = {}): { artworks: ArtworkDto[]; slots: Record<string, number> } {
  const resolved = resolveSlots(rows.map((r) => r.id), slots);
  return {
    slots: resolved,
    artworks: rows.map((r) => {
      const status = artworkStatusOf(r);
      return {
        id: r.id,
        title: r.title,
        description: r.description,
        kind: r.kind,
        imageUrl: status === 'removed' ? REMOVED_ARTWORK_IMAGE : artworkThumbOf(r),
        ...(r.kind === 'youtube' && r.videoId && status !== 'removed' ? { video: { provider: 'youtube' as const, videoId: r.videoId } } : {}),
        slot: resolved[r.id]!,
        sortOrder: r.sortOrder,
        ...(opts.withStatus ? { status, moderationReason: r.moderation === 'none' ? null : r.moderationReason } : {}),
      };
    }),
  };
}

/** 응답을 받는 사람. 그 사람이 주인인 전시관은 숨긴 작품까지 상태와 함께, 아니면 정상 공개 작품만 담는다 */
export interface GalleryViewer {
  userId: string | null;
}
export const PUBLIC_VIEW: GalleryViewer = { userId: null };

export const artworkOrder = [asc(artworks.sortOrder), asc(artworks.createdAt), asc(artworks.id)];

/** 조건에 맞는 전시관을 DTO 로 돌려준다. 운영자 전시관(시드 순서) 먼저, 그다음 최신순. */
export async function loadGalleries(where: SQL | undefined, viewer: GalleryViewer = PUBLIC_VIEW): Promise<GalleryDto[]> {
  const isOperator = sql<boolean>`${users.role} = 'operator'`;
  const rows = await db
    .select({ gallery: galleries, ownerName: users.nickname, isOperator, category: categories.slug })
    .from(galleries)
    .innerJoin(users, eq(users.id, galleries.ownerId))
    .innerJoin(categories, eq(categories.id, galleries.categoryId))
    .where(where)
    .orderBy(desc(isOperator), sql`case when ${isOperator} then ${galleries.createdAt} end asc`, desc(galleries.createdAt), asc(galleries.id));
  if (rows.length === 0) return [];

  const ids = rows.map((r) => r.gallery.id);
  const [artworkRows, layoutRows] = await Promise.all([
    db.select().from(artworks).where(inArray(artworks.galleryId, ids)).orderBy(...artworkOrder),
    db.select().from(galleryLayouts).where(inArray(galleryLayouts.galleryId, ids)),
  ]);
  const artworksByGallery = new Map<string, ArtworkRow[]>();
  for (const a of artworkRows) {
    const list = artworksByGallery.get(a.galleryId);
    if (list) list.push(a);
    else artworksByGallery.set(a.galleryId, [a]);
  }
  const layoutByGallery = new Map(layoutRows.map((l) => [l.galleryId, l.layoutData]));

  return rows.map(({ gallery, ownerName, isOperator, category }) => {
    const stored = layoutByGallery.get(gallery.id);
    // 주인이 아니면 숨긴 작품(사용자 비공개·관리자 숨김·삭제 처리)은 아예 담지 않는다 — 제목도 이미지 주소도 보내지 않는다.
    // 남은 작품의 자리(slots·frames)는 저장된 그대로라 배치가 흐트러지지 않고, 숨긴 작품의 자리는 빈 벽으로 보인다.
    const owner = viewer.userId !== null && viewer.userId === gallery.ownerId;
    const all = artworksByGallery.get(gallery.id) ?? [];
    const rowsForViewer = owner ? all : all.filter((a) => artworkStatusOf(a) === 'active');
    const { artworks: artworkDtos, slots } = toArtworkDtos(rowsForViewer, stored?.slots ?? {}, { withStatus: owner });
    // 대표 이미지는 다른 사람에게도 보이는 작품 중에서 고른다
    const cover = artworkDtos.filter((a) => !a.status || a.status === 'active').reduce<ArtworkDto | null>((best, a) => (!best || a.slot < best.slot ? a : best), null);
    // 액자를 따로 배치한 전시관(version 2)은 작품마다 배치를 내보낸다. 지금의 작품 목록과 벽 구조에 맞춰 풀어서 준다
    const frames = currentFrames(stored, artworkDtos.map((a) => a.id), slots, wallFeaturesOf(gallery.theme));
    // 꾸미기 항목은 지금 목록에 있는 값만 내보낸다 (모르는 값은 테마 기본 모습으로 보인다)
    // 가구는 읽을 수 있는 것만 내보낸다. 가구가 없는 전시관(0.8.0 이전 포함)은 furniture 가 없다
    const furniture = normalizeFurniture(stored?.furniture);
    const layout: GalleryLayoutData = {
      version: frames ? 2 : 1,
      slots,
      ...(frames ? { frames } : {}),
      ...normalizeDecor(stored),
      ...(furniture.length ? { furniture: { version: FURNITURE_DATA_VERSION, items: furniture } } : {}),
    };
    return {
      id: gallery.id,
      ownerKey: ownerKeyOf(gallery.ownerId),
      ownerName,
      title: gallery.title,
      description: gallery.description,
      category: category as CategoryId,
      interiorTheme: gallery.theme as InteriorTheme,
      exterior: gallery.exterior as ExteriorStyle,
      exteriorColor: gallery.exteriorColor,
      isPublic: gallery.visibility === 'public',
      visibility: gallery.visibility,
      isOperator,
      publishedAt: gallery.publishedAt?.toISOString() ?? null,
      coverImageUrl: cover?.imageUrl ?? null,
      artworks: artworkDtos,
      layout,
      commentsEnabled: gallery.commentsEnabled,
      guestbookEnabled: gallery.guestbookEnabled,
      createdAt: gallery.createdAt.toISOString(),
      updatedAt: gallery.updatedAt.toISOString(),
    };
  });
}

export async function loadGalleryDto(id: string, viewer: GalleryViewer = PUBLIC_VIEW): Promise<GalleryDto> {
  const [dto] = await loadGalleries(eq(galleries.id, id), viewer);
  if (!dto) throw notFound('전시관을 찾을 수 없습니다.');
  return dto;
}

const galleryNotFound = () => notFound('전시관을 찾을 수 없습니다.');

async function findGallery(id: string): Promise<GalleryRow | undefined> {
  if (!isIdLike(id)) return undefined;
  const [row] = await db.select().from(galleries).where(eq(galleries.id, id)).limit(1);
  return row;
}

/**
 * 볼 수 있는 전시관만 돌려준다 (D-098, D-168). 전체 공개·링크 공개는 누구나(주소를 아는 사람), 친구 공개는 주인과 수락된 친구,
 * 비공개 전시관은 주인만 — 볼 수 없으면 ID 를 직접 넣어도 없는 것처럼 404.
 */
export async function requireViewableGallery(id: string, user: UserRow | null): Promise<GalleryRow> {
  const gallery = await findGallery(id);
  if (!gallery || !(await canViewGallery(gallery, user?.id ?? null))) throw galleryNotFound();
  return gallery;
}

type AccessRow = Pick<GalleryRow, 'visibility' | 'ownerId'>;

/**
 * 이 사람이 이 전시관(과 그 작품·이미지·댓글·방명록·실시간 Room)을 볼 수 있는지 — **모든 경로가 이 한 곳을 쓴다** (D-098, D-168).
 * 친구 공개는 친구 관계를 DB 에서 확인한다(요청 중은 친구가 아니다. 차단하면 관계 행이 지워지므로 친구가 아니게 된다).
 */
export async function canViewGallery(gallery: AccessRow, userId: string | null): Promise<boolean> {
  if (gallery.visibility === 'public' || gallery.visibility === 'unlisted') return true;
  if (userId === null) return false;
  if (gallery.ownerId === userId) return true;
  return gallery.visibility === 'friends' && (await areFriends(gallery.ownerId, userId));
}

/**
 * 친구 관계를 이미 알 때 쓰는 같은 규칙 (여러 사람을 한꺼번에 다시 확인할 때 — 실시간 Room 의 재확인).
 * `friendOfOwner` 는 그 사람이 주인의 수락된 친구인지
 */
export const canViewKnowing = (gallery: AccessRow, userId: string | null, friendOfOwner: boolean): boolean =>
  gallery.visibility === 'public' ||
  gallery.visibility === 'unlisted' ||
  (userId !== null && (gallery.ownerId === userId || (gallery.visibility === 'friends' && friendOfOwner)));

/** 두 회원이 수락된 친구인지 (한 쌍에 행 하나, user_low < user_high — D-147) */
export async function areFriends(a: string, b: string): Promise<boolean> {
  if (a === b) return false;
  const [low, high] = a < b ? [a, b] : [b, a];
  const [row] = await db
    .select({ id: friendships.id })
    .from(friendships)
    .where(and(eq(friendships.userLow, low), eq(friendships.userHigh, high), eq(friendships.status, 'accepted')))
    .limit(1);
  return Boolean(row);
}

/** 그 회원의 수락된 친구 ID 들 */
export async function acceptedFriendIds(userId: string): Promise<Set<string>> {
  const rows = await db
    .select({ low: friendships.userLow, high: friendships.userHigh })
    .from(friendships)
    .where(and(eq(friendships.status, 'accepted'), sql`(${friendships.userLow} = ${userId} or ${friendships.userHigh} = ${userId})`));
  return new Set(rows.map((r) => (r.low === userId ? r.high : r.low)));
}

/** 고칠 수 있는 전시관만 돌려준다. 남의 전시관이면 공개는 403, 비공개는 404. */
export async function requireOwnedGallery(id: string, user: UserRow): Promise<GalleryRow> {
  const gallery = await findGallery(id);
  if (!gallery) throw galleryNotFound();
  if (gallery.ownerId !== user.id) {
    // 볼 수 없는 전시관(비공개, 친구가 아닌 사람의 친구 공개)은 있는지도 알리지 않는다
    if (!(await canViewGallery(gallery, user.id))) throw galleryNotFound();
    throw forbidden('다른 사람의 전시관은 수정할 수 없습니다.');
  }
  return gallery;
}

/** 작품과 그 전시관을 함께 찾아 소유권을 확인한다. */
export async function requireOwnedArtwork(id: string, user: UserRow): Promise<{ artwork: ArtworkRow; gallery: GalleryRow }> {
  const artworkNotFound = () => notFound('작품을 찾을 수 없습니다.');
  if (!isIdLike(id)) throw artworkNotFound();
  const [row] = await db
    .select({ artwork: artworks, gallery: galleries })
    .from(artworks)
    .innerJoin(galleries, eq(galleries.id, artworks.galleryId))
    .where(eq(artworks.id, id))
    .limit(1);
  if (!row) throw artworkNotFound();
  if (row.gallery.ownerId !== user.id) {
    if (!(await canViewGallery(row.gallery, user.id))) throw artworkNotFound();
    throw forbidden('다른 사람의 작품은 수정할 수 없습니다.');
  }
  return row;
}

export const publicGalleries = (categoryId?: number): SQL | undefined =>
  and(eq(galleries.visibility, 'public'), categoryId === undefined ? undefined : eq(galleries.categoryId, categoryId));
