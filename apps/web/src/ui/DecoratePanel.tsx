// 내 전시관 꾸미기 모드의 화면: 들어가는 버튼, 카메라 전환, 자리·액자·벽·바닥 고르기, 저장.
// 바꾼 내용은 저장하기 전까지 이 화면에만 있고(store 의 decor.draft), 저장하면 서버의 gallery_layouts(JSONB)에 들어간다.
import { useEffect, useRef, useState } from 'react';
import { FLOOR_STYLES, FRAME_STYLES, WALL_COLORS, type GalleryDecor, type UserDto } from '@gallery-town/shared';
import { useAuth } from '../api/auth';
import { api, ApiError } from '../api/client';
import { upsertGallery } from '../data/galleries';
import type { Gallery } from '../data/types';
import { artworkAt, draftOf, isDirty, layoutRequestOf, setDecorItem, type DecorView } from '../game/decorate';
import { input } from '../game/input';
import { SLOT_NAMES } from '../game/layouts/galleryLayout';
import { FLOOR_STYLE_SETTINGS, FRAME_STYLE_SETTINGS, GALLERY_THEMES } from '../scenes/galleryThemes';
import { useGame } from '../store';

/**
 * 이 전시관을 꾸밀 수 있는지: 주인이고 이메일 인증을 마쳤어야 한다.
 * 화면에서 버튼을 보여 줄지 정하는 용도이고, 서버가 저장할 때 같은 조건을 다시 확인한다.
 */
export function canDecorate(gallery: Gallery, user: UserDto | null): boolean {
  return Boolean(user && user.emailVerified && gallery.ownerId === user.id && !gallery.isOperator);
}

/**
 * 꾸미기 모드의 시작과 끝을 지금 있는 곳에 맞춘다 (App 에서 한 번 부른다).
 * - "내 전시관" 패널에서 꾸미기를 누르고 그 전시관에 도착하면 모드를 연다.
 * - 다른 곳으로 가면 모드를 끝낸다.
 * - 저장하지 않은 변경이 있으면 창을 닫거나 새로 고칠 때 브라우저가 한 번 더 묻게 한다.
 */
export function useDecorMode(gallery: Gallery | null): void {
  const user = useAuth((s) => s.user);
  const request = useGame((s) => s.decorRequest);
  const decor = useGame((s) => s.decor);

  useEffect(() => {
    const game = useGame.getState();
    if (game.decor && game.decor.galleryId !== gallery?.id) game.endDecor();
    if (gallery && request === gallery.id) {
      if (canDecorate(gallery, user)) game.startDecor(gallery);
      else game.setDecorRequest(null);
    }
  }, [gallery, request, user]);

  const dirty = Boolean(decor && gallery && decor.galleryId === gallery.id && isDirty(decor.draft, gallery));
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);
}

/** 내 전시관 안에서 보이는 "꾸미기" 버튼 */
export function DecorateButton({ gallery }: { gallery: Gallery }) {
  const user = useAuth((s) => s.user);
  if (!canDecorate(gallery, user)) return null;
  return (
    <button type="button" className="decor-enter primary" onClick={() => useGame.getState().startDecor(gallery)}>
      <svg viewBox="0 0 24 24" aria-hidden>
        <path d="M4 20c0-2.5 1.5-4 3.5-4S11 17.5 11 19s-1.5 2-3.5 2H4z M10.5 16.5 19 5l2 1.5-8.5 11.5" />
      </svg>
      전시관 꾸미기
    </button>
  );
}

type Tab = 'place' | 'frame' | 'wall' | 'floor';
const TABS: { id: Tab; label: string }[] = [
  { id: 'place', label: '자리' },
  { id: 'frame', label: '액자' },
  { id: 'wall', label: '벽' },
  { id: 'floor', label: '바닥' },
];
const VIEWS: { id: DecorView; label: string; hint: string }[] = [
  { id: 'top', label: '위에서 보기', hint: '끌어서 화면 이동 · 휠이나 두 손가락으로 확대' },
  { id: 'free', label: '둘러보기', hint: '끌어서 돌려 보기 · 이동 키나 조이스틱으로 움직이기' },
];

const messageOf = (e: unknown) => (e instanceof ApiError ? e.message : '문제가 생겼습니다. 저장되지 않았습니다. 다시 시도해 주세요.');

/** 패널이 화면을 가리는 만큼을 카메라(위에서 보기)와 조이스틱 위치에 알려 준다. */
function useReportInsets(ref: React.RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => {
      const rect = el.getBoundingClientRect();
      const w = Math.max(1, window.innerWidth);
      const h = Math.max(1, window.innerHeight);
      // 좁은 화면에서는 패널이 아래에, 넓은 화면에서는 오른쪽에 붙는다 (styles.css 의 .decor-panel).
      const docksBottom = rect.width > w * 0.7;
      input.insets = {
        top: Math.min(0.3, 72 / h),
        right: docksBottom ? 0 : Math.min(0.6, (w - rect.left) / w),
        bottom: docksBottom ? Math.min(0.6, (h - rect.top) / h) : 0,
      };
      document.documentElement.style.setProperty('--decor-sheet', docksBottom ? `${Math.round(h - rect.top)}px` : '0px');
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    window.addEventListener('resize', measure);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', measure);
      input.insets = { top: 0, right: 0, bottom: 0 };
      document.documentElement.style.removeProperty('--decor-sheet');
    };
  }, [ref]);
}

