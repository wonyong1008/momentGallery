// 액자 슬롯 계산 (순수 함수). 슬롯 번호는 0 ~ LIMITS.frameSlots-1 이고 전시관 안에서 겹치지 않는다.
import { LIMITS } from '@gallery-town/shared';

export const isValidSlot = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0 && value < LIMITS.frameSlots;

/** 비어 있는 가장 낮은 슬롯. 없으면 null */
export function lowestFreeSlot(used: Iterable<number>): number | null {
  const taken = new Set(used);
  for (let i = 0; i < LIMITS.frameSlots; i++) if (!taken.has(i)) return i;
  return null;
}

/**
 * 저장된 배치(slots)를 실제 작품 목록에 맞춘다.
 * 유효한 값은 그대로 두고, 빠졌거나 잘못된(범위 밖·중복) 작품은 정렬 순서대로 빈 슬롯을 채운다.
 * 목록에 없는 작품의 항목은 버린다.
 */
export function resolveSlots(orderedArtworkIds: readonly string[], slots: Readonly<Record<string, unknown>>): Record<string, number> {
  const out: Record<string, number> = {};
  const used = new Set<number>();
  // 작품 ID 가 `toString` 같은 이름이어도 어긋나지 않도록 자기 속성만 본다
  for (const id of orderedArtworkIds) {
    const slot = Object.hasOwn(slots, id) ? slots[id] : undefined;
    if (isValidSlot(slot) && !used.has(slot)) {
      out[id] = slot;
      used.add(slot);
    }
  }
  let next = 0;
  for (const id of orderedArtworkIds) {
    if (Object.hasOwn(out, id)) continue;
    while (used.has(next)) next++;
    out[id] = next;
    used.add(next);
  }
  return out;
}
