// 운영: 작품 상태(사용자 비공개·관리자 숨김·삭제 처리), 신고, 행동 이벤트, 관리자 통계 응답 (D-105~D-111).
// 웹(관리자 화면·관람 화면)과 API 가 같은 목록을 쓴다.
import type { DiscoveryReason } from './discovery';
import type { ArtworkKind } from './media';
import type { Visibility } from './index';

// ── 작품 상태 ───────────────────────────────────────────
/**
 * 작품의 공개 상태. DB 에는 두 값으로 나눠 둔다 — 주인이 정하는 `owner_hidden` 과 관리자가 정하는 `moderation`.
 * 둘이 겹치면 관리자의 것이 앞선다 (주인이 공개로 돌려도 관리자 숨김은 풀리지 않는다).
 * - active: 정상 공개 (전시관을 볼 수 있는 사람에게 보인다)
 * - owner_hidden: 사용자 비공개 (주인과 관리자만)
 * - admin_hidden: 관리자 숨김 (주인과 관리자만. 주인이 풀 수 없다)
 * - removed: 삭제 처리 (관리자만 이미지를 본다. 주인에게는 안내와 빈 액자만)
 */
export const ARTWORK_STATUSES = ['active', 'owner_hidden', 'admin_hidden', 'removed'] as const;
export type ArtworkStatus = (typeof ARTWORK_STATUSES)[number];
export const ARTWORK_STATUS_NAMES: Record<ArtworkStatus, string> = {
  active: '정상 공개',
  owner_hidden: '사용자 비공개',
  admin_hidden: '관리자 숨김',
  removed: '삭제 처리',
};

/** 삭제 처리된 작품을 주인에게 보여 줄 때 이미지 대신 쓰는 빈 액자 그림 (웹의 정적 파일) */
export const REMOVED_ARTWORK_IMAGE = '/moderation/removed.svg';

/** 관리자의 조치 상태 (artworks.moderation) */
export const MODERATION_STATES = ['none', 'hidden', 'removed'] as const;
export type ModerationState = (typeof MODERATION_STATES)[number];

export function artworkStatusOf(row: { ownerHidden: boolean; moderation: ModerationState | string }): ArtworkStatus {
  if (row.moderation === 'removed') return 'removed';
  if (row.moderation === 'hidden') return 'admin_hidden';
  return row.ownerHidden ? 'owner_hidden' : 'active';
}

/** 다른 사람(주인·관리자가 아닌 사람)에게 보이는 작품인지 */
export const isPubliclyVisible = (status: ArtworkStatus): boolean => status === 'active';

/** 관리자가 작품에 하는 조치 */
export const MODERATION_ACTIONS = ['hide', 'remove', 'restore'] as const;
export type ModerationAction = (typeof MODERATION_ACTIONS)[number];
export const MODERATION_ACTION_NAMES: Record<ModerationAction, string> = { hide: '숨김', remove: '삭제 처리', restore: '다시 공개' };
/** 조치 뒤의 moderation 값 */
export const MODERATION_RESULT: Record<ModerationAction, ModerationState> = { hide: 'hidden', remove: 'removed', restore: 'none' };

// ── 신고 ────────────────────────────────────────────────
export const REPORT_REASONS = ['copyright', 'inappropriate', 'privacy', 'spam', 'other'] as const;
export type ReportReason = (typeof REPORT_REASONS)[number];
export const REPORT_REASON_NAMES: Record<ReportReason, string> = {
  copyright: '저작권 침해',
  inappropriate: '부적절한 이미지',
  privacy: '개인정보 노출',
  spam: '스팸·광고',
  other: '기타',
};
export const REPORT_STATUSES = ['received', 'reviewing', 'resolved', 'rejected'] as const;
export type ReportStatus = (typeof REPORT_STATUSES)[number];
export const REPORT_STATUS_NAMES: Record<ReportStatus, string> = { received: '접수', reviewing: '검토 중', resolved: '조치 완료', rejected: '기각' };
/** 아직 처리하지 않은 신고 (같은 사람이 같은 작품을 다시 신고할 수 없는 동안) */
export const OPEN_REPORT_STATUSES: readonly ReportStatus[] = ['received', 'reviewing'];
export const REPORT_DETAIL_MAX = 500;
export const MODERATION_REASON_MAX = 500;

