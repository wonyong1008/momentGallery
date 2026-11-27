// 아뜰(ATEL) 브랜드의 단일 출처 (D-178): 이름·문구·색 토큰·로고 SVG·첫 화면(스플래시) 마크업.
// three.js·React·DOM 없이 문자열만 만든다 — 세 곳이 같은 정의를 쓴다:
//  ① vite.config.ts 의 플러그인이 index.html 에 색 토큰(CSS 변수)·스플래시·메타 태그를 넣는다 (번들을 받기 전에 보인다)
//  ② scripts/brand-assets.mts 가 public/brand 의 로고 파일(SVG·PNG)과 favicon 을 만든다 (`npm run brand:assets`)
//  ③ 앱 코드가 이름·문구·색을 가져다 쓴다
// 로고의 글자(아뜰·ATEL)는 글꼴에 기대지 않도록 선으로 직접 그린 것이다 (기기마다 모양이 달라지지 않는다).

export const BRAND = {
  nameKo: '아뜰',
  nameEn: 'ATEL',
  /** 화면·메일에 쓰는 서비스 이름 */
  name: '아뜰',
  slogan: '모든 취향에는 공간이 있다.',
  sloganEn: 'Your Little Art World',
  description: '모든 취향에는 공간이 있다 — 나만의 3D 전시관을 만들고 캐릭터로 거니는 작은 예술 마을, 아뜰(ATEL)',
} as const;

/** 브랜드 색. CSS 에서는 `--atel-*` 변수로 쓴다 (index.html 에 이 값으로 들어간다) */
export const BRAND_COLORS = {
  primary: '#49335E',
  secondary: '#8370A7',
  lavender: '#BD97C3',
  peach: '#F7BCA7',
  background: '#F7F3ED',
  text: '#44334F',
  muted: '#857689',
} as const;

/** `:root { --atel-primary: …; }` */
export function brandTokensCss(): string {
  const vars = Object.entries(BRAND_COLORS)
    .map(([k, v]) => `--atel-${k}:${v};`)
    .join('');
  return `:root{${vars}}`;
}

export interface SymbolOptions {
  /** 그라데이션·클립 ID 앞에 붙이는 말 (한 문서에 심볼을 여러 번 넣을 때 겹치지 않게) */
  id?: string;
  /** 작은 크기용: 먼 언덕·작은 건물·액자 속 그림을 뺀다 (favicon) */
  simple?: boolean;
}

/** 심볼의 좌표계 */
export const SYMBOL_BOX = { width: 120, height: 136 } as const;

/**
 * 심볼의 안쪽 마크업 (viewBox 0 0 120 136): 아치형 전시관 입구, 그 안의 저녁 하늘·작은 전시관·액자·별.
 * 요소마다 class 를 붙여 따로 움직일 수 있다: atel-arch(입구) · atel-sky(하늘) · atel-glow(밝아지는 빛) ·
 * atel-inside(전시관) · atel-ground(앞마당) · atel-star(별).
 */
