// 관리자 화면의 조회와 조치 (D-105~D-111). 라우트는 routes/admin.ts, 권한 확인은 session.ts 의 requireAdmin.
// 통계는 일별 집계 표(gallery_daily_stats·artwork_daily_stats·site_daily_stats)에서 읽고, 목록은 한 쪽(최대 50개)씩만 읽는다.
import { and, eq, inArray, sql, type SQL } from 'drizzle-orm';
import {
  artworkImageUrl,
  artworkStatusOf,
  isYouTubeVideoId,
  youtubeThumbUrl,
  youtubeWatchUrl,
  type ArtworkKind,
  MODERATION_RESULT,
  OPEN_REPORT_STATUSES,
  recentStatsDays,
  DISCOVERY_REASONS,
  statsDay,
  statsDayStart,
  commentStatusOf,
  type AdminActionRow,
  type AdminActionTarget,
  type AdminArtworkRow,
  type AdminCommentReportRow,
  type AdminCommentRow,
  type CommentKind,
  type CommentModerationAction,
  type CommentReportReason,
  type CommentStatus,
  type AdminGalleryRow,
  type AdminOverviewDto,
  type AdminPage,
  type AdminReportRow,
  type AdminTrendPoint,
  type AdminUserRow,
  type ArtworkStatus,
  type ModerationAction,
  type ReportReason,
  type ReportStatus,
  type Visibility,
} from '@gallery-town/shared';
import { db } from './db/client';
import { adminActions, artworkReports, artworks, commentReports, comments, type UserRow } from './db/schema';
import { conflict, notFound } from './lib/errors';

type Row = Record<string, unknown>;
export const rows = async <T = Row>(query: SQL): Promise<T[]> => (await db.execute(query)).rows as T[];
export const num = (v: unknown): number => (v === null || v === undefined ? 0 : Number(v));
export const iso = (v: unknown): string => (v instanceof Date ? v.toISOString() : new Date(String(v)).toISOString());
const dayText = (v: unknown): string | null => (v === null || v === undefined ? null : v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10));

/** LIKE 의 특수 문자를 글자 그대로 */
const likeEscape = (text: string) => text.replace(/[\\%_]/g, (m) => `\\${m}`);
const contains = (q: string) => `%${likeEscape(q.trim())}%`;

/** 관리 화면에 보이는 이미지 주소: 큐레이터 작품은 작은 크기 파일, 회원 업로드는 파일 라우트(관리자는 숨긴 것도 받는다) */
export const thumbOf = (imagePath: string): string => (imagePath.startsWith('/') ? artworkImageUrl(imagePath, 'thumb') : `/api/files/${imagePath}`);

/** 질의 결과의 작품 행(kind·image_path·video_id) → 관리 화면에 쓰는 유형·썸네일·영상 ID·원본 링크 */
function mediaOf(row: Record<string, unknown>): { kind: ArtworkKind; thumbUrl: string; videoId: string | null; watchUrl: string | null } {
  const videoId = row.kind === 'youtube' && isYouTubeVideoId(row.video_id) ? row.video_id : null;
  if (videoId) return { kind: 'youtube', thumbUrl: youtubeThumbUrl(videoId, 'thumb'), videoId, watchUrl: youtubeWatchUrl(videoId) };
  return { kind: 'photo', thumbUrl: thumbOf(String(row.image_path ?? '')), videoId: null, watchUrl: null };
}

/** 이메일은 앞 두 글자와 도메인만 보인다 */
export function maskEmail(email: string): string {
  const at = email.lastIndexOf('@');
  if (at <= 0) return '***';
  return `${email.slice(0, Math.min(2, at))}***${email.slice(at)}`;
}

export const page = <T>(items: T[], p: { page: number; pageSize: number }, total: number): AdminPage<T> => ({ items, page: p.page, pageSize: p.pageSize, total });
export const offsetOf = (p: { page: number; pageSize: number }) => (p.page - 1) * p.pageSize;

