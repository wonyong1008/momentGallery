// 데이터베이스 스키마. drizzle-kit 이 이 파일을 직접 읽으므로 런타임 import 는 drizzle 만 쓴다
// (공용 패키지는 타입만 가져온다).
import { sql } from 'drizzle-orm';
import { bigint, bigserial, boolean, check, date, index, integer, jsonb, pgTable, primaryKey, serial, text, timestamp, unique, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import type { AdminActionTarget, ArtworkKind, AvatarCustomization, GalleryLayoutData, StreetAssignmentPlan } from '@gallery-town/shared';

const createdAt = () => timestamp('created_at', { withTimezone: true }).notNull().defaultNow();
const updatedAt = () => timestamp('updated_at', { withTimezone: true }).notNull().defaultNow();

export const users = pgTable(
  'users',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    /** 연락용 이메일. 로그인 식별자는 auth_identities 에 있으므로 여기서는 유일하지 않아도 된다. */
    email: text('email').notNull(),
    nickname: text('nickname').notNull(),
    /** 공개 사용자 ID (@ 없이, 소문자로 저장). 정하지 않으면 null. 중복 불가 (D-103) */
    handle: text('handle'),
    avatar: jsonb('avatar').$type<AvatarCustomization>().notNull(),
    role: text('role').$type<'user' | 'operator' | 'admin'>().notNull().default('user'),
    emailVerifiedAt: timestamp('email_verified_at', { withTimezone: true }),
    /** 친구에게 접속 상태를 보인다 (D-149). 끄면 친구에게 늘 오프라인으로 보인다 */
    presenceVisible: boolean('presence_visible').notNull().default(true),
    /** 친구에게 있는 장소·채널을 보이고 따라올 수 있게 한다 (D-149) */
    locationShared: boolean('location_shared').notNull().default(true),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [check('users_role_check', sql`${t.role} in ('user', 'operator', 'admin')`), unique('users_handle_unique').on(t.handle), check('users_handle_lowercase', sql`${t.handle} = lower(${t.handle})`)],
);

/**
 * 로그인 수단. 내부 회원 ID(users.id)와 제공자 쪽 식별자를 분리해 둔다.
 * 소셜 로그인은 여기에 provider 행을 더하는 방식으로 붙이며,
 * 이메일이 같다는 이유만으로 계정을 자동으로 합치지 않는다.
 */
export const authIdentities = pgTable(
  'auth_identities',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    /** 지금은 'email' 만. 이후 'google' | 'kakao' | 'naver' */
    provider: text('provider').notNull(),
    /** provider 가 'email' 이면 소문자로 정리한 이메일 */
    providerUserId: text('provider_user_id').notNull(),
    /** provider 가 'email' 일 때만 값이 있다 (Argon2id) */
    passwordHash: text('password_hash'),
    createdAt: createdAt(),
  },
  (t) => [unique('auth_identities_provider_user_unique').on(t.provider, t.providerUserId), index('auth_identities_user_id_idx').on(t.userId)],
);

export const sessions = pgTable(
  'sessions',
  {
    /** 세션 토큰의 SHA-256 (hex). 원본 토큰은 저장하지 않는다. */
    id: text('id').primaryKey(),
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: createdAt(),
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).notNull().defaultNow(),
    userAgent: text('user_agent'),
  },
  (t) => [index('sessions_user_id_idx').on(t.userId)],
);

