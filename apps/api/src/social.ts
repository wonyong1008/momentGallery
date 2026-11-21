// 소셜: 작품 좋아요, 작품 댓글, 전시관 방명록, 댓글·방명록 신고 (D-112~D-118). 라우트는 routes/social.ts.
// 수(좋아요·댓글)는 따로 적어 두지 않고 그때그때 센다 — 인덱스(기본 키, comments_artwork_idx, comments_gallery_idx)로 세므로
// 실제 데이터와 어긋날 일이 없다. 이 파일의 어떤 것도 행동 이벤트(analytics.ts)를 남기지 않는다: 좋아요·댓글·방명록은 방문·조회 수와 별개다.
import { and, desc, eq, sql } from 'drizzle-orm';
import {
  artworkStatusOf,
  COMMENT_RULES,
  commentIssue,
  normalizeCommentBody,
  type ArtworkSocialDto,
  type CommentDto,
  type CommentKind,
  type CommentPageDto,
  type CommentReportReason,
  type LikeResultDto,
} from '@gallery-town/shared';
import { db } from './db/client';
import { artworkLikes, artworks, commentReports, comments, galleries, users, type ArtworkRow, type CommentRow, type GalleryRow, type UserRow } from './db/schema';
import { decodeCursor, encodeCursor } from './discovery';
import { canViewGallery } from './galleryData';
import { ApiError, badRequest, conflict, forbidden, isUniqueViolation, notFound } from './lib/errors';
import { rateLimit } from './lib/rateLimit';
import { isIdLike } from './validation';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** 다른 사람에게 보이는 글: 지우지 않았고 관리자가 숨기지 않은 것 */
export const visibleCommentSql = sql`${comments.deletedAt} is null and ${comments.moderation} = 'none'`;

const artworkNotFound = () => notFound('작품을 찾을 수 없습니다.');
const commentNotFound = () => notFound('글을 찾을 수 없습니다.');
const disabledError = (kind: CommentKind) =>
  new ApiError(403, kind === 'artwork' ? 'COMMENTS_DISABLED' : 'GUESTBOOK_DISABLED', kind === 'artwork' ? '이 전시관은 작품 댓글을 받지 않습니다.' : '이 전시관은 방명록을 받지 않습니다.');

export interface ArtworkTarget {
  artwork: ArtworkRow;
  gallery: GalleryRow;
  isOwner: boolean;
  /** 정상 공개 작품인지. 아니면(사용자 비공개·관리자 숨김·삭제 처리) 주인만 읽을 수 있고 아무도 좋아요·댓글을 남길 수 없다 */
  active: boolean;
}

/**
 * 볼 수 있는 작품만 돌려준다. 비공개 전시관의 작품과 숨긴 작품은 주인이 아니면 없는 것처럼 404 —
 * 좋아요·댓글의 조회와 작성이 모두 이 확인을 지난다 (D-098, D-106).
 */
export async function requireArtworkTarget(id: string, user: UserRow | null): Promise<ArtworkTarget> {
  if (!isIdLike(id)) throw artworkNotFound();
  const [row] = await db.select({ artwork: artworks, gallery: galleries }).from(artworks).innerJoin(galleries, eq(galleries.id, artworks.galleryId)).where(eq(artworks.id, id)).limit(1);
  if (!row || !(await canViewGallery(row.gallery, user?.id ?? null))) throw artworkNotFound();
  const isOwner = user !== null && row.gallery.ownerId === user.id;
  const active = artworkStatusOf(row.artwork) === 'active';
  if (!active && !isOwner) throw artworkNotFound();
  return { ...row, isOwner, active };
}

const requireActive = (target: ArtworkTarget): void => {
  if (!target.active) throw conflict('ARTWORK_UNAVAILABLE', '숨겨진 작품에는 좋아요와 댓글을 남길 수 없습니다.');
};

// ── 좋아요 ──────────────────────────────────────────────
const likeCountOf = async (artworkId: string): Promise<number> => {
  const [r] = await db.select({ n: sql<number>`count(*)::int` }).from(artworkLikes).where(eq(artworkLikes.artworkId, artworkId));
  return r?.n ?? 0;
};

