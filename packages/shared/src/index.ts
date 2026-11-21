// 프론트엔드(apps/web)와 백엔드(apps/api)가 함께 쓰는 상수·타입.
// 빌드 없이 TypeScript 소스를 그대로 가져다 쓴다 (Vite, tsx, Vitest 모두 지원).
import { FRAME_STYLES, type FramePlacement, type FrameStyle } from './framing';
import { FURNITURE_MAX_ITEMS, type GalleryFurniture } from './furniture';
import type { DiscoveryReason, DiscoverySection } from './discovery';

// 액자 배치 규칙 (벽·크기·위치, 겹침 검사). FRAME_STYLES 도 여기서 나온다
export * from './framing';
// 가구·소품 카탈로그와 배치 규칙 (점유 영역, 겹침·출입구·감상 공간·통로 검사)
export * from './furniture';
export * from './geometry2d';
// XZ 평면의 충돌 (원·회전 사각형 밀어내기). 웹의 이동과 서버의 실시간 위치 검증이 함께 쓴다
export * from './collision';
// 장면의 공간 정의: 광장·거리·전시관의 범위와 큰 장애물, 입장 자리 고르기 (D-138, D-140)
export * from './spaces';
// 전시관 발견: 거리 부지 배정, 추천 목록, 관심 주제 (D-099~D-102)
export * from './discovery';
// 공개 사용자 ID (@handle) 규칙 (D-103)
export * from './handle';
export * from './admin';
export * from './social';
// 작품의 미디어 유형 (사진·YouTube 영상), YouTube 주소·썸네일·플레이어 규칙 (D-121~D-127)
export * from './media';
// 실시간 멀티플레이: Room 규칙, 메시지 모양과 검증, 움직임 보간 (D-129~D-136)
export * from './realtime';
export * from './chat';
export * from './friends';
import type { ArtworkStatus } from './admin';
import type { ArtworkKind, ArtworkVideo } from './media';
// 운영자 전시관 시드의 형식, 작품 이미지의 크기별 주소
export * from './seed';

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
export const INTERIOR_THEMES = ['wood', 'white', 'classic', 'dark', 'concrete', 'sage', 'brick'] as const;
/** 새 전시관의 기본 내부 템플릿 */
export const DEFAULT_INTERIOR_THEME: (typeof INTERIOR_THEMES)[number] = 'wood';
export type InteriorTheme = (typeof INTERIOR_THEMES)[number];

export const EXTERIOR_STYLES = ['classic', 'modern', 'cottage'] as const;
export type ExteriorStyle = (typeof EXTERIOR_STYLES)[number];

/** 사용자가 고를 수 있는 건물 외벽 색 (파스텔) */
export const EXTERIOR_COLORS = ['#f6e3c5', '#f7c9c9', '#cfe6c4', '#c5dff0', '#e2d2f2', '#ffe0a3', '#f3d7b6', '#d6ece4'] as const;

/**
 * 전시관 공개 범위 (D-098). 서버가 강제한다.
 * - public: 전체 공개. 전시 거리·탐색·검색·추천에 나온다
 * - friends: 친구 공개 (D-168). 주인과 **수락된** 친구만 들어갈 수 있다(요청 중은 친구가 아니다). 거리·탐색·검색에는 나오지 않고,
 *   친구가 보는 공개 프로필에만 보인다. 친구가 아닌 사람에게는 비공개와 같다 (주소를 알아도 404)
 * - unlisted: 링크 공개. 주소를 아는 사람은 들어갈 수 있지만 거리·탐색·검색·추천에는 나오지 않는다
 * - private: 비공개. 주인만 들어갈 수 있다 (다른 사람에게는 없는 전시관처럼 404)
 */
export const VISIBILITIES = ['public', 'friends', 'unlisted', 'private'] as const;
export type Visibility = (typeof VISIBILITIES)[number];
export const VISIBILITY_NAMES: Record<Visibility, { name: string; summary: string }> = {
  public: { name: '전체 공개', summary: '전시 거리·탐색·검색·추천에 나옵니다' },
  friends: { name: '친구 공개', summary: '나와 친구만 들어올 수 있습니다. 친구에게만 내 프로필에서 보이고, 거리·탐색·검색에는 나오지 않습니다' },
  unlisted: { name: '링크 공개', summary: '주소를 아는 사람만 들어올 수 있습니다. 거리·탐색·검색에는 나오지 않습니다' },
  private: { name: '비공개', summary: '나만 들어갈 수 있습니다' },
};