// ── 행동 이벤트 ─────────────────────────────────────────
/**
 * 수집하는 행동 이벤트 (docs/ANALYTICS.md 에 정의와 집계 기준이 있다).
 * gallery_impression·gallery_search 는 서버가 직접 만든다 (브라우저가 보내면 거절).
 * video_play 는 영상 작품의 감상 패널에서 플레이어가 실제로 재생을 시작한 것이다 (D-125) — YouTube 의 조회수와는 별개의 수다.
 */
export const EVENT_TYPES = ['gallery_impression', 'gallery_enter', 'gallery_exit', 'artwork_view', 'artwork_expand', 'video_play', 'gallery_search'] as const;
export type EventType = (typeof EVENT_TYPES)[number];
/** 브라우저가 POST /api/events 로 보낼 수 있는 것 */
export const CLIENT_EVENT_TYPES = ['gallery_enter', 'gallery_exit', 'artwork_view', 'artwork_expand', 'video_play'] as const satisfies readonly EventType[];
export type ClientEventType = (typeof CLIENT_EVENT_TYPES)[number];

export const ANALYTICS_RULES = {
  /** 같은 방문자가 같은 전시관에 다시 들어와도 이 시간 안이면 방문 1번 */
  enterDedupeMinutes: 30,
  /** 같은 방문자에게 같은 전시관이 거리에서 다시 보여도 이 시간 안이면 노출 1번 (거리 배정 기간과 같다) */
  impressionDedupeMinutes: 6 * 60,
  /** 같은 방문자의 같은 작품 조회·확대는 이 시간 안이면 1번 */
  artworkDedupeMinutes: 30,
  /** 같은 방문자의 같은 검색어는 이 시간 안이면 1번 */
  searchDedupeMinutes: 30,
  /** 작품 조회·이탈은 이 시간 안에 그 전시관에 들어온 기록(집계된 입장)이 있어야 받는다 */
  sessionMinutes: 4 * 60,
  /** 정면에서 이만큼 계속 보면 유효 조회 (웹이 재고, 서버는 입장 기록과 공개 상태를 다시 확인한다) */
  viewDwellSeconds: 3,
  /** 원시 이벤트 보존 기간. 지난 것은 지운다 (일별 집계는 남는다) */
  rawRetentionDays: 90,
  /** 통계의 하루는 한국 시간 기준 */
  timezoneOffsetHours: 9,
} as const;

/** 통계의 날짜(한국 시간, YYYY-MM-DD) */
export function statsDay(at: Date | number = Date.now()): string {
  const t = typeof at === 'number' ? at : at.getTime();
  return new Date(t + ANALYTICS_RULES.timezoneOffsetHours * 3600_000).toISOString().slice(0, 10);
}
/** 통계 날짜의 시작 시각 (UTC Date) */
export function statsDayStart(day: string): Date {
  return new Date(Date.parse(`${day}T00:00:00.000Z`) - ANALYTICS_RULES.timezoneOffsetHours * 3600_000);
}
/** 오늘부터 거슬러 n 일의 날짜 목록 (오래된 것부터) */
export function recentStatsDays(n: number, now: Date | number = Date.now()): string[] {
  const today = statsDayStart(statsDay(now)).getTime();
  return Array.from({ length: n }, (_, i) => statsDay(today + (i - n + 1) * 86_400_000 + 3600_000));
}

// ── 관리자 API 응답 ─────────────────────────────────────
export interface AdminTrendPoint {
  day: string;
  visits: number;
  impressions: number;
  artworkViews: number;
  artworkExpands: number;
  /** 영상 작품의 재생 시작 수 (Gallery Town 안에서 센 것. YouTube 의 조회수가 아니다) */
  videoPlays: number;
  searches: number;
  /** 그날 이벤트를 하나 이상 남긴 방문자 수 (회원+비회원, 날마다 바뀌는 익명 식별값으로 센다) */
  visitors: number;
}

