// 장면별 NPC 인원과 (개발용) 이름표가 보이는 거리. 인원은 품질 '높음' 기준이고 품질 단계의 npcScale 로 줄어든다 (낮음 0.6, 보통 0.85).
import type { SceneLayout } from '../layouts/common';

/** 광장 8~15명, 전시 거리 4~8명, 전시관 1~4명이 목표 범위다 */
export const NPC_BASE_COUNT = { plaza: 14, street: 7 } as const;

/**
 * 전시관 안의 관람객 수. 작품이 없으면 한 명만 둘러보고, 작품이 많을수록 늘어난다.
 * 감상 자리는 액자마다 좌우 두 곳이라 작품 수보다 많이 두지 않는다.
 */
export function galleryVisitorCount(artworkCount: number): number {
  if (artworkCount <= 0) return 1;
  if (artworkCount <= 2) return 2;
  if (artworkCount <= 6) return 3;
  return 4;
}

/** 품질에 따라 줄인 실제 인원. 2명 이상이던 장면은 2명 아래로 줄이지 않는다 */
export function npcCount(base: number, scale: number): number {
  return Math.max(Math.min(base, 2), Math.round(base * scale));
}

/**
 * 개발용 이름표("○○ · NPC", 주소에 `?npcLabels`)가 보이는 거리(m). 평소 화면에는 NPC 이름표가 없다 (D-119).
 * 멀리 있는 이름표가 간판이나 작품 앞에 떠서 가리는 일을 줄인다. 전시관 안은 작품이 가까이 있어 더 짧다.
 */
export const NPC_LABEL_DISTANCE: Record<SceneLayout['kind'], number> = { plaza: 13, street: 12, gallery: 4.5 };
/** 전시관 안에서 작품을 보고 있는 NPC 의 이름표가 보이는 거리(m). 뒤에서 보면 이름표가 작품 위에 겹쳐 뜨므로 바로 곁에서만 보인다 */
export const NPC_VIEWING_LABEL_DISTANCE = 2.8;
