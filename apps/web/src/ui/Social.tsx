// 소셜 UI: 작품의 좋아요·댓글·조회 수 줄과, 작품 댓글·방명록이 함께 쓰는 글 목록 (D-112~D-118).
// 글은 언제나 글자로만 그린다 (React 가 태그를 풀어 그리지 않는다) — dangerouslySetInnerHTML 을 쓰지 않는다.
// 3D 장면에는 아무것도 더하지 않는다: 댓글은 패널 안에만 있고 공간에 떠다니지 않는다.
import { useCallback, useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import {
  COMMENT_REPORT_REASON_NAMES,
  COMMENT_REPORT_REASONS,
  COMMENT_RULES,
  commentIssue,
  normalizeCommentBody,
  REPORT_DETAIL_MAX,
  type ArtworkSocialDto,
  type CommentDto,
  type CommentKind,
  type CommentReportReason,
} from '@gallery-town/shared';
import { useAuth } from '../api/auth';
import { api, ApiError } from '../api/client';
import { shortCount, timeAgo } from '../game/timeAgo';
import { useGame } from '../store';

const ICONS = {
  heart: 'M12 20.5s-7.5-4.6-7.5-10.2A4.3 4.3 0 0 1 12 7.6a4.3 4.3 0 0 1 7.5 2.7c0 5.6-7.5 10.2-7.5 10.2z',
  bubble: 'M5 5h14a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-6l-4.5 3.5V17H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2z',
  eye: 'M2.5 12s3.5-6.5 9.5-6.5 9.5 6.5 9.5 6.5-3.5 6.5-9.5 6.5S2.5 12 2.5 12z M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z',
  play: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z M10 8.2v7.6l6-3.8z',
} as const;

function Icon({ name }: { name: keyof typeof ICONS }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden>
      <path d={ICONS[name]} />
    </svg>
  );
}

const messageOf = (err: unknown, fallback: string) => (err instanceof ApiError ? err.message : fallback);

/** 로그인 화면으로: 확대 보기·패널을 닫고 "내 전시관" 패널(로그인)을 연다 */
function openLogin(): void {
  const game = useGame.getState();
  game.closeLightbox();
  game.setPanel('my');
}

/**
 * 작품의 좋아요·댓글·조회 수. 서버가 준 값만 보여 주고, 좋아요는 서버의 답을 받은 뒤에 바꾼다
 * (먼저 바꿔 놓고 실패를 숨기지 않는다, D-061).
 */
export function useArtworkSocial(artworkId: string | undefined, enabled: boolean) {
  const userId = useAuth((s) => s.user?.id ?? null);
  const [data, setData] = useState<ArtworkSocialDto | null>(null);
  useEffect(() => {
    setData(null);
    if (!artworkId || !enabled) return;
    let alive = true;
    void api
      .artworkSocial(artworkId)
      .then((d) => alive && setData(d))
      .catch(() => {});
    return () => {
      alive = false;
    };
    // 로그인 상태가 바뀌면 "내가 눌렀는지" 를 다시 받는다
  }, [artworkId, enabled, userId]);
  return [data, setData] as const;
}

interface StatsProps {
  social: ArtworkSocialDto;
  onChange: (next: ArtworkSocialDto) => void;
  /** 정상 공개 작품인지. 숨긴 작품(주인만 본다)에는 좋아요를 누를 수 없다 */
  writable: boolean;
  /** 댓글 수를 보여 줄지 (댓글을 받지 않는 전시관에서는 주인에게만) */
  showComments: boolean;
  commentsOpen: boolean;
  onToggleComments: () => void;
}

