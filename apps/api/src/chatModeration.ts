// 채팅 신고와 운영자의 이용 제한 (D-152, D-153).
//
// - 채팅은 DB 에 저장하지 않는다. 신고할 때 서버 메모리에 15분 동안 남아 있는 그 글과, 같은 사람이 같은 채널에서 바로 앞에 쓴 글(최대 4개)만
//   증거로 chat_reports 에 남긴다. 다른 사람의 글·접속 주소는 남기지 않는다. 처리한 신고는 90일 뒤 글 내용을 지운다.
// - 신고는 그 글을 실제로 받은 회원(이메일 인증)만 할 수 있다 — 허브가 받은 사람 목록으로 확인한다.
// - 이용 제한은 운영자가 거는 것이다 (사용자끼리의 차단과 다르다). 걸고 풀 때 사유가 필수이고 조치 이력(admin_actions)에 남는다.
import { and, eq, inArray, isNotNull, isNull, lt, sql, type SQL } from 'drizzle-orm';
import {
  CHAT_EVIDENCE_RETENTION_DAYS,
  CATEGORIES,
  COMMENT_RULES,
  OPEN_REPORT_STATUSES,
  RESTRICTION_DURATIONS,
  parseStreetAssignmentId,
  placeLabel,
  type AdminChatReportRow,
  type AdminPage,
  type AdminRestrictionRow,
  type ChatReportReason,
  type RestrictionDuration,
  type ReportStatus,
} from '@gallery-town/shared';
import { iso, iso8, num, offsetOf, page, rows } from './admin';
import { db } from './db/client';
import { adminActions, chatReports, galleries, userRestrictions, users, type UserRow } from './db/schema';
import { badRequest, conflict, isUniqueViolation, notFound } from './lib/errors';
import { rateLimit } from './lib/rateLimit';
import { realtimeHooks } from './realtime/hooks';
import { realtime } from './realtime/socket';

/** 신고된 채널의 이름 (관리 화면에 보인다) */
async function roomLabelOf(base: string): Promise<string> {
  if (base === 'plaza') return placeLabel('plaza');
  if (base.startsWith('street:')) {
    const category = parseStreetAssignmentId(base.slice(7))?.category;
    return placeLabel('street', CATEGORIES.find((c) => c.slug === category)?.name);
  }
  const [g] = await db.select({ title: galleries.title }).from(galleries).where(eq(galleries.id, base.slice(8))).limit(1);
  return placeLabel('gallery', null, g?.title);
}

/** 채팅 글을 신고한다 (그 글을 받은 회원만, 서버가 그 글을 들고 있는 15분 안에) */
export async function reportChat(reporter: UserRow, input: { messageId: string; reason: ChatReportReason; detail: string }) {
  const evidence = realtime.hub()?.chatEvidence(input.messageId, reporter.id);
  if (!evidence) throw notFound('신고할 글을 찾을 수 없습니다. 채팅은 받은 뒤 15분 안에만 신고할 수 있습니다.');
  const { message, context } = evidence;
  if (message.senderId === reporter.id) throw badRequest('내가 쓴 글은 신고할 수 없습니다.');
  rateLimit.hit(`report-hour:${reporter.id}`, COMMENT_RULES.reportsPerHour, 3600_000);
  rateLimit.hit(`report-day:${reporter.id}`, COMMENT_RULES.reportsPerDay, 86_400_000);
  try {
    const [created] = await db
      .insert(chatReports)
      .values({
        reporterId: reporter.id,
        reportedUserId: message.senderId,
        reportedName: message.name,
        reportedHandle: message.senderHandle,
        room: message.base,
        channel: message.instance,
        roomLabel: await roomLabelOf(message.base),
        messageId: message.id,
        messageBody: message.text,
        messageAt: new Date(message.at),
        context: context.map((c) => ({ text: c.text, at: new Date(c.at).toISOString() })),
        reason: input.reason,
        detail: input.detail,
      })
      .returning({ id: chatReports.id, status: chatReports.status, createdAt: chatReports.createdAt });
    return { id: created!.id, status: created!.status, createdAt: created!.createdAt.toISOString() };
  } catch (err) {
    if (isUniqueViolation(err)) throw conflict('ALREADY_REPORTED', '이미 신고한 글입니다. 운영팀이 검토하고 있습니다.');
    throw err;
  }
}

// ── 관리자 ──────────────────────────────────────────────
const restrictionText = (v: unknown): string | null => (v === null || v === undefined ? null : v === 'permanent' ? 'permanent' : iso(v));

