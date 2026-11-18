import { create } from 'zustand';
import type { Artwork, Gallery } from './data/types';

export interface Prompt {
  id: string;
  label: string;
  action: () => void;
}

export type PanelId = 'my' | 'explore' | 'topics' | 'character';

export const SHIRT_COLORS = ['#e4572e', '#f2b134', '#2a9d8f', '#3a86c8', '#8e5bd0', '#ef6f9a', '#3c4a5c', '#f4f1ea'];

const STORAGE_KEY = 'gallery-town:character';

function loadShirt(): string {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    const saved = raw ? (JSON.parse(raw) as { shirt?: string }).shirt : undefined;
    if (saved && SHIRT_COLORS.includes(saved)) return saved;
  } catch {
    // 저장소를 쓸 수 없는 환경(사생활 보호 모드 등)에서는 기본값 사용
  }
  return SHIRT_COLORS[0];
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
  shirt: string;
  setShirt: (c: string) => void;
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
  shirt: loadShirt(),
  setShirt: (shirt) => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ shirt }));
    } catch {
      // 저장 실패는 무시 (이번 세션에서만 적용)
    }
    set({ shirt });
  },
}));