export function symbolMarkup({ id = 'atel', simple = false }: SymbolOptions = {}): string {
  const inner = 'M20,136V62a46,46 0 0 1 92,0V136Z';
  return [
    '<defs>',
    `<linearGradient id="${id}-arch" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#4B3561"/><stop offset="1" stop-color="#5F4679"/></linearGradient>`,
    `<linearGradient id="${id}-sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#6A62B4"/><stop offset=".42" stop-color="#9273B9"/><stop offset=".72" stop-color="#D29FBC"/><stop offset=".92" stop-color="#F7BCA7"/></linearGradient>`,
    `<radialGradient id="${id}-glow" cx=".5" cy=".82" r=".6"><stop offset="0" stop-color="#FFE3CF" stop-opacity=".95"/><stop offset="1" stop-color="#FFE3CF" stop-opacity="0"/></radialGradient>`,
    `<linearGradient id="${id}-ground" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#B59BC8"/><stop offset="1" stop-color="#8C7CBB"/></linearGradient>`,
    `<linearGradient id="${id}-art" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#A48CC4"/><stop offset="1" stop-color="#F3C2B4"/></linearGradient>`,
    // 왼쪽 아래는 눈 언덕 모양으로 잘라 낸다 (어떤 배경에서도 비친다)
    `<clipPath id="${id}-cut"><path d="M0,0H120V136H20V122Q10,126 0,132Z"/></clipPath>`,
    `<clipPath id="${id}-in"><path d="${inner}"/></clipPath>`,
    '</defs>',
    `<g clip-path="url(#${id}-cut)">`,
    `<path class="atel-arch" fill="url(#${id}-arch)" d="M4,136V60a56,56 0 0 1 112,0V133a3,3 0 0 1-3,3Z"/>`,
    `<g clip-path="url(#${id}-in)">`,
    `<rect class="atel-sky" x="20" y="14" width="92" height="122" fill="url(#${id}-sky)"/>`,
    `<rect class="atel-glow" x="20" y="14" width="92" height="122" fill="url(#${id}-glow)" opacity=".35"/>`,
    simple ? '' : '<path class="atel-hill" fill="#9C82BE" opacity=".75" d="M20,108Q34,97 48,104T74,101T112,108V136H20Z"/>',
    '<g class="atel-inside">',
    simple ? '' : '<path fill="#FBEFE7" d="M20,80L41,87.5V124H20Z"/><rect x="26" y="95" width="9" height="13" rx="1" fill="#A08ABF"/>',
    '<path fill="#FCEDE4" d="M68,73L112,55V124H68Z"/>',
    '<path fill="#F3DCD6" d="M68,73L112,55V60L68,78Z" opacity=".7"/>',
    `<rect x="76" y="84" width="27" height="26" rx="1.5" fill="url(#${id}-art)" stroke="#6C5490" stroke-width="2.4"/>`,
    simple ? '' : '<path fill="#6C5490" opacity=".8" d="M78.4,107.6L86,98l3.6,3.6L94.5,94l6.1,13.6Z"/>',
    '</g>',
    '<g class="atel-ground">',
    '<path fill="#FFFBF6" d="M20,122Q46,107 76,115Q96,120 112,127V136H20Z"/>',
    `<path fill="url(#${id}-ground)" d="M44,136Q62,119 90,122Q102,123.5 112,128V136Z"/>`,
    '</g>',
    '<path class="atel-star" fill="#FFF8F0" d="M84,26Q85.6,36.4 96,38Q85.6,39.6 84,50Q82.4,39.6 72,38Q82.4,36.4 84,26Z"/>',
    '</g>',
    '</g>',
  ].join('');
}

/** 한글 "아뜰" 글자 (viewBox 0 0 160 104, 선 굵기 6.5). 색은 currentColor */
export const WORDMARK_KO_BOX = { width: 160, height: 104 } as const;
export function wordmarkKoMarkup(): string {
  return [
    '<g fill="none" stroke="currentColor" stroke-width="6.5" stroke-linecap="round" stroke-linejoin="round">',
    // 아: ㅇ + ㅏ
    '<ellipse cx="25" cy="54" rx="18" ry="22"/>',
    '<path d="M62,8V98M62,52H75"/>',
    // 뜰: ㄸ + ㅡ + ㄹ
    '<path d="M114,10H94V32H114M144,10H124V32H144"/>',
    '<path d="M86,49H152"/>',
    '<path d="M94,64H144V78H94V94H144"/>',
    '</g>',
  ].join('');
}

/** 영문 "ATEL" 글자 (viewBox 0 0 132 20, 자간을 넓힌 가는 선). 색은 currentColor */
export const WORDMARK_EN_BOX = { width: 132, height: 20 } as const;
export function wordmarkEnMarkup(): string {
  return [
    '<g fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">',
    '<path d="M2,18L9,2L16,18M4.9,12H13.1"/>',
    '<path d="M42,2H56M49,2V18"/>',
    '<path d="M94,2H83V18H94M83,10H92"/>',
    '<path d="M120,2V18H130"/>',
    '</g>',
  ].join('');
}

const svg = (width: number, height: number, body: string, label: string): string =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" role="img" aria-label="${label}">${body}</svg>`;