// ── 캐릭터 외형 ─────────────────────────────────────────
/** 기본 체형. 비율과 애니메이션은 같고 얼굴·어깨 폭 같은 세부만 다르다. */
export const AVATAR_BODY_TYPES = ['male', 'female'] as const;
export type AvatarBodyType = (typeof AVATAR_BODY_TYPES)[number];

/** 헤어스타일. 체형과 관계없이 고를 수 있다. */
export const AVATAR_HAIR_STYLES = ['short', 'long'] as const;
export type AvatarHairStyle = (typeof AVATAR_HAIR_STYLES)[number];

/**
 * 캐릭터 한 명의 외형. 값이 작고 전부 목록에서 고른 것이라 그대로 저장하고(계정의 JSONB, 브라우저 localStorage)
 * 나중에 다른 접속자에게 그대로 보낼 수 있다. 옷 종류·모자 같은 항목을 더할 때는 여기에 선택 필드를 추가한다.
 */
export interface AvatarCustomization {
  bodyType: AvatarBodyType;
  hairStyle: AvatarHairStyle;
  hairColor: string;
  topColor: string;
  pantsColor: string;
  shoesColor: string;
}
export type AvatarColorPart = 'hairColor' | 'topColor' | 'pantsColor' | 'shoesColor';

/** 부위별로 고를 수 있는 색. 서버도 이 목록으로 검증한다. (저장된 값이 남아 있으므로 색을 빼지 말고 더하기만 한다) */
export const AVATAR_PALETTE = {
  hairColor: ['#2b2118', '#63402c', '#8a5a34', '#b88a4a', '#e3c27a', '#c2553a', '#8d8f98', '#f1ede4', '#ef8fb4', '#5b4a8a', '#3f6fb0', '#3f7f76'],
  topColor: ['#f2b134', '#e4572e', '#f4f1ea', '#ef6f9a', '#f6b8cb', '#8e5bd0', '#3a86c8', '#a9d3ee', '#2a9d8f', '#6aa84f', '#3c4a5c', '#1f2430'],
  pantsColor: ['#2f3a5f', '#3a4a63', '#1f2430', '#6b7280', '#6f9fd0', '#8a6a48', '#d8c8a8', '#f4f1ea', '#4f6f52', '#7b4b5a'],
  shoesColor: ['#3a86c8', '#f4efe6', '#1f2430', '#8a5a3c', '#e4572e', '#f2b134', '#ef6f9a', '#8e5bd0', '#6aa84f'],
} as const satisfies Record<AvatarColorPart, readonly string[]>;

export const AVATAR_PARTS = ['hairColor', 'topColor', 'pantsColor', 'shoesColor'] as const satisfies readonly AvatarColorPart[];

/** 기본형: 갈색 머리, 노란 후드티, 남색 바지, 파란 운동화 (docs/design-references/gallery-town-avatar-reference.png) */
export const DEFAULT_AVATAR: AvatarCustomization = {
  bodyType: 'male',
  hairStyle: 'short',
  hairColor: '#63402c',
  topColor: '#f2b134',
  pantsColor: '#2f3a5f',
  shoesColor: '#3a86c8',
};

/** 체형을 처음 고를 때 함께 바뀌는 헤어스타일 (그 뒤에는 자유롭게 바꿀 수 있다) */
export const BODY_TYPE_DEFAULT_HAIR: Record<AvatarBodyType, AvatarHairStyle> = { male: 'short', female: 'long' };

const inList = (list: readonly string[], value: unknown): value is string => typeof value === 'string' && list.includes(value);

/**
 * 받은 값이 저장해도 되는 외형인지 확인한다. 색은 네 부위 모두 팔레트 안에 있어야 한다.
 * 체형·헤어스타일은 없어도 되지만(이전 버전 클라이언트) 있으면 목록 안의 값이어야 한다.
 */