/** 하트 + 좋아요 수 · 말풍선 + 댓글 수 · 눈 + 조회 수. 댓글 내용은 말풍선을 눌러야 열린다 */
export function ArtworkStats({ social, onChange, writable, showComments, commentsOpen, onToggleComments }: StatsProps) {
  const user = useAuth((s) => s.user);
  const [pending, setPending] = useState(false);
  const [note, setNote] = useState<{ text: string; login?: boolean } | null>(null);
  useEffect(() => setNote(null), [social.artworkId]);

  const toggleLike = async () => {
    if (!user) {
      setNote({ text: '로그인하면 좋아요를 누를 수 있습니다.', login: true });
      return;
    }
    if (pending) return;
    setPending(true);
    setNote(null);
    try {
      const result = await api.setLike(social.artworkId, !social.liked);
      onChange({ ...social, ...result });
    } catch (err) {
      setNote({ text: messageOf(err, '좋아요를 저장하지 못했습니다.') });
    } finally {
      setPending(false);
    }
  };

  return (
    <div className="art-stats-wrap">
      <div className="art-stats">
        <button
          type="button"
          className={social.liked ? 'stat like on' : 'stat like'}
          onClick={() => void toggleLike()}
          disabled={pending || !writable}
          aria-pressed={social.liked}
          aria-label={`좋아요 ${social.likeCount}개${social.liked ? ' (누름)' : ''}`}
          title={social.liked ? '좋아요 취소' : '좋아요'}
        >
          <Icon name="heart" />
          <span>{shortCount(social.likeCount)}</span>
        </button>
        {showComments && (
          <button type="button" className={commentsOpen ? 'stat on' : 'stat'} onClick={onToggleComments} aria-expanded={commentsOpen} aria-label={`댓글 ${social.commentCount}개 ${commentsOpen ? '닫기' : '보기'}`} title="댓글">
            <Icon name="bubble" />
            <span>{shortCount(social.commentCount)}</span>
          </button>
        )}
        <span className="stat" role="img" aria-label={`조회 ${social.viewCount}회`} title="조회수">
          <Icon name="eye" />
          <span>{shortCount(social.viewCount)}</span>
        </span>
        {/* 영상 작품: 이 전시관에서 재생을 시작한 횟수. YouTube 의 조회수가 아니다 (D-125) */}
        {social.playCount !== undefined && (
          <span className="stat" role="img" aria-label={`Gallery Town 에서 재생 ${social.playCount}회`} title="Gallery Town 에서 재생을 시작한 횟수 (YouTube 조회수와 다릅니다)">
            <Icon name="play" />
            <span>{shortCount(social.playCount)}</span>
          </span>
        )}
      </div>
      {note && (
        <p className="social-note" role="status">
          {note.text}{' '}
          {note.login && (
            <button type="button" className="link" onClick={openLogin}>
              로그인
            </button>
          )}
        </p>
      )}
    </div>
  );
}

const NOUN: Record<CommentKind, { name: string; placeholder: string; empty: string; off: string; offOwner: string }> = {
  artwork: {
    name: '댓글',
    placeholder: '작품을 본 느낌을 남겨 보세요',
    empty: '아직 댓글이 없습니다. 첫 감상을 남겨 보세요.',
    off: '이 전시관은 작품 댓글을 받지 않습니다.',
    offOwner: '작품 댓글을 받지 않는 중입니다. 아래 댓글은 지워지지 않았고 방문자에게만 보이지 않습니다. "내 전시관" 에서 다시 켤 수 있습니다.',
  },
  guestbook: {
    name: '방명록',
    placeholder: '전시관을 둘러본 인사를 남겨 보세요',
    empty: '아직 방명록이 비어 있습니다. 첫 인사를 남겨 보세요.',
    off: '이 전시관은 방명록을 받지 않습니다.',
    offOwner: '방명록을 받지 않는 중입니다. 아래 글은 지워지지 않았고 방문자에게만 보이지 않습니다. "내 전시관" 에서 다시 켤 수 있습니다.',
  },
};

interface ThreadProps {
  kind: CommentKind;
  /** 작품 댓글이면 작품 ID, 방명록이면 전시관 ID */
  targetId: string;
  /** 지금 보는 사람이 이 전시관의 주인인지 (받지 않는 중의 안내를 가른다. 권한은 서버가 정한다) */
  isOwner: boolean;
  /** 글을 남길 수 있는 대상인지 (숨긴 작품이면 false) */
  writable?: boolean;
  /** 보이는 글의 수가 바뀌면 알린다 */
  onTotal?: (total: number) => void;
  /** 작성자의 @아이디를 눌렀을 때 */
  onProfile?: (handle: string) => void;
}

