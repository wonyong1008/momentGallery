import { CATEGORIES as SHARED } from '@gallery-town/shared';
import type { Category, CategoryId } from './types';

/** 주제별 대표 색 (게이트·지붕·차양에 쓰인다) */
const COLORS: Record<CategoryId, string> = {
  photo: '#3f78b8',
  illustration: '#d9688a',
  travel: '#2f9d8f',
  pets: '#e2a23a',
  family: '#c0694a',
  free: '#8061b5',
};

export const CATEGORIES: Category[] = SHARED.map((c) => ({ id: c.slug, name: c.name, streetName: `${c.name} 거리`, color: COLORS[c.slug] }));

export function getCategory(id: string): Category | undefined {
  return CATEGORIES.find((c) => c.id === id);
}

export function isCategoryId(id: string): id is CategoryId {
  return CATEGORIES.some((c) => c.id === id);
}