export const passwordResetTokens = pgTable('password_reset_tokens', {
  /** 재설정 토큰의 SHA-256 (hex) */
  tokenHash: text('token_hash').primaryKey(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  usedAt: timestamp('used_at', { withTimezone: true }),
  createdAt: createdAt(),
});

/** 이메일 주소 확인 링크. 한 번만 쓸 수 있고, 새로 발급하면 이전 것은 지운다. */
export const emailVerificationTokens = pgTable(
  'email_verification_tokens',
  {
    /** 인증 토큰의 SHA-256 (hex) */
    tokenHash: text('token_hash').primaryKey(),
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    /** 확인하려는 주소. 발급 뒤 계정의 이메일이 달라졌다면 이 토큰으로는 인증되지 않는다. */
    email: text('email').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    usedAt: timestamp('used_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [index('email_verification_tokens_user_id_idx').on(t.userId)],
);

export const categories = pgTable('categories', {
  id: serial('id').primaryKey(),
  slug: text('slug').notNull().unique(),
  name: text('name').notNull(),
  sortOrder: integer('sort_order').notNull().default(0),
});

export const galleries = pgTable(
  'galleries',
  {
    /** 운영자 전시관은 기존 슬러그, 회원 전시관은 `g_` + 무작위 12자 */
    id: text('id').primaryKey(),
    ownerId: uuid('owner_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    description: text('description').notNull().default(''),
    categoryId: integer('category_id').notNull().references(() => categories.id),
    /** InteriorTheme / ExteriorStyle — 값 목록은 공용 패키지에 있고 API 경계에서 검증한다 */
    theme: text('theme').notNull(),
    exterior: text('exterior').notNull(),
    exteriorColor: text('exterior_color').notNull(),
    /** public(전체 공개) · unlisted(링크 공개) · private(비공개). 서버가 강제한다 (D-098) */
    visibility: text('visibility').$type<'public' | 'friends' | 'unlisted' | 'private'>().notNull().default('public'),
    /** 처음 전체 공개한 시각. 수정·공개 범위 변경으로 다시 정해지지 않는다 ("새로 공개" 노출 기간의 기준) */
    publishedAt: timestamp('published_at', { withTimezone: true }),
    /** 작품 댓글·방명록을 받는지 (주인이 정한다). 꺼도 기존 글은 지우지 않는다 (D-115) */
    commentsEnabled: boolean('comments_enabled').notNull().default(true),
    guestbookEnabled: boolean('guestbook_enabled').notNull().default(true),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('galleries_category_visibility_idx').on(t.categoryId, t.visibility),
    index('galleries_owner_id_idx').on(t.ownerId),
    // 최신 공개순 목록 (keyset 페이지 나누기)
    index('galleries_visibility_published_idx').on(t.visibility, t.publishedAt, t.id),
    check('galleries_visibility_check', sql`${t.visibility} in ('public', 'friends', 'unlisted', 'private')`),
  ],
);

export const artworks = pgTable(
  'artworks',
  {
    id: text('id').primaryKey(),
    galleryId: text('gallery_id').notNull().references(() => galleries.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    description: text('description').notNull().default(''),
    /** 작품 유형 (D-121). photo = 이미지 파일, youtube = YouTube 영상 임베드. 유형마다 채워지는 열이 다르다 (아래 check) */
    kind: text('kind').$type<ArtworkKind>().notNull().default('photo'),
    /** 사진 작품의 이미지. `/` 로 시작하면 웹 앱이 제공하는 정적 경로, 아니면 업로드 파일의 Storage 키. 영상 작품은 null */
    imagePath: text('image_path'),
    /** 영상 작품의 영상 ID (YouTube 는 11자). 서버가 주소에서 꺼내 검증한 값만 들어간다. 사진 작품은 null */
    videoId: text('video_id'),
    sortOrder: integer('sort_order').notNull().default(0),
    /** 주인이 다른 사람에게 보이지 않게 한 작품 (사용자 비공개) */
    ownerHidden: boolean('owner_hidden').notNull().default(false),
    /** 관리자 조치: none · hidden(관리자 숨김) · removed(삭제 처리). 주인은 바꿀 수 없다 (D-106) */
    moderation: text('moderation').$type<'none' | 'hidden' | 'removed'>().notNull().default('none'),
    /** 조치 사유 (주인에게 안내로 보인다) */
    moderationReason: text('moderation_reason'),
    moderatedAt: timestamp('moderated_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    index('artworks_gallery_sort_idx').on(t.galleryId, t.sortOrder),
    index('artworks_image_path_idx').on(t.imagePath),
    check('artworks_moderation_check', sql`${t.moderation} in ('none', 'hidden', 'removed')`),
    // 유형과 원본이 어긋난 행(사진인데 파일이 없음, 영상인데 ID 가 없거나 모양이 틀림, 둘 다 있음)을 DB 가 받지 않는다.
    // `null ~ 정규식` 은 null 이고 check 는 null 을 통과시키므로 `is not null` 을 따로 적는다
    check(
      'artworks_kind_check',
      sql`(${t.kind} = 'photo' and ${t.imagePath} is not null and ${t.videoId} is null) or (${t.kind} = 'youtube' and ${t.imagePath} is null and ${t.videoId} is not null and ${t.videoId} ~ '^[A-Za-z0-9_-]{11}$')`,
    ),
  ],
);

export const galleryLayouts = pgTable('gallery_layouts', {
  galleryId: text('gallery_id').primaryKey().references(() => galleries.id, { onDelete: 'cascade' }),
  layoutData: jsonb('layout_data').$type<GalleryLayoutData>().notNull(),
  updatedAt: updatedAt(),
});

/**
 * 전시관별·날짜별 실제 노출·방문 수 (D-101). 노출 = 전시 거리에서 그 건물을 본 것, 방문 = 다른 사람이 안으로 들어온 것.
 * 하루 한 행에 더해 가므로 이벤트 기록이 쌓이지 않는다. 시드·NPC·주인의 방문은 세지 않는다.
 */
export const galleryDailyStats = pgTable(
  'gallery_daily_stats',
  {
    galleryId: text('gallery_id')
      .notNull()
      .references(() => galleries.id, { onDelete: 'cascade' }),
    day: date('day').notNull(),
    impressions: integer('impressions').notNull().default(0),
    visits: integer('visits').notNull().default(0),
    /** 집계된 입장에 이어진 이탈 수와 그 체류 시간의 합(초). 평균 체류 = dwellSeconds ÷ exits */
    exits: integer('exits').notNull().default(0),
    dwellSeconds: bigint('dwell_seconds', { mode: 'number' }).notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.galleryId, t.day] }), index('gallery_daily_stats_day_idx').on(t.day)],
);

/**
 * 거리 부지 배정 (D-100). id = `<주제>:<기간>`. 기간 안에 처음 요청될 때 정해 저장하고, 그 뒤로는 같은 결과를 준다.
 * 나중의 실시간 Room 은 이 id 를 나눠 가져 같은 건물 배치를 본다.
 */
export const streetAssignments = pgTable('street_assignments', {
  id: text('id').primaryKey(),
  category: text('category').notNull(),
  periodStart: timestamp('period_start', { withTimezone: true }).notNull(),
  periodEnd: timestamp('period_end', { withTimezone: true }).notNull(),
  plan: jsonb('plan').$type<StreetAssignmentPlan>().notNull(),
  createdAt: createdAt(),
});

/**
 * 행동 이벤트 원본 (D-107). 집계에 들어간 이벤트만 남긴다 — 걸러진 중복·주인·운영 계정의 이벤트는 저장하지 않는다.
 * 그래서 일별 집계는 언제든 이 표에서 다시 만들 수 있다 (보존 기간 안에서). 직접 식별 정보(IP·이메일·회원 ID)는 넣지 않고,
 * 방문자는 날마다 바뀌는 소금으로 만든 해시(visitor)로만 구분한다. 보존 기간이 지나면 지운다 (ANALYTICS_RULES.rawRetentionDays).
 * 외래 키를 두지 않는다 — 전시관·작품이 지워져도 원본은 보존 기간까지 남고, 나중에 날짜 기준 파티션으로 바꾸기 쉽다.
 */
export const analyticsEvents = pgTable(
  'analytics_events',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    occurredAt: timestamp('occurred_at', { withTimezone: true }).notNull().defaultNow(),
    /** 통계의 날짜 (한국 시간). 파티션·보존 기간의 기준 */
    day: date('day').notNull(),
    type: text('type').notNull(),
    galleryId: text('gallery_id'),
    artworkId: text('artwork_id'),
    /** 날마다 바뀌는 소금으로 만든 방문자 해시 (같은 날 같은 사람만 같은 값) */
    visitor: text('visitor').notNull(),
    /** member(로그인한 회원) · guest */
    actor: text('actor').$type<'member' | 'guest'>().notNull(),
    /** 이벤트별 부가 정보 (체류 초, 검색어, 거리 배정 ID, 조회 경로 등) */
    props: jsonb('props').$type<Record<string, unknown>>().notNull().default({}),
  },
  (t) => [
    // 중복 확인: 같은 방문자·종류·전시관의 최근 이벤트
    index('analytics_events_dedupe_idx').on(t.visitor, t.type, t.galleryId, t.occurredAt),
    index('analytics_events_day_type_idx').on(t.day, t.type),
    index('analytics_events_artwork_idx').on(t.artworkId, t.occurredAt),
    check('analytics_events_type_check', sql`${t.type} in ('gallery_impression', 'gallery_enter', 'gallery_exit', 'artwork_view', 'artwork_expand', 'video_play', 'gallery_search')`),
    check('analytics_events_actor_check', sql`${t.actor} in ('member', 'guest')`),
  ],
);

/** 방문자 해시의 날짜별 소금. 이틀이 지나면 지워 그 날의 해시를 다시 만들 수 없게 한다 */
export const analyticsSalts = pgTable('analytics_salts', {
  day: date('day').primaryKey(),
  salt: text('salt').notNull(),
});

/** 작품별·날짜별 유효 조회와 확대 수 */
export const artworkDailyStats = pgTable(
  'artwork_daily_stats',
  {
    artworkId: text('artwork_id')
      .notNull()
      .references(() => artworks.id, { onDelete: 'cascade' }),
    galleryId: text('gallery_id').notNull(),
    day: date('day').notNull(),
    views: integer('views').notNull().default(0),
    expands: integer('expands').notNull().default(0),
    /** 영상 작품의 재생 시작 수 (video_play, D-125). 사진 작품은 늘 0 */
    plays: integer('plays').notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.artworkId, t.day] }), index('artwork_daily_stats_day_idx').on(t.day), index('artwork_daily_stats_gallery_idx').on(t.galleryId, t.day)],
);

