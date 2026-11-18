// 키보드·조이스틱·시점 입력을 한곳에 모아 두는 전역 상태.
// 매 프레임 읽는 값이라 React state 가 아닌 일반 객체로 둔다.
export const input = {
  keys: new Set<string>(),
  /** 가상 조이스틱: x = 오른쪽(+), y = 앞(+). 각각 -1~1 */
  joyX: 0,
  joyY: 0,
  /** 카메라가 바라보는 수평 방향과 내려다보는 각도 */
  camYaw: Math.PI,
  camPitch: 0.24,
  camDist: 6.5,
  /** 확대 보기·패널이 열려 있을 때 이동을 막는다 */
  locked: false,
  /** 마우스·터치로 시점을 돌리는 중 (이 동안은 카메라 자동 따라가기를 멈춘다) */
  dragging: false,
  /** 바닥을 클릭·탭해서 지정한 목적지 (키보드·조이스틱을 쓰면 취소된다) */
  moveTarget: null as { x: number; z: number } | null,
};

export const CAM_PITCH_MIN = 0.04;
export const CAM_PITCH_MAX = 1.2;
export const CAM_DIST_MIN = 3.5;
export const CAM_DIST_MAX = 10;

export function rotateCamera(dxPixels: number, dyPixels: number): void {
  input.camYaw -= dxPixels * 0.0055;
  input.camPitch = Math.max(CAM_PITCH_MIN, Math.min(CAM_PITCH_MAX, input.camPitch + dyPixels * 0.004));
}

export function zoomCamera(delta: number): void {
  input.camDist = Math.max(CAM_DIST_MIN, Math.min(CAM_DIST_MAX, input.camDist + delta));
}

/** 이동 입력. x = 오른쪽(+), y = 앞(+), 길이는 최대 1 */
export function getMoveAxes(): { x: number; y: number; run: boolean } {
  if (input.locked) return { x: 0, y: 0, run: false };
  const k = input.keys;
  let x = input.joyX;
  let y = input.joyY;
  if (k.has('KeyW') || k.has('ArrowUp')) y += 1;
  if (k.has('KeyS') || k.has('ArrowDown')) y -= 1;
  if (k.has('KeyD') || k.has('ArrowRight')) x += 1;
  if (k.has('KeyA') || k.has('ArrowLeft')) x -= 1;
  const len = Math.hypot(x, y);
  if (len > 1) {
    x /= len;
    y /= len;
  }
  return { x, y, run: k.has('ShiftLeft') || k.has('ShiftRight') };
}
