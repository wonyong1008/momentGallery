import { beforeEach, describe, expect, it } from 'vitest';
import { BOOT_MESSAGES, BRAND, BRAND_COLORS, brandTokensCss, headTags, splashHtml, symbolSvg } from '../brand/brand';
import { assetLoadCounts, assetProgress, beginAssetLoad, resetAssetLoads } from './assetLoads';
import {
  beginLoading,
  GALLERY_MESSAGES,
  galleryIdOf,
  INITIAL_LOADING,
  isBusy,
  isComplete,
  LOAD_ERROR_COPY,
  markTask,
  messageOf,
  progressOf,
  sceneKeyOf,
  TASK_WEIGHTS,
  transitionKindOf,
  type LoadTask,
  type TransitionKind,
} from './loading';

describe('로딩 진행률 (실제로 끝난 단계에서만 나온다)', () => {
  it('종류마다 단계의 몫을 모두 더하면 1 이다', () => {
    for (const kind of Object.keys(TASK_WEIGHTS) as TransitionKind[]) {
      const sum = Object.values(TASK_WEIGHTS[kind]).reduce((a, b) => a + b, 0);
      expect(sum, kind).toBeCloseTo(1, 6);
    }
  });

  it('아무것도 끝나지 않았으면 0, 모두 끝나면 1', () => {
    expect(progressOf('boot', {})).toBe(0);
    expect(progressOf('boot', { app: 1, session: 1, data: 1, renderer: 1, scene: 1, images: 1 })).toBe(1);
    expect(isComplete('boot', { app: 1, session: 1, data: 1, renderer: 1, scene: 1 })).toBe(false);
    expect(isComplete('gallery', { data: 1, scene: 1, images: 1 })).toBe(true);
  });

  it('그림을 받는 중이면 그 비율만큼만 오른다', () => {
    const half = progressOf('gallery', { data: 1, scene: 1, images: 0.5 });
    expect(half).toBeCloseTo(0.3 + 0.35 + 0.175, 3);
    expect(isComplete('gallery', { data: 1, scene: 1, images: 0.95 })).toBe(false);
  });
});

describe('로딩 상태', () => {
  const start = (kind: TransitionKind, key: string, covered = true) => beginLoading(INITIAL_LOADING, kind, key, covered);

  it('시작할 때마다 번호가 올라가고 진행은 처음부터다', () => {
    const a = start('gallery', '/gallery/a');
    const b = beginLoading(markTask(a, '/gallery/a', 'data'), 'street', '/street/photo', false);
    expect(b.token).toBe(a.token + 1);
    expect(b.phase).toBe('initializing');
    expect(b.tasks).toEqual({});
    expect(b.progress).toBe(0);
  });

  it('다른 장면의 보고는 받지 않는다 (입장을 취소하고 다른 곳으로 간 뒤 늦게 온 것)', () => {
    const s = start('gallery', '/gallery/b');
    expect(markTask(s, '/gallery/a', 'scene')).toBe(s);
    expect(markTask(s, 'plaza', 'data')).toBe(s);
  });

  it('끝났거나 취소됐거나 오류가 난 로딩에는 보고가 들어가지 않는다', () => {
    const s = start('gallery', '/gallery/a');
    for (const phase of ['ready', 'transitioning', 'cancelled', 'error', 'idle'] as const) {
      const stopped = { ...s, phase };
      expect(markTask(stopped, '/gallery/a', 'data'), phase).toBe(stopped);
    }
  });

  it('진행률은 뒤로 가지 않고, 그 종류가 기다리지 않는 단계는 무시한다', () => {
    let s = start('gallery', '/gallery/a');
    s = markTask(s, '/gallery/a', 'images', 0.6);
    const lower = markTask(s, '/gallery/a', 'images', 0.2);
    expect(lower).toBe(s);
    expect(markTask(s, '/gallery/a', 'session' as LoadTask)).toBe(s);
    s = markTask(markTask(markTask(s, '/gallery/a', 'data'), '/gallery/a', 'scene'), '/gallery/a', 'images');
    expect(s.progress).toBe(1);
    expect(isComplete(s.kind, s.tasks)).toBe(true);
  });

  it('덮고 있는 동안·준비 중·걷는 중에는 조작을 막는다', () => {
    const s = start('fade', 'plaza', false);
    expect(isBusy(s)).toBe(true);
    expect(isBusy({ ...s, phase: 'loading' })).toBe(true);
    expect(isBusy({ ...s, phase: 'transitioning' })).toBe(true);
    for (const phase of ['ready', 'error', 'cancelled', 'idle'] as const) expect(isBusy({ ...s, phase }), phase).toBe(false);
  });
});