// ── 대시보드 ────────────────────────────────────────────
export async function overview(now = new Date()): Promise<AdminOverviewDto> {
  const today = statsDay(now);
  const todayStart = statsDayStart(today);
  const days30 = recentStatsDays(30, now);
  const from30 = days30[0]!;

  const [m] = await rows(sql`
    select count(*) filter (where role = 'user') as total,
           count(*) filter (where role = 'user' and email_verified_at is not null) as verified,
           count(*) filter (where role = 'user' and created_at >= ${todayStart}) as today,
           count(*) filter (where role = 'admin') as admins,
           count(*) filter (where role = 'operator') as system
    from users`);
  const [g] = await rows(sql`
    select count(*) as total,
           count(*) filter (where u.role = 'operator') as curator,
           count(*) filter (where g.visibility = 'public') as public,
           count(*) filter (where g.visibility = 'friends') as friends,
           count(*) filter (where g.visibility = 'unlisted') as unlisted,
           count(*) filter (where g.visibility = 'private') as private
    from galleries g join users u on u.id = g.owner_id`);
  const [a] = await rows(sql`
    select count(*) as total,
           count(*) filter (where u.role = 'operator') as curator,
           count(*) filter (where u.role <> 'operator') as uploaded,
           count(*) filter (where a.moderation = 'none' and not a.owner_hidden) as active,
           count(*) filter (where a.moderation = 'none' and a.owner_hidden) as owner_hidden,
           count(*) filter (where a.moderation = 'hidden') as admin_hidden,
           count(*) filter (where a.moderation = 'removed') as removed,
           count(*) filter (where a.kind = 'youtube') as youtube
    from artworks a join galleries g on g.id = a.gallery_id join users u on u.id = g.owner_id`);
  const [r] = await rows(sql`select count(*) as open from artwork_reports where status in ('received', 'reviewing')`);
  const [so] = await rows(sql`
    select (select count(*) from artwork_likes) as likes,
           (select count(*) from comments where kind = 'artwork' and deleted_at is null and moderation = 'none') as comments,
           (select count(*) from comments where kind = 'guestbook' and deleted_at is null and moderation = 'none') as guestbook,
           (select count(*) from comments where deleted_at is null and moderation = 'hidden') as hidden,
           (select count(*) from comment_reports where status in ('received', 'reviewing')) as open_reports,
           (select count(*) from chat_reports where status in ('received', 'reviewing')) as open_chat_reports,
           (select count(*) from user_restrictions where lifted_at is null and (ends_at is null or ends_at > now())) as active_restrictions`);

  // 추이: 날짜마다 0 으로 채운다 (데이터가 없는 날도 0 으로 보인다 — 지어낸 수는 없다)
  const trendRows = await rows(sql`
    with d as (select generate_series(${from30}::date, ${today}::date, interval '1 day')::date as day)
    select d.day,
      coalesce((select sum(visits) from gallery_daily_stats s where s.day = d.day), 0) as visits,
      coalesce((select sum(impressions) from gallery_daily_stats s where s.day = d.day), 0) as impressions,
      coalesce((select sum(views) from artwork_daily_stats s where s.day = d.day), 0) as views,
      coalesce((select sum(expands) from artwork_daily_stats s where s.day = d.day), 0) as expands,
      coalesce((select sum(plays) from artwork_daily_stats s where s.day = d.day), 0) as plays,
      coalesce((select searches from site_daily_stats s where s.day = d.day), 0) as searches,
      coalesce((select member_visitors + guest_visitors from site_daily_stats s where s.day = d.day), 0) as visitors
    from d order by d.day`);
  const byDay = new Map(trendRows.map((t) => [dayText(t.day)!, t]));
  const trend30: AdminTrendPoint[] = days30.map((day) => {
    const t = byDay.get(day);
    return { day, visits: num(t?.visits), impressions: num(t?.impressions), artworkViews: num(t?.views), artworkExpands: num(t?.expands), videoPlays: num(t?.plays), searches: num(t?.searches), visitors: num(t?.visitors) };
  });

  const topGalleries = await rows(sql`
    select g.id, g.title, (u.role = 'operator') as is_curator, sum(s.visits) as visits
    from gallery_daily_stats s join galleries g on g.id = s.gallery_id join users u on u.id = g.owner_id
    where s.day >= ${from30}::date
    group by g.id, g.title, u.role having sum(s.visits) > 0
    order by visits desc, g.id limit 10`);
  const topArtworks = await rows(sql`
    select a.id, a.title, a.kind, a.image_path, a.video_id, g.id as gallery_id, g.title as gallery_title, sum(s.views) as views, sum(s.expands) as expands, sum(s.plays) as plays
    from artwork_daily_stats s join artworks a on a.id = s.artwork_id join galleries g on g.id = a.gallery_id
    where s.day >= ${from30}::date
    group by a.id, a.title, a.kind, a.image_path, a.video_id, g.id, g.title having sum(s.views) > 0
    order by views desc, expands desc, a.id limit 10`);

  // 추천 유형별 노출·입장 (D-172): 최근 7일·30일 (오늘 포함, 한국 시간). 기록이 없는 유형도 0 으로 보인다
  const from7 = days30[days30.length - 7]!;
  const recRows = await rows(sql`
    select reason,
           coalesce(sum(impressions) filter (where day >= ${from7}::date), 0) as imp7,
           coalesce(sum(enters) filter (where day >= ${from7}::date), 0) as ent7,
           coalesce(sum(impressions), 0) as imp30,
           coalesce(sum(enters), 0) as ent30
    from recommend_daily_stats where day >= ${from30}::date and day <= ${today}::date group by reason`);
  const [recSince] = await rows(sql`select min(day) as since from recommend_daily_stats`);
  const recBy = new Map(recRows.map((r) => [String(r.reason), r]));
  const recommend = {
    since: dayText(recSince?.since),
    last7: DISCOVERY_REASONS.map((reason) => ({ reason, impressions: num(recBy.get(reason)?.imp7), enters: num(recBy.get(reason)?.ent7) })),
    last30: DISCOVERY_REASONS.map((reason) => ({ reason, impressions: num(recBy.get(reason)?.imp30), enters: num(recBy.get(reason)?.ent30) })),
  };

  return {
    generatedAt: now.toISOString(),
    today,
    recommend,
    members: { total: num(m?.total), verified: num(m?.verified), today: num(m?.today), admins: num(m?.admins), system: num(m?.system) },
    galleries: {
      total: num(g?.total),
      curator: num(g?.curator),
      member: num(g?.total) - num(g?.curator),
      byVisibility: { public: num(g?.public), friends: num(g?.friends), unlisted: num(g?.unlisted), private: num(g?.private) },
    },
    artworks: {
      total: num(a?.total),
      uploaded: num(a?.uploaded),
      curator: num(a?.curator),
      byStatus: { active: num(a?.active), owner_hidden: num(a?.owner_hidden), admin_hidden: num(a?.admin_hidden), removed: num(a?.removed) },
      byKind: { photo: num(a?.total) - num(a?.youtube), youtube: num(a?.youtube) },
    },
    visitsToday: trend30[trend30.length - 1]!.visits,
    openReports: num(r?.open),
    social: { likes: num(so?.likes), comments: num(so?.comments), guestbook: num(so?.guestbook), hiddenComments: num(so?.hidden) },
    openCommentReports: num(so?.open_reports),
    openChatReports: num(so?.open_chat_reports),
    activeRestrictions: num(so?.active_restrictions),
    trend7: trend30.slice(-7),
    trend30,
    topGalleries: topGalleries.map((t) => ({ id: String(t.id), title: String(t.title), isCurator: Boolean(t.is_curator), visits: num(t.visits) })),
    topArtworks: topArtworks.map((t) => ({
      id: String(t.id),
      title: String(t.title),
      galleryId: String(t.gallery_id),
      galleryTitle: String(t.gallery_title),
      kind: mediaOf(t).kind,
      thumbUrl: mediaOf(t).thumbUrl,
      views: num(t.views),
      expands: num(t.expands),
      plays: num(t.plays),
    })),
  };
}

