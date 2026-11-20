// Room 채팅창 (D-150~D-152). PC 는 화면 왼쪽 아래의 접을 수 있는 작은 창, 터치 기기는 말풍선 버튼을 누르면 아래에서 올라오는 패널.
// - 글은 글자로만 그린다 (HTML 로 해석하지 않는다). 긴 글은 줄을 바꾼다.
// - 입력창(INPUT)에 글을 쓰는 동안에는 이동·감상 단축키가 먹지 않는다 (game/controls.ts 의 isTyping). 입력창을 누르면 눌려 있던 이동 키도 놓는다.
// - 작품 확대·영상 감상·꾸미기·다른 패널이 열려 있으면 채팅창을 치운다 (플레이어 위에 아무것도 덮지 않는다). 그동안 온 글은 안 읽은 수로 센다.
// - 보낸 사람·글을 신고하거나 차단할 수 있다 (내 글과 손님의 글은 빼고).
import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { CHAT_REPORT_REASONS, CHAT_RULES, COMMENT_REPORT_REASON_NAMES, type ChatMessage, type ChatReportReason } from '@gallery-town/shared';
import { api, ApiError } from '../api/client';
import { useAuth } from '../api/auth';
import { hideChatFrom, postChat, setChatOpen, useChat, type ChatLine } from '../data/chat';
import { notify, refreshFriends } from '../data/friends';
import { input } from '../game/input';
import { usePresence } from '../net/presence';
import { useGame } from '../store';

const OPEN_KEY = 'gallery-town:chat-open';
// 형식기는 한 번만 만든다 (글마다 toLocaleTimeString 을 부르면 Intl 객체를 새로 만든다)
const TIME_FORMAT = new Intl.DateTimeFormat('ko-KR', { hour: '2-digit', minute: '2-digit' });
const time = (at: number) => TIME_FORMAT.format(at);

export function ChatDock({ touch, place }: { touch: boolean; place: string }) {
  const open = useChat((s) => s.open);
  const unread = useChat((s) => s.unread);
  const lines = useChat((s) => s.lines);
  const online = usePresence((s) => s.status === 'online');
  const instance = usePresence((s) => s.instance);
  const covered = useGame((s) => Boolean(s.lightbox || s.panel || s.decor));

  // PC 에서는 열어 두었던 상태를 기억한다 (이 브라우저에만). 터치 기기는 늘 닫힌 채로 시작한다
  useEffect(() => {
    if (touch) return;
    try {
      if (localStorage.getItem(OPEN_KEY) === '1') setChatOpen(true);
    } catch {
      // 저장소를 쓸 수 없으면 닫힌 채로
    }
  }, [touch]);
  const toggle = (next: boolean) => {
    setChatOpen(next);
    if (!touch) {
      try {
        localStorage.setItem(OPEN_KEY, next ? '1' : '0');
      } catch {
        // 무시
      }
    }
  };

  // 연결이 없고 보인 글도 없으면 띄우지 않는다
  if (covered || (!online && lines.length === 0)) return null;
  if (!open) {
    return (
      <button type="button" className={touch ? 'chat-fab touch glass' : 'chat-fab glass'} onClick={() => toggle(true)} aria-label={unread ? `채팅 열기 (새 메시지 ${unread}개)` : '채팅 열기'}>
        <svg viewBox="0 0 24 24" aria-hidden>
          <path d="M4 5h16v11H9l-5 4z" />
        </svg>
        {!touch && <span>채팅</span>}
        {unread > 0 && <b className="count-badge">{unread > 99 ? '99+' : unread}</b>}
      </button>
    );
  }
  return (
    <section className={touch ? 'chat-dock touch' : 'chat-dock glass'} aria-label="채팅">
      <header>
        <strong>
          {place}
          {online ? ` · ${instance}채널` : ''}
        </strong>
        <button type="button" onClick={() => toggle(false)} aria-label="채팅 접기" title="접기">
          {touch ? '✕' : '–'}
        </button>
      </header>
      <ChatList lines={lines} />
      <ChatInput />
    </section>
  );
}