/**
 * 날짜별·추천 유형별 거리 노출과 그 노출에서 이어진 입장 (D-172). 노출 = 거리에 들어가 본 v2 방문 구성의 건물(gallery_impression 의
 * props.reason, 같은 방문자·전시관 6시간에 한 번 — 기존 노출과 같은 행), 입장 = 거리의 문으로 들어와 집계된 gallery_enter 가운데
 * 그 노출(6시간 안)에 이어진 첫 입장 (props.reason·impression). 원본 이벤트에서 다시 만들 수 있다. 유형 5개 × 하루라 행이 거의 늘지 않는다.
 */
export const recommendDailyStats = pgTable(
  'recommend_daily_stats',
  {
    day: date('day').notNull(),
    reason: text('reason').notNull(),
    impressions: integer('impressions').notNull().default(0),
    enters: integer('enters').notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.day, t.reason] }), check('recommend_daily_stats_reason_check', sql`${t.reason} in ('featured', 'new', 'discover', 'curator', 'friends')`)],
);

/** 날짜별 사이트 전체 활동: 방문자 수(회원·비회원)와 검색 수 */
export const siteDailyStats = pgTable('site_daily_stats', {
  day: date('day').primaryKey(),
  memberVisitors: integer('member_visitors').notNull().default(0),
  guestVisitors: integer('guest_visitors').notNull().default(0),
  searches: integer('searches').notNull().default(0),
});

