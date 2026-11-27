// 로딩·장면 전환의 규칙 (D-179). three.js·React·DOM 없이 동작하는 순수 로직이다 — 상태를 들고 있는 곳은 loadingState.ts,
// 그리는 곳은 ui/loading/*.
//
// 진행률은 시간으로 꾸며 내지 않는다: 실제로 끝난 단계(LoadTask)의 가중치를 더한 값이고, 문구도 그 단계에서 고른다.
// 한 번의 로딩은 "어느 장면으로 가는지"(sceneKey)로 구분한다 — 뒤늦게 끝난 이전 로딩의 보고가 새 화면에 섞이지 않는다.
import { BOOT_MESSAGES } from '../brand/brand';

/**
 * idle: 아직 아무것도 시작하지 않음 · initializing: 화면을 덮는 중(이동 전)이거나 앱이 뜨는 중 · loading: 자료·장면을 준비하는 중 ·
 * transitioning: 준비가 끝나 로딩 화면을 걷는 중 · ready: 장면이 보인다 · error: 준비하지 못했다 · cancelled: 사용자가 그만두었다
 */
export type LoadingPhase = 'idle' | 'initializing' | 'loading' | 'transitioning' | 'ready' | 'error' | 'cancelled';

/**
 * boot: 최초 접속(브랜드 첫 화면) · gallery: 전시관 입장(포스터) · street: 다른 거리로(거리 이름) ·
 * fade: 짧은 이동(전시관 퇴장, 광장으로) — 오래 걸릴 때만 가는 진행 막대가 나타난다
 */
export type TransitionKind = 'boot' | 'gallery' | 'street' | 'fade';

/** 준비 단계. 값은 0~1 (다 끝나면 1) */
export type LoadTask = 'app' | 'session' | 'data' | 'renderer' | 'scene' | 'images';

/**
 * 종류마다 기다리는 단계와 진행률에서 차지하는 몫.
 * app: 번들 실행·화면 구성 · session: 로그인 상태 확인 · data: 광장·거리·전시관 자료 · renderer: 3D 렌더러 ·
 * scene: 장면을 만들어 첫 화면을 그림(셰이더 컴파일 포함) · images: 작품·건물의 그림 텍스처
 */
export const TASK_WEIGHTS: Record<TransitionKind, Partial<Record<LoadTask, number>>> = {
  boot: { app: 0.1, session: 0.15, data: 0.2, renderer: 0.1, scene: 0.25, images: 0.2 },
  gallery: { data: 0.3, scene: 0.35, images: 0.35 },
  street: { data: 0.4, scene: 0.35, images: 0.25 },
  fade: { data: 0.3, scene: 0.5, images: 0.2 },
};

export type TaskProgress = Partial<Record<LoadTask, number>>;

const clamp01 = (n: number) => (Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 0);

/** 끝난 단계의 몫을 더한 진행률 (0~1) */
export function progressOf(kind: TransitionKind, tasks: TaskProgress): number {
  let sum = 0;
  for (const [task, weight] of Object.entries(TASK_WEIGHTS[kind]) as [LoadTask, number][]) sum += weight * clamp01(tasks[task] ?? 0);
  return clamp01(Math.round(sum * 1000) / 1000);
}

/** 기다리는 단계가 모두 끝났는지 */
export function isComplete(kind: TransitionKind, tasks: TaskProgress): boolean {
  return (Object.keys(TASK_WEIGHTS[kind]) as LoadTask[]).every((task) => (tasks[task] ?? 0) >= 1);
}

/** 전시관 입장 화면의 문구 */
export const GALLERY_MESSAGES = {
  opening: '전시관의 문을 열고 있어요.',
  /** 내 전시관에 들어갈 때 (문을 여는 동안과 작품을 준비하는 동안) */
  mine: '나만의 공간을 준비하고 있어요.',
  preparing: '작품을 준비하고 있어요.',
  lights: '작품에 조명을 밝히고 있어요.',
  welcome: '새로운 취향을 만나보세요.',
} as const;