/** 심볼만 */
export function symbolSvg(opts: SymbolOptions = {}): string {
  return svg(SYMBOL_BOX.width, SYMBOL_BOX.height, symbolMarkup(opts), `${BRAND.nameKo} ${BRAND.nameEn}`);
}

/**
 * 움직이는 심볼 (SVG 파일 하나로 쓰는 것 — 문서·메일 서명 등). 화면에서는 index.html 의 스플래시가 같은 class 를 CSS 로 움직인다.
 * 움직임을 줄이도록 설정한 기기에서는 멈춘다.
 */
export function animatedSymbolSvg(): string {
  const style = `<style>${symbolMotionCss('')}</style>`;
  return svg(SYMBOL_BOX.width, SYMBOL_BOX.height, style + symbolMarkup({ id: 'atel-a' }), `${BRAND.nameKo} ${BRAND.nameEn}`);
}

/** 가로형 로고: 심볼 + 아뜰 + ATEL. dark 는 어두운 배경용(글자가 밝다) */
export function horizontalLogoSvg(dark = false): string {
  const ink = dark ? BRAND_COLORS.background : BRAND_COLORS.primary;
  const body = [
    symbolMarkup({ id: dark ? 'atel-hd' : 'atel-h' }),
    `<g color="${ink}">`,
    `<g transform="translate(148 14) scale(.8)">${wordmarkKoMarkup()}</g>`,
    `<g transform="translate(153 110)">${wordmarkEnMarkup()}</g>`,
    '</g>',
  ].join('');
  return svg(292, 136, body, `${BRAND.nameKo} ${BRAND.nameEn}`);
}

/** 세로형 로고: 심볼 아래에 아뜰, 그 아래에 ATEL */
export function verticalLogoSvg(dark = false): string {
  const ink = dark ? BRAND_COLORS.background : BRAND_COLORS.primary;
  const body = [
    `<g transform="translate(30 0)">${symbolMarkup({ id: dark ? 'atel-vd' : 'atel-v' })}</g>`,
    `<g color="${ink}">`,
    `<g transform="translate(38 152) scale(.65)">${wordmarkKoMarkup()}</g>`,
    `<g transform="translate(24 236)">${wordmarkEnMarkup()}</g>`,
    '</g>',
  ].join('');
  return svg(180, 262, body, `${BRAND.nameKo} ${BRAND.nameEn}`);
}

/** favicon: 작은 크기에서도 읽히게 세부를 뺀 심볼 */
export function faviconSvg(): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-8 0 136 136">${symbolMarkup({ id: 'atel-f', simple: true })}</svg>`;
}

/** 앱 아이콘 (홈 화면): 아이보리 바탕 한가운데의 심볼. maskable 은 가장자리가 잘려도 되게 심볼을 더 작게 둔다 */
export function appIconSvg(size: number, maskable = false): string {
  const scale = (size * (maskable ? 0.5 : 0.62)) / SYMBOL_BOX.height;
  const x = (size - SYMBOL_BOX.width * scale) / 2;
  const y = (size - SYMBOL_BOX.height * scale) / 2;
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">`,
    `<defs><linearGradient id="atel-i-bg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#FBF8F3"/><stop offset="1" stop-color="#F1E8EE"/></linearGradient></defs>`,
    `<rect width="${size}" height="${size}" fill="url(#atel-i-bg)"/>`,
    `<g transform="translate(${x.toFixed(2)} ${y.toFixed(2)}) scale(${scale.toFixed(4)})">${symbolMarkup({ id: 'atel-i' })}</g>`,
    '</svg>',
  ].join('');
}

