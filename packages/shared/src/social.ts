// 소셜: 작품 좋아요, 작품 댓글, 전시관 방명록 (D-112~D-118). 웹과 API 가 같은 목록·규칙을 쓴다.
import type { ReportStatus } from './admin';

// ── 댓글·방명록 ─────────────────────────────────────────
/**
 * 댓글이 달린 곳. 작품 댓글과 방명록 글은 모양·권한·조치가 같아 한 표(`comments`)에 두고 이 값으로 가른다.
 * - artwork: 작품에 단 댓글
 * - guestbook: 전시관 전체에 남긴 방명록 글
 */
export const COMMENT_KINDS = ['artwork', 'guestbook'] as const;
export type CommentKind = (typeof COMMENT_KINDS)[number];
export const COMMENT_KIND_NAMES: Record<CommentKind, string> = { artwork: '작품 댓글', guestbook: '방명록' };

export const COMMENT_RULES = {
  /** 댓글·방명록 한 건의 최대 글자 수 */
  bodyMax: 300,
  /** 한 번에 읽는 개수와 최대 */
  pageSize: 20,
  pageSizeMax: 50,
  /** 한 회원이 쓸 수 있는 수 (댓글 + 방명록) */
  perMinute: 5,
  perHour: 30,
  perDay: 100,
  /** 같은 사람이 같은 곳에 같은 글을 이 시간 안에 다시 쓸 수 없다 */
  duplicateMinutes: 10,
  /** 같은 사람이 이 시간 안에 같은 글을 여러 곳에 쓸 수 있는 수 (도배 막기) */
  repeatLimit: 3,
  /** 좋아요 누르기·취소: 한 회원이 1분에 */
  likesPerMinute: 60,
  /** 신고: 한 회원이 한 시간·하루에 (작품 신고와 같은 수) */
  reportsPerHour: 10,
  reportsPerDay: 30,
} as const;

/**
 * 저장하기 전에 글을 다듬는다: 줄바꿈을 \n 으로, 탭을 빈칸으로, 제어 문자·보이지 않는 방향 문자를 빼고, 앞뒤 공백과 줄 끝 공백을 없애고,
 * 빈 줄은 한 줄까지만. HTML 은 지우지 않는다 — 글자 그대로 저장하고 화면이 글자로만 그린다 (태그로 해석하지 않는다).
 */
