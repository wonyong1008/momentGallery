// 전시관 데이터 접근 지점.
// 지금은 번들에 포함된 운영자 시드 데이터만 읽는다. Phase 4에서 API가 생기면
// 이 파일의 함수 본문만 fetch 기반으로 바꾸면 된다 (호출부는 그대로).
import seed from './seed/galleries.json';
import type { CategoryId, ExteriorStyle, Gallery, InteriorTheme } from './types';

interface SeedGallery {
  id: string;
  title: string;
  category: string;
  description: string;
  exterior: string;
  exteriorColor: string;
  interiorTheme: string;
  artworks: { title: string; description: string }[];
}

export const OPERATOR_NAME = 'Gallery Town 운영팀';

const GALLERIES: Gallery[] = (seed as SeedGallery[]).map((g) => ({
  id: g.id,
  title: g.title,
  category: g.category as CategoryId,
  description: g.description,
  ownerName: OPERATOR_NAME,
  exterior: g.exterior as ExteriorStyle,
  exteriorColor: g.exteriorColor,
  interiorTheme: g.interiorTheme as InteriorTheme,
  isPublic: true,
  isOperator: true,
  coverImageUrl: `/seed/${g.id}/1.svg`,
  artworks: g.artworks.map((a, i) => ({
    id: `${g.id}-a${i + 1}`,
    title: a.title,
    description: a.description,
    imageUrl: `/seed/${g.id}/${i + 1}.svg`,
    slot: i,
  })),
}));

export function listGalleries(): Gallery[] {
  return GALLERIES;
}

export function listGalleriesByCategory(category: CategoryId): Gallery[] {
  return GALLERIES.filter((g) => g.category === category);
}

export function getGallery(id: string): Gallery | undefined {
  return GALLERIES.find((g) => g.id === id);
}

/** 다른 전시관 추천: 같은 주제 우선, 나머지는 목록 순서대로 채운다. */
export function recommendGalleries(current: Gallery, count = 3): Gallery[] {
  const others = GALLERIES.filter((g) => g.id !== current.id);
  const same = others.filter((g) => g.category === current.category);
  const rest = others.filter((g) => g.category !== current.category);
  // 전시관마다 다른 추천이 나오도록 현재 전시관 위치만큼 회전시킨다.
  const offset = GALLERIES.findIndex((g) => g.id === current.id) % Math.max(rest.length, 1);
  const rotated = [...rest.slice(offset), ...rest.slice(0, offset)];
  return [...same, ...rotated].slice(0, count);
}
