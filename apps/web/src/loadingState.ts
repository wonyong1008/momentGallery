// 로딩·장면 전환의 상태를 한 곳에서 들고 있는다 (D-179). 규칙은 game/loading.ts(순수 함수), 그리는 곳은 ui/loading/*.
// 장면마다 로딩을 따로 만들지 않는다: 이동을 시작하는 곳(game/nav.ts, App 의 주소 감시)이 startLoading 을,
// 준비된 것을 아는 곳(App, three/SceneReady)이 reportTask 를 부르고, 화면은 useLoading 만 읽는다.
import { create } from 'zustand';
import type { InteriorTheme, Visibility } from '@gallery-town/shared';
import { useAuth } from './api/auth';
import { getCategory } from './data/categories';
import { getGallery } from './data/galleries';
import type { Gallery } from './data/types';
import {
  beginLoading,
  galleryIdOf,
  INITIAL_LOADING,
  isBusy,
  isComplete,
  isLoading,
  markTask,
  MIN_VISIBLE_MS,
  REVEAL_MS,
  sceneKeyOf,
  SLOW_MS,
  transitionKindOf,
  type LoadErrorKind,
  type LoadingSnapshot,
  type LoadTask,
  type TransitionKind,
} from './game/loading';

/** 전시관 입장 화면에 보이는 것. 이 브라우저가 이미 받은(= 볼 권한이 확인된) 전시관 자료에서만 만든다 */
export interface PosterInfo {
  galleryId: string;
  title: string;
  ownerName: string;
  description: string;
  /** 대표 작품 그림의 주소 (목록용 작은 파일은 그리는 쪽에서 고른다). 없으면 빈 액자 */
  coverImageUrl: string | null;
  theme: InteriorTheme;
  visibility: Visibility;
  isOperator: boolean;
  /** 내 전시관 */
  mine: boolean;
}

export interface StreetInfo {
  name: string;
  color: string;
}

interface LoadingStore extends LoadingSnapshot {
  /** 전시관 입장 화면의 내용. 아직 받지 못한 전시관이면 null (권한을 확인하기 전에는 아무것도 보이지 않는다) */
  poster: PosterInfo | null;
  street: StreetInfo | null;
  /** 화면을 서서히 덮지 않고 바로 덮는다 (뒤로 가기처럼 장면이 이미 바뀐 뒤에 시작한 로딩) */
  instant: boolean;
  /** "다시 시도"를 누른 횟수 — 자료를 받는 쪽이 이것이 바뀌면 다시 받는다 */
  attempt: number;
}

export const useLoading = create<LoadingStore>(() => ({ ...INITIAL_LOADING, poster: null, street: null, instant: false, attempt: 0 }));

const get = useLoading.getState;
const set = useLoading.setState;

let startedAt = 0;
/** 개발 모드에서만: 로딩 화면을 이만큼 붙잡아 둔다 (화면을 살펴볼 때 — 콘솔의 `__loadingHold(ms)`) */
let devHoldMs = 0;
const timers: { slow?: number; finish?: number; reveal?: number } = {};

function clearTimers(): void {
  for (const key of Object.keys(timers) as (keyof typeof timers)[]) {
    if (timers[key] !== undefined) window.clearTimeout(timers[key]);
    timers[key] = undefined;
  }
}

export function posterOf(gallery: Gallery): PosterInfo {
  return {
    galleryId: gallery.id,
    title: gallery.title,
    ownerName: gallery.ownerName,
    description: gallery.description,
    coverImageUrl: gallery.coverImageUrl,
    theme: gallery.interiorTheme,
    visibility: gallery.visibility,
    isOperator: gallery.isOperator,
    mine: useAuth.getState().user?.ownerKey === gallery.ownerKey,
  };
}

/** 그 주소로 갈 때 로딩 화면에 보일 내용 (지금 알고 있는 것만) */
function describe(pathname: string): { poster: PosterInfo | null; street: StreetInfo | null } {
  const galleryId = galleryIdOf(pathname);
  const gallery = galleryId ? getGallery(galleryId) : undefined;
  const parts = pathname.split('/').filter(Boolean);
  const category = parts[0] === 'street' && parts[1] ? getCategory(parts[1]) : undefined;
  return { poster: gallery ? posterOf(gallery) : null, street: category ? { name: category.streetName, color: category.color } : null };
}

function armSlow(token: number): void {
  timers.slow = window.setTimeout(() => {
    if (get().token !== token || !isLoading(get())) return;
    // 가려진 탭은 3D 화면이 돌지 않아 준비가 끝나지 않는다 — 느린 것이 아니다. 다시 보일 때부터 잰다
    if (document.hidden) armSlow(token);
    else set({ slow: true });
  }, SLOW_MS);
}

/**
 * 로딩을 시작한다. 앞서 하던 로딩은 버려진다 (번호가 달라 그 보고는 더 받지 않는다).
 * @param covered 화면이 이미 바뀌었는지 — true 면 덮는 과정 없이 바로 준비 단계
 */
export function startLoading(pathname: string, opts: { kind?: TransitionKind; covered?: boolean } = {}): number {
  clearTimers();
  const covered = opts.covered ?? false;
  const next = beginLoading(get(), opts.kind ?? transitionKindOf(pathname), sceneKeyOf(pathname), covered);
  startedAt = performance.now();
  set({ ...next, ...describe(pathname), instant: covered });
  armSlow(next.token);
  return next.token;
}