/** 작품의 좋아요·댓글·조회 수와 내가 눌렀는지 — 질의 한 번 */
export async function artworkSocial(target: ArtworkTarget, user: UserRow | null): Promise<ArtworkSocialDto> {
  const id = target.artwork.id;
  // 댓글을 받지 않는 전시관의 댓글은 주인에게만 보이므로 수도 주인에게만 준다
  const showComments = target.gallery.commentsEnabled || target.isOwner;
  const result = await db.execute(sql`
    select (select count(*) from artwork_likes l where l.artwork_id = ${id})::int as likes,
           (select count(*) from comments c where c.artwork_id = ${id} and c.deleted_at is null and c.moderation = 'none')::int as comments,
           (select coalesce(sum(s.views), 0) from artwork_daily_stats s where s.artwork_id = ${id})::int as views,
           (select coalesce(sum(s.plays), 0) from artwork_daily_stats s where s.artwork_id = ${id})::int as plays,
           ${user ? sql`exists (select 1 from artwork_likes l where l.artwork_id = ${id} and l.user_id = ${user.id})` : sql`false`} as liked`);
  const r = result.rows[0] as { likes: number; comments: number; views: number; plays: number; liked: boolean };
  return {
    artworkId: id,
    likeCount: r.likes,
    liked: Boolean(r.liked),
    commentCount: showComments ? r.comments : 0,
    viewCount: r.views,
    // 재생 시작 수는 영상 작품에만 (Gallery Town 안에서 센 수, D-125)
    ...(target.artwork.kind === 'youtube' ? { playCount: r.plays } : {}),
    commentsEnabled: target.gallery.commentsEnabled,
  };
}

/** 좋아요를 누르거나(true) 취소한다(false). 여러 번 보내도 결과가 같다 — 한 사람·한 작품에 하나는 기본 키가 지킨다 */
export async function setLike(target: ArtworkTarget, user: UserRow, liked: boolean): Promise<LikeResultDto> {
  rateLimit.hit(`like:${user.id}`, COMMENT_RULES.likesPerMinute);
  if (liked) {
    requireActive(target);
    await db.insert(artworkLikes).values({ artworkId: target.artwork.id, userId: user.id }).onConflictDoNothing();
  } else {
    await db.delete(artworkLikes).where(and(eq(artworkLikes.artworkId, target.artwork.id), eq(artworkLikes.userId, user.id)));
  }
  return { liked, likeCount: await likeCountOf(target.artwork.id) };
}

// ── 댓글·방명록 ─────────────────────────────────────────
export interface CommentScope {
  kind: CommentKind;
  gallery: GalleryRow;
  /** 작품 댓글일 때만 */
  artworkId: string | null;
}

const scopeSql = (scope: CommentScope) =>
  scope.kind === 'artwork' ? eq(comments.artworkId, scope.artworkId!) : and(eq(comments.galleryId, scope.gallery.id), eq(comments.kind, 'guestbook'));
const enabledOf = (scope: CommentScope) => (scope.kind === 'artwork' ? scope.gallery.commentsEnabled : scope.gallery.guestbookEnabled);

type AuthorCols = { nickname: string; handle: string | null };
const toDto = (row: CommentRow, author: AuthorCols, gallery: GalleryRow, viewer: UserRow | null): CommentDto => {
  const mine = viewer !== null && row.authorId === viewer.id;
  return {
    id: row.id,
    kind: row.kind,
    body: row.body,
    createdAt: row.createdAt.toISOString(),
    author: { nickname: author.nickname, handle: author.handle ?? null },
    byOwner: row.authorId === gallery.ownerId,
    mine,
    canDelete: mine || (viewer !== null && gallery.ownerId === viewer.id),
  };
};

/**
 * 최신순 한 쪽. 받지 않는 중이면 주인에게만 기존 글을 준다 (지우지 않고 가려 둔다, D-115).
 * 작성자는 한 번의 조인으로 함께 읽는다 (글마다 따로 묻지 않는다).
 */
