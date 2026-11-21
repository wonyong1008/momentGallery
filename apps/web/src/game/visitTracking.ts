// 전시관에 들어온 것(gallery_enter)을 언제 서버에 알릴지 정한다 (D-135).
//
// 전시관 장면은 두 가지 순서로 뜬다:
//  - 앱 안에서 이동(거리의 문, 탐색 목록, 공개 프로필): 서버에 닿은 뒤라 처음부터 서버의 전시관이다
//  - 주소로 바로 열기·새로 고침: 큐레이터 전시관은 번들에 든 예시로 **먼저** 그려지고, 조금 뒤에 서버 연결과 로그인 확인이 끝난다
// 예전에는 장면이 뜨는 순간에 한 번만 판단해서, 뒤의 경우에는 "예시 데이터라 알리지 않음"으로 끝나 방문이 세어지지 않았다.
// 이제는 상태가 정해질 때까지 기다렸다가 판단한다 — 어느 길로 들어와도 같은 기준이다.

export type VisitDecision =
  /** 아직 모른다 (서버에 닿았는지, 로그인했는지 확인 중) — 기다린다 */
  | 'wait'
  /** 내 전시관이다 — 방문으로 세지 않는다 (서버도 주인은 세지 않는다) */
  | 'owner'
  /** 서버에 알린다. 중복(30분 안의 재방문·새로 고침)과 운영 계정은 서버가 거른다 */
  | 'send';

export function visitDecision(s: {
  /** 지금 보이는 전시관이 서버에서 온 것인지 (store 의 gallerySource) */
  source: 'example' | 'server';
  /** 로그인 확인이 끝났는지 (useAuth 의 ready) */
  authReady: boolean;
  /** 내 주인 가명(UserDto.ownerKey). 로그인하지 않았거나 내 전시관이 아니면 null 이어도 된다 */
  userId: string | null;
  /** 전시관의 주인 가명(GalleryDto.ownerKey, D-164) */
  ownerId: string;
}): VisitDecision {
  // 예시 데이터를 보여 주는 동안(서버에 닿지 않음)에는 알릴 곳이 없다. 닿으면 source 가 바뀌어 다시 판단한다
  if (s.source !== 'server') return 'wait';
  // 로그인 확인 전에 알리면 주인의 방문을 손님의 방문으로 보내게 된다
  if (!s.authReady) return 'wait';
  return s.userId !== null && s.userId === s.ownerId ? 'owner' : 'send';
}
