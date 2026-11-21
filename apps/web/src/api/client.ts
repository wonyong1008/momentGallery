// 백엔드(apps/api) 호출. 개발 서버가 /api 를 API 서버로 넘겨주므로 브라우저에는 같은 출처로 보이고,
// 로그인 세션은 HttpOnly 쿠키로 오간다 (자바스크립트에서 토큰을 다루지 않는다).
import type { AdminChatReportRow, AdminRestrictionRow, BlockDto, ChatReportReason, FriendRelationDto, FriendsDto, JoinTicketDto, PrivacyDto, RestrictionDuration, AdminActionRow, AdminArtworkRow, AdminCommentReportRow, AdminCommentRow, ArtworkSocialDto, CommentDto, CommentKind, CommentModerationAction, CommentPageDto, CommentReportReason, LikeResultDto, AdminGalleryRow, AdminOverviewDto, AdminPage, AdminReportRow, AdminUserRow, ArtworkDto, ClientEventType, ModerationAction, ReportReason, ReportStatus, VideoCheckStatus, VideoLookupDto, AvatarCustomization, CategoryId, DiscoveryDto, ExteriorStyle, GalleryDecor, GalleryDto, GalleryLayoutData, GalleryPageDto, GallerySummaryDto, InteriorTheme, PublicProfileDto, PublicUserDto, StreetVisitDto, UserDto, Visibility } from '@gallery-town/shared';
import { useGame } from '../store';

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

let onSessionLost: (() => void) | null = null;
/** 로그인이 필요한 요청이 401 로 거절됐을 때(세션 만료 등) 부를 함수를 등록한다. */
export function setSessionLostHandler(fn: () => void): void {
  onSessionLost = fn;
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const isForm = body instanceof FormData;
  const reachable = (ok: boolean) => useGame.getState().setServerReachable(ok);
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method,
      credentials: 'same-origin',
      headers: body !== undefined && !isForm ? { 'Content-Type': 'application/json' } : undefined,
      body: body === undefined ? undefined : isForm ? body : JSON.stringify(body),
    });
  } catch {
    reachable(false);
    throw new ApiError(0, 'NETWORK', '서버에 연결할 수 없습니다. 저장되지 않았습니다. 잠시 후 다시 시도해 주세요.');
  }
  // 5xx 는 서버(또는 그 뒤의 DB)가 요청을 처리하지 못한 것이다. 화면에 "연결 안 됨" 으로 알린다.
  reachable(res.status < 500);
  if (res.status === 204) return undefined as T;
  const data = (await res.json().catch(() => null)) as { error?: { code?: string; message?: string } } | null;
  if (!res.ok) {
    // 개발 서버의 프록시는 API 서버가 꺼져 있으면 (우리 형식이 아닌) 5xx 를 돌려준다.
    const offline = res.status >= 500 && !data?.error;
    if (res.status === 401 && data?.error?.code === 'UNAUTHORIZED') onSessionLost?.();
    throw new ApiError(
      offline ? 0 : res.status,
      offline ? 'NETWORK' : (data?.error?.code ?? 'ERROR'),
      offline ? '서버에 연결할 수 없습니다. 저장되지 않았습니다. 잠시 후 다시 시도해 주세요.' : res.status >= 500 ? '서버에 문제가 생겨 처리하지 못했습니다. 저장되지 않았습니다. 잠시 후 다시 시도해 주세요.' : (data?.error?.message ?? '요청을 처리하지 못했습니다.'),
    );
  }
  return data as T;
}

/** 응답이 { user } 또는 사용자 객체 그대로인 두 경우를 모두 받는다. */
const unwrapUser = (r: { user: UserDto } | UserDto): UserDto => ('user' in r ? r.user : r);
const unwrapList = (r: { galleries: GalleryDto[] } | GalleryDto[]): GalleryDto[] => (Array.isArray(r) ? r : r.galleries);

export interface GalleryInput {
  title: string;
  description: string;
  category: CategoryId;
  interiorTheme: InteriorTheme;
  exterior: ExteriorStyle;
  exteriorColor: string;
  visibility: Visibility;
  /** 작품 댓글·방명록을 받을지 (D-115). 빼면 받는다 */
  commentsEnabled?: boolean;
  guestbookEnabled?: boolean;
}

