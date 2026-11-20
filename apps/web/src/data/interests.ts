// 가벼운 개인화: 이 브라우저에서 들어가 본 주제(거리, 전시관)의 횟수만 기억한다 (D-102).
// 서버에 저장하지 않고, 탐색 목록을 받을 때 많이 본 주제 두 개만 함께 보낸다. 3D 거리의 건물 배정에는 쓰지 않는다.
import { topInterests } from '@gallery-town/shared';
import type { CategoryId } from './types';

const KEY = 'gallery-town:interests';
/** 한 주제의 횟수 상한 (오래된 관심이 영원히 이기지 않게) */
const CAP = 20;

function read(): Record<string, number> {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '{}') as unknown;
    return typeof raw === 'object' && raw !== null ? (raw as Record<string, number>) : {};
  } catch {
    return {};
  }
}

/** 그 주제에 한 번 들어갔다 */
export function noteInterest(category: CategoryId): void {
  const counts = read();
  counts[category] = Math.min(CAP, (counts[category] ?? 0) + 1);
  try {
    localStorage.setItem(KEY, JSON.stringify(counts));
  } catch {
    // 저장소를 쓸 수 없으면 이번에만 기억하지 않는다
  }
}

/** 관심 주제 (두 번 이상 들어간 주제 중 많은 순 두 개). 기록이 없으면 빈 목록 — 기본 추천을 쓴다 */
export function myInterests(): CategoryId[] {
  return topInterests(read()) as CategoryId[];
}