type ThreadState = { status: 'loading' } | { status: 'error'; message: string } | { status: 'ready'; enabled: boolean; items: CommentDto[]; total: number; nextCursor: string | null; more: 'idle' | 'loading' | 'error' };

/**
 * 글 목록 + 쓰기. 처음 한 쪽(최신순)을 읽고 "더 보기"로 다음 쪽을 잇는다.
 * 입력창은 INPUT/TEXTAREA 라 캐릭터 이동 키가 먹지 않는다 (game/controls.ts 의 isTyping), 패널·확대 보기가 열린 동안 이동도 잠겨 있다.
 */
export function CommentThread({ kind, targetId, isOwner, writable = true, onTotal, onProfile }: ThreadProps) {
  const noun = NOUN[kind];
  const user = useAuth((s) => s.user);
  const [state, setState] = useState<ThreadState>({ status: 'loading' });
  const onTotalRef = useRef(onTotal);
  onTotalRef.current = onTotal;
  const total = state.status === 'ready' ? state.total : null;
  useEffect(() => {
    if (total !== null) onTotalRef.current?.(total);
  }, [total]);

  const load = useCallback(() => {
    let alive = true;
    setState({ status: 'loading' });
    void api
      .comments(kind, targetId)
      .then((p) => alive && setState({ status: 'ready', ...p, more: 'idle' }))
      .catch((err: unknown) => alive && setState({ status: 'error', message: messageOf(err, `${noun.name}을 불러오지 못했습니다.`) }));
    return () => {
      alive = false;
    };
  }, [kind, targetId, noun.name]);
  // 로그인 상태가 바뀌면 "내 글인지·지울 수 있는지" 가 달라지므로 다시 읽는다
  useEffect(load, [load, user?.id]);

  const loadMore = async () => {
    if (state.status !== 'ready' || !state.nextCursor || state.more === 'loading') return;
    setState({ ...state, more: 'loading' });
    try {
      const p = await api.comments(kind, targetId, state.nextCursor);
      setState((s) => {
        if (s.status !== 'ready') return s;
        const seen = new Set(s.items.map((c) => c.id));
        return { ...s, items: [...s.items, ...p.items.filter((c) => !seen.has(c.id))], total: p.total, nextCursor: p.nextCursor, more: 'idle' };
      });
    } catch {
      setState((s) => (s.status === 'ready' ? { ...s, more: 'error' } : s));
    }
  };

  const added = (c: CommentDto) => setState((s) => (s.status === 'ready' ? { ...s, items: [c, ...s.items], total: s.total + 1 } : s));
  const removed = (id: string) => setState((s) => (s.status === 'ready' ? { ...s, items: s.items.filter((c) => c.id !== id), total: Math.max(0, s.total - 1) } : s));

  if (state.status === 'loading') return <p className="thread-note">불러오는 중…</p>;
  if (state.status === 'error')
    return (
      <p className="thread-note" role="alert">
        {state.message}{' '}
        <button type="button" className="link" onClick={load}>
          다시 시도
        </button>
      </p>
    );

  // 받지 않는 중: 방문자에게는 안내만, 주인에게는 남아 있는 글과 안내
  if (!state.enabled && !isOwner) return <p className="thread-note">{noun.off}</p>;

  return (
    <div className="thread">
      {!state.enabled && (
        <p className="thread-note warn" role="note">
          {noun.offOwner}
        </p>
      )}
      <ul className="thread-list" aria-label={`${noun.name} ${state.total}개`}>
        {state.items.length === 0 && <li className="thread-note">{state.enabled ? noun.empty : `남아 있는 ${noun.name}이 없습니다.`}</li>}
        {state.items.map((c) => (
          <CommentItem key={c.id} comment={c} onRemoved={removed} onProfile={onProfile} />
        ))}
        {state.nextCursor && (
          <li className="thread-more">
            <button type="button" onClick={() => void loadMore()} disabled={state.more === 'loading'}>
              {state.more === 'loading' ? '불러오는 중…' : state.more === 'error' ? '불러오지 못했습니다 · 다시 시도' : `이전 ${noun.name} 더 보기 (${state.items.length} / ${state.total})`}
            </button>
          </li>
        )}
      </ul>
      {state.enabled && (writable ? <Compose kind={kind} targetId={targetId} onAdded={added} /> : <p className="thread-note">숨겨진 작품에는 댓글을 남길 수 없습니다.</p>)}
    </div>
  );
}

