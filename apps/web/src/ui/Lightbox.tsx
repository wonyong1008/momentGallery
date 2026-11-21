import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { ARTWORK_STATUS_NAMES, artworkImageUrl, REPORT_DETAIL_MAX, REPORT_REASON_NAMES, REPORT_REASONS, youtubeWatchUrl, type ReportReason } from '@gallery-town/shared';
import { useAuth } from '../api/auth';
import { api, ApiError } from '../api/client';
import { stepLightbox } from '../game/controls';
import { useGame } from '../store';
import { ArtworkStats, CommentThread, useArtworkSocial } from './Social';
import { VideoPlayer } from './VideoPlayer';

/**
 * 작품 확대 보기. 사진은 큰 이미지를, 영상 작품은 YouTube 의 공식 플레이어를 보여 준다 (D-124).
 * 제목·좋아요·댓글·조회 수·신고·이전/다음은 유형과 관계없이 같다.
 */
export function Lightbox() {
  const lightbox = useGame((s) => s.lightbox);
  const close = useGame((s) => s.closeLightbox);
  const me = useAuth((s) => s.user);
  const source = useGame((s) => s.gallerySource);
  const [reporting, setReporting] = useState(false);
  // 댓글은 처음부터 펼치지 않는다 — 말풍선(댓글 수)을 눌러야 패널이 열린다. 작품을 넘겨도 열어 둔 채로 두고, 확대 보기를 닫으면 접는다
  const [commentsOpen, setCommentsOpen] = useState(false);
  const artworkId = lightbox?.artwork.id;
  const galleryId = lightbox?.gallery.id;
  const ownerKey = lightbox?.gallery.ownerKey;

  // 확대 보기를 연 것을 알린다 (artwork_expand, D-108). 다음 작품으로 넘기면 그 작품의 것도. 주인·예시 데이터는 알리지 않는다
  // 조회 수에 방금 연 것까지 담기도록, 확대 이벤트의 답을 받은 뒤에 좋아요·댓글·조회 수를 읽는다 (주인은 이벤트가 없어 바로 읽는다)
  const [announced, setAnnounced] = useState<string | null>(null);
  useEffect(() => {
    setReporting(false);
    if (!artworkId || !galleryId || source !== 'server') return;
    if (useAuth.getState().user?.ownerKey === ownerKey) {
      setAnnounced(artworkId);
      return;
    }
    let alive = true;
    void api
      .event({ type: 'artwork_expand', galleryId, artworkId })
      .catch(() => {})
      .finally(() => alive && setAnnounced(artworkId));
    return () => {
      alive = false;
    };
  }, [artworkId, galleryId, ownerKey, source]);
  useEffect(() => {
    if (!artworkId) setCommentsOpen(false);
  }, [artworkId]);
  // 좋아요·댓글·조회 수 (서버의 전시관일 때만. 예시 데이터에는 없다)
  const [social, setSocial] = useArtworkSocial(announced === artworkId ? artworkId : undefined, source === 'server');
  // 영상: 플레이어가 실제로 재생을 시작하면 한 번 알린다 (video_play, D-125). 패널을 연 것(artwork_expand)과 다른 이벤트다.
  // 주인·예시 데이터는 알리지 않는다. 집계에 들어갔으면 화면의 재생 수도 하나 올린다
  const reportPlay = useCallback(() => {
    if (!artworkId || !galleryId || source !== 'server' || useAuth.getState().user?.ownerKey === ownerKey) return;
    void api
      .event({ type: 'video_play', galleryId, artworkId })
      .then((r) => r.counted && setSocial((s) => (s && s.artworkId === artworkId && s.playCount !== undefined ? { ...s, playCount: s.playCount + 1 } : s)))
      .catch(() => {});
  }, [artworkId, galleryId, ownerKey, source, setSocial]);

  if (!lightbox) return null;
  const { artwork, gallery } = lightbox;
  const index = gallery.artworks.findIndex((a) => a.id === artwork.id);
  const many = gallery.artworks.length > 1;
  const mine = Boolean(me) && me?.ownerKey === gallery.ownerKey;
  const status = artwork.status ?? 'active';
  // 댓글을 받지 않는 전시관에서는 주인에게만 댓글 수·패널을 보여 준다 (남아 있는 댓글을 관리할 수 있게)
  const showComments = Boolean(social && (social.commentsEnabled || mine));
  const paneOpen = commentsOpen && showComments;
  // 영상 작품 (삭제 처리된 영상은 주인에게도 영상 ID 가 오지 않아 빈 액자 그림으로 보인다)
  const video = artwork.kind === 'youtube' ? artwork.video : undefined;

  return (
    <div className="lightbox" role="dialog" aria-modal="true" aria-label={artwork.title} onClick={close}>
      <div className={['lightbox-frame', paneOpen ? 'with-comments' : '', video ? 'video' : ''].filter(Boolean).join(' ')} onClick={(e) => e.stopPropagation()}>
        <figure className={reporting ? 'lightbox-body reporting' : 'lightbox-body'}>
          {video ? (
            // key: 다른 영상으로 넘기면 앞의 플레이어를 멈추고 없앤 뒤 새로 만든다. 한 번에 하나만 있다
            <VideoPlayer key={artwork.id} videoId={video.videoId} title={artwork.title} onPlay={reportPlay} />
          ) : (
            // key: 다음 작품으로 넘길 때 이전 이미지가 잠깐 남아 보이지 않게 한다
            // 크게 볼 때만 가장 큰 파일을 받는다. 받는 동안에는 이미 받아 둔 작은 파일을 깔아 둔다
            <img key={artwork.id} src={artworkImageUrl(artwork.imageUrl, 'full')} alt={artwork.title} style={{ background: `center / contain no-repeat url("${artworkImageUrl(artwork.imageUrl, 'thumb')}")` }} />
          )}
          <figcaption>
            <div>
              <h2>{artwork.title}</h2>
              <p>{artwork.description}</p>
              {video && (
                // 영상의 출처와 권리: 전시관 주인의 것이라고 보이지 않게 하고, 원본으로 가는 길을 둔다 (D-126)
                <p className="video-source">
                  <span>YouTube 영상</span> 전시관 주인이 YouTube 에 공개된 영상을 걸어 둔 것으로, 영상의 권리는 올린 채널에 있습니다.{' '}
                  <a href={youtubeWatchUrl(video.videoId)} target="_blank" rel="noopener">
                    YouTube 에서 보기 ↗
                  </a>
                </p>
              )}
              {social && social.artworkId === artwork.id && (
                <ArtworkStats social={social} onChange={setSocial} writable={status === 'active'} showComments={showComments} commentsOpen={paneOpen} onToggleComments={() => setCommentsOpen((v) => !v)} />
              )}
              {video && social && social.artworkId === artwork.id && <p className="video-metrics-note">좋아요·댓글·조회·재생 수는 Gallery Town 안에서 센 것입니다. YouTube 의 수와는 별개입니다.</p>}
              {mine && status !== 'active' && <ModerationNotice status={status} reason={artwork.moderationReason ?? null} />}
              <small>
                {gallery.isOperator ? '큐레이터 전시 · ' : ''}
                {gallery.title} · {index + 1} / {gallery.artworks.length}
              </small>
              {reporting && <ReportForm artworkId={artwork.id} onDone={() => setReporting(false)} />}
            </div>
            <div className="lightbox-actions">
              {many && (
                <>
                  <button type="button" onClick={() => stepLightbox(-1)} aria-label="이전 작품">
                    ←
                  </button>
                  <button type="button" onClick={() => stepLightbox(1)} aria-label="다음 작품">
                    →
                  </button>
                </>
              )}
              {/* 신고: 서버의 전시관이고 내 작품이 아닐 때 (로그인·인증은 누른 뒤 안내) */}
              {source === 'server' && !mine && !reporting && (
                <button type="button" className="quiet" onClick={() => setReporting(true)}>
                  신고
                </button>
              )}
              <button type="button" className="primary" onClick={close}>
                닫기
              </button>
            </div>
          </figcaption>
        </figure>
        {paneOpen && social && (
          <aside className="comments-pane" aria-label="댓글">
            {/* 안쪽을 따로 띄워 둔다: 댓글이 많아도 패널이 작품 상자보다 길어지지 않고 목록만 스크롤된다 */}
            <div className="comments-pane-inner">
              <header>
                <h3>
                  댓글 <span>{social.commentCount}</span>
                </h3>
                <button type="button" onClick={() => setCommentsOpen(false)} aria-label="댓글 닫기">
                  ✕
                </button>
              </header>
              {/* key: 다음 작품으로 넘기면 그 작품의 댓글을 새로 읽는다 */}
              <CommentThread
                key={artwork.id}
                kind="artwork"
                targetId={artwork.id}
                isOwner={mine}
                writable={status === 'active'}
                onTotal={(total) => setSocial((s) => (s && s.artworkId === artwork.id && s.commentCount !== total ? { ...s, commentCount: total } : s))}
                onProfile={(handle) => {
                  close();
                  useGame.getState().openProfile(handle);
                }}
              />
            </div>
          </aside>
        )}
      </div>
    </div>
  );
}

