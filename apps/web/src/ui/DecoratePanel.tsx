// 내 전시관 꾸미기 모드의 화면: 들어가는 버튼, 카메라 전환, 액자 크기·자리, 액자 스타일·벽·바닥 고르기, 저장.
// 바꾼 내용은 저장하기 전까지 이 화면에만 있고(store 의 decor.draft), 저장하면 서버의 gallery_layouts(JSONB)에 들어간다.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useBlocker } from 'react-router-dom';
import { artworkImageUrl, FLOOR_STYLES, FRAME_SIZES, FRAME_SIZE_SPECS, FRAME_STYLES, heightRange, placementIssueText, WALL_COLORS, WALL_IDS, type GalleryDecor, type UserDto } from '@gallery-town/shared';
import { useAuth } from '../api/auth';
import { api, ApiError } from '../api/client';
import { upsertGallery } from '../data/galleries';
import type { Gallery } from '../data/types';
import { aspectOf } from '../game/artworkAspects';
import { draftOf, isDirty, layoutRequestOf, moveFrameToWall, resizeFrame, setDecorItem, spotsFor, type DecorView } from '../game/decorate';
import { input } from '../game/input';
import { FRAME_SIZE_NAMES, WALL_DIRECTIONS, WALL_NAMES } from '../game/layouts/galleryLayout';
import { FLOOR_STYLE_SETTINGS, FRAME_STYLE_SETTINGS, GALLERY_THEMES } from '../scenes/galleryThemes';
import { cancelLoading } from '../loadingState';
import { useGame, type DecorState } from '../store';
import { FURNITURE_TABS, FurnitureTab } from './FurniturePanel';
import { FURNITURE_SPECS, type FurnitureGroup } from '@gallery-town/shared';

/**
 * 이 전시관을 꾸밀 수 있는지: 주인이고 이메일 인증을 마쳤어야 한다.
 * 화면에서 버튼을 보여 줄지 정하는 용도이고, 서버가 저장할 때 같은 조건을 다시 확인한다.
 */
export function canDecorate(gallery: Gallery, user: UserDto | null): boolean {
  return Boolean(user && user.emailVerified && gallery.ownerKey === user.ownerKey && !gallery.isOperator);
}

/**
 * 꾸미기 모드의 시작과 끝을 지금 있는 곳에 맞춘다 (App 에서 한 번 부른다).
 * - "내 전시관" 패널에서 꾸미기를 누르고 그 전시관에 도착하면 모드를 연다.
 * - 다른 곳으로 가면 모드를 끝낸다. 저장하지 않은 변경이 있으면 꾸미기 패널이 먼저 이동을 막고 묻는다 (DecoratePanel 의 useBlocker).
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

type Tab = 'frame' | 'surface' | FurnitureGroup;
const TABS: { id: Tab; label: string }[] = [
  { id: 'frame', label: '액자' },
  { id: 'surface', label: '벽·바닥' },
  { id: 'furniture', label: FURNITURE_TABS.furniture.label },
  { id: 'light', label: FURNITURE_TABS.light.label },
  { id: 'decor', label: FURNITURE_TABS.decor.label },
];
const VIEWS: { id: DecorView; label: string; hint: string }[] = [
  { id: 'top', label: '위에서 보기', hint: '끌어서 화면 이동 · 휠이나 두 손가락으로 확대 · 고른 작품의 카드나 고른 가구를 끌면 옮겨집니다' },
  { id: 'free', label: '둘러보기', hint: '끌어서 돌려 보기 · 이동 키나 조이스틱으로 움직이기 · 고른 액자나 가구를 끌면 옮겨집니다' },
];
/** 버튼으로 조금 옮길 때의 간격 (m): 벽을 따라, 위아래 */
const NUDGE_ALONG = 0.25;
const NUDGE_UP = 0.1;
const ROW_NAMES = ['아랫줄', '가운뎃줄', '윗줄'];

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

/**
 * 고른 작품의 액자: 크기, 걸린 벽, 위치(조금씩 옮기기), 이 작품만의 액자 스타일, 다른 작품과 자리 바꾸기.
 * 안 되는 것은 왜 안 되는지 보여 준다. 다른 작품을 밀어내거나 덮어쓰지 않는다.
 */
