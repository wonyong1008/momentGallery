import { create } from 'zustand';
import { AVATAR_PALETTE, DEFAULT_AVATAR, normalizeAvatar, type AvatarCustomization } from '@gallery-town/shared';
import type { Artwork, Gallery } from './data/types';
import { artworkAt, draftOf, moveToSlot, type DecorDraft, type DecorView } from './game/decorate';
import { DEFAULT_SEASON, DEFAULT_TIME, isSeason, isTimeOfDay, SEASON_SETTINGS, TIME_SETTINGS, type Season, type SeasonSettings, type TimeOfDay, type TimeSettings } from './game/environment';
import { detectDefaultQuality, QUALITY_LEVELS, type QualityLevel, type QualitySettings } from './game/quality';

export interface Prompt {
  id: string;
  label: string;
  action: () => void;
}

export type PanelId = 'my' | 'explore' | 'topics' | 'character' | 'settings';

const AVATAR_KEY = 'gallery-town:avatar';
const LEGACY_KEY = 'gallery-town:character';
const QUALITY_KEY = 'gallery-town:quality';

function read(key: string): unknown {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    // 저장소를 쓸 수 없는 환경(사생활 보호 모드 등)에서는 기본값 사용
    return null;
  }
}

function write(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // 저장 실패는 무시 (이번 세션에서만 적용)
  }
}

function loadAvatar(): AvatarCustomization {
  const saved = read(AVATAR_KEY);
  if (saved) return normalizeAvatar(saved);
  // 이전 버전은 옷 색 하나만 저장했다.
  const legacy = read(LEGACY_KEY) as { shirt?: string } | null;
  const top = legacy?.shirt;
  return top && (AVATAR_PALETTE.topColor as readonly string[]).includes(top) ? { ...DEFAULT_AVATAR, topColor: top } : { ...DEFAULT_AVATAR };
}

function loadQuality(): QualityLevel {
  const saved = read(QUALITY_KEY);
  return saved === 'low' || saved === 'medium' || saved === 'high' ? saved : detectDefaultQuality();
}

/** 개발 중에만: 주소의 ?time= / ?season= 으로 다른 시간대·계절 설정을 미리 볼 수 있다. */
function devParam<T>(name: string, check: (v: unknown) => v is T, fallback: T): T {
  if (!import.meta.env.DEV || typeof location === 'undefined') return fallback;
  const value = new URLSearchParams(location.search).get(name);
  return check(value) ? value : fallback;
}

/** 꾸미기 모드의 상태. draft 는 저장하기 전까지 이 브라우저의 화면에만 있다 */
export interface DecorState {
  galleryId: string;
  draft: DecorDraft;
  /** 옮기려고 고른 작품 */
  selected: string | null;
  view: DecorView;
}

interface GameState {
  /** 가까이 있는 상호작용 대상 (입장·작품 보기 등) */
  prompt: Prompt | null;
  setPrompt: (p: Prompt | null) => void;
  lightbox: { gallery: Gallery; artwork: Artwork } | null;
  openLightbox: (gallery: Gallery, artwork: Artwork) => void;
  closeLightbox: () => void;
  panel: PanelId | null;
  setPanel: (p: PanelId | null) => void;
  fading: boolean;
  setFading: (f: boolean) => void;
  /** 내 캐릭터 외형. 비회원은 이 브라우저에, 회원은 계정에도 저장된다. */
  avatar: AvatarCustomization;
  setAvatar: (a: AvatarCustomization) => void;
  quality: QualityLevel;
  setQuality: (q: QualityLevel) => void;
  /** 야외 장면의 시간대와 계절. 지금은 낮·봄으로 고정이고 고르는 화면은 없다 */
  time: TimeOfDay;
  season: Season;
  setEnvironment: (env: { time?: TimeOfDay; season?: Season }) => void;
  /** 내 전시관 꾸미기 모드. null 이면 관람 모드(캐릭터로 돌아다니기) */
  decor: DecorState | null;
  startDecor: (gallery: Gallery) => void;
  endDecor: () => void;
  setDecorDraft: (draft: DecorDraft) => void;
  setDecorView: (view: DecorView) => void;
  selectDecorArtwork: (artworkId: string | null) => void;
  /** 액자 자리를 눌렀을 때: 고른 작품이 없으면 그 자리의 작품을 고르고, 있으면 그 자리로 옮긴다(작품이 있으면 서로 바꾼다) */
  pickDecorSlot: (slot: number) => void;
  /** 이 전시관에 들어가면 바로 꾸미기 모드를 연다 ("내 전시관" 패널에서 꾸미기를 누른 경우) */
  decorRequest: string | null;
  setDecorRequest: (galleryId: string | null) => void;
  /** 전시관 데이터가 바뀔 때마다 올라가는 번호 (목록·거리·전시관 장면이 다시 그려진다) */
  dataVersion: number;
  bumpData: () => void;
  /** 지금 보여 주는 전시관이 어디서 왔는지. 'example' 은 앱에 들어 있는 예시(운영자 전시관)이고 서버 데이터가 아니다 */
  gallerySource: 'example' | 'server';
  setGallerySource: (source: 'example' | 'server') => void;
  /** 마지막 API 요청이 서버에 닿았는지. 아직 요청한 적이 없으면 null */
  serverReachable: boolean | null;
  setServerReachable: (ok: boolean) => void;
}