// ── 회원 ────────────────────────────────────────────────
export async function listUsers(opts: { q?: string; role?: 'user' | 'admin' | 'operator'; page: number; pageSize: number }): Promise<AdminPage<AdminUserRow>> {
  const where = sql.join(
    [
      sql`true`,
      opts.role ? sql`u.role = ${opts.role}` : undefined,
      opts.q?.trim() ? sql`(u.nickname ilike ${contains(opts.q)} or u.handle ilike ${contains(opts.q)} or u.email ilike ${contains(opts.q)})` : undefined,
    ].filter((x): x is SQL => Boolean(x)),
    sql` and `,
  );
  const [t] = await rows(sql`select count(*) as n from users u where ${where}`);
  const list = await rows(sql`
    select u.id, u.nickname, u.handle, u.email, u.role, u.email_verified_at, u.created_at,
           (select count(*) from galleries g where g.owner_id = u.id) as gallery_count,
           (select count(*) from chat_reports r where r.reported_user_id = u.id) as chat_reports,
           (select case when bool_or(x.ends_at is null) then 'permanent' else max(x.ends_at)::text end from user_restrictions x
              where x.user_id = u.id and x.kind = 'chat' and x.lifted_at is null and (x.ends_at is null or x.ends_at > now())) as chat_restriction
    from users u where ${where}
    order by u.created_at desc, u.id limit ${opts.pageSize} offset ${offsetOf(opts)}`);
  return page(
    list.map((u) => ({
      id: String(u.id),
      nickname: String(u.nickname),
      handle: (u.handle as string | null) ?? null,
      emailMasked: maskEmail(String(u.email)),
      role: u.role as AdminUserRow['role'],
      emailVerified: u.email_verified_at !== null,
      galleryCount: num(u.gallery_count),
      chatReports: num(u.chat_reports),
      chatRestriction: u.chat_restriction === null || u.chat_restriction === undefined ? null : u.chat_restriction === 'permanent' ? 'permanent' : iso(u.chat_restriction),
      createdAt: iso(u.created_at),
    })),
    opts,
    num(t?.n),
  );
}

