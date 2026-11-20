// 데이터베이스 스키마. drizzle-kit 이 이 파일을 직접 읽으므로 런타임 import 는 drizzle 만 쓴다
// (공용 패키지는 타입만 가져온다).
import { sql } from 'drizzle-orm';
import { check, index, integer, jsonb, pgTable, serial, text, timestamp, unique, uuid } from 'drizzle-orm/pg-core';
import type { AvatarCustomization, GalleryLayoutData } from '@gallery-town/shared';

const createdAt = () => timestamp('created_at', { withTimezone: true }).notNull().defaultNow();
const updatedAt = () => timestamp('updated_at', { withTimezone: true }).notNull().defaultNow();

export const users = pgTable(
  'users',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    /** 연락용 이메일. 로그인 식별자는 auth_identities 에 있으므로 여기서는 유일하지 않아도 된다. */
    email: text('email').notNull(),
    nickname: text('nickname').notNull(),
    avatar: jsonb('avatar').$type<AvatarCustomization>().notNull(),
    role: text('role').$type<'user' | 'operator' | 'admin'>().notNull().default('user'),
    emailVerifiedAt: timestamp('email_verified_at', { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [check('users_role_check', sql`${t.role} in ('user', 'operator', 'admin')`)],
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
    visibility: text('visibility').$type<'public' | 'private'>().notNull().default('public'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('galleries_category_visibility_idx').on(t.categoryId, t.visibility),
    index('galleries_owner_id_idx').on(t.ownerId),
    check('galleries_visibility_check', sql`${t.visibility} in ('public', 'private')`),
  ],
);

export const artworks = pgTable(
  'artworks',
  {
    id: text('id').primaryKey(),
    galleryId: text('gallery_id').notNull().references(() => galleries.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    description: text('description').notNull().default(''),
    /** `/` 로 시작하면 웹 앱이 제공하는 정적 경로, 아니면 업로드 파일의 Storage 키 */
    imagePath: text('image_path').notNull(),
    sortOrder: integer('sort_order').notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [index('artworks_gallery_sort_idx').on(t.galleryId, t.sortOrder), index('artworks_image_path_idx').on(t.imagePath)],
);

export const galleryLayouts = pgTable('gallery_layouts', {
  galleryId: text('gallery_id').primaryKey().references(() => galleries.id, { onDelete: 'cascade' }),
  layoutData: jsonb('layout_data').$type<GalleryLayoutData>().notNull(),
  updatedAt: updatedAt(),
});

export type UserRow = typeof users.$inferSelect;
export type GalleryRow = typeof galleries.$inferSelect;
export type ArtworkRow = typeof artworks.$inferSelect;
