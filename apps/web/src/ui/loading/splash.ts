// index.html 에 들어 있는 첫 화면(#atel-splash, brand/brand.ts 의 splashHtml)을 앱이 이어받아 움직인다 (D-179).
// 요소를 새로 만들지 않고 문구·진행 막대만 바꾸므로, 번들을 받기 전의 화면에서 앱의 로딩으로 넘어갈 때 깜빡이지 않는다.
import { messageOf } from '../../game/loading';
import { useLoading } from '../../loadingState';

const el = (): HTMLElement | null => document.getElementById('atel-splash');

/** 첫 화면을 바로 치운다 (관리 화면, WebGL 을 쓸 수 없는 기기, 오류 안내를 띄울 때) */
export function dismissSplash(): void {
  el()?.remove();
}

/**
 * 첫 로딩의 상태를 첫 화면에 반영한다. 준비가 끝나면 걷히는 움직임을 보인 뒤 요소를 없앤다 (움직이던 애니메이션도 함께 끝난다).
 * 돌려준 함수는 구독을 끊는다.
 */
export function driveSplash(): () => void {
  const root = el();
  if (!root) return () => {};
  const msg = root.querySelector<HTMLElement>('#atel-splash-msg');
  const bar = root.querySelector<HTMLElement>('#atel-splash-bar');
  root.classList.add('is-app');
  let removed = false;
  const remove = () => {
    if (removed) return;
    removed = true;
    root.remove();
    unsubscribe();
  };
  const apply = () => {
    const s = useLoading.getState();
    // 첫 로딩이 아니게 됐다(뒤로 가기로 다른 장면, 오류, 취소): 첫 화면은 치우고 그쪽 화면에 맡긴다
    if (s.kind !== 'boot' || s.phase === 'error' || s.phase === 'cancelled' || s.phase === 'ready') return remove();
    const done = s.phase === 'transitioning';
    const text = messageOf('boot', s.tasks, done);
    if (msg && msg.textContent !== text) msg.textContent = text;
    if (bar) {
      bar.classList.add('is-determinate');
      bar.style.setProperty('--atel-p', String(done ? 1 : s.progress));
    }
    root.classList.toggle('is-slow', s.slow);
    root.setAttribute('aria-busy', done ? 'false' : 'true');
    if (done) root.classList.add('is-done');
  };
  const unsubscribe = useLoading.subscribe(apply);
  apply();
  return () => {
    if (!removed) unsubscribe();
  };
}