/** 작품 신고 (D-109). 신고만으로는 아무것도 숨기지 않는다 — 관리자가 보고 조치한다 */
export const artworkReports = pgTable(
  'artwork_reports',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    /** 작품이 지워지면 null (제목·전시관은 아래에 남긴다) */
    artworkId: text('artwork_id').references(() => artworks.id, { onDelete: 'set null' }),
    galleryId: text('gallery_id'),
    artworkTitle: text('artwork_title').notNull(),
    reporterId: uuid('reporter_id').references(() => users.id, { onDelete: 'set null' }),
    reason: text('reason').notNull(),
    detail: text('detail').notNull().default(''),
    status: text('status').$type<'received' | 'reviewing' | 'resolved' | 'rejected'>().notNull().default('received'),
    handledBy: uuid('handled_by').references(() => users.id, { onDelete: 'set null' }),
    handledAt: timestamp('handled_at', { withTimezone: true }),
    resolutionNote: text('resolution_note'),
    createdAt: createdAt(),
  },
  (t) => [
    index('artwork_reports_status_idx').on(t.status, t.createdAt),
    index('artwork_reports_artwork_idx').on(t.artworkId),
    // 같은 사람이 같은 작품을 처리 전에 두 번 신고할 수 없다
    uniqueIndex('artwork_reports_open_unique').on(t.artworkId, t.reporterId).where(sql`${t.status} in ('received', 'reviewing')`),
    check('artwork_reports_reason_check', sql`${t.reason} in ('copyright', 'inappropriate', 'privacy', 'spam', 'other')`),
    check('artwork_reports_status_check', sql`${t.status} in ('received', 'reviewing', 'resolved', 'rejected')`),
  ],
);