// ── 전시관 ──────────────────────────────────────────────
export async function listGalleries(
  opts: { q?: string; kind?: 'curator' | 'member'; visibility?: Visibility; category?: string; sort: 'recent' | 'visits7' | 'visits'; page: number; pageSize: number },
  now = new Date(),
): Promise<AdminPage<AdminGalleryRow>> {
  const from7 = recentStatsDays(7, now)[0]!;
  const where = sql.join(
    [
      sql`true`,
      opts.kind === 'curator' ? sql`u.role = 'operator'` : opts.kind === 'member' ? sql`u.role <> 'operator'` : undefined,
      opts.visibility ? sql`g.visibility = ${opts.visibility}` : undefined,
      opts.category ? sql`c.slug = ${opts.category}` : undefined,
      opts.q?.trim() ? sql`(g.title ilike ${contains(opts.q)} or g.id ilike ${contains(opts.q)} or u.nickname ilike ${contains(opts.q)} or u.handle ilike ${contains(opts.q)})` : undefined,
    ].filter((x): x is SQL => Boolean(x)),
    sql` and `,
  );
  const order = opts.sort === 'visits7' ? sql`visits7 desc, g.created_at desc` : opts.sort === 'visits' ? sql`visits_total desc, g.created_at desc` : sql`g.created_at desc`;
  const [t] = await rows(sql`select count(*) as n from galleries g join users u on u.id = g.owner_id join categories c on c.id = g.category_id where ${where}`);
  const list = await rows(sql`
    select * from (
      select g.id, g.title, u.nickname as owner_name, u.handle as owner_handle, (u.role = 'operator') as is_curator, c.slug as category,
             g.visibility, g.created_at, g.updated_at,
             (select count(*) from artworks a where a.gallery_id = g.id) as artwork_count,
             (select count(*) from artworks a where a.gallery_id = g.id and (a.owner_hidden or a.moderation <> 'none')) as hidden_count,
             coalesce((select sum(s.visits) from gallery_daily_stats s where s.gallery_id = g.id), 0) as visits_total,
             coalesce((select sum(s.visits) from gallery_daily_stats s where s.gallery_id = g.id and s.day >= ${from7}::date), 0) as visits7,
             coalesce((select sum(s.impressions) from gallery_daily_stats s where s.gallery_id = g.id), 0) as impressions_total,
             (select max(s.day) from gallery_daily_stats s where s.gallery_id = g.id and s.visits > 0) as last_visit_day
      from galleries g join users u on u.id = g.owner_id join categories c on c.id = g.category_id
      where ${where}
    ) g order by ${order}, g.id limit ${opts.pageSize} offset ${offsetOf(opts)}`);
  return page(
    list.map((g) => ({
      id: String(g.id),
      title: String(g.title),
      ownerName: String(g.owner_name),
      ownerHandle: (g.owner_handle as string | null) ?? null,
      isCurator: Boolean(g.is_curator),
      category: String(g.category),
      visibility: g.visibility as AdminGalleryRow['visibility'],
      artworkCount: num(g.artwork_count),
      hiddenArtworkCount: num(g.hidden_count),
      visitsTotal: num(g.visits_total),
      visits7: num(g.visits7),
      impressionsTotal: num(g.impressions_total),
      lastVisitDay: dayText(g.last_visit_day),
      updatedAt: iso(g.updated_at),
      createdAt: iso(g.created_at),
    })),
    opts,
    num(t?.n),
  );
}

// ── 작품 ────────────────────────────────────────────────
const statusSql: Record<ArtworkStatus, SQL> = {
  active: sql`(a.moderation = 'none' and not a.owner_hidden)`,
  owner_hidden: sql`(a.moderation = 'none' and a.owner_hidden)`,
  admin_hidden: sql`a.moderation = 'hidden'`,
  removed: sql`a.moderation = 'removed'`,
};

