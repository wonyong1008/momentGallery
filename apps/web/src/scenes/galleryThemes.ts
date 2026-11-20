// 전시관 내부 템플릿 7종. 방의 구조(크기·액자 슬롯)는 같고 재질·조명·장식만 다르다.
// 분위기 참고: docs/design-references/gallery-town-environment-reference.png (기본형·모던·클래식 전시관),
//              docs/design-references/gallery-interior.jpeg (어두운 회벽, 목재 천장보, 빛나는 목재 패널, 윤기 있는 나무 바닥)
import type { FloorStyle, FrameStyle, GalleryDecor, InteriorTheme } from '@gallery-town/shared';
import type { Surface } from '../three/useSurface';

export interface GalleryTheme {
  name: string;
  summary: string;
  background: string;
  /** color 는 코드로 그린 무늬에 입히는 색, photoColor 는 사진 재질에 곱하는 색조(사진 자체에 색이 있으므로 흰색에 가깝게) */
  wall: { color: string; photoColor?: string; surface: Surface };
  floor: { color: string; photoColor?: string; surface: Surface; roughness: number; /** 바닥 반사 세기 (품질 '높음'에서만) */ mirror: number; /** 사진 재질을 밝게 띄우는 정도 (0~1) */ glow?: number };
  ceiling: string;
  /** 천장을 나무 널로 마감 */
  ceilingPlanks?: boolean;
  /** 천장 보. metal 이면 철골 */
  beams: { color: string; metal?: boolean } | null;
  /** 벽 기둥 색 */
  columns: string | null;
  /** 세로 목재 패널 색 (기둥 사이에 선다) */
  slats: string | null;
  /** 허리 높이 벽 패널 색 */
  wainscot: string | null;
  trim: string;
  /** border 는 액자 테두리의 폭(m). 생략하면 0.21 */
  frame: { color: string; metal?: boolean; mat: string; border?: number };
  plaque: { bg: string; text: string };
  bench: string;
  /** 천장 조명 종류. none 이면 레일 조명만 */
  pendant: 'sphere' | 'globe' | 'cylinder' | 'panel' | 'chandelier' | 'none';
  /** 레일 조명(레일과 스포트라이트 몸체)의 색 */
  track: string;
  /** 안쪽 벽 가운데의 아치 창 */
  window?: boolean;
  /** 액자 사이 벽에 다는 벽등 */
  sconces?: boolean;
  lightColor: string;
  /** 전체 밝기, 그림자를 만드는 주광, 작품 벽 조명, 바닥 빛 웅덩이의 세기 */
  ambient: number;
  sun: number;
  wash: number;
  pool: number;
}

const wood = (photo: 'wood_floor' | 'laminate_floor_02'): Surface => ({ photo, photoTile: 3.2, pattern: 'planks', patternTile: 1.8 });
const plaster: Surface = { photo: 'grey_plaster', photoTile: 3.6, pattern: 'plaster', patternTile: 4 };
const smooth: Surface = { pattern: 'speckle', patternTile: 3 };