/**
 * 관리자 조치 이력 (D-110). 추가만 한다 — 고치거나 지우는 API 가 없고, DB 트리거가 UPDATE·DELETE 를 거절한다.
 * 관리자 계정이 지워져도 남도록 외래 키 대신 ID 와 그때의 이름을 적는다.
 */
export const adminActions = pgTable(
  'admin_actions',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    adminId: uuid('admin_id').notNull(),
    adminName: text('admin_name').notNull(),
    targetType: text('target_type').$type<AdminActionTarget>().notNull(),
    targetId: text('target_id').notNull(),
    /** 조치할 때의 대상 이름 (작품 제목 등) */
    targetLabel: text('target_label').notNull().default(''),
    action: text('action').notNull(),
    before: jsonb('before').$type<Record<string, unknown>>().notNull(),
    after: jsonb('after').$type<Record<string, unknown>>().notNull(),
    reason: text('reason').notNull(),
    createdAt: createdAt(),
  },
  (t) => [index('admin_actions_created_idx').on(t.createdAt), index('admin_actions_target_idx').on(t.targetType, t.targetId)],
);

/**
 * 작품 좋아요 (D-112). 한 회원이 한 작품에 하나 — 기본 키가 보장한다. 수는 세어서 내보낸다 (따로 적어 두는 수가 없어 어긋나지 않는다).
 * 작품·회원이 지워지면 함께 지워진다.
 */
export const artworkLikes = pgTable(
  'artwork_likes',
  {
    artworkId: text('artwork_id').notNull().references(() => artworks.id, { onDelete: 'cascade' }),
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.artworkId, t.userId] }), index('artwork_likes_user_idx').on(t.userId)],
);

/**
 * 작품 댓글과 전시관 방명록 (D-113). 모양·권한·조치가 같아 한 표에 두고 kind 로 가른다 (방명록은 artwork_id 가 없다).
 * 작성자·전시관 주인이 지우면 행을 남기고 deleted_at 만 적는다 (신고 검토·감사용, 어디에도 내보내지 않는다).
 * 관리자의 숨김은 moderation 으로 따로 둔다 — 작품의 owner_hidden / moderation 과 같은 원칙 (D-106).
 */
