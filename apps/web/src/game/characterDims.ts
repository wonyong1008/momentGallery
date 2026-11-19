// 캐릭터(플레이어·NPC 공통) 치수. 머리가 큰 SD 비율이고 발바닥이 y=0, 정면이 +Z 다.
// 모델(three/avatarGeometry.ts)과 애니메이션(three/CharacterCrowd.tsx)이 함께 쓴다.
export const CHAR = {
  /** 충돌 반지름 */
  radius: 0.36,
  /** 골반(다리가 붙는 높이)과 두 다리 사이 간격의 절반 */
  hipY: 0.44,
  legGap: 0.095,
  /** 허벅지·정강이 길이. 무릎에서 한 번 접힌다 */
  thighLen: 0.17,
  shinLen: 0.27,
  /** 어깨 관절 위치(몸통 기준 좌우, 바닥 기준 높이)와 팔 길이 */
  shoulderX: 0.205,
  shoulderY: 0.755,
  armLen: 0.3,
  /** 목(머리가 붙는 높이)과 머리 중심까지의 거리, 머리 반지름(좌우·상하·앞뒤) */
  neckY: 0.835,
  headCenter: 0.335,
  headRx: 0.36,
  headRy: 0.335,
  headRz: 0.34,
  /** 카메라가 바라보는 높이 */
  eyeY: 1.2,
  /** 이름표 높이 */
  labelY: 1.95,
};

/** 골반에서 발바닥까지의 길이 */
export const LEG_LENGTH = CHAR.hipY;