export function DecoratePanel({ gallery }: { gallery: Gallery }) {
  const decor = useGame((s) => (s.decor?.galleryId === gallery.id ? s.decor : null));
  const user = useAuth((s) => s.user);
  const [tab, setTab] = useState<Tab>('place');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [leaving, setLeaving] = useState(false);
  const panel = useRef<HTMLElement>(null);
  useReportInsets(panel);

  if (!decor) return null;
  const { draft, selected, view } = decor;
  const game = useGame.getState();
  const dirty = isDirty(draft, gallery);
  const theme = GALLERY_THEMES[gallery.interiorTheme] ?? GALLERY_THEMES.white;
  const selectedArtwork = gallery.artworks.find((a) => a.id === selected) ?? null;
  const ordered = [...gallery.artworks].sort((a, b) => (draft.slots[a.id] ?? 0) - (draft.slots[b.id] ?? 0));

  const change = <K extends keyof GalleryDecor>(key: K, value: GalleryDecor[K] | null) => {
    setNotice('');
    game.setDecorDraft(setDecorItem(draft, key, value));
  };

  /** 서버에 저장한다. 성공하면 true. 실패하면 바꾼 내용은 화면에 그대로 두고 이유를 보여 준다. */
  const save = async (): Promise<boolean> => {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const saved = await api.saveLayout(gallery.id, layoutRequestOf(draft, gallery));
      upsertGallery(saved);
      useGame.getState().setDecorDraft(draftOf(saved));
      setNotice('저장했습니다. 방문자에게도 이 모습으로 보입니다.');
      return true;
    } catch (e) {
      setError(messageOf(e));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const leave = () => {
    if (dirty) setLeaving(true);
    else game.endDecor();
  };

  return (
    <aside className="decor-panel glass" ref={panel} aria-label="전시관 꾸미기">
      <header>
        <strong>전시관 꾸미기</strong>
        <div className="tabs decor-views" role="radiogroup" aria-label="카메라">
          {VIEWS.map((v) => (
            <button type="button" key={v.id} role="radio" aria-checked={view === v.id} className={view === v.id ? 'selected' : ''} onClick={() => game.setDecorView(v.id)}>
              {v.label}
            </button>
          ))}
        </div>
      </header>

      <div className="tabs" role="tablist" aria-label="꾸밀 항목">
        {TABS.map((t) => (
          <button type="button" key={t.id} role="tab" aria-selected={tab === t.id} className={tab === t.id ? 'selected' : ''} onClick={() => setTab(t.id)}>
            {t.label}
          </button>
        ))}
      </div>

      <div className="decor-body">
        {tab === 'place' && (
          <>
            {gallery.artworks.length === 0 ? (
              <p className="panel-note">아직 건 작품이 없습니다. 꾸미기를 마친 뒤 "내 전시관"에서 사진을 올려 주세요.</p>
            ) : (
              <>
                <p className="panel-note" role="status">
                  {selectedArtwork
                    ? `「${selectedArtwork.title || '제목 없음'}」을(를) 걸 자리를 누르세요. 작품이 있는 자리를 누르면 서로 자리가 바뀝니다.`
                    : `옮길 작품을 누르세요. ${view === 'top' ? '바닥의 카드나 아래 목록에서 고를 수 있습니다.' : '벽의 액자나 아래 목록에서 고를 수 있습니다.'}`}
                </p>
                <div className="decor-works" role="group" aria-label="작품">
                  {ordered.map((a) => (
                    <button
                      type="button"
                      key={a.id}
                      className={a.id === selected ? 'decor-work selected' : 'decor-work'}
                      aria-pressed={a.id === selected}
                      aria-label={`${a.title || '제목 없음'} — ${SLOT_NAMES[draft.slots[a.id]] ?? ''}`}
                      title={a.title}
                      onClick={() => game.selectDecorArtwork(a.id === selected ? null : a.id)}
                    >
                      <img src={a.imageUrl} alt="" loading="lazy" />
                      <i>{(draft.slots[a.id] ?? 0) + 1}</i>
                    </button>
                  ))}
                </div>
                <div className="decor-slots" role="group" aria-label="걸 자리">
                  {SLOT_NAMES.map((name, i) => {
                    const occupant = artworkAt(draft, i);
                    return (
                      <button
                        type="button"
                        key={name}
                        className={occupant && occupant === selected ? 'selected' : occupant ? 'taken' : ''}
                        aria-label={`${i + 1}번 자리 ${name}${occupant ? ' (작품 있음)' : ' (비어 있음)'}`}
                        title={name}
                        // 고른 작품이 없을 때 빈 자리는 누를 것이 없다
                        disabled={!selected && !occupant}
                        onClick={() => game.pickDecorSlot(i)}
                      >
                        {i + 1}
                      </button>
                    );
                  })}
                </div>
              </>
            )}
          </>
        )}

        {tab === 'frame' && (
          <div className="decor-options" role="radiogroup" aria-label="액자 스타일">
            <button type="button" role="radio" aria-checked={!draft.frameStyle} className={!draft.frameStyle ? 'decor-option selected' : 'decor-option'} onClick={() => change('frameStyle', null)}>
              <i className="frame-chip" style={{ borderColor: theme.frame.color, background: theme.frame.mat }} />
              테마 기본
            </button>
            {FRAME_STYLES.map((id) => (
              <button type="button" key={id} role="radio" aria-checked={draft.frameStyle === id} className={draft.frameStyle === id ? 'decor-option selected' : 'decor-option'} onClick={() => change('frameStyle', id)}>
                <i className="frame-chip" style={{ borderColor: FRAME_STYLE_SETTINGS[id].frame.color, background: FRAME_STYLE_SETTINGS[id].frame.mat }} />
                {FRAME_STYLE_SETTINGS[id].name}
              </button>
            ))}
          </div>
        )}

        {tab === 'wall' && (
          <>
            <button type="button" role="radio" aria-checked={!draft.wallColor} className={!draft.wallColor ? 'decor-option selected' : 'decor-option'} onClick={() => change('wallColor', null)}>
              <i className="color-chip" style={{ background: theme.wall.color }} />
              테마 기본 ({theme.name})
            </button>
            <div className="swatches" role="radiogroup" aria-label="벽 색">
              {WALL_COLORS.map((c) => (
                <button
                  type="button"
                  key={c}
                  role="radio"
                  aria-checked={draft.wallColor === c}
                  aria-label={`벽 색 ${c}`}
                  className={draft.wallColor === c ? 'swatch selected' : 'swatch'}
                  style={{ background: c }}
                  onClick={() => change('wallColor', c)}
                />
              ))}
            </div>
          </>
        )}

        {tab === 'floor' && (
          <div className="decor-options" role="radiogroup" aria-label="바닥 스타일">
            <button type="button" role="radio" aria-checked={!draft.floorStyle} className={!draft.floorStyle ? 'decor-option selected' : 'decor-option'} onClick={() => change('floorStyle', null)}>
              <i className="color-chip" style={{ background: theme.floor.color }} />
              테마 기본
            </button>
            {FLOOR_STYLES.map((id) => (
              <button type="button" key={id} role="radio" aria-checked={draft.floorStyle === id} className={draft.floorStyle === id ? 'decor-option selected' : 'decor-option'} onClick={() => change('floorStyle', id)}>
                <i className="color-chip" style={{ background: FLOOR_STYLE_SETTINGS[id].swatch }} />
                {FLOOR_STYLE_SETTINGS[id].name}
              </button>
            ))}
          </div>
        )}
      </div>

      <footer>
        <p className="decor-hint">{VIEWS.find((v) => v.id === view)?.hint}</p>
        {error && user && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        {!user && (
          <p className="form-error" role="alert">
            로그인이 풀렸습니다. 바꾼 내용은 화면에 남아 있으니{' '}
            <button type="button" className="link" onClick={() => game.setPanel('my')}>
              다시 로그인
            </button>
            한 뒤 저장해 주세요.
          </p>
        )}
        {notice && !dirty && (
          <p className="form-notice" role="status">
            {notice}
          </p>
        )}
        {leaving ? (
          <>
            <p className="form-error" role="alert">
              저장하지 않은 변경이 있습니다.
            </p>
            <div className="row">
              <button
                type="button"
                className="primary"
                disabled={busy}
                onClick={() =>
                  void save().then((ok) => {
                    setLeaving(false);
                    if (ok) useGame.getState().endDecor();
                  })
                }
              >
                저장하고 나가기
              </button>
              <button type="button" className="danger" disabled={busy} onClick={() => game.endDecor()}>
                버리고 나가기
              </button>
              <button type="button" disabled={busy} onClick={() => setLeaving(false)}>
                계속 꾸미기
              </button>
            </div>
          </>
        ) : (
          <div className="row">
            <button type="button" className="primary" disabled={busy || !dirty} onClick={() => void save()}>
              {busy ? '저장하는 중…' : dirty ? '저장' : '저장됨'}
            </button>
            <button type="button" disabled={busy || !dirty} onClick={() => game.setDecorDraft(draftOf(gallery))}>
              되돌리기
            </button>
            <button type="button" disabled={busy} onClick={leave}>
              나가기
            </button>
          </div>
        )}
      </footer>
    </aside>
  );
}
