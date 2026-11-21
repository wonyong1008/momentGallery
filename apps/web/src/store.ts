import { create } from 'zustand';
import { AVATAR_PALETTE, DEFAULT_AVATAR, normalizeAvatar, type AvatarCustomization } from '@gallery-town/shared';
import type { Artwork, Gallery } from './data/types';
import {
  featuresWithFurniture,
  wallFeaturesOf,
  type FramePlacement,
  type FrameSize,
  type FrameStyle,
  type FurnitureIssue,
  type FurniturePlacement,
  type FurnitureType,
  type PlacementIssue,
  type WallFeatures,
  type WallId,
} from '@gallery-town/shared';
import { aspectOf } from './game/artworkAspects';
import {
  draftOf,
  furnitureIssueAt,
  moveFrame,
  moveFrameToWall,
  movedFurniture,
  newFurnitureAt,
  nudgeFrame,
  placementAt,
  putFurniture,
  recoloredFurniture,
  removeFurniture,
  resizeFrame,
  rotatedFurniture,
  setFrameStyleOf,
  swapFrames,
  syncDraft,
  type DecorDraft,
  type DecorView,
  type FrameEdit,
  type FrameTarget,
} from './game/decorate';
import { DEFAULT_SEASON, DEFAULT_TIME, isSeason, isTimeOfDay, SEASON_SETTINGS, TIME_SETTINGS, type Season, type SeasonSettings, type TimeOfDay, type TimeSettings } from './game/environment';
import { detectDefaultQuality, QUALITY_LEVELS, type QualityLevel, type QualitySettings } from './game/quality';

export interface Prompt {
  id: string;
  label: string;
  /** 안내 옆의 작은 표시 (거리 건물의 추천 이유 — 서버가 정한 것, D-171) */
  tag?: string;
  action: () => void;
}

export type PanelId = 'my' | 'explore' | 'topics' | 'character' | 'settings' | 'profile' | 'guestbook' | 'friends';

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
  /** 고른 가구 (옮기기·돌리기·색·치우기). 작품을 고르면 풀린다 */
  furnitureSelected: string | null;
  /** 새로 놓으려는 가구 (미리 보기). 확정하기 전까지 draft 에 들어가지 않는다. issue 가 있으면 놓을 수 없는 자리다 */
  placing: { item: FurniturePlacement; issue: FurnitureIssue | null } | null;
  /** 끌어서 옮기는 중인 가구의 임시 자리 (고른 가구만) */
  furnitureDrag: { item: FurniturePlacement; issue: FurnitureIssue | null } | null;
  /** 가구로 마지막에 하려던 것이 안 된 이유 */
  furnitureIssue: FurnitureIssue | null;
}

