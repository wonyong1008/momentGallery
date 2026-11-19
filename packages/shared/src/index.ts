// 프론트엔드(apps/web)와 백엔드(apps/api)가 함께 쓰는 상수·타입.
// 빌드 없이 TypeScript 소스를 그대로 가져다 쓴다 (Vite, tsx, Vitest 모두 지원).

// ── 주제 ────────────────────────────────────────────────
export const CATEGORIES = [
  { slug: 'photo', name: '사진' },
  { slug: 'illustration', name: '그림·일러스트' },
  { slug: 'travel', name: '여행' },
  { slug: 'pets', name: '반려동물' },
  { slug: 'family', name: '가족·추억' },
  { slug: 'free', name: '자유 주제' },
] as const;
export type CategoryId = (typeof CATEGORIES)[number]['slug'];
export const CATEGORY_SLUGS = CATEGORIES.map((c) => c.slug) as [CategoryId, ...CategoryId[]];

// ── 전시관 외관·내부 ─────────────────────────────────────
/** 내부 템플릿. 이름과 분위기는 apps/web 의 scenes/galleryThemes.ts 가 정의한다. */
export const INTERIOR_THEMES = ['white', 'wood', 'dark', 'concrete', 'sage', 'brick'] as const;
export type InteriorTheme = (typeof INTERIOR_THEMES)[number];

export const EXTERIOR_STYLES = ['classic', 'modern', 'cottage'] as const;
export type ExteriorStyle = (typeof EXTERIOR_STYLES)[number];

/** 사용자가 고를 수 있는 건물 외벽 색 (파스텔) */
export const EXTERIOR_COLORS = ['#f6e3c5', '#f7c9c9', '#cfe6c4', '#c5dff0', '#e2d2f2', '#ffe0a3', '#f3d7b6', '#d6ece4'] as const;

export const VISIBILITIES = ['public', 'private'] as const;
export type Visibility = (typeof VISIBILITIES)[number];

// ── 캐릭터 외형 ─────────────────────────────────────────
export interface AvatarCustomization {
  hairColor: string;
  topColor: string;
  pantsColor: string;
  shoesColor: string;
}

/** 부위별로 고를 수 있는 색. 서버도 이 목록으로 검증한다. */
export const AVATAR_PALETTE = {
  hairColor: ['#2b2118', '#4a3426', '#7a5230', '#b88a4a', '#e3c27a', '#c2553a', '#8d8f98', '#f1ede4', '#5b4a8a', '#3f7f76'],
  topColor: ['#e4572e', '#f2b134', '#f4f1ea', '#ef6f9a', '#8e5bd0', '#3a86c8', '#2a9d8f', '#6aa84f', '#3c4a5c', '#1f2430'],
  pantsColor: ['#3a4a63', '#1f2430', '#6b7280', '#8a6a48', '#d8c8a8', '#f4f1ea', '#4f6f52', '#7b4b5a'],
  shoesColor: ['#f4efe6', '#1f2430', '#8a5a3c', '#e4572e', '#f2b134', '#3a86c8', '#ef6f9a', '#6aa84f'],
} as const satisfies Record<keyof AvatarCustomization, readonly string[]>;

export const AVATAR_PARTS = ['hairColor', 'topColor', 'pantsColor', 'shoesColor'] as const satisfies readonly (keyof AvatarCustomization)[];

export const DEFAULT_AVATAR: AvatarCustomization = {
  hairColor: AVATAR_PALETTE.hairColor[1],
  topColor: AVATAR_PALETTE.topColor[0],
  pantsColor: AVATAR_PALETTE.pantsColor[0],
  shoesColor: AVATAR_PALETTE.shoesColor[0],
};

/** 모든 부위가 허용된 팔레트 색인지 확인한다. */
export function isValidAvatar(value: unknown): value is AvatarCustomization {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  return AVATAR_PARTS.every((part) => typeof v[part] === 'string' && (AVATAR_PALETTE[part] as readonly string[]).includes(v[part] as string));
}

/** 저장된 값이 일부만 유효해도 나머지를 기본값으로 채워 돌려준다. */
export function normalizeAvatar(value: unknown): AvatarCustomization {
  const v = (typeof value === 'object' && value !== null ? value : {}) as Record<string, unknown>;
  const out = { ...DEFAULT_AVATAR };
  for (const part of AVATAR_PARTS) {
    if (typeof v[part] === 'string' && (AVATAR_PALETTE[part] as readonly string[]).includes(v[part] as string)) out[part] = v[part] as string;
  }
  return out;
}

// ── 제한 ────────────────────────────────────────────────
export const LIMITS = {
  /** 지금은 회원당 1개. 데이터 구조는 여러 개를 허용하므로 이 숫자만 올리면 된다. */
  galleriesPerUser: 1,
  artworksPerGallery: 10,
  frameSlots: 10,
  galleryTitleMax: 40,
  galleryDescriptionMax: 300,
  artworkTitleMax: 60,
  artworkDescriptionMax: 300,
  nicknameMin: 2,
  nicknameMax: 20,
  passwordMin: 8,
  passwordMax: 128,
  /** 업로드 원본 최대 크기(바이트)와 저장 시 긴 변 최대 픽셀 */
  uploadMaxBytes: 8 * 1024 * 1024,
  imageMaxEdge: 1600,
} as const;

// ── API 응답 형태 ───────────────────────────────────────
export interface UserDto {
  id: string;
  email: string;
  nickname: string;
  avatar: AvatarCustomization;
  createdAt: string;
}

export interface ArtworkDto {
  id: string;
  title: string;
  description: string;
  imageUrl: string;
  /** 전시관 내부의 액자 슬롯 번호 (0 ~ LIMITS.frameSlots-1) */
  slot: number;
  sortOrder: number;
}

export const FRAME_STYLES = ['black', 'wood', 'gold', 'white'] as const;
export type FrameStyle = (typeof FRAME_STYLES)[number];

/** 전시관 내부 꾸미기 설정 (gallery_layouts.layout_data). 모르는 필드는 무시한다. */
export interface GalleryLayoutData {
  version: 1;
  /** 작품 ID → 액자 슬롯 번호 */
  slots: Record<string, number>;
  frameStyle?: FrameStyle;
}

export interface GalleryDto {
  /** 변경되지 않는 고유 ID. 공유 URL `/gallery/{id}` 에 쓰인다. */
  id: string;
  ownerId: string;
  ownerName: string;
  title: string;
  description: string;
  category: CategoryId;
  interiorTheme: InteriorTheme;
  exterior: ExteriorStyle;
  exteriorColor: string;
  isPublic: boolean;
  /** 운영자가 만든 기본 전시관 여부 */
  isOperator: boolean;
  coverImageUrl: string | null;
  artworks: ArtworkDto[];
  layout: GalleryLayoutData;
  createdAt: string;
  updatedAt: string;
}

export interface ApiErrorBody {
  error: { code: string; message: string };
}