export async function listArtworks(opts: {
  q?: string;
  status?: ArtworkStatus;
  /** 작품 유형으로 거르기: 사진 / YouTube 영상 */
  media?: ArtworkKind;
  kind?: 'curator' | 'member';
  galleryId?: string;
  reported?: boolean;
  sort: 'recent' | 'views' | 'reports';
  page: number;
  pageSize: number;
}): Promise<AdminPage<AdminArtworkRow>> {
  const where = sql.join(
    [
      sql`true`,
      opts.status ? statusSql[opts.status] : undefined,
      opts.media ? sql`a.kind = ${opts.media}` : undefined,
      opts.kind === 'curator' ? sql`u.role = 'operator'` : opts.kind === 'member' ? sql`u.role <> 'operator'` : undefined,
      opts.galleryId ? sql`a.gallery_id = ${opts.galleryId}` : undefined,
      opts.reported ? sql`exists (select 1 from artwork_reports r where r.artwork_id = a.id and r.status in ('received', 'reviewing'))` : undefined,
      opts.q?.trim() ? sql`(a.title ilike ${contains(opts.q)} or a.id ilike ${contains(opts.q)} or a.video_id = ${opts.q.trim()} or g.title ilike ${contains(opts.q)} or u.nickname ilike ${contains(opts.q)})` : undefined,
    ].filter((x): x is SQL => Boolean(x)),
    sql` and `,
  );
  const order = opts.sort === 'views' ? sql`views desc, created_at desc` : opts.sort === 'reports' ? sql`open_reports desc, created_at desc` : sql`created_at desc`;
  const [t] = await rows(sql`select count(*) as n from artworks a join galleries g on g.id = a.gallery_id join users u on u.id = g.owner_id where ${where}`);
  const list = await rows(sql`
    select * from (
      select a.id, a.title, a.kind, a.image_path, a.video_id, a.owner_hidden, a.moderation, a.moderation_reason, a.created_at,
             g.id as gallery_id, g.title as gallery_title, g.visibility as gallery_visibility, u.nickname as owner_name, (u.role = 'operator') as is_curator,
             coalesce((select sum(s.views) from artwork_daily_stats s where s.artwork_id = a.id), 0) as views,
             coalesce((select sum(s.expands) from artwork_daily_stats s where s.artwork_id = a.id), 0) as expands,
             coalesce((select sum(s.plays) from artwork_daily_stats s where s.artwork_id = a.id), 0) as plays,
             (select count(*) from artwork_reports r where r.artwork_id = a.id and r.status in ('received', 'reviewing')) as open_reports
      from artworks a join galleries g on g.id = a.gallery_id join users u on u.id = g.owner_id
      where ${where}
    ) a order by ${order}, id limit ${opts.pageSize} offset ${offsetOf(opts)}`);
  return page(
    list.map((a) => ({
      id: String(a.id),
      title: String(a.title),
      ...mediaOf(a),
      galleryId: String(a.gallery_id),
      galleryTitle: String(a.gallery_title),
      galleryVisibility: a.gallery_visibility as AdminArtworkRow['galleryVisibility'],
      ownerName: String(a.owner_name),
      isCurator: Boolean(a.is_curator),
      status: artworkStatusOf({ ownerHidden: Boolean(a.owner_hidden), moderation: String(a.moderation) }),
      moderationReason: (a.moderation_reason as string | null) ?? null,
      views: num(a.views),
      expands: num(a.expands),
      plays: num(a.plays),
      openReports: num(a.open_reports),
      createdAt: iso(a.created_at),
    })),
    opts,
    num(t?.n),
  );
}

/**
 * 작품 조치: 숨김(hide)·삭제 처리(remove)·다시 공개(restore). 조치와 감사 로그를 한 트랜잭션에 쓴다.
 * resolveReports 면 그 작품의 처리 전 신고를 "조치 완료" 로 함께 닫는다 (다시 공개는 신고를 건드리지 않는다).
 * 주인이 정한 사용자 비공개(owner_hidden)는 바꾸지 않는다 — 다시 공개해도 주인이 숨긴 작품은 숨긴 채로 남는다.
 */
export async function moderateArtwork(admin: UserRow, artworkId: string, input: { action: ModerationAction; reason: string; resolveReports: boolean }, now = new Date()) {
  return db.transaction(async (tx) => {
    const [row] = await tx.select().from(artworks).where(eq(artworks.id, artworkId)).for('update');
    if (!row) throw notFound('작품을 찾을 수 없습니다.');
    const next = MODERATION_RESULT[input.action];
    if (row.moderation === next) throw conflict('NO_CHANGE', '이미 그 상태입니다.');
    const before = { moderation: row.moderation, status: artworkStatusOf(row), moderationReason: row.moderationReason };
    const moderationReason = next === 'none' ? null : input.reason;
    await tx.update(artworks).set({ moderation: next, moderationReason, moderatedAt: now }).where(eq(artworks.id, artworkId));
    let resolvedReportIds: string[] = [];
    if (input.resolveReports && input.action !== 'restore') {
      const closed = await tx
        .update(artworkReports)
        .set({ status: 'resolved', handledBy: admin.id, handledAt: now, resolutionNote: input.reason })
        .where(and(eq(artworkReports.artworkId, artworkId), inArray(artworkReports.status, [...OPEN_REPORT_STATUSES])))
        .returning({ id: artworkReports.id });
      resolvedReportIds = closed.map((r) => r.id);
    }
    const after = { moderation: next, status: artworkStatusOf({ ownerHidden: row.ownerHidden, moderation: next }), moderationReason, ...(resolvedReportIds.length ? { resolvedReportIds } : {}) };
    await tx.insert(adminActions).values({
      adminId: admin.id,
      adminName: admin.nickname,
      targetType: 'artwork',
      targetId: artworkId,
      targetLabel: row.title,
      action: `artwork_${input.action}`,
      before,
      after,
      reason: input.reason,
      createdAt: now,
    });
    return { id: artworkId, galleryId: row.galleryId, status: after.status, moderationReason, resolvedReportIds };
  });
}