export async function listComments(scope: CommentScope, viewer: UserRow | null, opts: { cursor?: string; limit: number }): Promise<CommentPageDto> {
  const enabled = enabledOf(scope);
  const isOwner = viewer !== null && scope.gallery.ownerId === viewer.id;
  if (!enabled && !isOwner) return { enabled, items: [], total: 0, nextCursor: null };
  const base = and(scopeSql(scope), visibleCommentSql);
  const c = opts.cursor ? decodeCursor(opts.cursor) : null;
  if (c && !UUID.test(c.id)) throw badRequest('cursor 값이 올바르지 않습니다.');
  const [rows, [count]] = await Promise.all([
    db
      .select({ comment: comments, nickname: users.nickname, handle: users.handle })
      .from(comments)
      .innerJoin(users, eq(users.id, comments.authorId))
      .where(and(base, c ? sql`(${comments.createdAt}, ${comments.id}) < (${c.at}::timestamptz, ${c.id}::uuid)` : undefined))
      .orderBy(desc(comments.createdAt), desc(comments.id))
      .limit(opts.limit + 1),
    db.select({ n: sql<number>`count(*)::int` }).from(comments).where(base),
  ]);
  const page = rows.slice(0, opts.limit);
  const last = page[page.length - 1];
  return {
    enabled,
    items: page.map((r) => toDto(r.comment, r, scope.gallery, viewer)),
    total: count?.n ?? 0,
    nextCursor: rows.length > opts.limit && last ? encodeCursor(last.comment.createdAt, last.comment.id) : null,
  };
}

/**
 * 글을 쓴다. 작성자는 언제나 세션의 회원이다 (요청 본문의 값으로 정하지 않는다).
 * 남용 막기: 회원당 분·시간·하루 한도, 같은 곳에 같은 글 다시 쓰기, 같은 글을 여러 곳에 되풀이하기.
 */
export async function createComment(scope: CommentScope, author: UserRow, rawBody: string, now = new Date()): Promise<CommentDto> {
  if (!enabledOf(scope)) throw disabledError(scope.kind);
  const body = normalizeCommentBody(rawBody);
  const issue = commentIssue(body);
  if (issue) throw badRequest(issue);
  rateLimit.hit(`comment-min:${author.id}`, COMMENT_RULES.perMinute, 60_000);
  rateLimit.hit(`comment-hour:${author.id}`, COMMENT_RULES.perHour, 3600_000);
  rateLimit.hit(`comment-day:${author.id}`, COMMENT_RULES.perDay, 86_400_000);

  // 최근에 쓴 같은 글 (지운 것도 센다 — 지우고 다시 쓰는 도배를 막는다)
  const since = new Date(now.getTime() - COMMENT_RULES.duplicateMinutes * 60_000);
  const recent = await db
    .select({ galleryId: comments.galleryId, artworkId: comments.artworkId, kind: comments.kind })
    .from(comments)
    .where(and(eq(comments.authorId, author.id), eq(comments.body, body), sql`${comments.createdAt} > ${since}`))
    .limit(COMMENT_RULES.repeatLimit + 1);
  const sameTarget = recent.some((r) => r.kind === scope.kind && r.galleryId === scope.gallery.id && r.artworkId === scope.artworkId);
  if (sameTarget) throw conflict('DUPLICATE_COMMENT', '방금 같은 글을 남겼습니다.');
  if (recent.length >= COMMENT_RULES.repeatLimit) throw conflict('DUPLICATE_COMMENT', '같은 글을 여러 곳에 되풀이해 남길 수 없습니다. 잠시 뒤에 다시 써 주세요.');

  // 시각을 밀리초 단위로 넣는다 — 다음 쪽 커서(ISO 문자열)와 정확히 같은 값으로 비교된다
  const [row] = await db.insert(comments).values({ kind: scope.kind, galleryId: scope.gallery.id, artworkId: scope.artworkId, authorId: author.id, body, createdAt: now }).returning();
  return toDto(row!, author, scope.gallery, author);
}

