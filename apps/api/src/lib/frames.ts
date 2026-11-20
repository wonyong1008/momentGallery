// 액자 배치(layout_data.frames)를 읽고 다시 쓰는 계산 (순수 함수).
// 걸 수 있는 자리인지는 packages/shared 의 framing.ts 가 판단한다 — 웹의 꾸미기 화면과 같은 규칙이다.
import { autoPlace, placementIssueText, resolveFrames, validateFrames, type FramePlacement, type GalleryLayoutData, type WallFeatures } from '@gallery-town/shared';
import { badRequest, conflict } from './errors';

export const noWallSpace = () => conflict('NO_WALL_SPACE', '벽에 새 액자를 걸 빈 자리가 없습니다. 꾸미기에서 큰 액자를 줄이거나 작품을 내린 뒤 다시 시도해 주세요.');

/**
 * 저장된 배치를 지금의 작품 목록과 벽 구조에 맞춘 것 (작품 ID → 배치, 작품 순서대로).
 * 이전 형식(frames 없음)의 전시관이면 null — 자리는 slots 의 번호가 정한다.
 */
export function currentFrames(
  data: GalleryLayoutData | undefined,
  artworkIds: readonly string[],
  slots: Readonly<Record<string, unknown>>,
  features: WallFeatures,
): Record<string, FramePlacement> | null {
  return data?.frames ? resolveFrames({ artworkIds, slots, frames: data.frames, features }) : null;
}

/**
 * layout_data 를 다시 쓴다: 기존 값(꾸미기 항목 등)을 펼친 뒤 slots 와 frames 만 바꾼다 (D-065).
 * frames 가 null 이면 이전 형식(version 1)으로 남기거나 되돌린다.
 */
export function rewriteLayout(current: GalleryLayoutData | undefined, slots: Record<string, number>, frames: Record<string, FramePlacement> | null): GalleryLayoutData {
  const { frames: _previous, ...rest } = current ?? { version: 1, slots: {} };
  return frames ? { ...rest, version: 2, slots, frames } : { ...rest, version: 1, slots };
}

/**
 * 받은 배치를 저장할 수 있는 모양으로 만든다. 배치가 빠진 작품은 빈 자리에 걸고,
 * 서로 겹치거나 벽·문·창을 벗어난 배치가 있으면 400 으로 거절한다 (어느 작품이 왜 안 되는지 알려 준다).
 */
export function completeFrames(
  artworks: readonly { id: string; title: string }[],
  slots: Readonly<Record<string, number>>,
  frames: Readonly<Record<string, FramePlacement>>,
  features: WallFeatures,
): Record<string, FramePlacement> {
  const out: Record<string, FramePlacement> = {};
  for (const a of artworks) if (Object.hasOwn(frames, a.id)) out[a.id] = frames[a.id]!;
  for (const a of artworks) {
    if (Object.hasOwn(out, a.id)) continue;
    const placed = autoPlace(Object.entries(out), slots[a.id], features);
    if (!placed) throw noWallSpace();
    out[a.id] = placed;
  }
  const titleOf = (id: string) => artworks.find((a) => a.id === id)?.title;
  const bad = validateFrames(out, features);
  if (bad) throw badRequest(`「${titleOf(bad.artworkId) ?? '작품'}」 액자를 그 자리에 걸 수 없습니다. ${placementIssueText(bad.issue, titleOf)}`);
  // 작품 순서대로 담는다
  return Object.fromEntries(artworks.map((a) => [a.id, out[a.id]!]));
}
