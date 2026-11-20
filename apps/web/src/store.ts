import { create } from 'zustand';
import { AVATAR_PALETTE, DEFAULT_AVATAR, normalizeAvatar, type AvatarCustomization } from '@gallery-town/shared';
import type { Artwork, Gallery } from './data/types';
import { wallFeaturesOf, type FramePlacement, type FrameSize, type FrameStyle, type PlacementIssue, type WallFeatures, type WallId } from '@gallery-town/shared';
import { aspectOf } from './game/artworkAspects';
import { draftOf, moveFrame, moveFrameToWall, nudgeFrame, placementAt, resizeFrame, setFrameStyleOf, swapFrames, syncDraft, type DecorDraft, type DecorView, type FrameEdit, type FrameTarget } from './game/decorate';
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
  /** 옮기거나 크기를 바꾸려고 고른 작품 */
  selected: string | null;
  view: DecorView;
  /** 이 전시관의 벽 구조 (내부 테마에 따라 창이 있다) */
  features: WallFeatures;
  /** 지금 자리에서는 걸 수 없어, 걸 자리를 고르기를 기다리는 크기 */
  pendingSize: FrameSize | null;
  /** 자리 바꾸기: 다음에 누르는 작품과 자리를 바꾼다 */
  swapping: boolean;
  /** 마지막으로 하려던 것이 안 된 이유 (화면에 보여 준다). artworkId 는 그 자리에 걸 수 없었던 작품 */
  issue: (PlacementIssue & { blocked?: string }) | null;
  /** 끌어서 옮기는 중인 액자의 임시 자리. issue 가 있으면 놓을 수 없는 자리다 */
  drag: { artworkId: string; placement: FramePlacement; issue: PlacementIssue | null } | null;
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
  /** 꾸미는 사이 전시관이 바뀌면(작품을 올리고 내림, 테마 변경) draft 와 벽 구조를 맞춘다 */
  syncDecor: (gallery: Gallery) => void;
  setDecorView: (view: DecorView) => void;
  selectDecorArtwork: (artworkId: string | null) => void;
  /** 작품(벽의 액자, 바닥 카드, 목록)을 눌렀을 때: 고르거나 놓고, 자리 바꾸기 중이면 고른 작품과 자리를 바꾼다 */
  pickDecorArtwork: (artworkId: string) => void;
  /** "여기에 걸기" 자리를 눌렀을 때: 고른 작품을 그 자리로 옮긴다 (기다리던 크기가 있으면 그 크기로) */
  pickDecorSpot: (target: FrameTarget) => void;
  /** 고른 작품의 크기를 바꾼다. 지금 자리에서 안 되면 바꾸지 않고 걸 자리를 고르게 한다 */
  requestDecorSize: (size: FrameSize) => void;
  moveDecorToWall: (wallId: WallId) => void;
  /** 고른 작품을 조금 옮긴다 (du = 벽을 따라, dv = 위아래, m) */
  nudgeDecor: (du: number, dv: number) => void;
  /** 고른 작품을 같은 벽의 그 위치·높이로 옮긴다 (벽 가운데, 줄 맞추기) */
  moveDecorTo: (target: { x?: number; y?: number }) => void;
  setDecorFrameStyle: (style: FrameStyle | null) => void;
  toggleDecorSwap: () => void;
  /** 끌어서 옮기기: 포인터가 가리키는 자리를 임시로 보여 주고(drag), 놓으면 걸 수 있는 자리일 때만 옮긴다 */
  dragDecorTo: (artworkId: string, target: FrameTarget) => void;
  endDecorDrag: (commit: boolean) => void;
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

/** 끌어다 놓을 때, 겹치는 자리면 이 거리(m) 안의 가장 가까운 빈 자리에 붙인다 */
const DRAG_SNAP = 0.6;