function FrameEditor({ gallery, decor }: { gallery: Gallery; decor: DecorState }) {
  const { draft, selected, features, pendingSize, swapping, issue } = decor;
  const artwork = gallery.artworks.find((a) => a.id === selected);
  const frame = selected ? draft.frames[selected] : undefined;
  if (!artwork || !frame) return null;
  const game = useGame.getState();
  const aspect = aspectOf(artwork.id);
  const titleOf = (id: string) => gallery.artworks.find((a) => a.id === id)?.title || '제목 없음';
  const theme = GALLERY_THEMES[gallery.interiorTheme] ?? GALLERY_THEMES.white;
  const galleryFrame = draft.frameStyle ? FRAME_STYLE_SETTINGS[draft.frameStyle].frame : theme.frame;

  const sizes = FRAME_SIZES.map((size) => {
    const here = !resizeFrame(draft, artwork.id, size, features, aspect).issue;
    return { size, here, anywhere: here || spotsFor(draft, artwork.id, features, { size, aspect }).length > 0 };
  });
  const walls = WALL_IDS.map((wallId) => ({ wallId, ok: wallId === frame.wallId || !moveFrameToWall(draft, artwork.id, wallId, features, aspect).issue }));
  const spotCount = spotsFor(draft, artwork.id, features, { size: pendingSize ?? undefined, aspect }).length;
  const height = heightRange(frame.size, aspect ?? frame.aspect);
  const rows = FRAME_SIZE_SPECS[frame.size].rows;
  const [toMin, toMax] = WALL_DIRECTIONS[frame.wallId];
  const blockedOther = issue?.blocked && issue.blocked !== artwork.id ? `「${titleOf(issue.blocked)}」을(를) 이 자리에 걸 수 없습니다. ` : '';

  return (
    <section className="decor-frame" aria-label="고른 작품의 액자">
      <div className="decor-frame-head">
        <img src={artworkImageUrl(artwork.imageUrl, 'thumb')} alt="" />
        <div>
          <strong>{artwork.title || '제목 없음'}</strong>
          <span>
            {WALL_NAMES[frame.wallId]} · {FRAME_SIZE_NAMES[frame.size].name} 크기
          </span>
        </div>
        <button type="button" className="decor-close" aria-label="고르기 취소" title="고르기 취소" onClick={() => game.selectDecorArtwork(null)}>
          ✕
        </button>
      </div>

      <div className="decor-field">
        <span id="decor-size">크기</span>
        <div className="decor-seg" role="radiogroup" aria-labelledby="decor-size">
          {sizes.map(({ size, here, anywhere }) => (
            <button
              type="button"
              key={size}
              role="radio"
              aria-checked={frame.size === size}
              className={frame.size === size ? 'selected' : pendingSize === size ? 'pending' : ''}
              disabled={!anywhere && frame.size !== size}
              title={!anywhere ? '이 크기를 걸 수 있는 빈 벽이 없습니다' : here ? FRAME_SIZE_NAMES[size].summary : '지금 자리에는 맞지 않습니다. 누르면 걸 수 있는 자리를 보여 줍니다'}
              onClick={() => game.requestDecorSize(size)}
            >
              {FRAME_SIZE_NAMES[size].name}
            </button>
          ))}
        </div>
      </div>

      <div className="decor-field">
        <span id="decor-wall">벽</span>
        <div className="decor-seg" role="radiogroup" aria-labelledby="decor-wall">
          {walls.map(({ wallId, ok }) => (
            <button
              type="button"
              key={wallId}
              role="radio"
              aria-checked={frame.wallId === wallId}
              className={frame.wallId === wallId ? 'selected' : ''}
              disabled={!ok}
              title={ok ? `${WALL_NAMES[wallId]}으로 옮기기` : `${WALL_NAMES[wallId]}에는 이 크기를 걸 빈 자리가 없습니다`}
              onClick={() => frame.wallId !== wallId && game.moveDecorToWall(wallId)}
            >
              {WALL_NAMES[wallId].replace(' 벽', '')}
            </button>
          ))}
        </div>
      </div>

      <div className="decor-field">
        <span id="decor-move">위치</span>
        <div className="decor-seg wrap" role="group" aria-labelledby="decor-move">
          <button type="button" onClick={() => game.nudgeDecor(-NUDGE_ALONG, 0)} aria-label={`${toMin}으로 조금 옮기기`}>
            ◀ {toMin}
          </button>
          <button type="button" onClick={() => game.nudgeDecor(NUDGE_ALONG, 0)} aria-label={`${toMax}으로 조금 옮기기`}>
            {toMax} ▶
          </button>
          <button type="button" onClick={() => game.moveDecorTo({ x: 0 })} disabled={frame.position.x === 0} title="벽의 한가운데로">
            벽 가운데
          </button>
          {rows.length > 1 ? (
            rows.map((y, i) => (
              <button type="button" key={y} className={frame.position.y === y ? 'selected' : ''} aria-pressed={frame.position.y === y} onClick={() => game.moveDecorTo({ y })}>
                {ROW_NAMES[i] ?? `${y}m`}
              </button>
            ))
          ) : (
            <>
              <button type="button" onClick={() => game.nudgeDecor(0, NUDGE_UP)} disabled={frame.position.y >= height.max} aria-label="위로 조금 옮기기">
                ▲ 위
              </button>
              <button type="button" onClick={() => game.nudgeDecor(0, -NUDGE_UP)} disabled={frame.position.y <= height.min} aria-label="아래로 조금 옮기기">
                ▼ 아래
              </button>
            </>
          )}
        </div>
      </div>

      <div className="decor-field">
        <span id="decor-own-frame">액자</span>
        <div className="decor-seg wrap" role="radiogroup" aria-labelledby="decor-own-frame">
          <button type="button" role="radio" aria-checked={!frame.frameStyle} className={!frame.frameStyle ? 'selected' : ''} title="전시관의 액자 스타일을 따릅니다" onClick={() => game.setDecorFrameStyle(null)}>
            <i className="frame-chip" style={{ borderColor: galleryFrame.color, background: galleryFrame.mat }} />
            전시관 기본
          </button>
          {FRAME_STYLES.map((id) => (
            <button type="button" key={id} role="radio" aria-checked={frame.frameStyle === id} className={frame.frameStyle === id ? 'selected' : ''} onClick={() => game.setDecorFrameStyle(id)}>
              <i className="frame-chip" style={{ borderColor: FRAME_STYLE_SETTINGS[id].frame.color, background: FRAME_STYLE_SETTINGS[id].frame.mat }} />
              {FRAME_STYLE_SETTINGS[id].name}
            </button>
          ))}
        </div>
      </div>

      {gallery.artworks.length > 1 && (
        <button type="button" className={swapping ? 'decor-swap selected' : 'decor-swap'} aria-pressed={swapping} onClick={() => game.toggleDecorSwap()}>
          {swapping ? '자리를 바꿀 작품을 누르세요 (취소하려면 다시 누르기)' : '다른 작품과 자리 바꾸기'}
        </button>
      )}

      {issue ? (
        <IssueNote>
          {blockedOther}
          {placementIssueText(issue, titleOf)}
          {pendingSize && (spotCount > 0 ? ` 「${FRAME_SIZE_NAMES[pendingSize].name}」 크기를 걸 수 있는 초록색 자리 ${spotCount}곳 중 하나를 눌러 주세요.` : ` 「${FRAME_SIZE_NAMES[pendingSize].name}」 크기를 걸 수 있는 빈 자리가 없습니다. 다른 작품을 먼저 옮기거나 줄여 주세요.`)}
        </IssueNote>
      ) : (
        <p className="decor-status" role="status">
          걸 수 있는 자리입니다. {spotCount > 0 ? `초록색 자리 ${spotCount}곳을 누르거나 액자를 끌어서 옮길 수 있습니다.` : '옮길 수 있는 다른 빈 자리는 없습니다.'}
        </p>
      )}
    </section>
  );
}