export interface AdminOverviewDto {
  generatedAt: string;
  today: string;
  /** 회원 = role 'user' 인 실제 회원. 관리자 계정·운영팀 시스템 계정은 따로 센다. NPC 는 DB 에 없다 */
  members: { total: number; verified: number; today: number; admins: number; system: number };
  galleries: { total: number; member: number; curator: number; byVisibility: Record<Visibility, number> };
  artworks: { total: number; uploaded: number; curator: number; byStatus: Record<ArtworkStatus, number>; byKind: Record<ArtworkKind, number> };
  visitsToday: number;
  openReports: number;
  /** 좋아요·댓글·방명록의 수 (댓글·방명록은 지금 보이는 것만, 숨긴 것은 따로) 와 처리 전 댓글·방명록 신고 */
  social: { likes: number; comments: number; guestbook: number; hiddenComments: number };
  openCommentReports: number;
  /** 처리 전 채팅 신고와 지금 걸려 있는 채팅 이용 제한 */
  openChatReports: number;
  activeRestrictions: number;
  trend7: AdminTrendPoint[];
  trend30: AdminTrendPoint[];
  topGalleries: { id: string; title: string; isCurator: boolean; visits: number }[];
  topArtworks: { id: string; title: string; kind: ArtworkKind; galleryId: string; galleryTitle: string; thumbUrl: string; views: number; expands: number; plays: number }[];
  /** 추천 유형별 거리 노출과 그 노출에서 이어진 입장 (D-172). since = 기록이 처음 있는 날 (0.17.4 부터 센다, 없으면 null) */
  recommend: { since: string | null; last7: RecommendReasonStat[]; last30: RecommendReasonStat[] };
}

/** 한 기간의 추천 유형 하나: 노출(거리에서 본 건물)과 그 노출에서 이어진 입장. 비율은 화면에서 enters ÷ impressions */
export interface RecommendReasonStat {
  reason: DiscoveryReason;
  impressions: number;
  enters: number;
}

export interface AdminPage<T> {
  items: T[];
  page: number;
  pageSize: number;
  total: number;
}

export interface AdminUserRow {
  id: string;
  nickname: string;
  handle: string | null;
  /** 앞 두 글자만 보이게 가린 이메일 */
  emailMasked: string;
  role: 'user' | 'operator' | 'admin';
  emailVerified: boolean;
  galleryCount: number;
  /** 이 회원에 대한 채팅 신고 수와 지금 걸려 있는 채팅 이용 제한 (끝나는 시각, 풀 때까지면 'permanent') */
  chatReports: number;
  chatRestriction: string | null;
  createdAt: string;
}

export interface AdminGalleryRow {
  id: string;
  title: string;
  ownerName: string;
  ownerHandle: string | null;
  isCurator: boolean;
  category: string;
  visibility: Visibility;
  artworkCount: number;
  hiddenArtworkCount: number;
  visitsTotal: number;
  visits7: number;
  impressionsTotal: number;
  lastVisitDay: string | null;
  updatedAt: string;
  createdAt: string;
}

export interface AdminArtworkRow {
  id: string;
  title: string;
  /** 작품 유형. 영상이면 videoId 와 원본 링크(watchUrl)가 함께 온다 */
  kind: ArtworkKind;
  videoId: string | null;
  watchUrl: string | null;
  thumbUrl: string;
  galleryId: string;
  galleryTitle: string;
  galleryVisibility: Visibility;
  ownerName: string;
  isCurator: boolean;
  status: ArtworkStatus;
  moderationReason: string | null;
  views: number;
  expands: number;
  /** 영상 작품의 재생 시작 수 (사진은 0) */
  plays: number;
  openReports: number;
  createdAt: string;
}

export interface AdminReportRow {
  id: string;
  artworkId: string | null;
  artworkTitle: string;
  galleryId: string | null;
  thumbUrl: string | null;
  /** 작품이 남아 있을 때의 유형과 영상 ID·원본 링크 */
  artworkKind: ArtworkKind | null;
  videoId: string | null;
  watchUrl: string | null;
  artworkStatus: ArtworkStatus | null;
  reason: ReportReason;
  detail: string;
  status: ReportStatus;
  reporterName: string | null;
  handledByName: string | null;
  handledAt: string | null;
  resolutionNote: string | null;
  createdAt: string;
}

/** 조치 이력의 대상: 작품·작품 신고·댓글(방명록 포함)·댓글 신고·채팅 신고·회원(이용 제한) */
export const ADMIN_ACTION_TARGETS = ['artwork', 'report', 'comment', 'comment_report', 'chat_report', 'user'] as const;
export type AdminActionTarget = (typeof ADMIN_ACTION_TARGETS)[number];

export interface AdminActionRow {
  id: number;
  adminName: string;
  adminId: string;
  targetType: AdminActionTarget;
  targetId: string;
  targetLabel: string;
  action: string;
  before: Record<string, unknown>;
  after: Record<string, unknown>;
  reason: string;
  createdAt: string;
}