describe('안내 문구는 실제 단계를 따른다', () => {
  it('최초 접속: 문 → 마을 → 조명 → 환영', () => {
    expect(messageOf('boot', {}, false)).toBe(BOOT_MESSAGES.opening);
    // 자료가 왔어도 로그인 확인이 끝나기 전에는 아직 문을 여는 중이다
    expect(messageOf('boot', { app: 1, data: 1 }, false)).toBe(BOOT_MESSAGES.opening);
    expect(messageOf('boot', { app: 1, session: 1, data: 1 }, false)).toBe(BOOT_MESSAGES.town);
    expect(messageOf('boot', { app: 1, session: 1, data: 1, renderer: 1, scene: 1 }, false)).toBe(BOOT_MESSAGES.lights);
    expect(messageOf('boot', {}, true)).toBe(BOOT_MESSAGES.welcome);
  });

  it('전시관 입장: 내 전시관이면 첫 문구가 다르다', () => {
    expect(messageOf('gallery', {}, false)).toBe(GALLERY_MESSAGES.opening);
    expect(messageOf('gallery', {}, false, true)).toBe(GALLERY_MESSAGES.mine);
    expect(messageOf('gallery', { data: 1 }, false, true)).toBe(GALLERY_MESSAGES.mine);
    expect(messageOf('gallery', { data: 1 }, false)).toBe(GALLERY_MESSAGES.preparing);
    expect(messageOf('gallery', { data: 1, scene: 1 }, false)).toBe(GALLERY_MESSAGES.lights);
    expect(messageOf('gallery', { data: 1, scene: 1, images: 1 }, true)).toBe(GALLERY_MESSAGES.welcome);
  });
});

describe('주소와 연출', () => {
  it('광장 위에 패널만 띄우는 주소는 모두 광장이다 (로딩을 띄우지 않는다)', () => {
    for (const path of ['/', '/u/someone', '/reset-password', '/verify-email', '/nowhere']) expect(sceneKeyOf(path), path).toBe('plaza');
    expect(sceneKeyOf('/gallery/abc')).toBe('/gallery/abc');
    expect(sceneKeyOf('/street/photo/')).toBe('/street/photo');
  });

  it('전시관은 포스터, 거리는 거리 이름, 나머지는 짧은 페이드', () => {
    expect(transitionKindOf('/gallery/abc')).toBe('gallery');
    expect(transitionKindOf('/street/photo')).toBe('street');
    expect(transitionKindOf('/')).toBe('fade');
    expect(galleryIdOf('/gallery/a%20b')).toBe('a b');
    expect(galleryIdOf('/gallery/%E0%A4%A')).toBeNull();
    expect(galleryIdOf('/street/photo')).toBeNull();
  });

  it('없는 전시관과 볼 수 없는 전시관은 같은 안내다 (비공개 전시관이 있다는 것을 알려 주지 않는다)', () => {
    expect(LOAD_ERROR_COPY.notFound.body).toContain('비공개');
    expect(LOAD_ERROR_COPY.notFound.retry).toBe(false);
    expect(LOAD_ERROR_COPY.network.retry).toBe(true);
  });
});

describe('그림 받기 집계', () => {
  beforeEach(resetAssetLoads);

  it('받는 중인 것이 없으면 기다리지 않는다', () => {
    expect(assetProgress(assetLoadCounts())).toEqual({ fraction: 1, idle: true });
  });

  it('시작한 것 가운데 끝난 비율을 알려 주고, 같은 그림의 끝을 두 번 세지 않는다', () => {
    const since = assetLoadCounts();
    const a = beginAssetLoad();
    const b = beginAssetLoad();
    expect(assetProgress(since)).toEqual({ fraction: 0, idle: false });
    a();
    a();
    expect(assetProgress(since)).toEqual({ fraction: 0.5, idle: false });
    b();
    expect(assetProgress(since)).toEqual({ fraction: 1, idle: true });
  });

  it('앞 장면에서 받던 그림이 남아 있으면 아직 한가하지 않다', () => {
    const old = beginAssetLoad();
    const since = assetLoadCounts();
    expect(assetProgress(since).idle).toBe(false);
    old();
    expect(assetProgress(since).idle).toBe(true);
  });
});

describe('브랜드 (아뜰 ATEL)', () => {
  it('색 토큰이 CSS 변수로 나간다', () => {
    const css = brandTokensCss();
    for (const [name, value] of Object.entries(BRAND_COLORS)) expect(css).toContain(`--atel-${name}:${value};`);
  });

  it('첫 화면에는 앱이 이어받을 요소와 접근성 속성이 있다', () => {
    const html = splashHtml();
    for (const part of ['id="atel-splash"', 'id="atel-splash-msg"', 'id="atel-splash-bar"', 'role="status"', 'aria-busy="true"', BOOT_MESSAGES.opening, BRAND.slogan, BRAND.sloganEn]) expect(html).toContain(part);
    // 운영 CSP 는 인라인 스크립트와 style 속성을 막는다 — 첫 화면은 둘 다 쓰지 않는다
    expect(html).not.toMatch(/<script|\sstyle=|\son[a-z]+=/);
  });

  it('심볼은 따로 움직일 수 있게 요소가 나뉘어 있다', () => {
    const svg = symbolSvg();
    for (const cls of ['atel-arch', 'atel-sky', 'atel-glow', 'atel-inside', 'atel-ground', 'atel-star']) expect(svg).toContain(`class="${cls}"`);
  });

  it('도메인을 적어 두지 않는다: 주소를 주지 않으면 og:url 이 없고, 주면 절대 주소가 된다', () => {
    expect(headTags()).not.toContain('og:url');
    expect(headTags()).toContain('content="/brand/atel-share.png"');
    const withOrigin = headTags('https://example.test/');
    expect(withOrigin).toContain('<meta property="og:url" content="https://example.test/" />');
    expect(withOrigin).toContain('content="https://example.test/brand/atel-share.png"');
  });
});