/** 화면을 다 덮었다 (이제 장면을 바꾼다) */
export function coverDone(token: number): void {
  const s = get();
  if (s.token !== token || s.phase !== 'initializing') return;
  set({ phase: 'loading' });
  finishIfComplete();
}

function finishIfComplete(): void {
  const s = get();
  if (s.phase !== 'loading' || !isComplete(s.kind, s.tasks) || timers.finish !== undefined) return;
  const token = s.token;
  const wait = Math.max(0, Math.max(MIN_VISIBLE_MS[s.kind], devHoldMs) - (performance.now() - startedAt));
  timers.finish = window.setTimeout(() => {
    timers.finish = undefined;
    if (get().token !== token || get().phase !== 'loading') return;
    if (timers.slow !== undefined) window.clearTimeout(timers.slow);
    timers.slow = undefined;
    set({ phase: 'transitioning', slow: false });
    timers.reveal = window.setTimeout(() => {
      timers.reveal = undefined;
      if (get().token === token && get().phase === 'transitioning') set({ phase: 'ready' });
    }, REVEAL_MS[s.kind]);
  }, wait);
}

/** 그 장면의 준비 단계 하나가 진행됐다 (다른 장면·끝난 로딩의 보고는 버려진다) */
export function reportTask(sceneKey: string, task: LoadTask, value = 1): void {
  const s = get();
  const next = markTask(s, sceneKey, task, value);
  if (next === s) return;
  set(next);
  finishIfComplete();
}

/** 장면과 무관한 단계(앱·로그인 확인·렌더러)를 지금 로딩에 알린다 */
export function reportAppTask(task: Extract<LoadTask, 'app' | 'session' | 'renderer'>): void {
  reportTask(get().sceneKey, task);
}

/** 준비하지 못했다: 로딩 화면을 내리고 오류 안내를 띄운다 (끝없이 기다리게 두지 않는다) */
export function failLoading(error: LoadErrorKind): void {
  if (get().phase === 'error' && get().error === error) return;
  clearTimers();
  set({ phase: 'error', error, slow: false });
}

/** 사용자가 그만두었거나 이동이 막혔다 (저장하지 않은 꾸미기): 로딩 화면을 내린다 */
export function cancelLoading(): void {
  if (!isBusy(get())) return;
  clearTimers();
  set((s) => ({ token: s.token + 1, phase: 'cancelled', slow: false }));
}

/**
 * 주소가 그 장면을 가리키게 됐다: 이미 그 장면을 준비 중이거나 보여 주고 있으면 그대로 두고,
 * 아니면(뒤로·앞으로 가기, 오류 뒤 다시 볼 수 있게 됨) 화면을 바로 덮고 로딩을 시작한다.
 */
export function ensureLoading(pathname: string): void {
  const s = get();
  const same = s.sceneKey === sceneKeyOf(pathname);
  if (same && (isBusy(s) || s.phase === 'ready')) return;
  startLoading(pathname, { covered: true });
}

/** 오류 화면의 "다시 시도": 같은 장면을 다시 준비한다 */
export function retryLoading(pathname: string): void {
  const attempt = get().attempt + 1;
  startLoading(pathname, { covered: true });
  set({ attempt });
}

/** 받아 온 전시관 자료로 입장 화면을 채운다 (주소로 바로 들어와 처음에는 비어 있던 경우) */
export function fillPoster(gallery: Gallery): void {
  const s = get();
  if (!isLoading(s) || s.kind !== 'gallery' || s.sceneKey !== sceneKeyOf(`/gallery/${encodeURIComponent(gallery.id)}`)) return;
  if (s.poster?.galleryId === gallery.id) return;
  set({ poster: posterOf(gallery) });
}

export const loadingBusy = (): boolean => isBusy(get());
export const loadingToken = (): number => get().token;

// 페이지를 여는 순간이 첫 로딩의 시작이다 (index.html 의 첫 화면이 이미 보이고 있다)
if (typeof window !== 'undefined') startLoading(window.location.pathname, { kind: 'boot' });

// 개발 모드 콘솔: `__loading.getState()` (phase·kind·sceneKey·tasks·progress), `__assets()` (받기 시작한·끝난 그림 수),
// `__loadingLog` (로딩마다 단계가 바뀐 시각 — [페이지를 연 뒤 ms, 번호, 종류, 단계, 끝난 일, 진행률]),
// `__loadingHold(4000)` (다음 로딩 화면부터 그 시간만큼 붙잡아 둔다 — 화면을 살펴볼 때. 0 이면 원래대로)
if (import.meta.env.DEV && typeof window !== 'undefined') {
  // 주소에 `?loadHold=4000` 을 붙이면 첫 화면부터 붙잡아 둔다 (최초 접속 화면을 살펴볼 때)
  devHoldMs = Number(new URLSearchParams(window.location.search).get('loadHold')) || 0;
  const log: unknown[] = [];
  let last = '';
  const note = (s: LoadingStore) => {
    const row = [s.token, s.kind, s.phase, Object.entries(s.tasks).filter(([, v]) => (v ?? 0) >= 1).map(([k]) => k).join('+'), s.progress];
    const key = JSON.stringify(row);
    if (key === last) return;
    last = key;
    log.push([Math.round(performance.now()), ...row]);
    if (log.length > 300) log.shift();
  };
  note(get());
  useLoading.subscribe(note);
  void import('./game/assetLoads').then((m) => Object.assign(window, { __loading: useLoading, __assets: m.assetLoadCounts, __loadingLog: log, __loadingHold: (ms: number) => (devHoldMs = ms) }));
}