// ── 신고 ────────────────────────────────────────────────
export async function listReports(opts: { status?: ReportStatus | 'open'; page: number; pageSize: number }): Promise<AdminPage<AdminReportRow>> {
  const where =
    opts.status === 'open' ? sql`r.status in ('received', 'reviewing')` : opts.status ? sql`r.status = ${opts.status}` : sql`true`;
  const [t] = await rows(sql`select count(*) as n from artwork_reports r where ${where}`);
  const list = await rows(sql`
    select r.*, a.id as live_artwork_id, a.kind, a.image_path, a.video_id, a.owner_hidden, a.moderation, rep.nickname as reporter_name, h.nickname as handler_name
    from artwork_reports r
    left join artworks a on a.id = r.artwork_id
    left join users rep on rep.id = r.reporter_id
    left join users h on h.id = r.handled_by
    where ${where}
    order by (r.status in ('received', 'reviewing')) desc, r.created_at desc, r.id
    limit ${opts.pageSize} offset ${offsetOf(opts)}`);
  return page(
    list.map((r) => ({
      id: String(r.id),
      artworkId: (r.artwork_id as string | null) ?? null,
      artworkTitle: String(r.artwork_title),
      galleryId: (r.gallery_id as string | null) ?? null,
      // 작품이 지워졌으면(live_artwork_id 가 null) 신고할 때 적어 둔 제목만 남는다
      thumbUrl: r.live_artwork_id ? mediaOf(r).thumbUrl : null,
      artworkKind: r.live_artwork_id ? mediaOf(r).kind : null,
      videoId: r.live_artwork_id ? mediaOf(r).videoId : null,
      watchUrl: r.live_artwork_id ? mediaOf(r).watchUrl : null,
      artworkStatus: r.live_artwork_id ? artworkStatusOf({ ownerHidden: Boolean(r.owner_hidden), moderation: String(r.moderation) }) : null,
      reason: r.reason as ReportReason,
      detail: String(r.detail),
      status: r.status as ReportStatus,
      reporterName: (r.reporter_name as string | null) ?? null,
      handledByName: (r.handler_name as string | null) ?? null,
      handledAt: r.handled_at ? iso(r.handled_at) : null,
      resolutionNote: (r.resolution_note as string | null) ?? null,
      createdAt: iso(r.created_at),
    })),
    opts,
    num(t?.n),
  );
}

/** 신고 처리 상태를 바꾼다 (검토 중·조치 완료·기각). 처리한 관리자와 시각을 남기고 감사 로그에 쓴다 */
export async function updateReport(admin: UserRow, reportId: string, input: { status: Exclude<ReportStatus, 'received'>; note: string }, now = new Date()) {
  return db.transaction(async (tx) => {
    const [row] = await tx.select().from(artworkReports).where(eq(artworkReports.id, reportId)).for('update');
    if (!row) throw notFound('신고를 찾을 수 없습니다.');
    if (row.status === input.status) throw conflict('NO_CHANGE', '이미 그 상태입니다.');
    const note = input.note.trim() || null;
    await tx.update(artworkReports).set({ status: input.status, handledBy: admin.id, handledAt: now, resolutionNote: note }).where(eq(artworkReports.id, reportId));
    await tx.insert(adminActions).values({
      adminId: admin.id,
      adminName: admin.nickname,
      targetType: 'report',
      targetId: reportId,
      targetLabel: row.artworkTitle,
      action: 'report_status',
      before: { status: row.status },
      after: { status: input.status, artworkId: row.artworkId },
      reason: note ?? '',
      createdAt: now,
    });
    return { id: reportId, status: input.status, handledAt: now.toISOString(), resolutionNote: note };
  });
}

