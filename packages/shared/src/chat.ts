// Room 채팅 (D-150~D-153): 같은 Room 인스턴스(같은 채널)에 들어와 있는 사람끼리 주고받는 짧은 글.
// 실시간 연결(WebSocket) 하나로 위치와 함께 오가고, 서버는 글을 DB 에 저장하지 않는다 (신고된 것의 증거만, D-152).
// 웹(입력·표시)과 API(검증·중계)가 같은 규칙을 쓴다.
import type { PresenceKind } from './realtime';

export const CHAT_RULES = {
  /** 한 번에 보낼 수 있는 글자 수 (화면의 글자 단위) */
  maxChars: 200,
  /** 보내기 한도: 한꺼번에 이만큼, 그 뒤로는 1초에 이만큼 채워진다 */
  burst: 3,
  perSecond: 1,
  /** 1분에 보낼 수 있는 수 (위의 한도와 별개로) */
  perMinute: 20,
  /** 바로 앞에 보낸 글과 같은 글은 이 시간 안에 다시 보낼 수 없다 */
  duplicateMs: 30_000,
  /** 같은 글을 이 시간 동안 이만큼보다 많이 보낼 수 없다 (도배) */
  repeatWindowMs: 5 * 60_000,
  repeatLimit: 3,
  /** 서버가 신고 확인용으로 Room 의 최근 글을 메모리에 두는 시간과 개수 (DB 에 쓰지 않는다) */
  evidenceMs: 15 * 60_000,
  logPerRoom: 100,
  /** 서버 전체에서 메모리에 두는 글의 상한 (채널이 많아도 이 이상 쌓이지 않는다. 넘으면 오래된 것부터 버린다) */
  logTotal: 20_000,
  /** 신고에 함께 남기는 보낸 사람의 앞선 글 (같은 채널, 최근 5분) */
  contextCount: 4,
  contextMs: 5 * 60_000,
  /** 브라우저가 화면에 두는 글 수 (넘으면 오래된 것부터 버린다) */
  clientKeep: 200,
} as const;

/** 채팅 글 하나. 보낸 사람은 그 Room 에서의 공개 ID(pid)·종류·이름·공개 ID 뿐이다 (회원 ID·이메일은 없다) */
export interface ChatMessage {
  /** 서버가 붙인 글 ID (신고·차단할 때 이것으로 가리킨다) */
  id: string;
  /** 보낸 사람의 이 Room 에서의 공개 ID (PresencePlayer.id 와 같다) */
  pid: string;
  kind: PresenceKind;
  name: string;
  handle: string | null;
  text: string;
  /** 서버 시각 (ms) */
  at: number;
}

/**
 * 글을 보내지 못한 이유.
 * login: 로그인하지 않음 · verify: 이메일 인증 전 · restricted: 운영자의 채팅 이용 제한 · room: Room 에 들어와 있지 않음 ·
 * rate: 너무 빠름 · duplicate: 같은 글을 되풀이 · invalid: 빈 글·너무 긴 글
 */
export const CHAT_ERRORS = ['login', 'verify', 'restricted', 'room', 'rate', 'duplicate', 'invalid'] as const;
export type ChatError = (typeof CHAT_ERRORS)[number];
export const CHAT_ERROR_TEXT: Record<ChatError, string> = {
  login: '로그인하면 채팅을 쓸 수 있습니다.',
  verify: '이메일 인증을 마치면 채팅을 쓸 수 있습니다.',
  restricted: '운영 정책에 따라 지금은 채팅을 쓸 수 없습니다.',
  room: '아직 이 장소의 채널에 들어오지 않았습니다. 잠시 후 다시 보내 주세요.',
  rate: '조금 천천히 보내 주세요.',
  duplicate: '같은 내용을 되풀이해 보낼 수 없습니다.',
  invalid: `내용을 입력해 주세요 (${CHAT_RULES.maxChars}자까지).`,
};

/**
 * 보내기 전에 글을 다듬는다: 줄바꿈·탭을 빈칸으로(채팅은 한 줄), 제어 문자·보이지 않는 방향 문자를 빼고, 빈칸을 하나로, 앞뒤 공백을 없앤다.
 * HTML 은 지우지 않는다 — 글자 그대로 보내고 화면이 글자로만 그린다 (태그로 해석하지 않는다, D-116 과 같은 원칙).
 */
export function normalizeChatText(text: string): string {
  return (
    text
      // eslint-disable-next-line no-control-regex
      .replace(/[\r\n\t\u000b\u000c\u2028\u2029]+/g, ' ')
      // eslint-disable-next-line no-control-regex
      .replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u2064\ufeff]/g, '')
      .replace(/ {2,}/g, ' ')
      .trim()
  );
}

/** 보낼 수 있는 글인지 (다듬은 글에). 화면의 글자 단위로 센다 */
export function chatTextOk(text: string): boolean {
  const n = [...text].length;
  return n > 0 && n <= CHAT_RULES.maxChars;
}

/** 채팅 신고 사유 (댓글 신고와 같은 목록) */
export const CHAT_REPORT_REASONS = ['abuse', 'spam', 'privacy', 'inappropriate', 'other'] as const;
export type ChatReportReason = (typeof CHAT_REPORT_REASONS)[number];

/** 처리한 채팅 신고의 증거(글 내용)를 이만큼 지난 뒤 지운다. 처리 전 신고는 지우지 않는다 (D-152) */
export const CHAT_EVIDENCE_RETENTION_DAYS = 90;

/** 운영자의 이용 제한 (D-153). 사용자끼리의 차단과 별개다. 지금은 채팅만 */
export const RESTRICTION_KINDS = ['chat'] as const;
export type RestrictionKind = (typeof RESTRICTION_KINDS)[number];
export const RESTRICTION_DURATIONS = { '1d': 86_400_000, '7d': 7 * 86_400_000, '30d': 30 * 86_400_000, permanent: null } as const;
export type RestrictionDuration = keyof typeof RESTRICTION_DURATIONS;
export const RESTRICTION_DURATION_NAMES: Record<RestrictionDuration, string> = { '1d': '1일', '7d': '7일', '30d': '30일', permanent: '풀 때까지' };

// ── 관리자 API 응답 ─────────────────────────────────────
export interface AdminChatReportRow {
  id: string;
  reportedName: string;
  reportedHandle: string | null;
  /** 신고된 사람의 회원이 남아 있으면 그 ID (이용 제한에 쓴다, 관리자에게만) */
  reportedUserId: string | null;
  /** 신고된 사람에게 걸려 있는 채팅 제한이 끝나는 시각 (풀 때까지면 'permanent', 없으면 null) */
  reportedRestriction: string | null;
  /** 같은 사람에 대한 채팅 신고 수 (모든 상태) */
  reportedCount: number;
  room: string;
  channel: number;
  roomLabel: string;
  /** 보존 기간이 지나 지웠으면 null */
  body: string | null;
  context: { text: string; at: string }[];
  messageAt: string;
  reason: ChatReportReason;
  detail: string;
  status: 'received' | 'reviewing' | 'resolved' | 'rejected';
  reporterName: string | null;
  handledByName: string | null;
  handledAt: string | null;
  resolutionNote: string | null;
  createdAt: string;
}

export interface AdminRestrictionRow {
  id: string;
  userId: string;
  nickname: string;
  handle: string | null;
  kind: RestrictionKind;
  reason: string;
  endsAt: string | null;
  createdByName: string | null;
  createdAt: string;
  liftedAt: string | null;
  active: boolean;
}
