// 운영자(큐레이터) 전시관 시드의 형식과, 그것을 전시관 데이터로 푸는 규칙.
// 시드 JSON(apps/web/src/data/seed/galleries.json)을 웹(서버 없이 보여 주는 번들 예시)과 API(DB 에 넣는 시드)가 같은 함수로 읽는다.
import { FRAME_SIZE_SPECS, normalizeFrame, type FramePlacement, type FrameSize, type FrameStyle, type WallId } from './framing';

/** 시드의 작품 하나. image 가 없으면 직접 그린 그림 `<순번>.svg` 를 쓴다 */
export interface SeedArtwork {
  title: string;
  description: string;
  /** `/seed/<전시관ID>/` 아래의 파일 이름 (예: `1.webp`). 같은 이름으로 `.tex.webp`·`.thumb.webp` 가 함께 있다 */
  image?: string;
}

/** 시드의 액자 하나 (작품과 같은 순서). y 를 빼면 그 크기의 기본 높이 */
export interface SeedFrame {
  wallId: WallId;
  size: FrameSize;
  x: number;
  y?: number;
  frameStyle?: FrameStyle;
  /** 사진의 가로/세로 비율 (이미지를 만들 때 적어 둔다) */
  aspect?: number;
}

export interface SeedGallery {
  id: string;
  title: string;
  category: string;
  description: string;
  exterior: string;
  exteriorColor: string;
  interiorTheme: string;
  artworks: SeedArtwork[];
  /** 액자 배치와 꾸미기. 없으면 예전 자리 10곳에 보통 크기로 건다 (layout version 1) */
  layout?: { frames: SeedFrame[]; frameStyle?: string; wallColor?: string; floorStyle?: string };
}

export const seedArtworkId = (galleryId: string, index: number): string => `${galleryId}-a${index + 1}`;

/** 작품 이미지의 경로 (웹이 제공하는 정적 파일) */
export const seedImagePath = (galleryId: string, index: number, artwork: SeedArtwork): string => `/seed/${galleryId}/${artwork.image ?? `${index + 1}.svg`}`;

/** 시드의 배치를 작품 ID → 액자 배치로 푼다. 배치가 없는 시드면 null */
export function seedFrames(g: SeedGallery): Record<string, FramePlacement> | null {
  if (!g.layout) return null;
  const out: Record<string, FramePlacement> = {};
  g.layout.frames.forEach((f, i) => {
    const frame = normalizeFrame({ wallId: f.wallId, size: f.size, position: { x: f.x, y: f.y ?? FRAME_SIZE_SPECS[f.size]?.centerY }, rotation: 0, frameStyle: f.frameStyle, aspect: f.aspect });
    if (frame && i < g.artworks.length) out[seedArtworkId(g.id, i)] = frame;
  });
  return out;
}

// ── 작품 이미지의 크기별 파일 ─────────────────────────────
/** thumb = 목록·멀리 있는 액자(긴 변 360px), texture = 3D 액자(1024px), full = 크게 보기(1600px) */
export type ImageVariant = 'thumb' | 'texture' | 'full';
const SEED_PHOTO = /^\/seed\/[a-z0-9-]+\/[a-z0-9-]+\.webp$/;
const VARIANT_SUFFIX: Record<ImageVariant, string> = { thumb: '.thumb.webp', texture: '.tex.webp', full: '.webp' };

/** 이 작품 이미지가 크기별 파일을 따로 갖고 있는지 (운영자 전시의 사진) */
export const hasImageVariants = (imageUrl: string): boolean => SEED_PHOTO.test(imageUrl) && !/\.(thumb|tex)\.webp$/.test(imageUrl);

/**
 * 쓰임새에 맞는 크기의 이미지 주소. 크기별 파일이 없는 이미지(회원이 올린 사진, 직접 그린 SVG)는 원래 주소를 그대로 돌려준다.
 */
export function artworkImageUrl(imageUrl: string, variant: ImageVariant): string {
  return hasImageVariants(imageUrl) ? imageUrl.replace(/\.webp$/, VARIANT_SUFFIX[variant]) : imageUrl;
}