function ChatList({ lines }: { lines: ChatLine[] }) {
  const ref = useRef<HTMLOListElement>(null);
  const stick = useRef(true);
  // 맨 아래를 보고 있을 때만 새 글을 따라 내려간다 (이전 글을 읽는 중이면 그대로 둔다)
  useLayoutEffect(() => {
    const el = ref.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [lines]);
  return (
    <ol
      className="chat-list"
      ref={ref}
      onScroll={(e) => {
        const el = e.currentTarget;
        stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
      }}
    >
      {lines.map((l) => (l.kind === 'system' ? <li key={l.id} className="chat-system">{l.text}</li> : <ChatItem key={l.id} m={l.m} mine={l.mine} />))}
    </ol>
  );
}

/**
 * 글 한 줄. 새 글이 올 때 이미 있는 줄은 다시 그리지 않는다 — 30명이 대화하는 채널(초당 10건쯤)에서
 * 200줄을 매번 다시 그려 3D 프레임이 끊겼다 (0.17.0 측정: 프레임 p95 32.7ms → 고친 뒤 PROGRESS 참고)
 */
const ChatItem = memo(function ChatItem({ m, mine }: { m: ChatMessage; mine: boolean }) {
  const me = useAuth((s) => s.user);
  const [menu, setMenu] = useState<null | 'menu' | 'report' | 'block'>(null);
  const [reason, setReason] = useState<ChatReportReason>('abuse');
  const [msg, setMsg] = useState('');
  // 신고·차단은 로그인한 회원만, 다른 회원의 글에만
  const canAct = Boolean(me) && !mine && m.kind === 'member';
  const report = async () => {
    try {
      await api.reportChat({ messageId: m.id, reason, detail: '' });
      setMsg('신고했습니다. 운영팀이 확인합니다.');
      setMenu(null);
    } catch (e) {
      setMsg(e instanceof ApiError ? e.message : '신고하지 못했습니다.');
    }
  };
  const block = async () => {
    try {
      const b = await api.block({ messageId: m.id });
      hideChatFrom(m.pid);
      notify(`${b.user.nickname}님을 차단했습니다. 서로의 채팅이 보이지 않습니다.`);
      void refreshFriends();
    } catch (e) {
      setMsg(e instanceof ApiError ? e.message : '차단하지 못했습니다.');
      setMenu(null);
    }
  };
  return (
    <li className={mine ? 'chat-item mine' : 'chat-item'}>
      <div className="chat-meta">
        {m.handle ? (
          <button type="button" className="chat-name" onClick={() => useGame.getState().openProfile(m.handle!)} title={`@${m.handle} 프로필`}>
            {m.name}
          </button>
        ) : (
          <strong className="chat-name">{m.name}</strong>
        )}
        {m.handle && <em>@{m.handle}</em>}
        <time>{time(m.at)}</time>
        {canAct && (
          <button type="button" className="chat-more" aria-label="신고·차단" aria-expanded={menu !== null} onClick={() => setMenu(menu ? null : 'menu')}>
            ⋯
          </button>
        )}
      </div>
      <p className="chat-text">{m.text}</p>
      {menu === 'menu' && (
        <div className="chat-menu">
          <button type="button" onClick={() => setMenu('report')}>
            신고
          </button>
          <button type="button" onClick={() => setMenu('block')}>
            차단
          </button>
        </div>
      )}
      {menu === 'report' && (
        <div className="chat-menu">
          <select value={reason} onChange={(e) => setReason(e.target.value as ChatReportReason)} aria-label="신고 사유">
            {CHAT_REPORT_REASONS.map((r) => (
              <option key={r} value={r}>
                {COMMENT_REPORT_REASON_NAMES[r]}
              </option>
            ))}
          </select>
          <button type="button" className="primary" onClick={() => void report()}>
            신고하기
          </button>
          <button type="button" onClick={() => setMenu(null)}>
            취소
          </button>
        </div>
      )}
      {menu === 'block' && (
        <div className="chat-menu">
          <span>친구였다면 친구 관계도 끊어지고, 서로의 채팅·초대·친구 요청이 막힙니다. 상대에게 알리지 않습니다.</span>
          <button type="button" className="danger" onClick={() => void block()}>
            차단하기
          </button>
          <button type="button" onClick={() => setMenu(null)}>
            취소
          </button>
        </div>
      )}
      {msg && (
        <p className="chat-note" role="status">
          {msg}
        </p>
      )}
    </li>
  );
});

function ChatInput() {
  const me = useAuth((s) => s.user);
  const online = usePresence((s) => s.status === 'online');
  const error = useChat((s) => s.error);
  const pending = useChat((s) => Object.keys(s.pending).length);
  const [text, setText] = useState('');
  const [, tick] = useState(0);
  useEffect(() => {
    if (!error) return;
    const t = window.setTimeout(() => tick((n) => n + 1), Math.max(0, error.until - Date.now()) + 50);
    return () => window.clearTimeout(t);
  }, [error]);

  if (!me) {
    return (
      <p className="chat-gate">
        채팅은 누구나 볼 수 있고, 로그인하면 쓸 수 있습니다.{' '}
        <button type="button" className="link" onClick={() => useGame.getState().setPanel('my')}>
          로그인
        </button>
      </p>
    );
  }
  if (!me.emailVerified) return <p className="chat-gate">이메일 인증을 마치면 채팅을 쓸 수 있습니다. 가입할 때 받은 메일의 링크를 눌러 주세요.</p>;
  const showError = error && error.until > Date.now();
  const count = [...text].length;
  return (
    <form
      className="chat-input"
      onSubmit={(e) => {
        e.preventDefault();
        if (!text.trim()) return;
        if (postChat(text) === null) setText('');
      }}
    >
      {showError && (
        <p className="chat-error" role="alert">
          {error.text}
        </p>
      )}
      <div className="row">
        <input
          value={text}
          onChange={(e) => setText(e.target.value)}
          // 글을 쓰기 시작하면 눌려 있던 이동 키를 놓는다 (입력창 안에서는 이동 키가 먹지 않는다)
          onFocus={() => input.keys.clear()}
          onKeyDown={(e) => {
            if (e.key === 'Escape') e.currentTarget.blur();
          }}
          placeholder={online ? '이 채널에 메시지 보내기' : '채널에 들어오면 보낼 수 있습니다'}
          maxLength={CHAT_RULES.maxChars * 2}
          enterKeyHint="send"
          autoComplete="off"
          aria-label="채팅 메시지"
        />
        <button type="submit" className="primary" disabled={!online || !text.trim() || count > CHAT_RULES.maxChars}>
          보내기
        </button>
      </div>
      {(count > CHAT_RULES.maxChars - 40 || pending > 0) && (
        <p className="chat-count">
          {pending > 0 ? '보내는 중… ' : ''}
          {count > CHAT_RULES.maxChars - 40 ? `${count}/${CHAT_RULES.maxChars}` : ''}
        </p>
      )}
    </form>
  );
}