export const comments = pgTable(
  'comments',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    kind: text('kind').$type<'artwork' | 'guestbook'>().notNull(),
    galleryId: text('gallery_id').notNull().references(() => galleries.id, { onDelete: 'cascade' }),
    artworkId: text('artwork_id').references(() => artworks.id, { onDelete: 'cascade' }),
    authorId: uuid('author_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    body: text('body').notNull(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    /** author(작성자) · owner(전시관 주인) */
    deletedBy: text('deleted_by').$type<'author' | 'owner'>(),
    moderation: text('moderation').$type<'none' | 'hidden'>().notNull().default('none'),
    moderationReason: text('moderation_reason'),
    moderatedAt: timestamp('moderated_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    // 작품의 댓글 목록·수 (최신순 keyset)
    index('comments_artwork_idx').on(t.artworkId, t.createdAt, t.id),
    // 전시관의 방명록 목록·수
    index('comments_gallery_idx').on(t.galleryId, t.kind, t.createdAt, t.id),
    // 같은 사람이 최근에 쓴 글 (도배 확인)
    index('comments_author_idx').on(t.authorId, t.createdAt),
    check('comments_kind_check', sql`${t.kind} in ('artwork', 'guestbook')`),
    check('comments_target_check', sql`(${t.kind} = 'artwork') = (${t.artworkId} is not null)`),
    check('comments_moderation_check', sql`${t.moderation} in ('none', 'hidden')`),
    check('comments_deleted_by_check', sql`(${t.deletedAt} is null) = (${t.deletedBy} is null) and (${t.deletedBy} is null or ${t.deletedBy} in ('author', 'owner'))`),
  ],
);

/** 댓글·방명록 신고 (D-117). 작품 신고(artwork_reports)와 같은 상태·처리 흐름을 쓴다. 신고만으로는 숨기지 않는다 */
export const commentReports = pgTable(
  'comment_reports',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    /** 글이 완전히 지워지면(작품·전시관 삭제) null. 아래에 신고할 때의 내용을 남긴다 */
    commentId: uuid('comment_id').references(() => comments.id, { onDelete: 'set null' }),
    kind: text('kind').$type<'artwork' | 'guestbook'>().notNull(),
    galleryId: text('gallery_id'),
    artworkId: text('artwork_id'),
    commentBody: text('comment_body').notNull(),
    authorName: text('author_name').notNull(),
    reporterId: uuid('reporter_id').references(() => users.id, { onDelete: 'set null' }),
    reason: text('reason').notNull(),
    detail: text('detail').notNull().default(''),
    status: text('status').$type<'received' | 'reviewing' | 'resolved' | 'rejected'>().notNull().default('received'),
    handledBy: uuid('handled_by').references(() => users.id, { onDelete: 'set null' }),
    handledAt: timestamp('handled_at', { withTimezone: true }),
    resolutionNote: text('resolution_note'),
    createdAt: createdAt(),
  },
  (t) => [
    index('comment_reports_status_idx').on(t.status, t.createdAt),
    index('comment_reports_comment_idx').on(t.commentId),
    // 같은 사람이 같은 글을 처리 전에 두 번 신고할 수 없다
    uniqueIndex('comment_reports_open_unique').on(t.commentId, t.reporterId).where(sql`${t.status} in ('received', 'reviewing')`),
    check('comment_reports_reason_check', sql`${t.reason} in ('abuse', 'spam', 'privacy', 'inappropriate', 'other')`),
    check('comment_reports_status_check', sql`${t.status} in ('received', 'reviewing', 'resolved', 'rejected')`),
  ],
);

/**
 * 친구 관계와 처리 전 요청 (D-147). 두 사람 사이에 행 하나 — user_low < user_high 로 순서를 정해 두 방향의 중복을 DB 가 막는다.
 * pending: requested_by 가 보낸 요청(상대의 수락 전) · accepted: 친구. 거절·취소·삭제하면 행을 지운다.
 * 회원이 지워지면 함께 지워진다 (탈퇴 정리).
 */