function CommentItem({ comment, onRemoved, onProfile }: { comment: CommentDto; onRemoved: (id: string) => void; onProfile?: (handle: string) => void }) {
  const user = useAuth((s) => s.user);
  const [mode, setMode] = useState<'idle' | 'confirm' | 'deleting' | 'report' | 'reported'>('idle');
  const [error, setError] = useState<string | null>(null);

  const remove = async () => {
    setMode('deleting');
    setError(null);
    try {
      await api.deleteComment(comment.id);
      onRemoved(comment.id);
    } catch (err) {
      // 이미 지워진 글이면 목록에서만 뺀다
      if (err instanceof ApiError && err.status === 404) onRemoved(comment.id);
      else {
        setError(messageOf(err, '지우지 못했습니다.'));
        setMode('idle');
      }
    }
  };

  return (
    <li className="comment">
      <div className="comment-head">
        <strong>{comment.author.nickname}</strong>
        {comment.author.handle &&
          (onProfile ? (
            <button type="button" className="link handle" onClick={() => onProfile(comment.author.handle!)}>
              @{comment.author.handle}
            </button>
          ) : (
            <span className="handle">@{comment.author.handle}</span>
          ))}
        {comment.byOwner && <i className="owner-badge">전시관 주인</i>}
        <time dateTime={comment.createdAt} title={new Date(comment.createdAt).toLocaleString('ko-KR')}>
          {timeAgo(comment.createdAt)}
        </time>
      </div>
      {/* 글자로만 그린다. 줄바꿈은 CSS(white-space: pre-wrap)로 살린다 */}
      <p className="comment-body">{comment.body}</p>
      <div className="comment-actions">
        {mode === 'idle' && comment.canDelete && (
          <button type="button" className="link" onClick={() => setMode('confirm')}>
            삭제
          </button>
        )}
        {(mode === 'confirm' || mode === 'deleting') && (
          <span role="group" aria-label="삭제 확인">
            {comment.mine ? '내 글을 지울까요?' : '이 글을 지울까요?'}{' '}
            <button type="button" className="link danger" onClick={() => void remove()} disabled={mode === 'deleting'}>
              지우기
            </button>{' '}
            <button type="button" className="link" onClick={() => setMode('idle')} disabled={mode === 'deleting'}>
              취소
            </button>
          </span>
        )}
        {/* 신고: 남의 글에만. 로그인·인증은 누른 뒤 안내 */}
        {mode === 'idle' && !comment.mine && (
          <button type="button" className="link" onClick={() => setMode('report')}>
            신고
          </button>
        )}
        {mode === 'reported' && <span role="status">신고를 받았습니다. 운영팀이 검토합니다.</span>}
        {error && (
          <span className="form-error" role="alert">
            {error}
          </span>
        )}
      </div>
      {mode === 'report' &&
        (!user ? (
          <p className="thread-note">
            로그인한 회원만 신고할 수 있습니다.{' '}
            <button type="button" className="link" onClick={openLogin}>
              로그인
            </button>{' '}
            <button type="button" className="link" onClick={() => setMode('idle')}>
              닫기
            </button>
          </p>
        ) : !user.emailVerified ? (
          <p className="thread-note">
            이메일 인증을 마친 뒤에 신고할 수 있습니다.{' '}
            <button type="button" className="link" onClick={() => setMode('idle')}>
              닫기
            </button>
          </p>
        ) : (
          <CommentReportForm commentId={comment.id} onCancel={() => setMode('idle')} onSent={() => setMode('reported')} />
        ))}
    </li>
  );
}

