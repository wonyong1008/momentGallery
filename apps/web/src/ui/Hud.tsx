import { useState } from 'react';
import { recommendGalleries } from '../data/galleries';
import type { Gallery } from '../data/types';
import { exitGallery } from '../game/galleryExit';
import { goTo } from '../game/nav';
import { useGame, type PanelId } from '../store';

/** 메뉴 아이콘 (24x24 선 아이콘의 path) */
const MENU: { id: PanelId; label: string; icon: string }[] = [
  { id: 'my', label: '내 전시관', icon: 'M4 11 12 4l8 7v9H4z M10 20v-6h4v6' },
  { id: 'explore', label: '탐색', icon: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14z M20 20l-4-4' },
  { id: 'topics', label: '주제', icon: 'M4 5h7v7H4z M13 5h7v7h-7z M4 14h7v6H4z M13 14h7v6h-7z' },
  { id: 'character', label: '캐릭터', icon: 'M12 4a4 4 0 1 0 0 8 4 4 0 0 0 0-8z M5 20c1-4 4-5 7-5s6 1 7 5' },
  { id: 'settings', label: '설정', icon: 'M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z M12 3v3 M12 18v3 M3 12h3 M18 12h3 M5.6 5.6l2.1 2.1 M16.3 16.3l2.1 2.1 M5.6 18.4l2.1-2.1 M16.3 7.7l2.1-2.1' },
];

interface Props {
  locationLabel: string;
  gallery: Gallery | null;
  touch: boolean;
}

export function Hud({ locationLabel, gallery, touch }: Props) {
  const setPanel = useGame((s) => s.setPanel);
  const prompt = useGame((s) => s.prompt);
  const blocked = useGame((s) => Boolean(s.lightbox || s.panel));

  return (
    <>
      <header className="hud-top">
        <div className="brand glass">
          <strong>Gallery Town</strong>
          <span>{locationLabel}</span>
        </div>
        <nav aria-label="주 메뉴" className="glass">
          {MENU.map((m) => (
            <button type="button" key={m.id} onClick={() => setPanel(m.id)} aria-label={m.label} title={m.label}>
              <svg viewBox="0 0 24 24" aria-hidden>
                <path d={m.icon} />
              </svg>
              <span>{m.label}</span>
            </button>
          ))}
        </nav>
      </header>

      {/* 좁은 화면에서는 작품을 가리지 않도록 접어 둔다 */}
      {gallery && <GalleryCard key={gallery.id} gallery={gallery} startOpen={!touch && window.innerWidth >= 1100} />}

      {prompt && !blocked && (
        <button type="button" className="prompt" onClick={prompt.action}>
          {!touch && <kbd>E</kbd>}
          {prompt.label}
        </button>
      )}

      {!touch && <p className="help">WASD·방향키 또는 바닥 클릭으로 이동 · Shift 달리기 · 드래그로 둘러보기 · 휠로 확대/축소 · E 상호작용</p>}
    </>
  );
}

function GalleryCard({ gallery, startOpen }: { gallery: Gallery; startOpen: boolean }) {
  const [open, setOpen] = useState(startOpen);
  const [copied, setCopied] = useState(false);
  useGame((s) => s.dataVersion);
  const recommended = recommendGalleries(gallery, 3);

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      window.prompt('이 주소를 복사해 공유하세요', window.location.href);
    }
  };

  return (
    <aside className="gallery-card glass">
      <button type="button" className="gallery-card-head" onClick={() => setOpen(!open)} aria-expanded={open}>
        <span>
          <strong>{gallery.title}</strong>
          <em>만든 이 · {gallery.ownerName}</em>
        </span>
        <span aria-hidden>{open ? '▾' : '▸'}</span>
      </button>
      {open && (
        <div className="gallery-card-body">
          <p>{gallery.description}</p>
          <div className="row">
            <button type="button" className="primary" onClick={() => exitGallery(gallery)}>
              나가기
            </button>
            <button type="button" onClick={copyLink}>
              {copied ? '복사됨' : '링크 복사'}
            </button>
          </div>
          <h3>다른 전시관 추천</h3>
          {recommended.map((g) => (
            <button type="button" key={g.id} className="gallery-row small" onClick={() => goTo(`/gallery/${g.id}`)}>
              <img src={g.coverImageUrl ?? undefined} alt="" />
              <span>
                <strong>{g.title}</strong>
              </span>
            </button>
          ))}
        </div>
      )}
    </aside>
  );
}