export async function listChatReports(opts: { status?: ReportStatus | 'open'; page: number; pageSize: number }): Promise<AdminPage<AdminChatReportRow>> {
  const where: SQL = opts.status === 'open' ? sql`r.status in ('received', 'reviewing')` : opts.status ? sql`r.status = ${opts.status}` : sql`true`;
  const [t] = await rows(sql`select count(*) as n from chat_reports r where ${where}`);
  const list = await rows(sql`
    select r.*, rep.nickname as reporter_name, h.nickname as handler_name,
           (select count(*) from chat_reports x where x.reported_user_id = r.reported_user_id) as reported_count,
           (select case when bool_or(x.ends_at is null) then 'permanent' else max(x.ends_at)::text end from user_restrictions x
              where x.user_id = r.reported_user_id and x.kind = 'chat' and x.lifted_at is null and (x.ends_at is null or x.ends_at > now())) as restriction
    from chat_reports r
    left join users rep on rep.id = r.reporter_id
    left join users h on h.id = r.handled_by
    where ${where}
    order by (r.status in ('received', 'reviewing')) desc, r.created_at desc, r.id
    limit ${opts.pageSize} offset ${offsetOf(opts)}`);
  return page(
    list.map((r) => ({
      id: String(r.id),
      reportedName: String(r.reported_name),
      reportedHandle: (r.reported_handle as string | null) ?? null,
      reportedUserId: (r.reported_user_id as string | null) ?? null,
      reportedRestriction: r.reported_user_id ? restrictionText(r.restriction) : null,
      reportedCount: r.reported_user_id ? num(r.reported_count) : 1,
      room: String(r.room),
      channel: num(r.channel),
      roomLabel: String(r.room_label),
      body: r.evidence_purged_at ? null : String(r.message_body),
      context: r.evidence_purged_at ? [] : ((r.context as { text: string; at: string }[] | null) ?? []),
      messageAt: iso(r.message_at),
      reason: r.reason as ChatReportReason,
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

/** 채팅 신고의 처리 상태를 바꾼다 (검토 중·조치 완료·기각). 이용 제한은 따로 건다 */
export async function updateChatReport(admin: UserRow, reportId: string, input: { status: Exclude<ReportStatus, 'received'>; note: string }, now = new Date()) {
  if (!iso8(reportId)) throw notFound('신고를 찾을 수 없습니다.');
  return db.transaction(async (tx) => {
    const [row] = await tx.select().from(chatReports).where(eq(chatReports.id, reportId)).for('update');
    if (!row) throw notFound('신고를 찾을 수 없습니다.');
    if (row.status === input.status) throw conflict('NO_CHANGE', '이미 그 상태입니다.');
    const note = input.note.trim() || null;
    await tx.update(chatReports).set({ status: input.status, handledBy: admin.id, handledAt: now, resolutionNote: note }).where(eq(chatReports.id, reportId));
    // 조치 이력은 지울 수 없으므로 글 내용을 적지 않는다 (증거는 신고 행에만, 보존 기간 뒤 지운다)
    await tx.insert(adminActions).values({
      adminId: admin.id,
      adminName: admin.nickname,
      targetType: 'chat_report',
      targetId: reportId,
      targetLabel: `${row.reportedName}${row.reportedHandle ? ` @${row.reportedHandle}` : ''} 의 채팅`,
      action: 'report_status',
      before: { status: row.status },
      after: { status: input.status, room: row.room, channel: row.channel },
      reason: note ?? '',
      createdAt: now,
    });
    return { id: reportId, status: input.status, handledAt: now.toISOString(), resolutionNote: note };
  });
}

/** 채팅 이용 제한을 건다 (D-153). 이미 걸려 있으면 새로 건 것이 함께 적용된다 (더 긴 쪽). 연결된 브라우저에도 바로 적용된다 */
export async function restrictUser(admin: UserRow, userId: string, input: { duration: RestrictionDuration; reason: string; reportId?: string }, now = new Date()) {
  if (!iso8(userId)) throw notFound('회원을 찾을 수 없습니다.');
  const [target] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
  if (!target) throw notFound('회원을 찾을 수 없습니다.');
  if (target.role !== 'user') throw badRequest('관리자·운영팀 계정에는 이용 제한을 걸 수 없습니다.');
  const ms = RESTRICTION_DURATIONS[input.duration];
  const endsAt = ms === null ? null : new Date(now.getTime() + ms);
  const row = await db.transaction(async (tx) => {
    const [created] = await tx.insert(userRestrictions).values({ userId, kind: 'chat', reason: input.reason, endsAt, createdBy: admin.id, createdAt: now }).returning();
    let resolvedReportId: string | null = null;
    if (input.reportId && iso8(input.reportId)) {
      const [closed] = await tx
        .update(chatReports)
        .set({ status: 'resolved', handledBy: admin.id, handledAt: now, resolutionNote: input.reason })
        .where(and(eq(chatReports.id, input.reportId), eq(chatReports.reportedUserId, userId), inArray(chatReports.status, [...OPEN_REPORT_STATUSES])))
        .returning({ id: chatReports.id });
      resolvedReportId = closed?.id ?? null;
    }
    await tx.insert(adminActions).values({
      adminId: admin.id,
      adminName: admin.nickname,
      targetType: 'user',
      targetId: userId,
      targetLabel: `${target.nickname}${target.handle ? ` @${target.handle}` : ''}`,
      action: 'restrict_chat',
      before: {},
      after: { restrictionId: created!.id, kind: 'chat', endsAt: endsAt?.toISOString() ?? null, ...(resolvedReportId ? { resolvedReportId } : {}) },
      reason: input.reason,
      createdAt: now,
    });
    return created!;
  });
  await pushRestriction(userId, now);
  return { id: row.id, endsAt: row.endsAt?.toISOString() ?? null };
}

/** 걸려 있는 이용 제한을 푼다 (사유 필수) */
export async function liftRestriction(admin: UserRow, restrictionId: string, reason: string, now = new Date()) {
  if (!iso8(restrictionId)) throw notFound('이용 제한을 찾을 수 없습니다.');
  const row = await db.transaction(async (tx) => {
    const [r] = await tx.select().from(userRestrictions).where(eq(userRestrictions.id, restrictionId)).for('update');
    if (!r) throw notFound('이용 제한을 찾을 수 없습니다.');
    if (r.liftedAt) throw conflict('NO_CHANGE', '이미 풀린 제한입니다.');
    await tx.update(userRestrictions).set({ liftedAt: now, liftedBy: admin.id }).where(eq(userRestrictions.id, restrictionId));
    const [u] = await tx.select({ nickname: users.nickname, handle: users.handle }).from(users).where(eq(users.id, r.userId)).limit(1);
    await tx.insert(adminActions).values({
      adminId: admin.id,
      adminName: admin.nickname,
      targetType: 'user',
      targetId: r.userId,
      targetLabel: u ? `${u.nickname}${u.handle ? ` @${u.handle}` : ''}` : '',
      action: 'lift_restriction',
      before: { restrictionId, kind: r.kind, endsAt: r.endsAt?.toISOString() ?? null },
      after: { liftedAt: now.toISOString() },
      reason,
      createdAt: now,
    });
    return r;
  });
  await pushRestriction(row.userId, now);
  return { id: restrictionId, liftedAt: now.toISOString() };
}

/** 지금 걸려 있는 채팅 제한을 다시 읽어 실시간 허브에 알린다 */
async function pushRestriction(userId: string, now: Date): Promise<void> {
  const list = await db
    .select({ endsAt: userRestrictions.endsAt })
    .from(userRestrictions)
    .where(and(eq(userRestrictions.userId, userId), eq(userRestrictions.kind, 'chat'), isNull(userRestrictions.liftedAt), sql`(${userRestrictions.endsAt} is null or ${userRestrictions.endsAt} > ${now})`));
  const until = list.length === 0 ? null : list.some((r) => r.endsAt === null) ? Infinity : Math.max(...list.map((r) => r.endsAt!.getTime()));
  realtimeHooks.chatRestrictionChanged(userId, until);
}

export async function listRestrictions(opts: { active?: boolean; userId?: string; page: number; pageSize: number }): Promise<AdminPage<AdminRestrictionRow>> {
  const where = sql.join(
    [
      sql`true`,
      opts.active ? sql`x.lifted_at is null and (x.ends_at is null or x.ends_at > now())` : undefined,
      opts.userId && iso8(opts.userId) ? sql`x.user_id = ${opts.userId}` : undefined,
    ].filter((v): v is SQL => Boolean(v)),
    sql` and `,
  );
  const [t] = await rows(sql`select count(*) as n from user_restrictions x where ${where}`);
  const list = await rows(sql`
    select x.*, u.nickname, u.handle, c.nickname as creator_name,
           (x.lifted_at is null and (x.ends_at is null or x.ends_at > now())) as active
    from user_restrictions x
    join users u on u.id = x.user_id
    left join users c on c.id = x.created_by
    where ${where}
    order by active desc, x.created_at desc, x.id
    limit ${opts.pageSize} offset ${offsetOf(opts)}`);
  return page(
    list.map((r) => ({
      id: String(r.id),
      userId: String(r.user_id),
      nickname: String(r.nickname),
      handle: (r.handle as string | null) ?? null,
      kind: 'chat' as const,
      reason: String(r.reason),
      endsAt: r.ends_at ? iso(r.ends_at) : null,
      createdByName: (r.creator_name as string | null) ?? null,
      createdAt: iso(r.created_at),
      liftedAt: r.lifted_at ? iso(r.lifted_at) : null,
      active: Boolean(r.active),
    })),
    opts,
    num(t?.n),
  );
}

/**
 * 처리한 지 보존 기간(90일)이 지난 채팅 신고의 글 내용을 지운다 (D-152). 행은 남겨 처리 기록·건수는 유지한다.
 * 처리 전 신고는 지우지 않는다. 서버가 하루에 한 번, 그리고 `npm run analytics:prune` 이 함께 부른다.
 */
export async function purgeChatEvidence(now = new Date()): Promise<number> {
  const cutoff = new Date(now.getTime() - CHAT_EVIDENCE_RETENTION_DAYS * 86_400_000);
  const purged = await db
    .update(chatReports)
    .set({ messageBody: '', context: [], evidencePurgedAt: now })
    .where(and(isNull(chatReports.evidencePurgedAt), isNotNull(chatReports.handledAt), lt(chatReports.handledAt, cutoff), inArray(chatReports.status, ['resolved', 'rejected'])))
    .returning({ id: chatReports.id });
  return purged.length;
}
