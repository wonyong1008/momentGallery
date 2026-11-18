import type { Category, CategoryId } from './types';

export const CATEGORIES: Category[] = [
  { id: 'photo', name: '사진', streetName: '사진 거리', color: '#3d7ea6' },
  { id: 'illustration', name: '그림·일러스트', streetName: '그림·일러스트 거리', color: '#d1637c' },
  { id: 'travel', name: '여행', streetName: '여행 거리', color: '#2a9d8f' },
  { id: 'pets', name: '반려동물', streetName: '반려동물 거리', color: '#e09f3e' },
  { id: 'family', name: '가족·추억', streetName: '가족·추억 거리', color: '#b5654a' },
  { id: 'free', name: '자유 주제', streetName: '자유 주제 거리', color: '#7b5ea7' },
];

export function getCategory(id: string): Category | undefined {
  return CATEGORIES.find((c) => c.id === id);
}

export function isCategoryId(id: string): id is CategoryId {
  return CATEGORIES.some((c) => c.id === id);
}
