// 키보드·마우스·터치 입력을 input 전역 상태에 연결한다.
import { loadingBusy, useLoading } from '../loadingState';
import { useEffect, type RefObject } from 'react';
import { useGame } from '../store';
import { input, rotateCamera, zoomCamera } from './input';

/** 두 손가락 사이가 1픽셀 벌어질 때의 확대량 (휠 한 칸이 약 0.8) */
const PINCH_ZOOM_PER_PIXEL = 0.025;
const MOVE_KEYS = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'ShiftLeft', 'ShiftRight']);

function isTyping(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable);
}

/** 확대 보기에서 이전/다음 작품으로 넘긴다. */
export function stepLightbox(direction: 1 | -1): void {
  const { lightbox, openLightbox } = useGame.getState();
  if (!lightbox) return;
  const list = lightbox.gallery.artworks;
  const i = list.findIndex((a) => a.id === lightbox.artwork.id);
  openLightbox(lightbox.gallery, list[(i + direction + list.length) % list.length]);
}

export function useKeyboard(): void {
  useEffect(() => {
    const onDown = (e: KeyboardEvent) => {
      if (isTyping(e.target) || e.metaKey || e.ctrlKey || e.altKey) return;
      const game = useGame.getState();

      if (e.code === 'Escape') {
        if (game.lightbox) game.closeLightbox();
        else if (game.panel) game.setPanel(null);
        // 꾸미기 모드: 놓으려던 가구를 취소하거나 고른 것을 놓는다 (모드를 끝내지는 않는다 — 저장하지 않은 변경을 실수로 버리지 않게)
        else if (game.decor?.placing) game.cancelFurniturePlacing();
        else if (game.decor?.furnitureSelected) game.selectFurniture(null);
        else if (game.decor?.selected) game.selectDecorArtwork(null);
        return;
      }
      // 꾸미기 모드의 가구: R 로 90° 돌리기(Shift 를 함께 누르면 15°), Enter 로 놓기, Delete·Backspace 로 치우기
      const decor = game.decor;
      if (decor && !game.panel && (decor.placing || decor.furnitureSelected)) {
        const onButton = e.target instanceof HTMLElement && e.target.closest('button, a');
        if (e.code === 'KeyR') {
          e.preventDefault();
          game.rotateFurniture(e.shiftKey ? 15 : 90);
          return;
        }
        if (decor.placing && e.code === 'Enter' && !onButton) {
          e.preventDefault();
          game.confirmFurniturePlacing();
          return;
        }
        if (decor.furnitureSelected && (e.code === 'Delete' || e.code === 'Backspace')) {
          e.preventDefault();
          game.removeSelectedFurniture();
          return;
        }
      }
      if (game.lightbox && (e.code === 'ArrowLeft' || e.code === 'ArrowRight')) {
        stepLightbox(e.code === 'ArrowRight' ? 1 : -1);
        e.preventDefault();
        return;
      }
      // 상호작용: E 는 언제나, Enter/Space 는 버튼에 포커스가 없을 때만
      const onButton = e.target instanceof HTMLElement && e.target.closest('button, a');
      if (e.code === 'KeyE' || (!onButton && (e.code === 'Enter' || e.code === 'Space'))) {
        e.preventDefault();
        if (e.repeat) return;
        // 영상 감상 패널에서는 Space·Enter 로 닫지 않는다 — 재생·멈춤에 흔히 쓰는 키라 누르다가 영상이 꺼지면 안 된다. E 와 Esc 로 닫는다
        if (game.lightbox?.artwork.kind === 'youtube' && e.code !== 'KeyE') return;
        if (game.lightbox) game.closeLightbox();
        else if (!game.panel) game.prompt?.action();
        return;
      }
      if (MOVE_KEYS.has(e.code)) {
        input.keys.add(e.code);
        if (e.code.startsWith('Arrow')) e.preventDefault();
      }
    };
    const onUp = (e: KeyboardEvent) => input.keys.delete(e.code);
    const clear = () => input.keys.clear();

    window.addEventListener('keydown', onDown);
    window.addEventListener('keyup', onUp);
    window.addEventListener('blur', clear);
    // 확대 보기나 패널이 열려 있으면, 그리고 로딩 화면이 덮고 있는 동안에는 캐릭터가 움직이지 않게 한다.
    const sync = () => {
      const s = useGame.getState();
      input.locked = Boolean(s.lightbox || s.panel) || loadingBusy();
    };
    const unsubscribeGame = useGame.subscribe(sync);
    const unsubscribeLoading = useLoading.subscribe(sync);
    const unsubscribe = () => {
      unsubscribeGame();
      unsubscribeLoading();
    };
    sync();
    return () => {
      window.removeEventListener('keydown', onDown);
      window.removeEventListener('keyup', onUp);
      window.removeEventListener('blur', clear);
      unsubscribe();
      clear();
    };
  }, []);
}

/** 3D 화면을 드래그(마우스·터치)해서 시점을 돌리고, 휠로 거리를 조절한다. */
export function useLookControls(ref: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    // 화면을 누르고 있는 포인터들. 하나면 끌어서 시점을 돌리고(위에서 보기에서는 화면 이동), 둘이면 벌리고 오므려 확대/축소한다.
    const pointers = new Map<number, { x: number; y: number }>();
    let pinch = 0;
    const spread = () => {
      const [a, b] = [...pointers.values()];
      return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0;
    };

    const onDown = (e: PointerEvent) => {
      if (pointers.size >= 2) return;
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      pinch = spread();
    };
    const onMove = (e: PointerEvent) => {
      const p = pointers.get(e.pointerId);
      if (!p) return;
      const dx = e.clientX - p.x;
      const dy = e.clientY - p.y;
      p.x = e.clientX;
      p.y = e.clientY;
      // 살짝 누른 것(클릭)은 드래그로 보지 않는다.
      if (Math.abs(dx) + Math.abs(dy) > 0) input.dragging = true;
      if (pointers.size === 2) {
        const d = spread();
        if (pinch > 0) zoomCamera((pinch - d) * PINCH_ZOOM_PER_PIXEL);
        pinch = d;
        return;
      }
      rotateCamera(dx, dy);
    };
    const onUp = (e: PointerEvent) => {
      if (!pointers.delete(e.pointerId)) return;
      pinch = 0;
      if (pointers.size === 0) input.dragging = false;
    };
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      zoomCamera(e.deltaY * 0.008);
    };
    const onContext = (e: Event) => e.preventDefault();

    el.addEventListener('pointerdown', onDown);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    el.addEventListener('wheel', onWheel, { passive: false });
    el.addEventListener('contextmenu', onContext);
    return () => {
      el.removeEventListener('pointerdown', onDown);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      pointers.clear();
      input.dragging = false;
      el.removeEventListener('wheel', onWheel);
      el.removeEventListener('contextmenu', onContext);
    };
  }, [ref]);
}