async function findComment(id: string): Promise<{ comment: CommentRow; gallery: GalleryRow; artwork: ArtworkRow | null; authorName: string } | undefined> {
  if (!UUID.test(id)) return undefined;
  const [row] = await db
    .select({ comment: comments, gallery: galleries, artwork: artworks, authorName: users.nickname })
    .from(comments)
    .innerJoin(galleries, eq(galleries.id, comments.galleryId))
    .innerJoin(users, eq(users.id, comments.authorId))
    .leftJoin(artworks, eq(artworks.id, comments.artworkId))
    .where(eq(comments.id, id))
    .limit(1);
  return row;
}

/** 이 사람이 지금 읽을 수 있는 글인지: 전시관·작품을 볼 수 있고, 지우거나 숨기지 않았고, 받지 않는 중이 아닌 것 */
async function readable(row: NonNullable<Awaited<ReturnType<typeof findComment>>>, user: UserRow): Promise<boolean> {
  const isOwner = row.gallery.ownerId === user.id;
  if (!(await canViewGallery(row.gallery, user.id))) return false;
  if (row.comment.deletedAt || row.comment.moderation !== 'none') return false;
  if (row.artwork && artworkStatusOf(row.artwork) !== 'active' && !isOwner) return false;
  const enabled = row.comment.kind === 'artwork' ? row.gallery.commentsEnabled : row.gallery.guestbookEnabled;
  return enabled || isOwner;
}

/**
 * 글 지우기: 작성자 또는 그 전시관의 주인만. 그 밖의 사람은 403 (볼 수 없는 글이면 404).
 * 행은 남기고 지운 시각·지운 쪽만 적는다 — 어디에도 다시 내보내지 않는다.
 */
export async function deleteComment(id: string, user: UserRow, now = new Date()): Promise<void> {
  const row = await findComment(id);
  if (!row || row.comment.deletedAt) throw commentNotFound();
  const isAuthor = row.comment.authorId === user.id;
  const isOwner = row.gallery.ownerId === user.id;
  if (!isAuthor && !isOwner) {
    if (!(await readable(row, user))) throw commentNotFound();
    throw forbidden('다른 사람의 글은 지울 수 없습니다.');
  }
  await db
    .update(comments)
    .set({ deletedAt: now, deletedBy: isAuthor ? 'author' : 'owner' })
    .where(and(eq(comments.id, id), sql`${comments.deletedAt} is null`));
}

/** 글 신고 (D-117). 읽을 수 있는 남의 글만. 처리 전인 같은 신고는 다시 받지 않는다. 신고만으로는 숨기지 않는다 */
export async function reportComment(id: string, reporter: UserRow, input: { reason: CommentReportReason; detail: string }) {
  const row = await findComment(id);
  if (!row || !(await readable(row, reporter))) throw commentNotFound();
  if (row.comment.authorId === reporter.id) throw badRequest('내가 쓴 글은 신고할 수 없습니다. 지우려면 삭제를 누르세요.');
  rateLimit.hit(`report-hour:${reporter.id}`, COMMENT_RULES.reportsPerHour, 3600_000);
  rateLimit.hit(`report-day:${reporter.id}`, COMMENT_RULES.reportsPerDay, 86_400_000);
  try {
    const [created] = await db
      .insert(commentReports)
      .values({
        commentId: row.comment.id,
        kind: row.comment.kind,
        galleryId: row.gallery.id,
        artworkId: row.comment.artworkId,
        commentBody: row.comment.body,
        authorName: row.authorName,
        reporterId: reporter.id,
        reason: input.reason,
        detail: input.detail,
      })
      .returning({ id: commentReports.id, status: commentReports.status, createdAt: commentReports.createdAt });
    return { id: created!.id, status: created!.status, createdAt: created!.createdAt.toISOString() };
  } catch (err) {
    if (isUniqueViolation(err)) throw conflict('ALREADY_REPORTED', '이미 신고한 글입니다. 운영팀이 검토하고 있습니다.');
    throw err;
  }
}