/** 공유 미리보기 그림 (1200×630): 가로형 로고와 문구. 글자는 이 그림을 만드는 컴퓨터의 글꼴로 그려진다 */
export function shareImageSvg(): string {
  return [
    '<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">',
    '<defs><linearGradient id="atel-o-bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#FBF8F3"/><stop offset="1" stop-color="#EFE3EC"/></linearGradient></defs>',
    '<rect width="1200" height="630" fill="url(#atel-o-bg)"/>',
    `<g transform="translate(308 130) scale(2)"><g>${symbolMarkup({ id: 'atel-o' })}</g>`,
    `<g color="${BRAND_COLORS.primary}"><g transform="translate(148 14) scale(.8)">${wordmarkKoMarkup()}</g><g transform="translate(153 110)">${wordmarkEnMarkup()}</g></g></g>`,
    `<text x="600" y="500" text-anchor="middle" font-family="'Apple SD Gothic Neo','Noto Sans KR',sans-serif" font-size="38" font-weight="600" fill="${BRAND_COLORS.text}">${BRAND.slogan}</text>`,
    `<text x="600" y="552" text-anchor="middle" font-family="'Helvetica Neue',Arial,sans-serif" font-size="22" letter-spacing="7" fill="${BRAND_COLORS.muted}">${BRAND.sloganEn.toUpperCase()}</text>`,
    '</svg>',
  ].join('');
}

/**
 * 심볼의 움직임 (CSS). 모두 transform·opacity 만 쓴다.
 * @param scope 앞에 붙일 선택자 (예: '.atel-splash '). 빈 문자열이면 SVG 파일 안에서 쓴다
 */
export function symbolMotionCss(scope: string): string {
  return [
    `${scope}.atel-star{transform-box:fill-box;transform-origin:center;animation:atel-twinkle 2.6s ease-in-out infinite}`,
    `${scope}.atel-glow{animation:atel-glow 4.2s ease-in-out infinite}`,
    '@keyframes atel-twinkle{0%,100%{opacity:.55;transform:scale(.82)}50%{opacity:1;transform:scale(1.08)}}',
    '@keyframes atel-glow{0%,100%{opacity:.15}50%{opacity:.85}}',
    `@media (prefers-reduced-motion:reduce){${scope}.atel-star,${scope}.atel-glow{animation:none}}`,
  ].join('');
}

/** 최초 접속 화면의 안내 문구 (실제 준비 단계에 맞춰 바뀐다 — game/loading.ts) */
export const BOOT_MESSAGES = {
  opening: '아뜰의 문을 열고 있어요.',
  town: '작은 마을을 준비하고 있어요.',
  lights: '전시관에 조명을 밝히고 있어요.',
  welcome: '당신의 작은 세계에 오신 것을 환영합니다.',
} as const;

/**
 * 번들을 받기 전부터 보이는 첫 화면 (index.html 에 그대로 들어간다). 앱이 뜨면 같은 요소를 이어받아
 * 문구와 진행 막대만 바꾸고(ui/loading/splash.ts), 준비가 끝나면 걷는다 — 요소를 새로 만들지 않으므로 깜빡이지 않는다.
 * 진행 막대는 앱이 값을 주기 전까지 "얼마나 남았는지 모름" 모양으로 흐른다.
 */
export function splashHtml(): string {
  return [
    '<div id="atel-splash" class="atel-splash" role="status" aria-live="polite" aria-busy="true">',
    '<div class="atel-splash__center">',
    `<div class="atel-splash__symbol"><svg viewBox="0 0 ${SYMBOL_BOX.width} ${SYMBOL_BOX.height}" aria-hidden="true">${symbolMarkup({ id: 'atel-s' })}</svg></div>`,
    `<svg class="atel-splash__ko" viewBox="0 0 ${WORDMARK_KO_BOX.width} ${WORDMARK_KO_BOX.height}" role="img" aria-label="${BRAND.nameKo}">${wordmarkKoMarkup()}</svg>`,
    `<svg class="atel-splash__en" viewBox="0 0 ${WORDMARK_EN_BOX.width} ${WORDMARK_EN_BOX.height}" role="img" aria-label="${BRAND.nameEn}">${wordmarkEnMarkup()}</svg>`,
    '<div class="atel-bar" id="atel-splash-bar"><i></i></div>',
    `<p class="atel-splash__msg" id="atel-splash-msg">${BOOT_MESSAGES.opening}</p>`,
    // 스크립트를 받지 못해 화면이 넘어가지 않을 때: 시간이 지나면 CSS 만으로 나타난다
    '<p class="atel-splash__slow">평소보다 오래 걸리고 있어요. <a href="">새로 고침</a></p>',
    '</div>',
    `<p class="atel-splash__slogan">${BRAND.slogan}<span>${BRAND.sloganEn}</span></p>`,
    '</div>',
    `<noscript><div class="atel-noscript">${BRAND.nameKo}(${BRAND.nameEn})은 자바스크립트가 켜져 있어야 볼 수 있습니다.</div></noscript>`,
  ].join('');
}