export const STREET_MESSAGES = {
  opening: '거리로 가는 길이에요.',
  preparing: '거리의 전시관을 고르고 있어요.',
  lights: '간판에 불을 밝히고 있어요.',
  welcome: '천천히 둘러보세요.',
} as const;

/**
 * 지금 단계에 맞는 안내 문구. 끝난 단계에서 고르므로 실제 준비 상태와 어긋나지 않는다.
 * @param mine 내 전시관에 들어가는 중인지
 */
export function messageOf(kind: TransitionKind, tasks: TaskProgress, done: boolean, mine = false): string {
  const dataReady = (tasks.data ?? 0) >= 1 && (kind !== 'boot' || (tasks.session ?? 0) >= 1);
  const sceneReady = (tasks.scene ?? 0) >= 1;
  const set =
    kind === 'boot'
      ? { opening: BOOT_MESSAGES.opening, preparing: BOOT_MESSAGES.town, lights: BOOT_MESSAGES.lights, welcome: BOOT_MESSAGES.welcome }
      : kind === 'gallery'
        ? { opening: mine ? GALLERY_MESSAGES.mine : GALLERY_MESSAGES.opening, preparing: mine ? GALLERY_MESSAGES.mine : GALLERY_MESSAGES.preparing, lights: GALLERY_MESSAGES.lights, welcome: GALLERY_MESSAGES.welcome }
        : kind === 'street'
          ? STREET_MESSAGES
          : { opening: '', preparing: '', lights: '', welcome: '' };
  if (done) return set.welcome;
  if (!dataReady) return set.opening;
  return sceneReady ? set.lights : set.preparing;
}

/**
 * 주소가 가리키는 장면의 열쇠. 광장 위에 패널만 띄우는 주소(/u/…, 메일 링크)는 모두 광장이다 —
 * 같은 장면 안의 주소 변경에는 로딩 화면을 띄우지 않는다.
 */
export function sceneKeyOf(pathname: string): string {
  const parts = pathname.split('/').filter(Boolean);
  if (parts.length === 2 && (parts[0] === 'street' || parts[0] === 'gallery')) return `/${parts[0]}/${parts[1]}`;
  return 'plaza';
}

/** 그 주소로 갈 때의 연출 */
export function transitionKindOf(pathname: string): TransitionKind {
  const key = sceneKeyOf(pathname);
  if (key.startsWith('/gallery/')) return 'gallery';
  if (key.startsWith('/street/')) return 'street';
  return 'fade';
}

/** 주소에서 전시관 ID (전시관 주소가 아니면 null) */
export function galleryIdOf(pathname: string): string | null {
  const key = sceneKeyOf(pathname);
  if (!key.startsWith('/gallery/')) return null;
  try {
    return decodeURIComponent(key.slice('/gallery/'.length));
  } catch {
    return null;
  }
}

/**
 * 로딩 화면이 보여야 하는 가장 짧은 시간(ms): 포스터·거리 이름은 읽을 틈 없이 번쩍이면 오히려 거슬린다.
 * 짧은 이동(fade)과 첫 화면은 준비가 끝나는 대로 걷는다.
 */
export const MIN_VISIBLE_MS: Record<TransitionKind, number> = { boot: 0, gallery: 900, street: 650, fade: 0 };

/** 화면을 덮는 데 걸리는 시간(이동 전) */
export const COVER_MS = 220;
/** 로딩 화면을 걷는 데 걸리는 시간 */
export const REVEAL_MS: Record<TransitionKind, number> = { boot: 800, gallery: 520, street: 420, fade: 260 };
/** 이 시간이 지나도 끝나지 않으면 "오래 걸리고 있어요"와 빠져나갈 길을 보인다 */
export const SLOW_MS = 12_000;
/** 장면이 그려진 뒤 그림 텍스처를 기다려 주는 가장 긴 시간. 넘으면 그림 없이 들어간다 (그림은 들어간 뒤에도 이어서 뜬다) */
export const IMAGE_WAIT_MS = 6_000;