interface GameState {
  /** 가까이 있는 상호작용 대상 (입장·작품 보기 등) */
  prompt: Prompt | null;
  setPrompt: (p: Prompt | null) => void;
  lightbox: { gallery: Gallery; artwork: Artwork } | null;
  openLightbox: (gallery: Gallery, artwork: Artwork) => void;
  closeLightbox: () => void;
  /** 전시관 자료가 새로 왔다: 열려 있는 확대 보기를 그 자료에 맞춘다 — 보던 작품이 없어졌으면(숨김·삭제) 닫는다 (D-144) */
  syncLightbox: (gallery: Gallery) => void;
  /**
   * 서버가 더는 볼 수 없다고 한 전시관들 (D-144). 이 주소에 있는 동안 "볼 수 없는 전시관" 화면을 띄운다.
   * 다른 곳으로 가면 비운다 — 다시 찾아오면 서버에 새로 묻는다 (주인이 다시 공개했을 수 있다)
   */
  lostGalleries: ReadonlySet<string>;
  /** 그 전시관을 볼 수 없게 됐다: 확대 보기·방명록·안내·꾸미기를 닫고 표시한다. data/galleries.ts 의 revokeGallery 가 부른다 */
  galleryLost: (id: string) => void;
  clearLostGalleries: () => void;
  panel: PanelId | null;
  setPanel: (p: PanelId | null) => void;
  /** 공개 프로필 패널에 보여 줄 사용자의 공개 ID (D-103) */
  profileHandle: string | null;
  openProfile: (handle: string) => void;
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
  /** 가구: 새로 놓기 시작 (near = 화면 가운데가 가리키는 바닥) */
  startFurniturePlacing: (type: FurnitureType, near: { x: number; z: number }) => void;
  /** 새 가구를 놓을 자리를 그 바닥 위치로 옮긴다 (바닥 누르기) */
  moveFurnitureGhost: (x: number, z: number) => void;
  confirmFurniturePlacing: () => void;
  cancelFurniturePlacing: () => void;
  /** 가구를 누르면 고르고, 고른 것을 다시 누르면 놓는다 */
  pickFurniture: (id: string) => void;
  selectFurniture: (id: string | null) => void;
  /** 놓으려는 가구 또는 고른 가구를 돌린다 (도) */
  rotateFurniture: (delta: number) => void;
  /** 놓으려는 가구 또는 고른 가구를 조금 옮긴다 (m) */
  nudgeFurniture: (dx: number, dz: number) => void;
  setFurnitureVariant: (variant: string) => void;
  removeSelectedFurniture: () => void;
  /** 끌어서 옮기기: 고른 가구(또는 놓으려는 가구)의 임시 자리를 보여 주고, 놓으면 둘 수 있는 자리일 때만 옮긴다 */
  dragFurnitureTo: (x: number, z: number) => void;
  endFurnitureDrag: (commit: boolean) => void;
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

/**
 * draft 를 바꾼 꾸미기 상태. 가구가 바뀌면 액자 규칙이 보는 벽 구조(가구가 놓인 감상 공간)도 다시 만든다 —
 * 가구 앞에는 액자를 걸 자리를 보여 주지 않고, 액자를 그리로 옮기지 못하게 한다.
 */
function withDraft(decor: DecorState, draft: DecorDraft): DecorState {
  if (draft === decor.draft) return decor;
  const features = draft.furniture === decor.draft.furniture ? decor.features : featuresWithFurniture(decor.features, draft.furniture);
  return { ...decor, draft, features };
}

/** 가구 쪽 임시 상태를 모두 비운 꾸미기 상태 */
const clearFurniture = (decor: DecorState): DecorState => ({ ...decor, furnitureSelected: null, placing: null, furnitureDrag: null, furnitureIssue: null });

/** 놓으려는 가구가 있으면 그것을, 없으면 고른 가구를 바꾼다 */
function editFurniture(decor: DecorState | null, change: (item: FurniturePlacement) => FurniturePlacement): Partial<GameState> {
  if (!decor) return {};
  if (decor.placing) {
    const item = change(decor.placing.item);
    return { decor: { ...decor, placing: { item, issue: furnitureIssueAt(decor.draft, item) }, furnitureIssue: null } };
  }
  const current = decor.draft.furniture.find((f) => f.id === decor.furnitureSelected);
  if (!current) return {};
  const result = putFurniture(decor.draft, change(current));
  return { decor: { ...withDraft(decor, result.draft), furnitureIssue: result.issue, furnitureDrag: null } };
}

export const useGame = create<GameState>((set) => ({
  prompt: null,
  setPrompt: (prompt) => set({ prompt }),
  lightbox: null,
  openLightbox: (gallery, artwork) => set({ lightbox: { gallery, artwork }, panel: null }),
  closeLightbox: () => set({ lightbox: null }),
  syncLightbox: (gallery) =>
    set((s) => {
      if (!s.lightbox || s.lightbox.gallery.id !== gallery.id) return s;
      // 보던 작품의 객체는 그대로 둔다 (영상 플레이어가 다시 만들어지지 않게). 앞뒤로 넘길 목록만 새것으로 바꾼다
      return gallery.artworks.some((a) => a.id === s.lightbox!.artwork.id) ? { lightbox: { gallery, artwork: s.lightbox.artwork } } : { lightbox: null };
    }),
  lostGalleries: new Set<string>(),
  galleryLost: (id) =>
    set((s) => ({
      lostGalleries: new Set(s.lostGalleries).add(id),
      lightbox: s.lightbox?.gallery.id === id ? null : s.lightbox,
      panel: s.panel === 'guestbook' ? null : s.panel,
      prompt: null,
      decor: s.decor?.galleryId === id ? null : s.decor,
      dataVersion: s.dataVersion + 1,
    })),
  clearLostGalleries: () => set((s) => (s.lostGalleries.size === 0 ? s : { lostGalleries: new Set<string>() })),
  panel: null,
  setPanel: (panel) => set({ panel }),
  profileHandle: null,
  openProfile: (handle) => set({ panel: 'profile', profileHandle: handle }),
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
      decor: (() => {
        const draft = draftOf(gallery);
        return {
          galleryId: gallery.id,
          draft,
          selected: null,
          view: 'top' as const,
          features: featuresWithFurniture(wallFeaturesOf(gallery.interiorTheme), draft.furniture),
          pendingSize: null,
          swapping: false,
          issue: null,
          drag: null,
          furnitureSelected: null,
          placing: null,
          furnitureDrag: null,
          furnitureIssue: null,
        };
      })(),
      decorRequest: null,
      prompt: null,
      lightbox: null,
      panel: null,
    }),
  endDecor: () => set((s) => (s.decor ? { decor: null } : s)),
  setDecorDraft: (draft) =>
    set((s) => {
      if (!s.decor || s.decor.draft === draft) return s;
      const next = withDraft(s.decor, draft);
      const keep = next.furnitureSelected && draft.furniture.some((f) => f.id === next.furnitureSelected) ? next.furnitureSelected : null;
      return { decor: { ...next, pendingSize: null, swapping: false, issue: null, drag: null, furnitureSelected: keep, furnitureDrag: null, furnitureIssue: null } };
    }),
  syncDecor: (gallery) =>
    set((s) => {
      const decor = s.decor;
      if (!decor || decor.galleryId !== gallery.id) return s;
      const draft = syncDraft(decor.draft, gallery);
      const features = featuresWithFurniture(wallFeaturesOf(gallery.interiorTheme), draft.furniture);
      const selected = decor.selected && Object.hasOwn(draft.frames, decor.selected) ? decor.selected : null;
      if (draft === decor.draft && features.window === decor.features.window && selected === decor.selected) return s;
      return { decor: { ...decor, draft, features, selected, drag: null } };
    }),
  setDecorView: (view) => set((s) => (s.decor && s.decor.view !== view ? { decor: { ...s.decor, view, drag: null } } : s)),
  selectDecorArtwork: (selected) =>
    set((s) =>
      s.decor && s.decor.selected !== selected ? { decor: { ...(selected ? clearFurniture(s.decor) : s.decor), selected, pendingSize: null, swapping: false, issue: null, drag: null } } : s,
    ),
  pickDecorArtwork: (artworkId) =>
    set((s) => {
      const decor = s.decor;
      if (!decor || !Object.hasOwn(decor.draft.frames, artworkId)) return s;
      if (decor.swapping && decor.selected && decor.selected !== artworkId) {
        const result = swapFrames(decor.draft, decor.selected, artworkId, decor.features);
        return { decor: { ...decor, draft: result.draft, swapping: Boolean(result.issue), issue: result.issue ? { ...result.issue, blocked: result.blocked } : null } };
      }
      const selected = decor.selected === artworkId ? null : artworkId;
      return { decor: { ...clearFurniture(decor), selected, pendingSize: null, swapping: false, issue: null, drag: null } };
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
  startFurniturePlacing: (type, near) =>
    set((s) => {
      const decor = s.decor;
      if (!decor) return s;
      // 이미 놓으려던 것이 있으면 그 방향과 (같은 종류면) 색을 이어받는다
      const prev = decor.placing?.item;
      const placing = newFurnitureAt(decor.draft, type, near, { rotation: prev?.rotation, variant: prev?.type === type ? prev.variant : undefined });
      return { decor: { ...clearFurniture(decor), selected: null, swapping: false, pendingSize: null, issue: null, drag: null, placing } };
    }),
  moveFurnitureGhost: (x, z) => set((s) => editFurniture(s.decor?.placing ? s.decor : null, (item) => movedFurniture(item, x, z))),
  confirmFurniturePlacing: () =>
    set((s) => {
      const decor = s.decor;
      if (!decor?.placing) return s;
      const result = putFurniture(decor.draft, decor.placing.item);
      if (result.issue) return { decor: { ...decor, placing: { ...decor.placing, issue: result.issue }, furnitureIssue: result.issue } };
      // 놓은 가구를 고른 상태로 둔다: 바로 돌리거나 색을 바꿀 수 있다
      return { decor: { ...withDraft(decor, result.draft), placing: null, furnitureSelected: decor.placing.item.id, furnitureIssue: null } };
    }),
  cancelFurniturePlacing: () => set((s) => (s.decor?.placing ? { decor: { ...s.decor, placing: null, furnitureDrag: null, furnitureIssue: null } } : s)),
  pickFurniture: (id) =>
    set((s) => {
      const decor = s.decor;
      if (!decor || decor.placing || !decor.draft.furniture.some((f) => f.id === id)) return s;
      return { decor: { ...clearFurniture(decor), selected: null, swapping: false, pendingSize: null, issue: null, drag: null, furnitureSelected: decor.furnitureSelected === id ? null : id } };
    }),
  selectFurniture: (id) => set((s) => (s.decor && s.decor.furnitureSelected !== id ? { decor: { ...clearFurniture(s.decor), selected: id ? null : s.decor.selected, furnitureSelected: id } } : s)),
  rotateFurniture: (delta) => set((s) => editFurniture(s.decor, (item) => rotatedFurniture(item, delta))),
  nudgeFurniture: (dx, dz) => set((s) => editFurniture(s.decor, (item) => movedFurniture(item, item.x + dx, item.z + dz))),
  setFurnitureVariant: (variant) => set((s) => editFurniture(s.decor, (item) => recoloredFurniture(item, variant))),
  removeSelectedFurniture: () =>
    set((s) => {
      const decor = s.decor;
      if (!decor?.furnitureSelected) return s;
      return { decor: { ...clearFurniture(withDraft(decor, removeFurniture(decor.draft, decor.furnitureSelected))) } };
    }),
  dragFurnitureTo: (x, z) =>
    set((s) => {
      const decor = s.decor;
      if (!decor) return s;
      if (decor.placing) {
        const item = movedFurniture(decor.placing.item, x, z);
        if (item.x === decor.placing.item.x && item.z === decor.placing.item.z) return s;
        return { decor: { ...decor, placing: { item, issue: furnitureIssueAt(decor.draft, item) } } };
      }
      const current = decor.furnitureDrag?.item ?? decor.draft.furniture.find((f) => f.id === decor.furnitureSelected);
      if (!current) return s;
      const item = movedFurniture(current, x, z);
      if (decor.furnitureDrag && item.x === current.x && item.z === current.z) return s;
      return { decor: { ...decor, furnitureDrag: { item, issue: furnitureIssueAt(decor.draft, item) } } };
    }),
  endFurnitureDrag: (commit) =>
    set((s) => {
      const decor = s.decor;
      if (!decor?.furnitureDrag) return s;
      const { item, issue } = decor.furnitureDrag;
      if (!commit) return { decor: { ...decor, furnitureDrag: null } };
      // 둘 수 없는 자리에 놓으면 원래 자리로 돌아가고 이유를 보여 준다
      if (issue) return { decor: { ...decor, furnitureDrag: null, furnitureIssue: issue } };
      const result = putFurniture(decor.draft, item);
      return { decor: { ...withDraft(decor, result.draft), furnitureDrag: null, furnitureIssue: result.issue } };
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