// ── 댓글·방명록 (D-116~D-118) ──────────────────────────
const commentStatusSql: Record<CommentStatus, SQL> = {
  visible: sql`(c.deleted_at is null and c.moderation = 'none')`,
  hidden: sql`(c.deleted_at is null and c.moderation = 'hidden')`,
  deleted: sql`c.deleted_at is not null`,
};
export const iso8 = (s: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(s);

/** 댓글·방명록 목록 (지운 글·숨긴 글 포함). 작성자·전시관·작품을 한 번의 조인으로 읽는다 */
export async function listAdminComments(opts: { q?: string; kind?: CommentKind; status?: CommentStatus; reported?: boolean; galleryId?: string; page: number; pageSize: number }): Promise<AdminPage<AdminCommentRow>> {
  const where = sql.join(
    [
      sql`true`,
      opts.kind ? sql`c.kind = ${opts.kind}` : undefined,
      opts.status ? commentStatusSql[opts.status] : undefined,
      opts.galleryId ? sql`c.gallery_id = ${opts.galleryId}` : undefined,
      opts.reported ? sql`exists (select 1 from comment_reports r where r.comment_id = c.id and r.status in ('received', 'reviewing'))` : undefined,
      opts.q?.trim() ? sql`(c.body ilike ${contains(opts.q)} or u.nickname ilike ${contains(opts.q)} or u.handle ilike ${contains(opts.q)} or g.title ilike ${contains(opts.q)})` : undefined,
    ].filter((x): x is SQL => Boolean(x)),
    sql` and `,
  );
  const from = sql`comments c join users u on u.id = c.author_id join galleries g on g.id = c.gallery_id left join artworks a on a.id = c.artwork_id`;
  const [t] = await rows(sql`select count(*) as n from ${from} where ${where}`);
  const list = await rows(sql`
    select c.id, c.kind, c.body, c.deleted_at, c.deleted_by, c.moderation, c.moderation_reason, c.created_at,
           u.nickname as author_name, u.handle as author_handle, g.id as gallery_id, g.title as gallery_title, a.id as artwork_id, a.title as artwork_title,
           (select count(*) from comment_reports r where r.comment_id = c.id and r.status in ('received', 'reviewing')) as open_reports
    from ${from} where ${where}
    order by c.created_at desc, c.id desc limit ${opts.pageSize} offset ${offsetOf(opts)}`);
  return page(
    list.map((c) => ({
      id: String(c.id),
      kind: c.kind as CommentKind,
      body: String(c.body),
      authorName: String(c.author_name),
      authorHandle: (c.author_handle as string | null) ?? null,
      galleryId: String(c.gallery_id),
      galleryTitle: String(c.gallery_title),
      artworkId: (c.artwork_id as string | null) ?? null,
      artworkTitle: (c.artwork_title as string | null) ?? null,
      status: commentStatusOf({ deletedAt: c.deleted_at, moderation: String(c.moderation) }),
      deletedBy: (c.deleted_by as 'author' | 'owner' | null) ?? null,
      moderationReason: (c.moderation_reason as string | null) ?? null,
      openReports: num(c.open_reports),
      createdAt: iso(c.created_at),
    })),
    opts,
    num(t?.n),
  );
}

/**
 * 댓글·방명록 조치: 숨김(hide)·다시 보이기(restore). 지우지 않는다 — 숨긴 글은 누구에게도 보이지 않고 수에서도 빠진다.
 * 사유는 글에 남기고(moderation_reason) 조치는 감사 로그에 쓴다. resolveReports 면 그 글의 처리 전 신고를 함께 닫는다.
 */
export async function moderateComment(admin: UserRow, commentId: string, input: { action: CommentModerationAction; reason: string; resolveReports: boolean }, now = new Date()) {
  if (!iso8(commentId)) throw notFound('글을 찾을 수 없습니다.');
  return db.transaction(async (tx) => {
    const [row] = await tx.select().from(comments).where(eq(comments.id, commentId)).for('update');
    if (!row) throw notFound('글을 찾을 수 없습니다.');
    const next = input.action === 'hide' ? ('hidden' as const) : ('none' as const);
    if (row.moderation === next) throw conflict('NO_CHANGE', '이미 그 상태입니다.');
    const moderationReason = next === 'none' ? null : input.reason;
    await tx.update(comments).set({ moderation: next, moderationReason, moderatedAt: now }).where(eq(comments.id, commentId));
    let resolvedReportIds: string[] = [];
    if (input.resolveReports && input.action === 'hide') {
      const closed = await tx
        .update(commentReports)
        .set({ status: 'resolved', handledBy: admin.id, handledAt: now, resolutionNote: input.reason })
        .where(and(eq(commentReports.commentId, commentId), inArray(commentReports.status, [...OPEN_REPORT_STATUSES])))
        .returning({ id: commentReports.id });
      resolvedReportIds = closed.map((r) => r.id);
    }
    const status = commentStatusOf({ deletedAt: row.deletedAt, moderation: next });
    await tx.insert(adminActions).values({
      adminId: admin.id,
      adminName: admin.nickname,
      targetType: 'comment',
      targetId: commentId,
      targetLabel: row.body.slice(0, 80),
      action: `comment_${input.action}`,
      before: { kind: row.kind, moderation: row.moderation, status: commentStatusOf(row), moderationReason: row.moderationReason },
      after: { kind: row.kind, moderation: next, status, moderationReason, ...(resolvedReportIds.length ? { resolvedReportIds } : {}) },
      reason: input.reason,
      createdAt: now,
    });
    return { id: commentId, status, moderationReason, resolvedReportIds };
  });
}

export async function listCommentReports(opts: { status?: ReportStatus | 'open'; kind?: CommentKind; page: number; pageSize: number }): Promise<AdminPage<AdminCommentReportRow>> {
  const where = sql.join(
    [opts.status === 'open' ? sql`r.status in ('received', 'reviewing')` : opts.status ? sql`r.status = ${opts.status}` : sql`true`, opts.kind ? sql`r.kind = ${opts.kind}` : undefined].filter((x): x is SQL => Boolean(x)),
    sql` and `,
  );
  const [t] = await rows(sql`select count(*) as n from comment_reports r where ${where}`);
  const list = await rows(sql`
    select r.*, c.deleted_at, c.moderation, c.id as live_comment_id, g.title as gallery_title, a.title as artwork_title, rep.nickname as reporter_name, h.nickname as handler_name
    from comment_reports r
    left join comments c on c.id = r.comment_id
    left join galleries g on g.id = r.gallery_id
    left join artworks a on a.id = r.artwork_id
    left join users rep on rep.id = r.reporter_id
    left join users h on h.id = r.handled_by
    where ${where}
    order by (r.status in ('received', 'reviewing')) desc, r.created_at desc, r.id
    limit ${opts.pageSize} offset ${offsetOf(opts)}`);
  return page(
    list.map((r) => ({
      id: String(r.id),
      commentId: (r.comment_id as string | null) ?? null,
      kind: r.kind as CommentKind,
      body: String(r.comment_body),
      authorName: String(r.author_name),
      galleryId: (r.gallery_id as string | null) ?? null,
      galleryTitle: (r.gallery_title as string | null) ?? null,
      artworkId: (r.artwork_id as string | null) ?? null,
      artworkTitle: (r.artwork_title as string | null) ?? null,
      commentStatus: r.live_comment_id ? commentStatusOf({ deletedAt: r.deleted_at, moderation: String(r.moderation) }) : null,
      reason: r.reason as CommentReportReason,
      detail: String(r.detail),
      status: r.status as ReportStatus,
      reporterName: (r.reporter_name as string | null) ?? null,
      handledByName: (r.handler_name as string | null) ?? null,
      handledAt: r.handled_at ? iso(r.handled_at) : null,
      resolutionNote: (r.resolution_note as string | null) ?? null,
      createdAt: iso(r.created_at),
    })),
    opts,
    num(t?.n),
  );
}

/** 댓글·방명록 신고의 처리 상태를 바꾼다 (검토 중·조치 완료·기각). 작품 신고(updateReport)와 같은 흐름이다 */
export async function updateCommentReport(admin: UserRow, reportId: string, input: { status: Exclude<ReportStatus, 'received'>; note: string }, now = new Date()) {
  if (!iso8(reportId)) throw notFound('신고를 찾을 수 없습니다.');
  return db.transaction(async (tx) => {
    const [row] = await tx.select().from(commentReports).where(eq(commentReports.id, reportId)).for('update');
    if (!row) throw notFound('신고를 찾을 수 없습니다.');
    if (row.status === input.status) throw conflict('NO_CHANGE', '이미 그 상태입니다.');
    const note = input.note.trim() || null;
    await tx.update(commentReports).set({ status: input.status, handledBy: admin.id, handledAt: now, resolutionNote: note }).where(eq(commentReports.id, reportId));
    await tx.insert(adminActions).values({
      adminId: admin.id,
      adminName: admin.nickname,
      targetType: 'comment_report',
      targetId: reportId,
      targetLabel: row.commentBody.slice(0, 80),
      action: 'report_status',
      before: { status: row.status },
      after: { status: input.status, commentId: row.commentId, kind: row.kind },
      reason: note ?? '',
      createdAt: now,
    });
    return { id: reportId, status: input.status, handledAt: now.toISOString(), resolutionNote: note };
  });
}

// ── 조치 이력 ───────────────────────────────────────────
export async function listActions(opts: { targetType?: AdminActionTarget; targetId?: string; page: number; pageSize: number }): Promise<AdminPage<AdminActionRow>> {
  const where = and(opts.targetType ? eq(adminActions.targetType, opts.targetType) : undefined, opts.targetId ? eq(adminActions.targetId, opts.targetId) : undefined);
  const [t] = await db.select({ n: sql<number>`count(*)::int` }).from(adminActions).where(where);
  const list = await db
    .select()
    .from(adminActions)
    .where(where)
    .orderBy(sql`${adminActions.createdAt} desc, ${adminActions.id} desc`)
    .limit(opts.pageSize)
    .offset(offsetOf(opts));
  return page(
    list.map((a) => ({
      id: a.id,
      adminId: a.adminId,
      adminName: a.adminName,
      targetType: a.targetType,
      targetId: a.targetId,
      targetLabel: a.targetLabel,
      action: a.action,
      before: a.before,
      after: a.after,
      reason: a.reason,
      createdAt: a.createdAt.toISOString(),
    })),
    opts,
    t?.n ?? 0,
  );
}
