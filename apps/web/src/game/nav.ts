// 장면 전환. 3D 캔버스 안에서는 라우터 훅을 쓰지 않고 이 모듈을 통해 이동한다.
// 이동할 때의 연출(전시관 포스터·거리 이름·짧은 페이드)과 준비 상태는 loadingState.ts 가 맡는다 (D-179) —
// 여기서는 "화면을 덮은 뒤 주소를 바꾼다"만 한다.
import type { Spawn } from './layouts/common';
import { cancelLoading, coverDone, loadingBusy, loadingToken, startLoading, useLoading } from '../loadingState';
import { useGame } from '../store';
import { COVER_MS, sceneKeyOf, transitionKindOf } from './loading';
import { playerMotion, playerPosition } from './playerState';

type NavigateFn = (path: string) => void;

let navigateFn: NavigateFn | null = null;
let pending: { path: string; spawn: Spawn } | null = null;
/** 지금 하고 있는 이동이 떠나온 곳 (입장을 취소하면 여기로 돌아간다) */
let origin: { path: string; spawn: Spawn } | null = null;
/** 전시관에 들어온 위치를 기억해 두었다가 나갈 때 그 건물 앞으로 돌려보낸다. */
const returnPoints = new Map<string, { path: string; spawn: Spawn }>();

/** 화면을 덮는 데 걸리는 시간 (이동을 누른 뒤 장면이 바뀌기까지) */
export const FADE_MS = COVER_MS;

export function setNavigator(fn: NavigateFn): void {
  navigateFn = fn;
}

/**
 * 화면을 덮은 뒤 다른 장면으로 이동한다. spawn 을 주면 그 자리에서 시작한다.
 * 이미 이동하는 중이면(로딩 화면이 떠 있으면) 무시한다 — 연달아 누르거나 문 두 곳을 번갈아 눌러도 이동은 하나다.
 * @param opts.force 이동 중이어도 간다 (입장 취소, 오류 화면의 버튼)
 * @param opts.brief 거리로 가더라도 거리 이름 없이 짧은 페이드로 간다
 */
export function goTo(path: string, spawn?: Spawn, opts: { force?: boolean; brief?: boolean } = {}): void {
  if (!navigateFn) return;
  if (path === window.location.pathname) return;
  if (loadingBusy() && !opts.force) return;
  const game = useGame.getState();
  game.setPrompt(null);
  game.setPanel(null);
  game.closeLightbox();
  // 같은 장면 안의 주소 변경(광장 위에 뜨는 프로필 등)은 로딩 없이 주소만 바꾼다
  if (sceneKeyOf(path) === sceneKeyOf(window.location.pathname) && useLoading.getState().phase === 'ready') {
    pending = spawn ? { path, spawn } : null;
    navigateFn(path);
    return;
  }
  origin = opts.force ? null : { path: window.location.pathname, spawn: { x: playerPosition.x, z: playerPosition.z, yaw: playerMotion.yaw } };
  // 전시관에서 나갈 때와 입장을 취소하고 돌아갈 때는 어디로 가든 짧은 페이드다 (거리 이름을 다시 띄우지 않는다).
  // 전시관으로 들어갈 때는 언제나 포스터.
  const leavingGallery = sceneKeyOf(window.location.pathname).startsWith('/gallery/');
  const kind = transitionKindOf(path) === 'gallery' ? 'gallery' : leavingGallery || opts.brief ? 'fade' : undefined;
  const token = startLoading(path, { kind });
  window.setTimeout(() => {
    // 덮는 사이에 취소됐거나 다른 이동이 시작됐으면 이 이동은 없던 일이다
    if (loadingToken() !== token) return;
    pending = spawn ? { path, spawn } : null;
    navigateFn?.(path);
    coverDone(token);
  }, COVER_MS);
}

/**
 * 하던 이동을 그만둔다 (전시관 입장 화면의 "입장 취소", 오래 걸릴 때의 "돌아가기").
 * 아직 장면을 바꾸기 전이면 로딩 화면만 내리고, 이미 바꿨으면 떠나온 자리로 돌아간다. 떠나온 곳을 모르면 광장으로.
 */
export function cancelTransition(): void {
  const s = useLoading.getState();
  if (s.phase === 'initializing') {
    cancelLoading();
    return;
  }
  if (s.phase !== 'loading') return;
  const back = origin;
  cancelLoading();
  if (back && back.path !== window.location.pathname) goTo(back.path, back.spawn, { force: true, brief: true });
  else goTo('/', undefined, { force: true });
}

/** 이 경로로 올 때 지정된 시작 위치가 있으면 그것을, 없으면 기본 위치를 돌려준다. */
export function spawnFor(path: string, fallback: Spawn): Spawn {
  return pending?.path === path ? pending.spawn : fallback;
}

export function enterGallery(galleryId: string, from: { path: string; spawn: Spawn }): void {
  if (loadingBusy()) return;
  returnPoints.set(galleryId, from);
  goTo(`/gallery/${galleryId}`);
  // 취소하면 문 앞(들어가기 전의 자리)으로 돌아간다
  if (origin) origin = from;
}

export function getReturnPoint(galleryId: string): { path: string; spawn: Spawn } | undefined {
  return returnPoints.get(galleryId);
}