export function isValidAvatar(value: unknown): boolean {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  if (v.bodyType !== undefined && !inList(AVATAR_BODY_TYPES, v.bodyType)) return false;
  if (v.hairStyle !== undefined && !inList(AVATAR_HAIR_STYLES, v.hairStyle)) return false;
  return AVATAR_PARTS.every((part) => inList(AVATAR_PALETTE[part], v[part]));
}

/** 저장된 값이 일부만 유효해도 나머지를 기본값으로 채워 돌려준다. 모르는 필드는 버린다. */
export function normalizeAvatar(value: unknown): AvatarCustomization {
  const v = (typeof value === 'object' && value !== null ? value : {}) as Record<string, unknown>;
  const out = { ...DEFAULT_AVATAR };
  if (inList(AVATAR_BODY_TYPES, v.bodyType)) out.bodyType = v.bodyType as AvatarBodyType;
  if (inList(AVATAR_HAIR_STYLES, v.hairStyle)) out.hairStyle = v.hairStyle as AvatarHairStyle;
  for (const part of AVATAR_PARTS) {
    if (inList(AVATAR_PALETTE[part], v[part])) out[part] = v[part] as string;
  }
  return out;
}

// ── 회원 탈퇴 (D-173, D-175) ────────────────────────────────
export const WITHDRAWAL_RULES = {
  /** 탈퇴한 회원의 공개 ID 를 아무도(본인도) 쓰지 못하는 기간 — 사용자 결정(2026-11-21). 지나면 예약 행을 지운다 */
  handleHoldDays: 30,
  /**
   * 「풀 때까지」 이용 제한 중에 탈퇴한 회원의 이메일 해시를 남겨 두는 기간(재가입하면 제한을 다시 건다).
   * 기간이 정해진 제한은 그 제한이 끝날 때까지만 남긴다. **임시 값** — 공개 ID 예약 기간에 맞춘 것이고 보존 정책으로 확정해야 한다 (D-175)
   */
  indefiniteSanctionCarryDays: 30,
} as const;

// ── 제한 ────────────────────────────────────────────────
export const LIMITS = {
  /** 지금은 회원당 1개. 데이터 구조는 여러 개를 허용하므로 이 숫자만 올리면 된다. */
  galleriesPerUser: 1,
  artworksPerGallery: 10,
  frameSlots: 10,
  furniturePerGallery: FURNITURE_MAX_ITEMS,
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
  /** 공개 사용자 ID (@ 없이). 정하지 않았으면 null — 다른 사람이 @아이디로 찾을 수 없다 */
  handle: string | null;
  avatar: AvatarCustomization;
  /** 이메일 주소 소유를 확인했는지. false 면 전시관 만들기·사진 올리기를 할 수 없다 */
  emailVerified: boolean;
  /** 관리자 화면(/admin)을 쓸 수 있는 운영 계정인지. 서버가 모든 관리자 요청에서 다시 확인한다 */
  isAdmin: boolean;
  /** 내 전시관의 `GalleryDto.ownerKey` 와 같은 값 — 화면이 "내 전시관인가"를 정할 때 쓴다 */
  ownerKey: string;
  createdAt: string;
}

export interface ArtworkDto {
  id: string;
  title: string;
  description: string;
  /** 작품 유형. photo = 올린 사진, youtube = YouTube 영상(임베드) */
  kind: ArtworkKind;
  /** 벽에 걸리는 그림의 주소. 사진은 그 이미지, 영상은 YouTube 가 주는 썸네일(320×180)이다 — 목록·표지는 유형과 관계없이 이 주소를 쓴다 */
  imageUrl: string;
  /** 영상 작품의 원본 (kind 가 youtube 일 때만). 삭제 처리된 작품은 주인에게도 주지 않는다 */
  video?: ArtworkVideo;
  /** 전시관 내부의 액자 슬롯 번호 (0 ~ LIMITS.frameSlots-1) */
  slot: number;
  sortOrder: number;
  /** 공개 상태. 주인(또는 관리자)에게 보내는 응답에만 있다 — 다른 사람에게는 정상 공개 작품만 가므로 없다 */
  status?: ArtworkStatus;
  /** 관리자가 숨기거나 삭제 처리한 사유 (주인에게만) */
  moderationReason?: string | null;
}