export const api = {
  session: () => request<{ user: UserDto | null }>('GET', '/auth/session').then((r) => r.user),
  signup: (input: { email: string; password: string; nickname: string; avatar: AvatarCustomization }) =>
    request<{ user: UserDto } | UserDto>('POST', '/auth/signup', input).then(unwrapUser),
  login: (input: { email: string; password: string }) => request<{ user: UserDto } | UserDto>('POST', '/auth/login', input).then(unwrapUser),
  logout: () => request<void>('POST', '/auth/logout'),
  updateMe: (input: { nickname?: string; avatar?: AvatarCustomization; handle?: string | null }) => request<{ user: UserDto } | UserDto>('PATCH', '/me', input).then(unwrapUser),
  changePassword: (input: { currentPassword: string; newPassword: string }) => request<void>('POST', '/me/password', input),
  /** 회원 탈퇴 (D-173). 비밀번호를 다시 확인한다 */
  withdraw: (password: string) => request<void>('POST', '/me/withdraw', { password }),
  requestPasswordReset: (email: string) => request<void>('POST', '/auth/password-reset/request', { email }),
  confirmPasswordReset: (token: string, newPassword: string) => request<void>('POST', '/auth/password-reset/confirm', { token, newPassword }),
  confirmEmailVerification: (token: string) => request<void>('POST', '/auth/email-verification/confirm', { token }),
  resendEmailVerification: () => request<void>('POST', '/auth/email-verification/resend'),

  galleries: () => request<{ galleries: GalleryDto[] } | GalleryDto[]>('GET', '/galleries').then(unwrapList),
  gallery: (id: string) => request<GalleryDto>('GET', `/galleries/${encodeURIComponent(id)}`),
  // ── 전시관 발견 (D-099~D-102) ──
  plaza: () => request<{ galleries: GalleryDto[] }>('GET', '/plaza').then((r) => r.galleries),
  /** 거리에 들어올 때의 새 구성 (D-170) */
  streetVisit: (category: CategoryId) => request<StreetVisitDto>('POST', `/streets/${category}/visits`),
  /** 받은 구성을 지금 권한으로 다시 받기 (친구를 끊은 뒤 등) */
  streetVisitAgain: (visitId: string) => request<StreetVisitDto>('GET', `/streets/visits/${encodeURIComponent(visitId)}`),
  /** 거리에 들어가 건물을 본 것 (실제 노출). 같은 배정을 다시 봐도 서버가 한 번만 센다 */
  streetVisitViewed: (visitId: string) => request<void>('POST', `/streets/visits/${encodeURIComponent(visitId)}/views`),
  /** 전시관에 들어온 것 (실제 방문). 주인·같은 사람의 재방문은 서버가 거른다 */
  visited: (galleryId: string) => request<void>('POST', `/galleries/${encodeURIComponent(galleryId)}/visits`),
  related: (galleryId: string, limit = 3) => request<{ items: GallerySummaryDto[] }>('GET', `/galleries/${encodeURIComponent(galleryId)}/related?limit=${limit}`).then((r) => r.items),
  discovery: (topics: readonly string[]) => request<DiscoveryDto>('GET', `/discovery${topics.length ? `?topics=${encodeURIComponent(topics.join(','))}` : ''}`),
  // ── 공개 사용자 (D-103) ──
  searchUsers: (q: string) => request<{ users: PublicUserDto[] }>('GET', `/users?q=${encodeURIComponent(q)}`).then((r) => r.users),
  userProfile: (handle: string) => request<PublicProfileDto>('GET', `/users/${encodeURIComponent(handle)}`),
  explore: (opts: { category?: CategoryId; q?: string; cursor?: string | null; limit?: number }) => {
    const params = new URLSearchParams();
    if (opts.category) params.set('category', opts.category);
    if (opts.q) params.set('q', opts.q);
    if (opts.cursor) params.set('cursor', opts.cursor);
    params.set('limit', String(opts.limit ?? 12));
    return request<GalleryPageDto>('GET', `/explore?${params}`);
  },
  myGalleries: () => request<{ galleries: GalleryDto[] } | GalleryDto[]>('GET', '/me/galleries').then(unwrapList),
  createGallery: (input: GalleryInput) => request<GalleryDto>('POST', '/galleries', input),
  updateGallery: (id: string, input: Partial<GalleryInput>) => request<GalleryDto>('PATCH', `/galleries/${encodeURIComponent(id)}`, input),
  deleteGallery: (id: string) => request<void>('DELETE', `/galleries/${encodeURIComponent(id)}`),
  /** 꾸미기 저장. 보낸 항목만 바뀌고, 꾸미기 항목에 null 을 주면 내부 테마의 기본 모습으로 돌아간다. frames 는 작품별 액자 배치(벽·위치·크기) */
  saveLayout: (id: string, layout: { slots?: GalleryLayoutData['slots']; frames?: GalleryLayoutData['frames'] | null } & { [K in keyof GalleryDecor]?: GalleryDecor[K] | null }) =>
    request<GalleryDto>('PUT', `/galleries/${encodeURIComponent(id)}/layout`, layout),

  uploadArtwork: (galleryId: string, input: { image: File; title: string; description: string }) => {
    const form = new FormData();
    form.append('image', input.image);
    form.append('title', input.title);
    form.append('description', input.description);
    return request<ArtworkDto>('POST', `/galleries/${encodeURIComponent(galleryId)}/artworks`, form);
  },
  /**
   * YouTube 영상 작품 등록 (D-121). 주소를 그대로 보내면 서버가 영상 ID 만 꺼내 저장한다.
   * videoCheck 가 'unknown' 이면 서버가 YouTube 에서 영상을 확인하지 못한 채로 받은 것이다
   */
  addVideoArtwork: (galleryId: string, input: { url: string; title: string; description: string }) =>
    request<ArtworkDto & { videoCheck?: VideoCheckStatus }>('POST', `/galleries/${encodeURIComponent(galleryId)}/artworks`, { kind: 'youtube', ...input }),
  /** 등록하기 전에 영상이 있는지·다른 사이트에서 재생할 수 있는지 확인한다 (제목·채널도 함께) */
  lookupVideo: (url: string) => request<VideoLookupDto>('GET', `/videos/youtube/lookup?url=${encodeURIComponent(url)}`),
  /** 행동 이벤트 (D-107). 서버가 중복·주인·운영 계정을 거른다. 결과를 기다리지 않아도 된다 */
  event: (input: { type: ClientEventType; galleryId: string; artworkId?: string; visitId?: string }) => request<{ counted: boolean }>('POST', '/events', input),
  reportArtwork: (id: string, input: { reason: ReportReason; detail: string }) => request<{ id: string }>('POST', `/artworks/${encodeURIComponent(id)}/reports`, input),
  updateArtwork: (id: string, input: { title?: string; description?: string; slot?: number; hidden?: boolean }) => request<ArtworkDto>('PATCH', `/artworks/${encodeURIComponent(id)}`, input),
  deleteArtwork: (id: string) => request<void>('DELETE', `/artworks/${encodeURIComponent(id)}`),

  // ── 소셜: 좋아요·댓글·방명록 (D-112~D-118) ──
  artworkSocial: (artworkId: string) => request<ArtworkSocialDto>('GET', `/artworks/${encodeURIComponent(artworkId)}/social`),
  setLike: (artworkId: string, liked: boolean) => request<LikeResultDto>(liked ? 'PUT' : 'DELETE', `/artworks/${encodeURIComponent(artworkId)}/like`),
  /** 작품 댓글(targetId = 작품 ID) 또는 방명록(targetId = 전시관 ID)의 한 쪽. 최신순 */
  comments: (kind: CommentKind, targetId: string, cursor?: string | null) => request<CommentPageDto>('GET', `${commentPath(kind, targetId)}${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ''}`),
  postComment: (kind: CommentKind, targetId: string, body: string) => request<CommentDto>('POST', commentPath(kind, targetId), { body }),
  deleteComment: (id: string) => request<void>('DELETE', `/comments/${encodeURIComponent(id)}`),
  reportComment: (id: string, input: { reason: CommentReportReason; detail: string }) => request<{ id: string }>('POST', `/comments/${encodeURIComponent(id)}/reports`, input),

  // ── 친구·차단·따라가기·초대·채팅 신고 (D-147~D-156) ──
  friends: () => request<FriendsDto>('GET', '/friends'),
  sendFriendRequest: (handle: string) => request<FriendRelationDto>('POST', '/friends/requests', { handle }),
  answerFriendRequest: (id: string, accept: boolean) => request<FriendRelationDto>('POST', `/friends/requests/${encodeURIComponent(id)}/${accept ? 'accept' : 'decline'}`),
  cancelFriendRequest: (id: string) => request<void>('DELETE', `/friends/requests/${encodeURIComponent(id)}`),
  removeFriend: (id: string) => request<void>('DELETE', `/friends/${encodeURIComponent(id)}`),
  relation: (handle: string) => request<FriendRelationDto>('GET', `/friends/relation/${encodeURIComponent(handle)}`),
  follow: (friendshipId: string) => request<JoinTicketDto>('POST', `/friends/${encodeURIComponent(friendshipId)}/follow`),
  invite: (friendshipId: string) => request<{ id: string; expiresAt: number }>('POST', `/friends/${encodeURIComponent(friendshipId)}/invite`),
  acceptInvite: (id: string) => request<JoinTicketDto>('POST', `/invites/${encodeURIComponent(id)}/accept`),
  declineInvite: (id: string) => request<void>('POST', `/invites/${encodeURIComponent(id)}/decline`),
  blocks: () => request<{ blocks: BlockDto[] }>('GET', '/blocks').then((r) => r.blocks),
  block: (by: { handle: string } | { messageId: string }) => request<BlockDto>('POST', '/blocks', by),
  unblock: (id: string) => request<void>('DELETE', `/blocks/${encodeURIComponent(id)}`),
  privacy: () => request<PrivacyDto>('GET', '/me/privacy'),
  setPrivacy: (input: Partial<PrivacyDto>) => request<PrivacyDto>('PATCH', '/me/privacy', input),
  reportChat: (input: { messageId: string; reason: ChatReportReason; detail: string }) => request<{ id: string }>('POST', '/chat/reports', input),

  // ── 관리자 (/admin). 서버가 모든 요청에서 관리자인지 다시 확인한다 ──
  admin: {
    overview: () => request<AdminOverviewDto>('GET', '/admin/overview'),
    users: (q: Record<string, string | number | undefined>) => request<AdminPage<AdminUserRow>>('GET', `/admin/users${query(q)}`),
    galleries: (q: Record<string, string | number | undefined>) => request<AdminPage<AdminGalleryRow>>('GET', `/admin/galleries${query(q)}`),
    artworks: (q: Record<string, string | number | undefined>) => request<AdminPage<AdminArtworkRow>>('GET', `/admin/artworks${query(q)}`),
    reports: (q: Record<string, string | number | undefined>) => request<AdminPage<AdminReportRow>>('GET', `/admin/reports${query(q)}`),
    actions: (q: Record<string, string | number | undefined>) => request<AdminPage<AdminActionRow>>('GET', `/admin/actions${query(q)}`),
    moderate: (id: string, input: { action: ModerationAction; reason: string; resolveReports?: boolean }) =>
      request<{ id: string; status: string; resolvedReportIds: string[] }>('POST', `/admin/artworks/${encodeURIComponent(id)}/moderation`, input),
    updateReport: (id: string, input: { status: Exclude<ReportStatus, 'received'>; note?: string }) => request<{ id: string }>('PATCH', `/admin/reports/${encodeURIComponent(id)}`, input),
    comments: (q: Record<string, string | number | undefined>) => request<AdminPage<AdminCommentRow>>('GET', `/admin/comments${query(q)}`),
    commentReports: (q: Record<string, string | number | undefined>) => request<AdminPage<AdminCommentReportRow>>('GET', `/admin/comment-reports${query(q)}`),
    moderateComment: (id: string, input: { action: CommentModerationAction; reason: string; resolveReports?: boolean }) =>
      request<{ id: string; status: string; resolvedReportIds: string[] }>('POST', `/admin/comments/${encodeURIComponent(id)}/moderation`, input),
    updateCommentReport: (id: string, input: { status: Exclude<ReportStatus, 'received'>; note?: string }) => request<{ id: string }>('PATCH', `/admin/comment-reports/${encodeURIComponent(id)}`, input),
    chatReports: (q: Record<string, string | number | undefined>) => request<AdminPage<AdminChatReportRow>>('GET', `/admin/chat-reports${query(q)}`),
    updateChatReport: (id: string, input: { status: Exclude<ReportStatus, 'received'>; note?: string }) => request<{ id: string }>('PATCH', `/admin/chat-reports/${encodeURIComponent(id)}`, input),
    restrictions: (q: Record<string, string | number | undefined>) => request<AdminPage<AdminRestrictionRow>>('GET', `/admin/restrictions${query(q)}`),
    restrict: (userId: string, input: { duration: RestrictionDuration; reason: string; reportId?: string }) => request<{ id: string; endsAt: string | null }>('POST', `/admin/users/${encodeURIComponent(userId)}/restrictions`, input),
    liftRestriction: (id: string, reason: string) => request<{ id: string }>('POST', `/admin/restrictions/${encodeURIComponent(id)}/lift`, { reason }),
  },
};

const commentPath = (kind: CommentKind, targetId: string) => (kind === 'artwork' ? `/artworks/${encodeURIComponent(targetId)}/comments` : `/galleries/${encodeURIComponent(targetId)}/guestbook`);

/** 비어 있지 않은 값만 쿼리 문자열로 */
function query(q: Record<string, string | number | undefined>): string {
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(q)) if (v !== undefined && v !== '') params.set(k, String(v));
  const text = params.toString();
  return text ? `?${text}` : '';
}

/**
 * 페이지를 떠날 때(탭 닫기·새로 고침) 보내는 이벤트. 요청이 끝나기 전에 문서가 사라져도 브라우저가 보내 준다.
 * 같은 출처라 쿠키가 함께 간다. 보내지 못하면 그냥 둔다 (이탈은 집계에서 빠질 뿐이다).
 */
export function sendEventOnUnload(input: { type: ClientEventType; galleryId: string; artworkId?: string }): void {
  try {
    const body = new Blob([JSON.stringify(input)], { type: 'application/json' });
    if (navigator.sendBeacon?.('/api/events', body)) return;
  } catch {
    // 아래로
  }
  void fetch('/api/events', { method: 'POST', credentials: 'same-origin', keepalive: true, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) }).catch(() => {});
}
