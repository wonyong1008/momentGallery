// 그래픽 품질 단계. 렌더링은 전부 사용자의 브라우저에서 하므로 기기에 맞게 낮출 수 있어야 한다.
export type QualityLevel = 'low' | 'medium' | 'high';

export interface QualitySettings {
  label: string;
  hint: string;
  /** 렌더링 해상도 배율 상한 (devicePixelRatio) */
  maxDpr: number;
  antialias: boolean;
  /** 그림자 맵 크기. 0 이면 그림자 맵을 끄고 캐릭터 발밑에 둥근 그림자만 그린다 */
  shadowMapSize: 0 | 1024 | 2048;
  /** 전시관 바닥 반사 */
  reflections: boolean;
  /** 사진 기반 재질 텍스처(CC0) 사용. 끄면 코드로 그린 가벼운 무늬를 쓴다 */
  photoTextures: boolean;
  /** 이 거리(m) 안의 건물만 문·창·간판을 그린다 */
  buildingDetailDistance: number;
  /** 이 거리(m) 안의 캐릭터만 팔다리 애니메이션과 이름표를 그린다 */
  characterDetailDistance: number;
  /** 배경 나무·꽃의 양 (0~1) */
  decorDensity: number;
  /** NPC 수에 곱하는 값 (0~1) */
  npcScale: number;
  /** NPC 도 그림자 맵에 그린다. 끄면 NPC 는 발밑의 둥근 그림자만 (내 캐릭터는 그림자 맵을 쓴다) */
  npcShadows: boolean;
  /**
   * 한 화면에 그리는 다른 실제 사용자의 수와 거리(m) (D-142). 넘는 사람은 가까운 순서대로만 그린다 —
   * 접속자 수 표시와 서버의 Room 에는 그대로 있고 이 기기의 화면에서만 빠진다.
   */
  remoteMax: number;
  remoteDistance: number;
}

export const QUALITY_LEVELS: Record<QualityLevel, QualitySettings> = {
  low: {
    label: '낮음',
    hint: '그림자·반사 끔, 해상도 낮춤. 휴대폰과 오래된 PC 용',
    maxDpr: 1.25,
    antialias: false,
    shadowMapSize: 0,
    reflections: false,
    photoTextures: false,
    buildingDetailDistance: 30,
    characterDetailDistance: 18,
    decorDensity: 0.55,
    npcScale: 0.6,
    npcShadows: false,
    remoteMax: 8,
    remoteDistance: 28,
  },
  medium: {
    label: '보통',
    hint: '그림자 켬(관람객은 간단한 그림자), 반사 끔',
    maxDpr: 1.5,
    antialias: true,
    shadowMapSize: 1024,
    reflections: false,
    photoTextures: true,
    buildingDetailDistance: 40,
    characterDetailDistance: 26,
    decorDensity: 0.8,
    npcScale: 0.85,
    npcShadows: false,
    remoteMax: 16,
    remoteDistance: 45,
  },
  high: {
    label: '높음',
    hint: '고해상도 그림자와 바닥 반사',
    maxDpr: 2,
    antialias: true,
    shadowMapSize: 2048,
    reflections: true,
    photoTextures: true,
    buildingDetailDistance: 48,
    characterDetailDistance: 30,
    decorDensity: 1,
    npcScale: 1,
    npcShadows: true,
    remoteMax: 30,
    remoteDistance: 70,
  },
};

export const isTouch = typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches;

/**
 * 처음 접속했을 때의 기본 품질. 터치 기기는 낮음, 코어·메모리가 적은 PC 는 보통, 그 외는 높음.
 * 실제 성능을 재는 것이 아니라 어림값이므로 사용자가 설정에서 바꿀 수 있다.
 */
export function detectDefaultQuality(): QualityLevel {
  if (typeof navigator === 'undefined') return 'medium';
  if (isTouch) return 'low';
  const cores = navigator.hardwareConcurrency ?? 4;
  const memory = (navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? 8;
  return cores <= 4 || memory <= 4 ? 'medium' : 'high';
}