function CommentReportForm({ commentId, onCancel, onSent }: { commentId: string; onCancel: () => void; onSent: () => void }) {
  const [reason, setReason] = useState<CommentReportReason>('abuse');
  const [detail, setDetail] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setSending(true);
    setError(null);
    try {
      await api.reportComment(commentId, { reason, detail });
      onSent();
    } catch (err) {
      setError(messageOf(err, '신고를 보내지 못했습니다.'));
      setSending(false);
    }
  };
  return (
    <form className="report-box" onSubmit={(e) => void submit(e)}>
      <label>
        신고 사유
        <select value={reason} onChange={(e) => setReason(e.target.value as CommentReportReason)}>
          {COMMENT_REPORT_REASONS.map((r) => (
            <option key={r} value={r}>
              {COMMENT_REPORT_REASON_NAMES[r]}
            </option>
          ))}
        </select>
      </label>
      <label>
        설명 (선택)
        <textarea rows={2} maxLength={REPORT_DETAIL_MAX} value={detail} onChange={(e) => setDetail(e.target.value)} placeholder="운영팀이 확인할 수 있게 적어 주세요" />
      </label>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      <div className="report-actions">
        <button type="button" onClick={onCancel}>
          취소
        </button>
        <button type="submit" className="primary" disabled={sending}>
          신고 보내기
        </button>
      </div>
    </form>
  );
}

function Compose({ kind, targetId, onAdded }: { kind: CommentKind; targetId: string; onAdded: (c: CommentDto) => void }) {
  const noun = NOUN[kind];
  const user = useAuth((s) => s.user);
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!user)
    return (
      <p className="thread-note compose-gate">
        로그인하면 {noun.name}을 남길 수 있습니다.{' '}
        <button type="button" className="link" onClick={openLogin}>
          로그인
        </button>
      </p>
    );
  if (!user.emailVerified) return <p className="thread-note compose-gate">이메일 인증을 마친 뒤에 {noun.name}을 남길 수 있습니다. 가입할 때 받은 메일의 링크를 눌러 주세요.</p>;

  const length = [...text].length;
  const body = normalizeCommentBody(text);
  const submit = async (e?: FormEvent) => {
    e?.preventDefault();
    if (sending) return;
    const issue = commentIssue(body);
    if (issue) {
      setError(issue);
      return;
    }
    setSending(true);
    setError(null);
    try {
      onAdded(await api.postComment(kind, targetId, body));
      setText('');
    } catch (err) {
      setError(messageOf(err, `${noun.name}을 남기지 못했습니다.`));
    } finally {
      setSending(false);
    }
  };
  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    // Ctrl·⌘ + Enter 로 보내기 (Enter 는 줄바꿈). Esc 는 입력을 놓는다 — 그다음 Esc 가 패널을 닫는다
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      void submit();
    } else if (e.key === 'Escape') {
      e.currentTarget.blur();
    }
  };

  return (
    <form className="compose" onSubmit={(e) => void submit(e)}>
      <textarea
        rows={2}
        value={text}
        maxLength={COMMENT_RULES.bodyMax * 2}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={onKeyDown}
        placeholder={noun.placeholder}
        aria-label={`${noun.name} 쓰기`}
        enterKeyHint="enter"
      />
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      <div className="compose-foot">
        <small className={length > COMMENT_RULES.bodyMax ? 'over' : undefined}>
          {length} / {COMMENT_RULES.bodyMax}
        </small>
        <button type="submit" className="primary" disabled={sending || body.length === 0 || length > COMMENT_RULES.bodyMax}>
          {sending ? '남기는 중…' : '남기기'}
        </button>
      </div>
    </form>
  );
}

/**
 * 화면 키보드가 올라와 가린 높이를 CSS 변수 --kb 로 알린다 (visualViewport). 댓글 패널·방명록이 이만큼 위로 올라가
 * 입력창과 "남기기" 버튼이 키보드에 가리지 않는다. 키보드가 없으면 0.
 */
export function useKeyboardInset(): void {
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const root = document.documentElement;
    const update = () => {
      const hidden = window.innerHeight - vv.height - vv.offsetTop;
      // 주소창이 접히는 정도의 작은 차이는 키보드로 보지 않는다
      root.style.setProperty('--kb', hidden > 80 ? `${Math.round(hidden)}px` : '0px');
    };
    update();
    vv.addEventListener('resize', update);
    vv.addEventListener('scroll', update);
    return () => {
      vv.removeEventListener('resize', update);
      vv.removeEventListener('scroll', update);
      root.style.removeProperty('--kb');
    };
  }, []);
}