export const friendships = pgTable(
  'friendships',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userLow: uuid('user_low').notNull().references(() => users.id, { onDelete: 'cascade' }),
    userHigh: uuid('user_high').notNull().references(() => users.id, { onDelete: 'cascade' }),
    requestedBy: uuid('requested_by').notNull(),
    status: text('status').$type<'pending' | 'accepted'>().notNull().default('pending'),
    createdAt: createdAt(),
    acceptedAt: timestamp('accepted_at', { withTimezone: true }),
  },
  (t) => [
    unique('friendships_pair_unique').on(t.userLow, t.userHigh),
    index('friendships_high_idx').on(t.userHigh),
    check('friendships_order_check', sql`${t.userLow} < ${t.userHigh}`),
    check('friendships_requester_check', sql`${t.requestedBy} in (${t.userLow}, ${t.userHigh})`),
    check('friendships_status_check', sql`${t.status} in ('pending', 'accepted') and ((${t.status} = 'accepted') = (${t.acceptedAt} is not null))`),
  ],
);

/** 사용자 차단 (D-148). 한쪽이 거는 것이고 상대에게 알리지 않는다. 회원이 지워지면 함께 지워진다 */
export const userBlocks = pgTable(
  'user_blocks',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    blockerId: uuid('blocker_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    blockedId: uuid('blocked_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    createdAt: createdAt(),
  },
  (t) => [unique('user_blocks_pair_unique').on(t.blockerId, t.blockedId), index('user_blocks_blocked_idx').on(t.blockedId), check('user_blocks_self_check', sql`${t.blockerId} <> ${t.blockedId}`)],
);

/**
 * 채팅 신고 (D-152). 채팅은 저장하지 않으므로 신고할 때 그 글과 같은 채널에서 보낸 사람이 바로 앞에 쓴 글 몇 개(context)만 증거로 남긴다.
 * 처리한 뒤 보존 기간이 지나면 글 내용을 지운다 (`evidence_purged_at`). 보낸 사람의 회원이 지워져도 이름은 남는다.
 */
export const chatReports = pgTable(
  'chat_reports',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    reporterId: uuid('reporter_id').references(() => users.id, { onDelete: 'set null' }),
    reportedUserId: uuid('reported_user_id').references(() => users.id, { onDelete: 'set null' }),
    reportedName: text('reported_name').notNull(),
    reportedHandle: text('reported_handle'),
    /** Room 이름(`plaza` · `street:<배정 ID>` · `gallery:<ID>`)과 채널, 화면에 보이던 장소 이름 */
    room: text('room').notNull(),
    channel: integer('channel').notNull(),
    roomLabel: text('room_label').notNull(),
    messageId: text('message_id').notNull(),
    messageBody: text('message_body').notNull(),
    messageAt: timestamp('message_at', { withTimezone: true }).notNull(),
    /** 같은 사람이 같은 채널에서 바로 앞에 쓴 글 (최대 4개, 5분 안) */
    context: jsonb('context').$type<{ text: string; at: string }[]>().notNull().default([]),
    reason: text('reason').notNull(),
    detail: text('detail').notNull().default(''),
    status: text('status').$type<'received' | 'reviewing' | 'resolved' | 'rejected'>().notNull().default('received'),
    handledBy: uuid('handled_by').references(() => users.id, { onDelete: 'set null' }),
    handledAt: timestamp('handled_at', { withTimezone: true }),
    resolutionNote: text('resolution_note'),
    evidencePurgedAt: timestamp('evidence_purged_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    index('chat_reports_status_idx').on(t.status, t.createdAt),
    index('chat_reports_reported_idx').on(t.reportedUserId),
    uniqueIndex('chat_reports_open_unique').on(t.messageId, t.reporterId).where(sql`${t.status} in ('received', 'reviewing')`),
    check('chat_reports_reason_check', sql`${t.reason} in ('abuse', 'spam', 'privacy', 'inappropriate', 'other')`),
    check('chat_reports_status_check', sql`${t.status} in ('received', 'reviewing', 'resolved', 'rejected')`),
  ],
);

