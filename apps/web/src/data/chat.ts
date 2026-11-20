// Room 채팅의 화면 쪽 자료 (D-150~D-152). 글은 이 탭의 메모리에만 있다 — 서버도 저장하지 않으므로 채널을 옮기거나 새로 고치면 사라진다.
// 보내기·받기는 net/presence.ts 의 연결 하나로 한다. 이 모듈은 받은 글을 쌓고, 안 읽은 수를 세고, 보내지 못한 이유를 보여 준다.
// 글은 글자 그대로 보관하고 화면도 글자로만 그린다 (HTML 로 해석하지 않는다).
import { create } from 'zustand';
import { CHAT_ERROR_TEXT, CHAT_RULES, chatTextOk, normalizeChatText, type ChatError, type ChatMessage } from '@gallery-town/shared';
import { onSocialMessage, sendChat, usePresence } from '../net/presence';

export type ChatLine = { id: string; kind: 'message'; m: ChatMessage; mine: boolean } | { id: string; kind: 'system'; text: string; at: number };

interface ChatState {
  lines: ChatLine[];
  /** 채팅창이 닫혀 있는 동안 온 다른 사람의 글 수 */
  unread: number;
  open: boolean;
  /** 서버의 답을 기다리는 내 글 (cid → 글) */
  pending: Record<number, string>;
  /** 마지막으로 보내지 못한 이유 */
  error: { code: ChatError | 'offline'; text: string; until: number } | null;
}

export const useChat = create<ChatState>(() => ({ lines: [], unread: 0, open: false, pending: {}, error: null }));

let lineSeq = 0;
const system = (text: string): ChatLine => ({ id: `sys-${++lineSeq}`, kind: 'system', text, at: Date.now() });
const keep = (lines: ChatLine[]) => (lines.length > CHAT_RULES.clientKeep ? lines.slice(lines.length - CHAT_RULES.clientKeep) : lines);

export function setChatOpen(open: boolean): void {
  useChat.setState((s) => ({ open, unread: open ? 0 : s.unread }));
}

/** 글을 보낸다. 보낼 수 없으면 이유를 돌려준다 (화면이 바로 보여 준다) */
export function postChat(raw: string): ChatError | 'offline' | null {
  const text = normalizeChatText(raw);
  const fail = (code: ChatError | 'offline', retryMs = 0) => {
    useChat.setState({ error: { code, text: code === 'offline' ? '실시간 연결이 없어 보낼 수 없습니다.' : CHAT_ERROR_TEXT[code], until: Date.now() + Math.max(retryMs, 4000) } });
    return code;
  };
  if (!chatTextOk(text)) return fail('invalid');
  if (usePresence.getState().status !== 'online') return fail('room');
  const cid = sendChat(text);
  if (cid === null) return fail('offline');
  useChat.setState((s) => ({ pending: { ...s.pending, [cid]: text }, error: null }));
  return null;
}

/** 차단한 사람의 글을 이 화면에서 바로 치운다 (서버는 차단 뒤로 그 사람의 글을 보내지 않는다) */
export function hideChatFrom(pid: string): void {
  useChat.setState((s) => ({ lines: s.lines.filter((l) => l.kind !== 'message' || l.m.pid !== pid) }));
}

/** 앱이 뜰 때 한 번 건다: 채널이 바뀌면 글을 비우고, 받은 글·거절을 쌓는다 */
export function wireChat(): () => void {
  let room: string | null = null;
  let instance = 0;
  const offPresence = usePresence.subscribe((p) => {
    const nextRoom = p.status === 'online' ? p.room : null;
    if (nextRoom === room && (nextRoom === null || p.instance === instance)) return;
    room = nextRoom;
    instance = p.instance;
    // 다른 채널의 글은 이어 보이지 않는다 (그 채널에 있던 사람끼리의 대화다)
    useChat.setState({ lines: nextRoom ? [system(`${p.instance}채널에 들어왔습니다. 채팅은 저장되지 않으며, 이 채널을 떠나면 사라집니다.`)] : [], unread: 0, pending: {}, error: null });
  });
  const offSocial = onSocialMessage((msg) => {
    if (msg.t === 'chat') {
      const mine = msg.cid !== undefined;
      useChat.setState((s) => {
        const pending = { ...s.pending };
        if (msg.cid !== undefined) delete pending[msg.cid];
        return { lines: keep([...s.lines, { id: msg.m.id, kind: 'message', m: msg.m, mine }]), pending, unread: s.open || mine ? s.unread : s.unread + 1 };
      });
    } else if (msg.t === 'chatError') {
      useChat.setState((s) => {
        const pending = { ...s.pending };
        delete pending[msg.cid];
        return { pending, error: { code: msg.code, text: CHAT_ERROR_TEXT[msg.code], until: Date.now() + Math.max(msg.retryMs ?? 0, 4000) } };
      });
    }
  });
  return () => {
    offPresence();
    offSocial();
  };
}