// ── 전시관 꾸미기 ───────────────────────────────────────
// 주인이 내부 테마 위에 덧입히는 선택 항목. 고르지 않은 항목은 테마가 정한 대로 보인다.
// 색·재질은 apps/web 의 scenes/galleryThemes.ts 가 정의한다.

/** 고를 수 있는 벽 색. 서버도 이 목록으로 검증한다. (저장된 값이 남아 있으므로 색을 빼지 말고 더하기만 한다) */
export const WALL_COLORS = ['#faf8f3', '#f8eedd', '#e4ddd0', '#f3d9d2', '#f4e3ae', '#cfe0c3', '#a9b99c', '#c9dcea', '#8fa6bd', '#c9856a', '#a5403c', '#3f6b57', '#2f3a5f', '#3a3a40'] as const;

export const FLOOR_STYLES = ['oak', 'walnut', 'tile', 'concrete', 'carpet'] as const;
export type FloorStyle = (typeof FLOOR_STYLES)[number];

/** 꾸미기 항목. 값이 없으면 내부 테마의 기본 모습 */
export interface GalleryDecor {
  frameStyle?: FrameStyle;
  wallColor?: string;
  floorStyle?: FloorStyle;
}
export const DECOR_KEYS = ['frameStyle', 'wallColor', 'floorStyle'] as const satisfies readonly (keyof GalleryDecor)[];

/**
 * 전시관 내부 꾸미기 설정 (gallery_layouts.layout_data). 모르는 필드는 무시한다.
 * - version 1: 정해진 자리 10곳. 작품의 자리는 slots 의 번호가 정한다 (크기는 모두 보통).
 * - version 2: 액자마다 벽·위치·크기를 frames 에 둔다. slots 는 작품의 순서(대표 사진 등)로만 쓴다.
 * 읽을 때는 framing.ts 의 resolveFrames 가 두 형식을 같은 배치로 풀어 준다.
 */
export interface GalleryLayoutData extends GalleryDecor {
  version: 1 | 2;
  /** 작품 ID → 액자 슬롯 번호 */
  slots: Record<string, number>;
  /** 작품 ID → 액자 배치 (version 2) */
  frames?: Record<string, FramePlacement>;
  /** 주인이 놓은 가구·소품 (furniture.ts). 없으면 가구가 없는 전시관. version 은 가구 데이터 형식의 버전 */
  furniture?: GalleryFurniture;
}

/** 저장된 값에서 지금 목록에 있는 꾸미기 항목만 골라 낸다. 모르는 값·필드는 버린다 (테마 기본 모습으로 보인다). */
export function normalizeDecor(value: unknown): GalleryDecor {
  const v = (typeof value === 'object' && value !== null ? value : {}) as Record<string, unknown>;
  const out: GalleryDecor = {};
  if (inList(FRAME_STYLES, v.frameStyle)) out.frameStyle = v.frameStyle as FrameStyle;
  if (inList(WALL_COLORS, v.wallColor)) out.wallColor = v.wallColor;
  if (inList(FLOOR_STYLES, v.floorStyle)) out.floorStyle = v.floorStyle as FloorStyle;
  return out;
}

