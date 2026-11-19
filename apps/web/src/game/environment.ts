// 야외 장면의 시간대·계절 설정. 장면 코드에 색과 밝기를 흩어 적지 않고 여기에서만 정한다.
// 지금 실제로 쓰는 것은 '낮' + '봄'이고, 나머지는 같은 구조로 미리 적어 둔 값이다
// (화면에서 고르는 기능은 아직 없다. 개발 중에는 주소에 ?time=sunset&season=autumn 을 붙여 볼 수 있다).
// 디자인 기준: docs/design-references/gallery-town-environment-reference.png

export const TIMES_OF_DAY = ['morning', 'day', 'sunset', 'night'] as const;
export type TimeOfDay = (typeof TIMES_OF_DAY)[number];
export const SEASONS = ['spring', 'summer', 'autumn', 'winter'] as const;
export type Season = (typeof SEASONS)[number];

export interface TimeSettings {
  label: string;
  sky: { top: string; mid: string; horizon: string };
  fog: { color: string; near: number; far: number };
  /** 햇빛(밤에는 달빛). offset 은 플레이어 기준 광원의 위치 */
  sun: { color: string; intensity: number; offset: [number, number, number] };
  /** 하늘과 땅에서 오는 간접광 */
  ambient: { sky: string; ground: string; intensity: number };
  cloud: { color: string; glow: string; glowIntensity: number };
  /** 가로등·창문 불빛이 번지는 세기 (0~1) */
  lampGlow: number;
}

export interface SeasonSettings {
  label: string;
  grass: string;
  /** 활엽수·침엽수 잎 색 */
  foliage: string[];
  pine: string[];
  /** 꽃나무(봄: 벚꽃) 색과, 나무 중 꽃나무가 섞이는 정도에 곱하는 값 */
  blossom: string[];
  blossomScale: number;
  /** 화단 꽃 색. 비어 있으면 꽃 없이 잎만 */
  flowers: string[];
  /** 흩날리는 것: 꽃잎, 낙엽, 눈. null 이면 없음 */
  drift: { color: string[]; count: number; fall: number } | null;
  /** 설산의 눈 색과 먼 산 바위 색 */
  mountain: { snow: string[]; rock: string[]; hill: string[] };
}

export const TIME_SETTINGS: Record<TimeOfDay, TimeSettings> = {
  morning: {
    label: '아침',
    sky: { top: '#6fa8e6', mid: '#b7d6f2', horizon: '#ffe9d2' },
    fog: { color: '#f3e3d6', near: 60, far: 640 },
    sun: { color: '#ffe2bd', intensity: 2.1, offset: [44, 22, 26] },
    ambient: { sky: '#dfe9ff', ground: '#c9ab8c', intensity: 1.15 },
    cloud: { color: '#fff4ea', glow: '#e7b99a', glowIntensity: 0.5 },
    lampGlow: 0.35,
  },
  day: {
    label: '낮',
    sky: { top: '#3d8ee2', mid: '#86c2f5', horizon: '#e6f3ff' },
    fog: { color: '#dcecfb', near: 80, far: 760 },
    sun: { color: '#fff1d8', intensity: 2.6, offset: [-34, 40, 30] },
    ambient: { sky: '#d6e8ff', ground: '#c7ab8b', intensity: 1.45 },
    cloud: { color: '#ffffff', glow: '#a9bcd2', glowIntensity: 0.55 },
    lampGlow: 0.45,
  },
  sunset: {
    label: '노을',
    sky: { top: '#5a5fa8', mid: '#f29a7a', horizon: '#ffd9a0' },
    fog: { color: '#f2b79a', near: 50, far: 560 },
    sun: { color: '#ffb074', intensity: 2.0, offset: [-48, 14, 20] },
    ambient: { sky: '#c9b6e6', ground: '#b98a6e', intensity: 1.0 },
    cloud: { color: '#ffd9c2', glow: '#e88f7a', glowIntensity: 0.7 },
    lampGlow: 0.8,
  },
  night: {
    label: '밤',
    sky: { top: '#0d1433', mid: '#1f2a5c', horizon: '#3d4a86' },
    fog: { color: '#1c2550', near: 40, far: 420 },
    sun: { color: '#9fb4ff', intensity: 0.7, offset: [30, 42, -24] },
    ambient: { sky: '#5a6bb8', ground: '#3a3350', intensity: 0.75 },
    cloud: { color: '#4b5890', glow: '#2a3466', glowIntensity: 0.4 },
    lampGlow: 1,
  },
};

