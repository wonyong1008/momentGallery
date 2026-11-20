// 키보드·조이스틱·시점 입력을 한곳에 모아 두는 전역 상태.
// 매 프레임 읽는 값이라 React state 가 아닌 일반 객체로 둔다.
import { TOP_ZOOM_MAX, TOP_ZOOM_MIN } from './decorate';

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
  /**
   * 화면을 끌고 확대할 때 무엇을 움직일지. orbit = 시점 회전과 거리(관람 모드, 꾸미기의 둘러보기),
   * pan = 꾸미기 모드의 위에서 보기(화면 이동과 확대 배율)
   */
  lookMode: 'orbit' as 'orbit' | 'pan',
  /** 위에서 보기: 아직 카메라에 반영하지 않은 드래그 양(픽셀)과 확대 배율 */
  panDX: 0,
  panDY: 0,
  topZoom: 1,
  /** 꾸미기 모드에서 액자를 끌어 옮기는 중: 끌어도 시점·화면이 움직이지 않는다 */
  dragLock: false,
  /**
   * 꾸미기 모드에서 누르고 있는 액자 (three/… 의 액자·바닥 카드가 누를 때 적고, 장면의 FrameDragger 가 포인터를 따라 옮긴다).
   * 조금 움직인 뒤부터(active) 옮기기로 본다. grab 은 처음 누른 점과 액자 가운데의 차이로, 잡은 곳이 포인터를 따라가게 한다
   */
  frameDrag: {
    artworkId: null as string | null,
    pointerId: -1,
    startX: 0,
    startY: 0,
    active: false,
    grab: null as { du: number; dv: number } | null,
  },
  /** 꾸미기 모드에서 지금 화면 가운데가 가리키는 바닥 위치 (three/DecorCamera 가 적는다). 새 가구를 처음 놓는 곳 */
  decorFocus: { x: 0, z: 0 },
  /**
   * 꾸미기 모드에서 누르고 있는 가구 (three/FurnitureLayer 가 적고, 장면의 FurnitureDragger 가 포인터를 따라 옮긴다).
   * ghost 면 새로 놓으려는 가구다. grab 은 처음 누른 바닥 위치와 가구 가운데의 차이
   */
  furnitureDrag: {
    id: null as string | null,
    pointerId: -1,
    startX: 0,
    startY: 0,
    active: false,
    grab: null as { dx: number; dz: number } | null,
  },
  /** 꾸미기 패널·상단 바가 화면을 가리는 비율 (ui/DecoratePanel 이 잰다) */
  insets: { top: 0, right: 0, bottom: 0 },
};

export const CAM_PITCH_MIN = 0.04;
export const CAM_PITCH_MAX = 1.2;
export const CAM_DIST_MIN = 3.5;
export const CAM_DIST_MAX = 10;

/** 화면을 끈 만큼 시점을 돌린다. 위에서 보기에서는 화면 이동으로 쌓아 둔다 (three/DecorCamera 가 가져간다). */
export function rotateCamera(dxPixels: number, dyPixels: number): void {
  if (input.dragLock) return;
  if (input.lookMode === 'pan') {
    input.panDX += dxPixels;
    input.panDY += dyPixels;
    return;
  }
  input.camYaw -= dxPixels * 0.0055;
  input.camPitch = Math.max(CAM_PITCH_MIN, Math.min(CAM_PITCH_MAX, input.camPitch + dyPixels * 0.004));
}

/** 휠·두 손가락 확대/축소. delta 가 양수면 멀어진다. */
export function zoomCamera(delta: number): void {
  if (input.lookMode === 'pan') {
    input.topZoom = Math.max(TOP_ZOOM_MIN, Math.min(TOP_ZOOM_MAX, input.topZoom * Math.exp(-delta * 0.22)));
    return;
  }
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
