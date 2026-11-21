// 장면 전환. 3D 캔버스 안에서는 라우터 훅을 쓰지 않고 이 모듈을 통해 이동한다.
import type { Spawn } from './layouts/common';
import { useGame } from '../store';

type NavigateFn = (path: string) => void;

let navigateFn: NavigateFn | null = null;
let pending: { path: string; spawn: Spawn } | null = null;
let busy = false;
/** 전시관에 들어온 위치를 기억해 두었다가 나갈 때 그 건물 앞으로 돌려보낸다. */
const returnPoints = new Map<string, { path: string; spawn: Spawn }>();

export const FADE_MS = 220;

export function setNavigator(fn: NavigateFn): void {
  navigateFn = fn;
}

/** 화면을 잠깐 어둡게 한 뒤 다른 장면으로 이동한다. spawn 을 주면 그 자리에서 시작한다. */
export function goTo(path: string, spawn?: Spawn): void {
  if (busy || !navigateFn) return;
  if (path === window.location.pathname) return;
  busy = true;
  const game = useGame.getState();
  game.setPrompt(null);
  game.setPanel(null);
  game.closeLightbox();
  game.setFading(true);
  window.setTimeout(() => {
    pending = spawn ? { path, spawn } : null;
    navigateFn?.(path);
    busy = false;
  }, FADE_MS);
}

/** 이 경로로 올 때 지정된 시작 위치가 있으면 그것을, 없으면 기본 위치를 돌려준다. */
export function spawnFor(path: string, fallback: Spawn): Spawn {
  return pending?.path === path ? pending.spawn : fallback;
}

export function enterGallery(galleryId: string, from: { path: string; spawn: Spawn }): void {
  returnPoints.set(galleryId, from);
  goTo(`/gallery/${galleryId}`);
}

export function getReturnPoint(galleryId: string): { path: string; spawn: Spawn } | undefined {
  return returnPoints.get(galleryId);
}