/**
 * 운영자가 거는 이용 제한 (D-153). 사용자끼리의 차단(user_blocks)과 다르다 — 서비스 전체에서 그 기능을 쓰지 못하게 한다.
 * 지금은 채팅(`chat`)만. 풀면 lifted_at 을 적는다 (행을 지우지 않는다). 걸고 푸는 것은 조치 이력에도 남는다.
 */
export const userRestrictions = pgTable(
  'user_restrictions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    kind: text('kind').$type<'chat'>().notNull(),
    reason: text('reason').notNull(),
    /** null 이면 풀 때까지 */
    endsAt: timestamp('ends_at', { withTimezone: true }),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
    liftedAt: timestamp('lifted_at', { withTimezone: true }),
    liftedBy: uuid('lifted_by').references(() => users.id, { onDelete: 'set null' }),
  },
  (t) => [index('user_restrictions_user_idx').on(t.userId, t.kind), check('user_restrictions_kind_check', sql`${t.kind} in ('chat')`)],
);

/**
 * 지워야 할 업로드 파일 (회원 탈퇴, D-173). DB 의 행을 지우는 트랜잭션 안에서 키를 적고, 확정된 뒤에 파일을 지우면서 행을 뺀다.
 * 파일 삭제가 실패하거나 그사이 서버가 꺼져도 행이 남아 있으므로 정기 작업이 다시 지운다 — 고아 파일이 남지 않는다.
 * 파일 라우트는 작품 행으로 권한을 확인하므로 여기에 남은 키의 파일은 이미 아무에게도 제공되지 않는다.
 */
export const pendingFileDeletions = pgTable('pending_file_deletions', {
  key: text('key').primaryKey(),
  attempts: integer('attempts').notNull().default(0),
  lastAttemptAt: timestamp('last_attempt_at', { withTimezone: true }),
  createdAt: createdAt(),
});

/**
 * 탈퇴한 회원의 공개 ID 예약 (D-175). 탈퇴 뒤 WITHDRAWAL_RULES.handleHoldDays(30일) 동안 아무도 그 ID 를 정할 수 없다 — 사칭 방지.
 * 공개 ID 만 담는다(회원과 잇지 않음). 기간이 지나면 정기 작업이 지운다.
 */
export const reservedHandles = pgTable(
  'reserved_handles',
  {
    handle: text('handle').primaryKey(),
    reservedUntil: timestamp('reserved_until', { withTimezone: true }).notNull(),
    createdAt: createdAt(),
  },
  (t) => [index('reserved_handles_until_idx').on(t.reservedUntil)],
);

/**
 * 이용 제한 중에 탈퇴한 회원의 제한을 같은 이메일의 새 계정에 다시 걸기 위한 기록 (D-175).
 * 이메일 원문 대신 비밀값(ACCOUNT_HASH_SECRET)으로 만든 HMAC 만, 제한 중이던 회원만, 제한이 끝날 때까지만(「풀 때까지」면 임시 30일) 둔다.
 * 사유·별명·회원 ID 는 담지 않는다. 재가입하면 제한을 걸고 행을 지우며, expires_at 이 지나면 정기 작업이 지운다.
 */
export const carriedRestrictions = pgTable(
  'carried_restrictions',
  {
    emailHash: text('email_hash').notNull(),
    kind: text('kind').$type<'chat'>().notNull(),
    /** 원래 제한이 끝나는 시각. null 이면 풀 때까지 */
    restrictionEndsAt: timestamp('restriction_ends_at', { withTimezone: true }),
    /** 이 행을 지우는 시각 */
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.emailHash, t.kind] }), index('carried_restrictions_expires_idx').on(t.expiresAt), check('carried_restrictions_kind_check', sql`${t.kind} in ('chat')`)],
);

export type UserRow = typeof users.$inferSelect;
export type CommentRow = typeof comments.$inferSelect;
export type GalleryRow = typeof galleries.$inferSelect;
export type ArtworkRow = typeof artworks.$inferSelect;