export const useGame = create<GameState>((set) => ({
  prompt: null,
  setPrompt: (prompt) => set({ prompt }),
  lightbox: null,
  openLightbox: (gallery, artwork) => set({ lightbox: { gallery, artwork }, panel: null }),
  closeLightbox: () => set({ lightbox: null }),
  panel: null,
  setPanel: (panel) => set({ panel }),
  fading: false,
  setFading: (fading) => set({ fading }),
  avatar: loadAvatar(),
  setAvatar: (value) => {
    const avatar = normalizeAvatar(value);
    write(AVATAR_KEY, avatar);
    set({ avatar });
  },
  decor: null,
  // 위에서 보기로 시작한다: 방 전체와 액자 자리 10곳이 한눈에 들어온다.
  startDecor: (gallery) => set({ decor: { galleryId: gallery.id, draft: draftOf(gallery), selected: null, view: 'top' }, decorRequest: null, prompt: null, lightbox: null, panel: null }),
  endDecor: () => set((s) => (s.decor ? { decor: null } : s)),
  setDecorDraft: (draft) => set((s) => (s.decor && s.decor.draft !== draft ? { decor: { ...s.decor, draft } } : s)),
  setDecorView: (view) => set((s) => (s.decor && s.decor.view !== view ? { decor: { ...s.decor, view } } : s)),
  selectDecorArtwork: (selected) => set((s) => (s.decor && s.decor.selected !== selected ? { decor: { ...s.decor, selected } } : s)),
  pickDecorSlot: (slot) =>
    set((s) => {
      const decor = s.decor;
      if (!decor) return s;
      const occupant = artworkAt(decor.draft, slot);
      if (!decor.selected) return occupant ? { decor: { ...decor, selected: occupant } } : s;
      if (occupant === decor.selected) return { decor: { ...decor, selected: null } };
      return { decor: { ...decor, draft: moveToSlot(decor.draft, decor.selected, slot), selected: null } };
    }),
  decorRequest: null,
  setDecorRequest: (decorRequest) => set({ decorRequest }),
  dataVersion: 0,
  bumpData: () => set((s) => ({ dataVersion: s.dataVersion + 1 })),
  gallerySource: 'example',
  setGallerySource: (gallerySource) => set({ gallerySource }),
  serverReachable: null,
  setServerReachable: (ok) => set((s) => (s.serverReachable === ok ? s : { serverReachable: ok })),
  time: devParam('time', isTimeOfDay, DEFAULT_TIME),
  season: devParam('season', isSeason, DEFAULT_SEASON),
  setEnvironment: (env) => set((s) => ({ time: env.time ?? s.time, season: env.season ?? s.season })),
  quality: loadQuality(),
  setQuality: (quality) => {
    write(QUALITY_KEY, quality);
    set({ quality });
  },
}));

/** 현재 품질 단계의 세부 설정 */
export function useQuality(): QualitySettings {
  return QUALITY_LEVELS[useGame((s) => s.quality)];
}

/** 야외 장면의 시간대·계절 설정 */
export function useEnvironment(): { time: TimeSettings; season: SeasonSettings; timeId: TimeOfDay; seasonId: Season } {
  const timeId = useGame((s) => s.time);
  const seasonId = useGame((s) => s.season);
  return { time: TIME_SETTINGS[timeId], season: SEASON_SETTINGS[seasonId], timeId, seasonId };
}