export const GALLERY_THEMES: Record<InteriorTheme, GalleryTheme> = {
  white: {
    name: '화이트 갤러리',
    summary: '흰 벽과 밝은 오크 바닥의 깔끔한 미술관',
    background: '#d9d5cc',
    wall: { color: '#faf8f3', surface: smooth },
    floor: { color: '#e9d9bd', photoColor: '#ffffff', surface: wood('laminate_floor_02'), roughness: 0.5, mirror: 0.45, glow: 0.5 },
    ceiling: '#f6f4ee',
    beams: null,
    columns: null,
    slats: null,
    wainscot: null,
    trim: '#fbfaf6',
    frame: { color: '#1f1c1a', mat: '#fbfaf6' },
    plaque: { bg: '#fbfaf6', text: '#33302c' },
    bench: '#d9c7ab',
    pendant: 'panel',
    track: '#f2f0ea',
    lightColor: '#fff8ea',
    ambient: 1.6,
    sun: 1.3,
    wash: 0.4,
    pool: 0.16,
  },
  wood: {
    name: '우드 갤러리',
    summary: '아이보리 벽과 밝은 원목 바닥, 레일 조명의 따뜻한 기본 전시관',
    background: '#e9dcc8',
    wall: { color: '#f8eedd', surface: smooth },
    floor: { color: '#e8c594', photoColor: '#fff4e2', surface: wood('laminate_floor_02'), roughness: 0.42, mirror: 0.5, glow: 0.8 },
    ceiling: '#efc590',
    ceilingPlanks: true,
    beams: { color: '#b9803f' },
    columns: null,
    slats: null,
    wainscot: null,
    trim: '#c9965c',
    frame: { color: '#b57d48', mat: '#fffaf0', border: 0.24 },
    plaque: { bg: '#fffaf0', text: '#4a3423' },
    bench: '#e2b47c',
    pendant: 'none',
    track: '#1f1d1c',
    window: true,
    lightColor: '#fff0d4',
    ambient: 1.5,
    sun: 1.2,
    wash: 0.55,
    pool: 0.26,
  },
  classic: {
    name: '클래식 갤러리',
    summary: '짙은 붉은 벽과 금빛 액자의 전통 미술관',
    background: '#2a1512',
    wall: { color: '#a5403c', surface: smooth },
    floor: { color: '#a8703f', photoColor: '#ffe6cc', surface: wood('wood_floor'), roughness: 0.4, mirror: 0.6, glow: 0.22 },
    ceiling: '#e6d7bd',
    beams: { color: '#5a3524' },
    columns: null,
    slats: null,
    wainscot: '#5e3826',
    trim: '#4d2d1f',
    frame: { color: '#d8ad52', metal: true, mat: '#f8efdc', border: 0.32 },
    plaque: { bg: '#3a2218', text: '#f1dfb8' },
    bench: '#6b3f2a',
    pendant: 'chandelier',
    track: '#2a1c16',
    sconces: true,
    lightColor: '#ffd9a0',
    ambient: 0.95,
    sun: 0.95,
    wash: 0.85,
    pool: 0.42,
  },
  dark: {
    name: '다크 로프트',
    summary: '어두운 회벽에 작품만 빛나는 로프트',
    background: '#0c0c0f',
    wall: { color: '#55545c', photoColor: '#8f8d99', surface: plaster },
    floor: { color: '#d39a62', photoColor: '#ffffff', surface: wood('wood_floor'), roughness: 0.35, mirror: 0.8 },
    ceiling: '#1d1d21',
    beams: { color: '#b98248' },
    columns: '#141416',
    slats: '#e09a4c',
    wainscot: null,
    trim: '#141416',
    frame: { color: '#101012', mat: '#f6f3ec' },
    plaque: { bg: '#18181b', text: '#f1e7cf' },
    bench: '#2a2a2e',
    pendant: 'sphere',
    track: '#101012',
    lightColor: '#ffd79a',
    ambient: 0.5,
    sun: 0.75,
    wash: 0.95,
    pool: 0.5,
  },
  concrete: {
    name: '콘크리트 모던',
    summary: '노출 콘크리트와 철골의 차분한 공간',
    background: '#8f9294',
    wall: { color: '#cfd1d2', surface: { pattern: 'concrete', patternTile: 3 } },
    floor: { color: '#b9bbbd', surface: { pattern: 'speckle', patternTile: 5 }, roughness: 0.3, mirror: 0.7 },
    ceiling: '#dcdddd',
    beams: { color: '#2e3136', metal: true },
    columns: '#2e3136',
    slats: null,
    wainscot: null,
    trim: '#2e3136',
    frame: { color: '#17181a', mat: '#ffffff' },
    plaque: { bg: '#f4f4f4', text: '#2a2c2e' },
    bench: '#2e3136',
    pendant: 'cylinder',
    track: '#2e3136',
    lightColor: '#f6f8ff',
    ambient: 0.95,
    sun: 1.2,
    wash: 0.45,
    pool: 0.22,
  },
  sage: {
    name: '세이지 살롱',
    summary: '세이지 그린 벽과 흰 패널의 고전적인 방',
    background: '#77836c',
    wall: { color: '#a9b99c', surface: smooth },
    floor: { color: '#d8ab78', photoColor: '#ffffff', surface: wood('laminate_floor_02'), roughness: 0.45, mirror: 0.55, glow: 0.3 },
    ceiling: '#f4f2e9',
    beams: null,
    columns: null,
    slats: null,
    wainscot: '#f4f1e8',
    trim: '#f4f1e8',
    frame: { color: '#c9a45c', metal: true, mat: '#fbf8ef' },
    plaque: { bg: '#fbf8ef', text: '#3d4636' },
    bench: '#7a5a3c',
    pendant: 'globe',
    track: '#f4f1e8',
    window: true,
    lightColor: '#fff0cf',
    ambient: 0.95,
    sun: 1.15,
    wash: 0.5,
    pool: 0.2,
  },
  brick: {
    name: '브릭 스튜디오',
    summary: '붉은 벽돌과 검은 철골의 작업실',
    background: '#1a1512',
    wall: { color: '#b0705a', photoColor: '#ffffff', surface: { photo: 'red_brick_03', photoTile: 2.6, pattern: 'brick', patternTile: 1.6 } },
    floor: { color: '#8f6a4e', photoColor: '#e8d6c6', surface: wood('wood_floor'), roughness: 0.5, mirror: 0.45 },
    ceiling: '#2a2623',
    beams: { color: '#1c1b1b', metal: true },
    columns: '#1c1b1b',
    slats: null,
    wainscot: null,
    trim: '#1c1b1b',
    frame: { color: '#151414', mat: '#f6f1e6' },
    plaque: { bg: '#1c1b1b', text: '#f3e6d2' },
    bench: '#3a2a20',
    pendant: 'cylinder',
    track: '#1c1b1b',
    lightColor: '#ffcf8a',
    ambient: 0.6,
    sun: 0.85,
    wash: 0.8,
    pool: 0.42,
  },
};