/**
 * 걸 수 없는 이유. 패널이 스크롤되는 작은 화면에서는 이 문장이 아래로 숨어 버튼을 눌러도 아무 일이 없는 것처럼 보였다 —
 * 문장이 바뀔 때마다 보이는 곳까지 패널을 움직인다
 */
function IssueNote({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLParagraphElement>(null);
  const shown = useRef<string | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el || el.textContent === shown.current) return;
    shown.current = el.textContent;
    el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  });
  return (
    <p ref={ref} className="decor-status blocked" role="alert">
      {children}
    </p>
  );
}

export function DecoratePanel({ gallery }: { gallery: Gallery }) {
  const decor = useGame((s) => (s.decor?.galleryId === gallery.id ? s.decor : null));
  const user = useAuth((s) => s.user);
  const [tab, setTab] = useState<Tab>('frame');
  // 3D 화면에서 작품이나 가구를 고르면 그것을 고치는 탭으로 넘어간다
  const pickedArtwork = decor?.selected ?? null;
  const pickedFurniture = decor?.placing?.item.type ?? decor?.draft.furniture.find((f) => f.id === decor.furnitureSelected)?.type ?? null;
  useEffect(() => {
    if (pickedArtwork) setTab('frame');
  }, [pickedArtwork]);
  useEffect(() => {
    if (pickedFurniture) setTab(FURNITURE_SPECS[pickedFurniture].group);
  }, [pickedFurniture]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [leaving, setLeaving] = useState(false);
  const panel = useRef<HTMLElement>(null);
  useReportInsets(panel);

  const dirty = Boolean(decor && isDirty(decor.draft, gallery));
  // 저장하지 않은 변경이 있으면 다른 곳으로 가는 이동(브라우저 뒤로 가기, 다른 전시관·광장으로 가기)을 붙잡아 두고 먼저 묻는다.
  const blocker = useBlocker(({ currentLocation, nextLocation }) => dirty && currentLocation.pathname !== nextLocation.pathname);
  const blocked = blocker.state === 'blocked';
  useEffect(() => {
    // 이동하려고 로딩 화면을 띄우던 중이었으면 내린다 (이동이 붙잡혔다).
    if (blocked) cancelLoading();
  }, [blocked]);
  // 저장을 기다린 뒤에 부르는 함수들이 그때의 상태를 보도록 최신 값을 따로 들고 있는다.
  const latestBlocker = useRef(blocker);
  latestBlocker.current = blocker;

  if (!decor) return null;
  const { draft, selected, view } = decor;
  const game = useGame.getState();
  const theme = GALLERY_THEMES[gallery.interiorTheme] ?? GALLERY_THEMES.white;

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
  /** 묻는 중이던 것을 끝낸다: 붙잡아 둔 이동이 있으면 보내고(그러면 모드가 끝난다), 없으면 모드만 끝낸다 */
  const finishLeaving = () => {
    setLeaving(false);
    const held = latestBlocker.current;
    if (held.state === 'blocked') held.proceed();
    else useGame.getState().endDecor();
  };
  const stay = () => {
    setLeaving(false);
    const held = latestBlocker.current;
    if (held.state === 'blocked') held.reset();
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
        {tab === 'frame' && (
          <>
            {gallery.artworks.length === 0 ? (
              <p className="panel-note">아직 건 작품이 없습니다. 꾸미기를 마친 뒤 "내 전시관"에서 사진을 올려 주세요.</p>
            ) : (
              <>
                {selected ? (
                  <FrameEditor gallery={gallery} decor={decor} />
                ) : (
                  <p className="panel-note" role="status">
                    작품을 누르면 크기와 자리를 바꿀 수 있습니다. {view === 'top' ? '바닥의 카드나 아래 목록에서 고르세요.' : '벽의 액자나 아래 목록에서 고르세요.'}
                  </p>
                )}
                <div className="decor-works" role="group" aria-label="작품">
                  {gallery.artworks.map((a) => {
                    const frame = draft.frames[a.id];
                    return (
                      <button
                        type="button"
                        key={a.id}
                        className={a.id === selected ? 'decor-work selected' : 'decor-work'}
                        aria-pressed={a.id === selected}
                        aria-label={`${a.title || '제목 없음'} — ${frame ? `${WALL_NAMES[frame.wallId]}, ${FRAME_SIZE_NAMES[frame.size].name} 크기` : ''}`}
                        title={a.title}
                        onClick={() => game.pickDecorArtwork(a.id)}
                      >
                        <img src={artworkImageUrl(a.imageUrl, 'thumb')} alt="" loading="lazy" />
                        {frame && <i>{FRAME_SIZE_NAMES[frame.size].short}</i>}
                      </button>
                    );
                  })}
                </div>
              </>
            )}
          </>
        )}

        {tab === 'frame' && !selected && (
          <>
            <p className="panel-note">전시관의 모든 액자에 쓰는 스타일입니다. 작품 하나만 다르게 하려면 위에서 그 작품을 고르세요.</p>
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
          </>
        )}

        {tab === 'surface' && (
          <>
            <p className="decor-sub">벽 색</p>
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
            <p className="decor-sub">바닥</p>
            <div className="decor-options" role="radiogroup" aria-label="바닥 스타일">
              <button type="button" role="radio" aria-checked={!draft.floorStyle} className={!draft.floorStyle ? 'decor-option selected' : 'decor-option'} onClick={() => change('floorStyle', null)}>
                <i className="color-chip" style={{ background: theme.floor.color }} />
                테마 기본
              </button>
              {FLOOR_STYLES.map((id) => (
                <button
                  type="button"
                  key={id}
                  role="radio"
                  aria-checked={draft.floorStyle === id}
                  className={draft.floorStyle === id ? 'decor-option selected' : 'decor-option'}
                  onClick={() => change('floorStyle', id)}
                >
                  <i className="color-chip" style={{ background: FLOOR_STYLE_SETTINGS[id].swatch }} />
                  {FLOOR_STYLE_SETTINGS[id].name}
                </button>
              ))}
            </div>
          </>
        )}

        {(tab === 'furniture' || tab === 'light' || tab === 'decor') && <FurnitureTab gallery={gallery} decor={decor} group={tab} />}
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
        {leaving || blocked ? (
          <>
            <p className="form-error" role="alert">
              저장하지 않은 변경이 있습니다. {blocked ? '이대로 나가면 바꾼 내용이 사라집니다.' : ''}
            </p>
            <div className="row">
              <button
                type="button"
                className="primary"
                disabled={busy}
                onClick={() =>
                  void save().then((ok) => {
                    // 저장에 실패하면 나가지 않고 바꾼 내용을 그대로 둔다 (이유는 위에 보인다).
                    if (ok) finishLeaving();
                  })
                }
              >
                {busy ? '저장하는 중…' : '저장하고 나가기'}
              </button>
              <button type="button" className="danger" disabled={busy} onClick={finishLeaving}>
                버리고 나가기
              </button>
              <button type="button" disabled={busy} onClick={stay}>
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