/** 주인에게만: 이 작품이 다른 사람에게 보이지 않는 이유 */
function ModerationNotice({ status, reason }: { status: 'owner_hidden' | 'admin_hidden' | 'removed'; reason: string | null }) {
  const text =
    status === 'owner_hidden'
      ? '내가 숨긴 작품입니다. 다른 사람에게는 보이지 않습니다. 내 전시관 패널에서 다시 공개할 수 있습니다.'
      : status === 'admin_hidden'
        ? '운영팀이 이 작품을 숨겼습니다. 다른 사람에게 보이지 않으며 직접 다시 공개할 수 없습니다.'
        : '운영팀이 이 작품을 삭제 처리했습니다. 누구에게도 보이지 않습니다. 내 전시관 패널에서 지울 수 있습니다.';
  return (
    <p className="moderation-notice" role="note">
      <b>{ARTWORK_STATUS_NAMES[status]}</b> {text}
      {reason && status !== 'owner_hidden' && <span> 사유: {reason}</span>}
    </p>
  );
}

function ReportForm({ artworkId, onDone }: { artworkId: string; onDone: () => void }) {
  const user = useAuth((s) => s.user);
  const [reason, setReason] = useState<ReportReason>('copyright');
  const [detail, setDetail] = useState('');
  const [state, setState] = useState<{ kind: 'idle' | 'sending' | 'sent' } | { kind: 'error'; message: string }>({ kind: 'idle' });

  if (!user) return <p className="report-box">로그인한 회원만 신고할 수 있습니다. 광장의 "내 전시관" 에서 로그인해 주세요.</p>;
  if (!user.emailVerified) return <p className="report-box">이메일 인증을 마친 뒤에 신고할 수 있습니다.</p>;
  if (state.kind === 'sent')
    return (
      <p className="report-box" role="status">
        신고를 받았습니다. 운영팀이 검토한 뒤 조치합니다. 신고만으로 작품이 바로 숨겨지지는 않습니다.{' '}
        <button type="button" className="link" onClick={onDone}>
          닫기
        </button>
      </p>
    );

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setState({ kind: 'sending' });
    try {
      await api.reportArtwork(artworkId, { reason, detail });
      setState({ kind: 'sent' });
    } catch (err) {
      setState({ kind: 'error', message: err instanceof ApiError ? err.message : '신고를 보내지 못했습니다.' });
    }
  };

  return (
    <form className="report-box" onSubmit={(e) => void submit(e)}>
      <label>
        신고 사유
        <select value={reason} onChange={(e) => setReason(e.target.value as ReportReason)}>
          {REPORT_REASONS.map((r) => (
            <option key={r} value={r}>
              {REPORT_REASON_NAMES[r]}
            </option>
          ))}
        </select>
      </label>
      <label>
        설명 (선택)
        <textarea rows={2} maxLength={REPORT_DETAIL_MAX} value={detail} onChange={(e) => setDetail(e.target.value)} placeholder="운영팀이 확인할 수 있게 적어 주세요" />
      </label>
      {state.kind === 'error' && (
        <p className="form-error" role="alert">
          {state.message}
        </p>
      )}
      <div className="report-actions">
        <button type="button" onClick={onDone}>
          취소
        </button>
        <button type="submit" className="primary" disabled={state.kind === 'sending'}>
          신고 보내기
        </button>
      </div>
    </form>
  );
}