export interface GalleryDto {
  /** 변경되지 않는 고유 ID. 공유 URL `/gallery/{id}` 에 쓰인다. */
  id: string;
  /**
   * 주인을 가리키는 가명 (회원 내부 ID 에서 되돌릴 수 없게 만든 값, D-164). 내 정보(`UserDto.ownerKey`)와 같으면 내 전시관이다.
   * 회원 내부 ID(UUID)는 다른 사람에게 가는 응답에 담지 않는다 (D-103)
   */
  ownerKey: string;
  ownerName: string;
  title: string;
  description: string;
  category: CategoryId;
  interiorTheme: InteriorTheme;
  exterior: ExteriorStyle;
  exteriorColor: string;
  isPublic: boolean;
  /** 공개 범위. isPublic 은 visibility === 'public' 과 같다 (이전 클라이언트 호환) */
  visibility: Visibility;
  /** 운영자가 만든 기본 전시관 여부 */
  isOperator: boolean;
  /** 처음 전체 공개한 시각. 수정하거나 공개 범위를 바꿔도 다시 정해지지 않는다. 한 번도 전체 공개하지 않았으면 null */
  publishedAt: string | null;
  coverImageUrl: string | null;
  artworks: ArtworkDto[];
  layout: GalleryLayoutData;
  /** 작품 댓글을 받는지 (주인이 정한다). 꺼도 기존 댓글은 지워지지 않고 다른 사람에게만 가려진다 */
  commentsEnabled: boolean;
  /** 방명록을 받는지 (주인이 정한다) */
  guestbookEnabled: boolean;
  createdAt: string;
  updatedAt: string;
}

/** 목록·검색·추천에 쓰는 전시관 요약 (작품·배치 없이) */
export interface GallerySummaryDto {
  id: string;
  title: string;
  description: string;
  category: CategoryId;
  ownerName: string;
  isOperator: boolean;
  exterior: ExteriorStyle;
  exteriorColor: string;
  coverImageUrl: string | null;
  artworkCount: number;
  publishedAt: string | null;
  createdAt: string;
  /** 친구 공개 전시관이면 true (친구가 보는 공개 프로필에만 나온다, D-168) */
  friendsOnly?: boolean;
}

/** 다른 사람에게 보이는 사용자 정보. 이메일·내부 ID·인증 상태는 담지 않는다 (D-103) */
export interface PublicUserDto {
  handle: string;
  nickname: string;
  /** 전체 공개 전시관 수 */
  publicGalleryCount: number;
}

/** 공개 프로필: 그 사람의 전체 공개 전시관 (링크 공개·비공개는 빠진다) */
export interface PublicProfileDto extends PublicUserDto {
  galleries: GallerySummaryDto[];
}

/** 다음 쪽을 받을 때 넘기는 값이 있는 목록 */
export interface GalleryPageDto {
  items: GallerySummaryDto[];
  /** 다음 쪽이 없으면 null */
  nextCursor: string | null;
}

/** 거리 하나의 부지 배정 (서버가 정해 저장한다). 같은 id 로 받은 사람은 같은 구성을 본다 */
export interface StreetAssignmentDto {
  /** `<주제>:<기간>` (예: `photo:20261120T06`) */
  id: string;
  category: CategoryId;
  periodStart: string;
  periodEnd: string;
  lots: { index: number; reason: DiscoveryReason; gallery: GalleryDto }[];
}

/**
 * 거리 한 번의 방문 구성 (D-170). 거리에 들어올 때마다(새로 고침 포함) 서버가 그 사람에게 새로 뽑아 준다 —
 * 같은 거리·같은 채널의 다른 사람과 달라도 된다. 브라우저는 그 거리에 있는 동안 그대로 그린다.
 */
export interface StreetVisitDto {
  /** 이 방문의 ID — 실제로 거리에 들어가 건물을 본 것을 알릴 때 쓴다 (추측할 수 없는 값, 서버 메모리에 2시간) */
  visitId: string;
  category: CategoryId;
  /**
   * 이 거리의 실시간 Room 키 (`RoomTarget` 의 assignmentId 자리, `<주제>:<기간>`). **건물 구성과 무관**하고 같은 기간·같은 주제면
   * 누구나 같다 — 건물이 사람마다 달라도 같은 거리의 사람끼리 만난다
   */
  room: string;
  lots: { index: number; reason: DiscoveryReason; gallery: GalleryDto }[];
}

/** 탐색 패널의 추천 목록들 */
export interface DiscoveryDto {
  periodKey: string;
  sections: Record<DiscoverySection, GallerySummaryDto[]>;
  /** 주제별 전체 공개 전시관 수 (작품이 걸린 것) */
  counts: Record<CategoryId, number>;
}

export interface ApiErrorBody {
  error: { code: string; message: string };
}