/** 준비하지 못한 까닭 */
export type LoadErrorKind =
  /** 없는 전시관이거나 볼 수 없는(비공개·친구 공개) 전시관 — 둘을 구분해 알려 주지 않는다 */
  | 'notFound'
  /** 보고 있던 전시관을 더는 볼 수 없게 됐다 (D-144) */
  | 'revoked'
  /** 서버에 닿지 않아 전시관 자료를 받지 못했다 */
  | 'network'
  /** 3D 장면을 만들다 오류가 났다 */
  | 'scene';

export interface LoadErrorCopy {
  title: string;
  body: string;
  /** 다시 시도할 수 있는 오류인지 */
  retry: boolean;
}

export const LOAD_ERROR_COPY: Record<LoadErrorKind, LoadErrorCopy> = {
  notFound: {
    title: '전시관을 찾을 수 없습니다',
    body: '주소가 잘못되었거나, 비공개 또는 친구에게만 공개된 전시관입니다. 친구 공개 전시관은 만든 사람과 친구가 되면 들어갈 수 있습니다.',
    retry: false,
  },
  revoked: {
    title: '지금은 볼 수 없는 전시관입니다',
    body: '둘러보는 사이에 공개 범위가 바뀌었거나(비공개·친구 공개), 친구 관계가 끝났거나, 없어진 전시관입니다.',
    retry: false,
  },
  network: {
    title: '전시관을 불러오지 못했습니다',
    body: '서버에 연결할 수 없습니다. 인터넷 연결을 확인한 뒤 다시 시도해 주세요.',
    retry: true,
  },
  scene: {
    title: '화면을 준비하지 못했습니다',
    body: '3D 장면을 만드는 중에 문제가 생겼습니다. 다시 시도해도 같으면 페이지를 새로 고쳐 주세요.',
    retry: true,
  },
};

/** 한 번의 로딩 */
export interface LoadingSnapshot {
  /** 로딩마다 올라가는 번호. 늦게 도착한 이전 로딩의 일을 걸러 낸다 */
  token: number;
  phase: LoadingPhase;
  kind: TransitionKind;
  /** 가려는 장면 */
  sceneKey: string;
  tasks: TaskProgress;
  /** 지금까지의 가장 큰 진행률 (뒤로 가지 않는다) */
  progress: number;
  slow: boolean;
  error: LoadErrorKind | null;
}

export const INITIAL_LOADING: LoadingSnapshot = { token: 0, phase: 'idle', kind: 'boot', sceneKey: 'plaza', tasks: {}, progress: 0, slow: false, error: null };

/** 새 로딩을 시작한다. covered 가 false 면 화면을 덮는 동안(initializing)부터, true 면 바로 준비 단계부터 */
export function beginLoading(prev: LoadingSnapshot, kind: TransitionKind, sceneKey: string, covered: boolean): LoadingSnapshot {
  return { token: prev.token + 1, phase: covered ? 'loading' : 'initializing', kind, sceneKey, tasks: {}, progress: 0, slow: false, error: null };
}

/** 준비 중인 로딩인지 (보고를 받을 수 있는 상태) */
export function isLoading(s: LoadingSnapshot): boolean {
  return s.phase === 'initializing' || s.phase === 'loading';
}

/** 화면을 덮고 있어 조작을 막아야 하는지 */
export function isBusy(s: LoadingSnapshot): boolean {
  return s.phase === 'initializing' || s.phase === 'loading' || s.phase === 'transitioning';
}

/**
 * 한 단계의 진행을 반영한다. 다른 장면의 보고, 끝난 로딩의 보고, 뒤로 가는 값은 버린다 (같은 객체를 돌려준다).
 */
export function markTask(s: LoadingSnapshot, sceneKey: string, task: LoadTask, value = 1): LoadingSnapshot {
  if (!isLoading(s) || s.sceneKey !== sceneKey) return s;
  if (TASK_WEIGHTS[s.kind][task] === undefined) return s;
  const next = clamp01(value);
  if ((s.tasks[task] ?? 0) >= next) return s;
  const tasks = { ...s.tasks, [task]: next };
  return { ...s, tasks, progress: Math.max(s.progress, progressOf(s.kind, tasks)) };
}
