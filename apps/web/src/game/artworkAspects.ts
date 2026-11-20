// 작품 사진의 가로/세로 비율을 기억해 둔다 (작품 ID → 비율).
// 3D 장면이 사진을 불러오면 적어 두고, 꾸미기 모드가 액자를 옮기거나 크기를 바꿀 때 읽어
// 벽에서 차지하는 자리를 사진 모양(가로형·세로형·정사각형)에 맞춰 잡는다. 아직 모르면 그 크기의 가장 넓은 자리를 잡는다.
const aspects = new Map<string, number>();

export function rememberAspect(artworkId: string, aspect: number): void {
  // 저장되는 값과 같게 소수 셋째 자리까지만 둔다
  if (Number.isFinite(aspect) && aspect > 0) aspects.set(artworkId, Math.round(aspect * 1000) / 1000);
}

export function aspectOf(artworkId: string): number | undefined {
  return aspects.get(artworkId);
}