const ROCK = ['#9a94b3', '#8a84a3', '#aaa4c0', '#7c7797'];
const SNOW = ['#f6f8fc', '#e9eef6', '#ffffff'];
const FLOWERS = ['#ff8fb1', '#ffc94d', '#fff6e8', '#c58bff', '#ff9f6b', '#7fb6ff', '#ff6f91'];

export const SEASON_SETTINGS: Record<Season, SeasonSettings> = {
  spring: {
    label: '봄 (벚꽃)',
    grass: '#8fcf72',
    foliage: ['#6fb35f', '#82c069', '#5ea35a', '#95cc74'],
    pine: ['#4f9463', '#5ea06b'],
    blossom: ['#f9aecd', '#f797c0', '#fcc3dc', '#f3b7ea'],
    blossomScale: 1,
    flowers: FLOWERS,
    drift: { color: ['#ffc4dc', '#ffd9e8', '#ffffff'], count: 70, fall: 0.55 },
    mountain: { snow: SNOW, rock: ROCK, hill: ['#84bb6c', '#74b062', '#93c675'] },
  },
  summer: {
    label: '여름 (푸른 나무)',
    grass: '#74c25a',
    foliage: ['#4f9d4c', '#5fae54', '#418f4a', '#72b85c'],
    pine: ['#3f8556', '#4c9160'],
    blossom: ['#5fae54', '#72b85c'],
    blossomScale: 0,
    flowers: ['#ffd24d', '#ffffff', '#ff8a5c', '#7fb6ff', '#ff6f91'],
    drift: null,
    mountain: { snow: ['#b9b4cc', '#a8a2c0', '#c9c4d8'], rock: ROCK, hill: ['#6fb35f', '#62a856', '#80bf68'] },
  },
  autumn: {
    label: '가을 (단풍)',
    grass: '#b8b46a',
    foliage: ['#e39a3c', '#d9703a', '#c9502f', '#e8b84a'],
    pine: ['#4f8556', '#5a8f5c'],
    blossom: ['#d9482f', '#e8663a', '#c93a2c'],
    blossomScale: 1,
    flowers: ['#e8b84a', '#d9703a', '#fff0d0', '#a65a3a'],
    drift: { color: ['#e39a3c', '#d9703a', '#c9502f'], count: 60, fall: 0.8 },
    mountain: { snow: SNOW, rock: ROCK, hill: ['#c9a85a', '#d98f4a', '#b8b46a'] },
  },
  winter: {
    label: '겨울 (눈)',
    grass: '#eef3f8',
    foliage: ['#f4f7fb', '#e6edf5', '#dfe8f2', '#ffffff'],
    pine: ['#5a8a72', '#6b9a82'],
    blossom: ['#f4f7fb', '#ffffff'],
    blossomScale: 0,
    flowers: [],
    drift: { color: ['#ffffff'], count: 140, fall: 1.1 },
    mountain: { snow: SNOW, rock: ['#d9dfea', '#c9d1df', '#e6ebf3', '#bcc6d6'], hill: ['#eef3f8', '#e2e9f2', '#f6f9fc'] },
  },
};

export const DEFAULT_TIME: TimeOfDay = 'day';
export const DEFAULT_SEASON: Season = 'spring';

export function isTimeOfDay(v: unknown): v is TimeOfDay {
  return typeof v === 'string' && (TIMES_OF_DAY as readonly string[]).includes(v);
}
export function isSeason(v: unknown): v is Season {
  return typeof v === 'string' && (SEASONS as readonly string[]).includes(v);
}
