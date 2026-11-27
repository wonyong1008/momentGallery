// 로딩·장면 전환 화면 (D-179). 상태는 loadingState.ts 하나이고 여기서는 그리기만 한다.
// 최초 접속의 첫 화면은 index.html 에 있는 요소를 이어 쓴다(ui/loading/splash.ts) — 여기서는 그리지 않는다.
import { useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import { artworkImageUrl } from '@gallery-town/shared';
import { BRAND } from '../../brand/brand';
import { LOAD_ERROR_COPY, messageOf, type LoadErrorKind } from '../../game/loading';
import { cancelTransition, goTo } from '../../game/nav';
import { retryLoading, useLoading, type PosterInfo, type StreetInfo } from '../../loadingState';
import { BrandSymbol } from './BrandLogo';

/** 전시관 내부 테마마다 다른 입장 화면의 벽 색 (전시관 벽을 떠올리게 하는 따뜻한 색) */
const POSTER_WALLS: Record<PosterInfo['theme'], { wall: string; frame: string; ink: string }> = {
  wood: { wall: '#EFE3D3', frame: '#B88A5C', ink: '#44334F' },
  white: { wall: '#F6F1EA', frame: '#E9DFD0', ink: '#44334F' },
  classic: { wall: '#EDE3D6', frame: '#A9824F', ink: '#44334F' },
  dark: { wall: '#E6DDE4', frame: '#5A4A63', ink: '#44334F' },
  concrete: { wall: '#EAE7E3', frame: '#CFC6BA', ink: '#44334F' },
  sage: { wall: '#E6EADF', frame: '#C9B08A', ink: '#44334F' },
  brick: { wall: '#F1E2D8', frame: '#A8704F', ink: '#44334F' },
};
const DEFAULT_WALL = POSTER_WALLS.white;

/** 진행 막대: 값이 있으면 그만큼 채우고(실제 진행률), null 이면 "얼마나 남았는지 모름"으로 흐른다 */
export function LoadingProgress({ value, label }: { value: number | null; label: string }) {
  const style = value === null ? undefined : ({ '--atel-p': String(value) } as CSSProperties);
  return (
    <div
      className={value === null ? 'atel-bar' : 'atel-bar is-determinate'}
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={value === null ? undefined : Math.round(value * 100)}
      style={style}
    >
      <i />
    </div>
  );
}

/** 오래 걸릴 때 나타나는 안내와 빠져나갈 길 */
function SlowNotice() {
  return (
    <p className="loading-slow">
      평소보다 오래 걸리고 있어요.{' '}
      <button type="button" className="loading-link" onClick={() => cancelTransition()}>
        돌아가기
      </button>
    </p>
  );
}

function Frame({ poster }: { poster: PosterInfo | null }) {
  const [failed, setFailed] = useState<string | null>(null);
  const url = poster?.coverImageUrl ? artworkImageUrl(poster.coverImageUrl, 'thumb') : null;
  const show = url && failed !== url;
  return (
    <div className={show ? 'poster-frame' : 'poster-frame empty'}>
      <div className="poster-mat">
        {show ? (
          // 대표 작품: 목록용 작은 파일(거리·광장의 건물이 이미 받은 것)을 다시 쓴다. 비율은 그림 그대로
          <img src={url} alt="" draggable={false} onError={() => setFailed(url)} />
        ) : (
          <BrandSymbol size={84} decorative />
        )}
      </div>
    </div>
  );
}

function GalleryPoster({ poster, message, progress, slow, leaving }: { poster: PosterInfo | null; message: string; progress: number; slow: boolean; leaving: boolean }) {
  const wall = poster ? POSTER_WALLS[poster.theme] ?? DEFAULT_WALL : DEFAULT_WALL;
  const style = { '--poster-wall': wall.wall, '--poster-frame': wall.frame, '--poster-ink': wall.ink } as CSSProperties;
  const eyebrow = poster?.mine ? 'MY ATEL' : poster?.isOperator ? 'ATEL CURATION' : 'ATEL EXHIBITION';
  const owner = poster ? (poster.mine ? '내 전시관' : poster.visibility === 'friends' ? `${poster.ownerName} · 친구 공개 전시` : poster.ownerName) : '';
  return (
    <div className="poster" style={style}>
      <p className="poster-eyebrow">{eyebrow}</p>
      <Frame poster={poster} />
      <div className="poster-text">
        {poster ? (
          <>
            <h1 className="poster-title">{poster.title}</h1>
            <p className="poster-owner">{owner}</p>
            {poster.description && <p className="poster-desc">{poster.description}</p>}
          </>
        ) : (
          // 아직 받지 못한 전시관: 볼 수 있는지 확인되기 전에는 이름도 그림도 보이지 않는다
          <h1 className="poster-title quiet">전시관으로 가는 길</h1>
        )}
      </div>
      <div className="poster-foot">
        <LoadingProgress value={leaving ? 1 : progress} label="전시관을 준비하는 중" />
        <p className="loading-msg">{message}</p>
        {slow && <SlowNotice />}
      </div>
      <button type="button" className="poster-cancel" onClick={() => cancelTransition()}>
        입장 취소
      </button>
    </div>
  );
}

function StreetCard({ street, message, progress, slow, leaving }: { street: StreetInfo | null; message: string; progress: number; slow: boolean; leaving: boolean }) {
  const style = { '--street-color': street?.color ?? 'var(--atel-secondary)' } as CSSProperties;
  return (
    <div className="street-card" style={style}>
      <p className="poster-eyebrow">ATEL STREET</p>
      <i className="street-mark" aria-hidden />
      <h1 className="street-name">{street?.name ?? '전시 거리'}</h1>
      <p className="street-sub">주제가 같은 전시관이 모인 거리</p>
      <div className="poster-foot">
        <LoadingProgress value={leaving ? 1 : progress} label="거리를 준비하는 중" />
        <p className="loading-msg">{message}</p>
        {slow && <SlowNotice />}
      </div>
    </div>
  );
}

/** 짧은 이동: 화면만 잠깐 덮는다. 오래 걸릴 때만(CSS 의 지연) 가는 막대가 나타난다 */
function Veil({ slow }: { slow: boolean }) {
  return (
    <div className="veil-wait">
      <BrandSymbol size={54} decorative />
      <LoadingProgress value={null} label="다음 장면을 준비하는 중" />
      {slow && <SlowNotice />}
    </div>
  );
}

/** 준비하지 못했을 때: 까닭과 다시 시도·돌아갈 길 */
export function LoadingErrorScreen({ error, children }: { error: LoadErrorKind; children?: ReactNode }) {
  const copy = LOAD_ERROR_COPY[error];
  const canGoBack = window.history.length > 1 && error !== 'revoked';
  return (
    <div className="load-error" role="alert">
      <BrandSymbol size={64} decorative />
      <h1>{copy.title}</h1>
      <p>{copy.body}</p>
      <div className="load-error-actions">
        {copy.retry && (
          <button type="button" className="atel-primary" onClick={() => (error === 'scene' ? window.location.reload() : retryLoading(window.location.pathname))}>
            다시 시도
          </button>
        )}
        {canGoBack && (
          <button type="button" onClick={() => window.history.back()}>
            이전 화면으로
          </button>
        )}
        {/* 광장은 언제나 열려 있다 (번들에 들어 있는 예시로도 뜬다) */}
        <button type="button" className={copy.retry ? undefined : 'atel-primary'} onClick={() => (error === 'scene' ? window.location.assign('/') : goTo('/', undefined, { force: true }))}>
          메인 광장으로
        </button>
      </div>
      {children}
      <p className="load-error-brand">
        {BRAND.nameKo} {BRAND.nameEn}
      </p>
    </div>
  );
}

/** 로딩·전환·오류 화면. App 에 하나만 둔다 */
export function LoadingLayer() {
  const phase = useLoading((s) => s.phase);
  const kind = useLoading((s) => s.kind);
  const poster = useLoading((s) => s.poster);
  const street = useLoading((s) => s.street);
  const tasks = useLoading((s) => s.tasks);
  const progress = useLoading((s) => s.progress);
  const slow = useLoading((s) => s.slow);
  const instant = useLoading((s) => s.instant);
  const error = useLoading((s) => s.error);
  const token = useLoading((s) => s.token);

  const active = phase === 'initializing' || phase === 'loading' || phase === 'transitioning';
  // 덮는 화면이 붙은 다음 프레임에 보이게 해야 서서히 덮인다 (바로 덮는 경우는 처음부터 보인다)
  const [shown, setShown] = useState(false);
  useEffect(() => {
    if (!active) {
      setShown(false);
      return;
    }
    const id = window.requestAnimationFrame(() => setShown(true));
    return () => window.cancelAnimationFrame(id);
  }, [active, token]);

  if (phase === 'error' && error) return <LoadingErrorScreen error={error} />;
  if (!active || kind === 'boot') return null;

  const leaving = phase === 'transitioning';
  const message = messageOf(kind, tasks, leaving, Boolean(poster?.mine));
  const cls = ['loading-layer', `kind-${kind}`, instant ? 'instant' : '', shown || instant ? 'on' : '', leaving ? 'leaving' : ''].filter(Boolean).join(' ');
  return (
    <div className={cls} role="status" aria-live="polite" aria-busy={!leaving}>
      {kind === 'gallery' && <GalleryPoster poster={poster} message={message} progress={progress} slow={slow} leaving={leaving} />}
      {kind === 'street' && <StreetCard street={street} message={message} progress={progress} slow={slow} leaving={leaving} />}
      {kind === 'fade' && <Veil slow={slow} />}
    </div>
  );
}