/** 첫 화면의 CSS (index.html 의 <style> 로 들어간다). 진행 막대(.atel-bar)는 앱의 다른 로딩 화면도 함께 쓴다 */
export function splashCss(): string {
  return [
    'html,body{margin:0;background:#F7F3ED}',
    '.atel-splash{position:fixed;inset:0;z-index:100;display:flex;flex-direction:column;align-items:center;justify-content:center;',
    'padding:max(24px,env(safe-area-inset-top)) max(24px,env(safe-area-inset-right)) max(24px,env(safe-area-inset-bottom)) max(24px,env(safe-area-inset-left));',
    'background:radial-gradient(120% 90% at 50% 8%,#FDFBF8 0%,#F7F3ED 46%,#EFE4EE 100%);color:var(--atel-text);',
    "font-family:'Pretendard','Apple SD Gothic Neo','Malgun Gothic','Noto Sans KR',system-ui,sans-serif;",
    'animation:atel-in .5s ease both;transition:opacity .55s ease .12s}',
    '.atel-splash__center{display:flex;flex-direction:column;align-items:center;animation:atel-rise .7s cubic-bezier(.2,.7,.2,1) both}',
    // 떠 있는 움직임은 바깥 상자가, 마지막에 문 안으로 들어가는 확대는 안쪽 svg 가 맡는다 (서로의 transform 을 덮지 않게)
    '.atel-splash__symbol{width:clamp(92px,22vmin,132px);animation:atel-float 5s ease-in-out infinite}',
    '.atel-splash__symbol svg{display:block;width:100%;height:auto;overflow:visible;transform-origin:55% 62%;transition:transform .8s cubic-bezier(.6,0,.85,.3)}',
    '.atel-splash__ko{width:clamp(70px,17vmin,98px);margin-top:clamp(14px,3.4vmin,22px);color:var(--atel-primary)}',
    '.atel-splash__en{width:clamp(74px,18vmin,104px);margin-top:10px;color:var(--atel-secondary)}',
    '.atel-bar{position:relative;width:min(220px,56vw);height:3px;margin-top:clamp(22px,5vmin,34px);border-radius:3px;background:rgba(73,51,94,.12);overflow:hidden}',
    '.atel-bar i{position:absolute;inset:0;border-radius:3px;background:linear-gradient(90deg,var(--atel-secondary),var(--atel-lavender) 55%,var(--atel-peach));',
    'transform-origin:0 50%;transform:translateX(-100%) scaleX(.4);animation:atel-flow 1.5s ease-in-out infinite}',
    // 앱이 실제 진행률을 주면: 흐르던 것을 멈추고 그 값만큼 채운다
    '.atel-bar.is-determinate i{animation:none;transform:scaleX(var(--atel-p,0));transition:transform .45s ease}',
    '.atel-splash__msg{margin:14px 0 0;min-height:1.5em;font-size:14px;letter-spacing:-.01em;color:var(--atel-muted);text-align:center}',
    '.atel-splash__slow{margin:10px 0 0;font-size:13px;color:var(--atel-muted);opacity:0;visibility:hidden;animation:atel-late 0s linear 20s forwards}',
    '.atel-splash__slow a{color:var(--atel-primary);font-weight:700}',
    // 앱이 이어받은 뒤에는 앱이 정한다 (실제로 오래 걸릴 때만 is-slow)
    '.atel-splash.is-app .atel-splash__slow{animation:none}',
    '.atel-splash.is-slow .atel-splash__slow{opacity:1;visibility:visible}',
    '.atel-splash__slogan{position:absolute;left:0;right:0;bottom:max(26px,calc(env(safe-area-inset-bottom) + 18px));margin:0;text-align:center;font-size:13px;color:var(--atel-text);opacity:.82}',
    '.atel-splash__slogan span{display:block;margin-top:5px;font-size:10px;letter-spacing:.3em;text-transform:uppercase;color:var(--atel-muted)}',
    // 준비가 끝났다: 문 안으로 들어가듯 심볼이 커지며 화면이 걷힌다
    '.atel-splash.is-done{opacity:0;pointer-events:none}',
    '.atel-splash.is-done .atel-splash__symbol svg{transform:scale(7)}',
    '.atel-splash.is-gone{display:none}',
    '.atel-noscript{position:fixed;inset:auto 0 90px;z-index:101;text-align:center;font-size:14px;color:#49335E}',
    symbolMotionCss('.atel-splash '),
    '@keyframes atel-in{from{opacity:0}}',
    '@keyframes atel-rise{from{opacity:0;transform:translateY(10px)}}',
    '@keyframes atel-float{0%,100%{transform:translateY(-3px)}50%{transform:translateY(3px)}}',
    '@keyframes atel-flow{0%{transform:translateX(-100%) scaleX(.4)}50%{transform:translateX(60%) scaleX(.55)}100%{transform:translateX(250%) scaleX(.4)}}',
    '@keyframes atel-late{to{opacity:1;visibility:visible}}',
    '@media (max-height:420px){.atel-splash__slogan{display:none}.atel-splash__symbol{width:72px}}',
    '@media (prefers-reduced-motion:reduce){.atel-splash,.atel-splash__center,.atel-splash__symbol{animation:none}',
    '.atel-bar i{animation-duration:3s}.atel-splash{transition:opacity .2s linear}.atel-splash.is-done .atel-splash__symbol svg{transform:none}}',
  ].join('');
}