export function normalizeCommentBody(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .replace(/\t/g, ' ')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * 한 줄 글(별명·전시관·작품 제목)에서 줄바꿈·제어 문자를 빈칸으로, 보이지 않는 글자(0폭·방향 바꾸기)를 지운다.
 * 이름표·채팅 이름·관리 화면에서 글자 순서를 뒤집거나 다른 이름처럼 꾸미지 못하게 (앞뒤 공백은 그대로 — 검증이 다듬는다)
 */
export function cleanSingleLine(text: string): string {
  return (
    text
      // eslint-disable-next-line no-control-regex
      .replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ')
      .replace(/[\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g, '')
      .replace(/ {2,}/g, ' ')
  );
}

/** 쓸 수 없는 글이면 이유(한국어), 괜찮으면 null. 다듬은 글(normalizeCommentBody)에 쓴다 */
export function commentIssue(body: string): string | null {
  if (body.length === 0) return '내용을 입력해 주세요.';
  if ([...body].length > COMMENT_RULES.bodyMax) return `${COMMENT_RULES.bodyMax}자까지 쓸 수 있습니다.`;
  return null;
}

/** 댓글·방명록의 상태 (관리 화면). 지운 글과 숨긴 글은 다른 사람에게 보이지 않고 수에도 들어가지 않는다 */
export const COMMENT_STATUSES = ['visible', 'hidden', 'deleted'] as const;
export type CommentStatus = (typeof COMMENT_STATUSES)[number];
export const COMMENT_STATUS_NAMES: Record<CommentStatus, string> = { visible: '보임', hidden: '관리자 숨김', deleted: '지움' };

export function commentStatusOf(row: { deletedAt: unknown; moderation: string }): CommentStatus {
  if (row.deletedAt) return 'deleted';
  return row.moderation === 'hidden' ? 'hidden' : 'visible';
}

/** 다른 사람에게 보내는 댓글·방명록 글. 작성자는 공개 정보(별명·공개 ID)뿐이다 — 내부 ID·이메일은 없다 */
export interface CommentDto {
  id: string;
  kind: CommentKind;
  body: string;
  createdAt: string;
  author: { nickname: string; handle: string | null };
  /** 작성자가 이 전시관의 주인인지 */
  byOwner: boolean;
  /** 이 응답을 받는 사람이 쓴 글인지 */
  mine: boolean;
  /** 이 응답을 받는 사람이 지울 수 있는지 (작성자 또는 전시관 주인) */
  canDelete: boolean;
}

export interface CommentPageDto {
  /** 댓글(방명록)을 받는 중인지. false 면 새 글을 쓸 수 없고, 주인이 아닌 사람에게는 기존 글도 보내지 않는다 (지우지는 않는다) */
  enabled: boolean;
  items: CommentDto[];
  /** 보이는 글의 전체 수 */
  total: number;
  nextCursor: string | null;
}

// ── 작품의 좋아요·댓글·조회 수 ──────────────────────────
export interface ArtworkSocialDto {
  artworkId: string;
  likeCount: number;
  /** 이 응답을 받는 사람이 좋아요를 눌렀는지 (로그인하지 않았으면 false) */
  liked: boolean;
  commentCount: number;
  /** 유효 조회 수 (docs/ANALYTICS.md 의 artwork_view). 좋아요와 별개의 수다 */
  viewCount: number;
  /**
   * 영상 작품의 재생 시작 수 (docs/ANALYTICS.md 의 video_play). 영상 작품에만 있다.
   * Gallery Town 안에서 센 수이고 YouTube 의 조회수·좋아요와는 관계가 없다
   */
  playCount?: number;
  commentsEnabled: boolean;
}

export interface LikeResultDto {
  liked: boolean;
  likeCount: number;
}

// ── 댓글·방명록 신고 ────────────────────────────────────
export const COMMENT_REPORT_REASONS = ['abuse', 'spam', 'privacy', 'inappropriate', 'other'] as const;
export type CommentReportReason = (typeof COMMENT_REPORT_REASONS)[number];
export const COMMENT_REPORT_REASON_NAMES: Record<CommentReportReason, string> = {
  abuse: '욕설·괴롭힘',
  spam: '스팸·광고',
  privacy: '개인정보 노출',
  inappropriate: '부적절한 내용',
  other: '기타',
};

/** 관리자가 댓글·방명록에 하는 조치. 지우지 않고 숨기며, 다시 보이게 할 수 있다 */
export const COMMENT_MODERATION_ACTIONS = ['hide', 'restore'] as const;
export type CommentModerationAction = (typeof COMMENT_MODERATION_ACTIONS)[number];

// ── 관리자 API 응답 ─────────────────────────────────────
export interface AdminCommentRow {
  id: string;
  kind: CommentKind;
  body: string;
  authorName: string;
  authorHandle: string | null;
  galleryId: string;
  galleryTitle: string;
  artworkId: string | null;
  artworkTitle: string | null;
  status: CommentStatus;
  /** 지운 글이면 누가 지웠는지 */
  deletedBy: 'author' | 'owner' | null;
  moderationReason: string | null;
  openReports: number;
  createdAt: string;
}

export interface AdminCommentReportRow {
  id: string;
  /** 글이 완전히 지워졌으면(작품·전시관 삭제) null. 아래의 글 내용은 신고할 때 적어 둔 것이다 */
  commentId: string | null;
  kind: CommentKind;
  body: string;
  authorName: string;
  galleryId: string | null;
  galleryTitle: string | null;
  artworkId: string | null;
  artworkTitle: string | null;
  commentStatus: CommentStatus | null;
  reason: CommentReportReason;
  detail: string;
  status: ReportStatus;
  reporterName: string | null;
  handledByName: string | null;
  handledAt: string | null;
  resolutionNote: string | null;
  createdAt: string;
}