/** 고른 작품의 액자를 바꾼다. 안 되면 draft 는 그대로 두고 이유만 남긴다 */
function editSelected(decor: DecorState | null, edit: (decor: DecorState, artworkId: string) => FrameEdit): Partial<GameState> | GameState {
  if (!decor?.selected || !Object.hasOwn(decor.draft.frames, decor.selected)) return {};
  const result = edit(decor, decor.selected);
  return { decor: { ...decor, draft: result.draft, pendingSize: result.issue ? decor.pendingSize : null, swapping: false, issue: result.issue, drag: null } };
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
  // 위에서 보기로 시작한다: 방 전체와 벽마다 걸린 작품이 한눈에 들어온다.
  startDecor: (gallery) =>
    set({
      decor: { galleryId: gallery.id, draft: draftOf(gallery), selected: null, view: 'top', features: wallFeaturesOf(gallery.interiorTheme), pendingSize: null, swapping: false, issue: null, drag: null },
      decorRequest: null,
      prompt: null,
      lightbox: null,
      panel: null,
    }),
  endDecor: () => set((s) => (s.decor ? { decor: null } : s)),
  setDecorDraft: (draft) => set((s) => (s.decor && s.decor.draft !== draft ? { decor: { ...s.decor, draft, pendingSize: null, swapping: false, issue: null, drag: null } } : s)),
  syncDecor: (gallery) =>
    set((s) => {
      const decor = s.decor;
      if (!decor || decor.galleryId !== gallery.id) return s;
      const draft = syncDraft(decor.draft, gallery);
      const features = wallFeaturesOf(gallery.interiorTheme);
      const selected = decor.selected && Object.hasOwn(draft.frames, decor.selected) ? decor.selected : null;
      if (draft === decor.draft && features.window === decor.features.window && selected === decor.selected) return s;
      return { decor: { ...decor, draft, features, selected, drag: null } };
    }),
  setDecorView: (view) => set((s) => (s.decor && s.decor.view !== view ? { decor: { ...s.decor, view, drag: null } } : s)),
  selectDecorArtwork: (selected) => set((s) => (s.decor && s.decor.selected !== selected ? { decor: { ...s.decor, selected, pendingSize: null, swapping: false, issue: null, drag: null } } : s)),
  pickDecorArtwork: (artworkId) =>
    set((s) => {
      const decor = s.decor;
      if (!decor || !Object.hasOwn(decor.draft.frames, artworkId)) return s;
      if (decor.swapping && decor.selected && decor.selected !== artworkId) {
        const result = swapFrames(decor.draft, decor.selected, artworkId, decor.features);
        return { decor: { ...decor, draft: result.draft, swapping: Boolean(result.issue), issue: result.issue ? { ...result.issue, blocked: result.blocked } : null } };
      }
      const selected = decor.selected === artworkId ? null : artworkId;
      return { decor: { ...decor, selected, pendingSize: null, swapping: false, issue: null, drag: null } };
    }),
  pickDecorSpot: (target) => set((s) => editSelected(s.decor, (decor, id) => moveFrame(decor.draft, id, target, decor.features, { size: decor.pendingSize ?? undefined, aspect: aspectOf(id) }))),
  requestDecorSize: (size) =>
    set((s) => {
      const decor = s.decor;
      if (!decor?.selected) return s;
      const result = resizeFrame(decor.draft, decor.selected, size, decor.features, aspectOf(decor.selected));
      // 지금 자리에서 안 되면 다른 작품을 건드리지 않고, 그 크기를 걸 수 있는 자리를 고르게 한다
      return { decor: { ...decor, draft: result.draft, pendingSize: result.issue ? size : null, swapping: false, issue: result.issue, drag: null } };
    }),
  moveDecorToWall: (wallId) => set((s) => editSelected(s.decor, (decor, id) => moveFrameToWall(decor.draft, id, wallId, decor.features, aspectOf(id)))),
  nudgeDecor: (du, dv) => set((s) => editSelected(s.decor, (decor, id) => nudgeFrame(decor.draft, id, du, dv, decor.features, aspectOf(id)))),
  moveDecorTo: (target) =>
    set((s) =>
      editSelected(s.decor, (decor, id) => {
        const current = decor.draft.frames[id];
        return moveFrame(decor.draft, id, { wallId: current.wallId, x: target.x ?? current.position.x, y: target.y ?? current.position.y }, decor.features, { aspect: aspectOf(id) });
      }),
    ),
  setDecorFrameStyle: (style) => set((s) => (s.decor?.selected ? { decor: { ...s.decor, draft: setFrameStyleOf(s.decor.draft, s.decor.selected, style) } } : s)),
  toggleDecorSwap: () => set((s) => (s.decor?.selected ? { decor: { ...s.decor, swapping: !s.decor.swapping, pendingSize: null, issue: null } } : s)),
  dragDecorTo: (artworkId, target) =>
    set((s) => {
      const decor = s.decor;
      if (!decor) return s;
      const at = placementAt(decor.draft, artworkId, target, decor.features, { size: (decor.selected === artworkId && decor.pendingSize) || undefined, aspect: aspectOf(artworkId), snap: DRAG_SNAP });
      if (!at) return s;
      const prev = decor.drag;
      if (prev && prev.artworkId === artworkId && prev.issue?.code === at.issue?.code && prev.placement.wallId === at.placement.wallId && prev.placement.position.x === at.placement.position.x && prev.placement.position.y === at.placement.position.y) return s;
      return { decor: { ...decor, drag: { artworkId, placement: at.placement, issue: at.issue } } };
    }),
  endDecorDrag: (commit) =>
    set((s) => {
      const decor = s.decor;
      if (!decor?.drag) return s;
      const { artworkId, placement, issue } = decor.drag;
      if (!commit) return { decor: { ...decor, drag: null } };
      // 걸 수 없는 자리에 놓으면 원래 자리로 돌아가고 이유를 보여 준다
      if (issue) return { decor: { ...decor, drag: null, issue } };
      return { decor: { ...decor, draft: { ...decor.draft, frames: { ...decor.draft.frames, [artworkId]: placement } }, drag: null, pendingSize: null, issue: null } };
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