// ── 꾸미기 ───────────────────────────────────────────
// 전시관 주인이 테마 위에 덧입히는 항목. 값의 목록은 packages/shared 에 있고(서버가 같은 목록으로 검증), 모습은 여기서 정한다.

/** 액자 스타일. 고르지 않으면 테마의 액자를 쓴다 */
export const FRAME_STYLE_SETTINGS: Record<FrameStyle, { name: string; frame: GalleryTheme['frame'] }> = {
  black: { name: '블랙', frame: { color: '#1f1c1a', mat: '#fbfaf6' } },
  wood: { name: '원목', frame: { color: '#b57d48', mat: '#fffaf0', border: 0.24 } },
  gold: { name: '골드', frame: { color: '#d8ad52', metal: true, mat: '#f8efdc', border: 0.32 } },
  white: { name: '화이트', frame: { color: '#f1ede4', mat: '#ffffff', border: 0.24 } },
};

/** 바닥 스타일. swatch 는 고르는 화면에 보여 주는 색 */
export const FLOOR_STYLE_SETTINGS: Record<FloorStyle, { name: string; swatch: string; floor: GalleryTheme['floor'] }> = {
  oak: { name: '밝은 원목', swatch: '#e8c594', floor: { color: '#e8c594', photoColor: '#fff4e2', surface: wood('laminate_floor_02'), roughness: 0.42, mirror: 0.5, glow: 0.8 } },
  walnut: { name: '짙은 원목', swatch: '#8a5a3a', floor: { color: '#8a5a3a', photoColor: '#d2a680', surface: wood('wood_floor'), roughness: 0.4, mirror: 0.6, glow: 0.12 } },
  tile: { name: '타일', swatch: '#e3ddd0', floor: { color: '#e3ddd0', surface: { pattern: 'tiles', patternTile: 2.4 }, roughness: 0.35, mirror: 0.6 } },
  concrete: { name: '콘크리트', swatch: '#b9bbbd', floor: { color: '#b9bbbd', surface: { pattern: 'speckle', patternTile: 5 }, roughness: 0.3, mirror: 0.7 } },
  carpet: { name: '카펫', swatch: '#7f8fa6', floor: { color: '#7f8fa6', surface: { pattern: 'carpet', patternTile: 1.6 }, roughness: 1, mirror: 0 } },
};

/**
 * 테마에 꾸미기 항목을 입힌 설정을 돌려준다. 고르지 않은 항목은 테마 그대로다.
 * 벽 색을 고르면 벽돌·회벽 같은 테마의 벽 재질 대신 그 색으로 칠한 매끈한 벽이 된다.
 */
export function applyDecor(theme: GalleryTheme, decor: GalleryDecor): GalleryTheme {
  if (!decor.frameStyle && !decor.wallColor && !decor.floorStyle) return theme;
  const out = { ...theme };
  if (decor.frameStyle) out.frame = FRAME_STYLE_SETTINGS[decor.frameStyle].frame;
  if (decor.wallColor) out.wall = { color: decor.wallColor, surface: smooth };
  if (decor.floorStyle) {
    const floor = FLOOR_STYLE_SETTINGS[decor.floorStyle].floor;
    // 바닥을 밝게 띄우는 정도는 방의 밝기를 따른다 (어두운 테마에서 바닥만 빛나지 않게).
    out.floor = { ...floor, glow: (floor.glow ?? 0) * Math.min(1, theme.ambient / 1.5) };
  }
  return out;
}