/**
 * index.html 의 <head> 에 넣는 태그: 제목·설명·공유 미리보기·아이콘.
 * @param origin 사이트 주소(예: https://example.com). 도메인이 정해지지 않았으면 비워 둔다 — 그러면 주소가 필요한 태그(og:url)는 빼고
 *   그림은 상대 경로로 둔다 (빌드할 때 환경 변수 PUBLIC_ORIGIN 으로 준다)
 */
export function headTags(origin = ''): string {
  const base = origin.replace(/\/+$/, '');
  const title = `${BRAND.nameKo} ${BRAND.nameEn} — ${BRAND.slogan}`;
  return [
    `<meta name="description" content="${BRAND.description}" />`,
    `<meta name="application-name" content="${BRAND.nameKo}" />`,
    `<meta name="apple-mobile-web-app-title" content="${BRAND.nameKo}" />`,
    `<meta name="theme-color" content="${BRAND_COLORS.background}" />`,
    '<meta property="og:type" content="website" />',
    `<meta property="og:site_name" content="${BRAND.nameKo} ${BRAND.nameEn}" />`,
    `<meta property="og:title" content="${title}" />`,
    `<meta property="og:description" content="${BRAND.description}" />`,
    '<meta property="og:locale" content="ko_KR" />',
    base ? `<meta property="og:url" content="${base}/" />` : '',
    `<meta property="og:image" content="${base}/brand/atel-share.png" />`,
    '<meta property="og:image:width" content="1200" />',
    '<meta property="og:image:height" content="630" />',
    '<meta name="twitter:card" content="summary_large_image" />',
    '<link rel="icon" href="/favicon.svg" type="image/svg+xml" />',
    '<link rel="apple-touch-icon" href="/brand/atel-icon-180.png" />',
    '<link rel="manifest" href="/manifest.webmanifest" />',
  ]
    .filter(Boolean)
    .join('\n    ');
}

/** 홈 화면에 추가할 때 쓰는 이름·아이콘 (manifest.webmanifest) */
export function webManifest(): string {
  return JSON.stringify(
    {
      name: `${BRAND.nameKo} ${BRAND.nameEn}`,
      short_name: BRAND.nameKo,
      description: BRAND.description,
      lang: 'ko',
      start_url: '/',
      display: 'browser',
      background_color: BRAND_COLORS.background,
      theme_color: BRAND_COLORS.background,
      icons: [
        { src: '/brand/atel-icon-192.png', sizes: '192x192', type: 'image/png' },
        { src: '/brand/atel-icon-512.png', sizes: '512x512', type: 'image/png' },
        { src: '/brand/atel-icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
      ],
    },
    null,
    2,
  );
}
