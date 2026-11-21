// 회원 탈퇴 (D-173). 계정 행 하나를 지우면 외래 키(cascade·set null)가 나머지를 정리하도록 스키마가 짜여 있다.
//
// 지우는 것(같은 트랜잭션): 계정·로그인 수단·세션·메일 토큰, 그 회원의 모든 전시관(공개 범위와 관계없이)과 작품·배치·일별 통계,
//   그 전시관에 다른 사람이 쓴 댓글·방명록, 그 회원이 다른 곳에 쓴 댓글·방명록·좋아요, 친구 관계와 요청, 차단(양쪽), 채팅 이용 제한.
// 이름표를 떼는 것(set null): 신고(작품·댓글·채팅)의 신고자·대상·처리자. 신고에 적어 둔 그 회원의 별명·공개 ID 는 "탈퇴한 회원"으로 바꾸고
//   검토에 필요한 내용(글·사유·처리 상태)만 남긴다 (D-175 — 보존 목적·기간은 별도 정책, 결정 전).
// 남기는 것(D-175): 공개 ID 예약 30일(`reserved_handles`), 이용 제한 중이면 이메일의 HMAC 을 제한이 끝날 때까지(`carried_restrictions`).
// 그대로 두는 것: 조치 이력(admin_actions, DB 트리거가 고치거나 지우지 못하게 한다), 회원을 알 수 없는 행동 이벤트 원본(90일)과 사이트·추천 일별 수.
// 업로드 파일: 트랜잭션 안에서 키를 pending_file_deletions 에 적고, 확정된 뒤에 지운다 — 실패하면 행이 남아 정기 작업이 다시 지운다.
// 메모리: 실시간 연결·입장권·초대·신고 확인용 채팅 글·차단 상태(`accountDeleted`), 추천의 방문 구성·최근 본 것·후보 캐시.
import { createHmac } from 'node:crypto';
import { and, asc, eq, gt, inArray, isNull, lte, or, sql } from 'drizzle-orm';
import { WITHDRAWAL_RULES } from '@gallery-town/shared';
import { db, type Tx } from './db/client';
import { artworks, authIdentities, carriedRestrictions, chatReports, commentReports, comments, friendships, galleries, pendingFileDeletions, reservedHandles, userRestrictions, users, type UserRow } from './db/schema';
import { env } from './env';
import { storageKeysOf } from './galleryData';
import { verifyPassword } from './lib/crypto';
import { badRequest, conflict } from './lib/errors';
import { normalizeEmail } from './validation';
import type { Storage } from './lib/storage';
import { realtimeHooks } from './realtime/hooks';
import { forgetRecommendViewer } from './recommend';

export interface WithdrawResult {
  /** 이미 다른 요청이 지운 계정이었다 (같은 계정의 탈퇴 요청이 겹쳤을 때) */
  alreadyDeleted: boolean;
  galleries: number;
  files: number;
  /** 지우지 못해 정기 작업에 남긴 파일 수 */
  filesPending: number;
}

/**
 * 탈퇴할 수 있는지와 비밀번호를 확인한다 (지우기 전에). 세션을 확인한 사이에 같은 계정의 다른 요청이 이미 지웠으면 'gone'
 */
export async function checkWithdrawal(user: UserRow, password: string): Promise<'ok' | 'gone'> {
  // 관리자는 먼저 권한을 거둔 뒤에 탈퇴한다 — 마지막 관리자가 실수로 사라지지 않게 (`npm run admin:revoke`)
  if (user.role !== 'user') throw conflict('ADMIN_CANNOT_WITHDRAW', '관리자 계정은 탈퇴할 수 없습니다. 관리자 권한을 먼저 거둔 뒤에 탈퇴해 주세요.');
  const [identity] = await db
    .select({ passwordHash: authIdentities.passwordHash })
    .from(authIdentities)
    .where(and(eq(authIdentities.userId, user.id), eq(authIdentities.provider, 'email')))
    .limit(1);
  if (!identity) {
    const [still] = await db.select({ id: users.id }).from(users).where(eq(users.id, user.id)).limit(1);
    if (!still) return 'gone';
  }
  if (!identity?.passwordHash || !(await verifyPassword(identity.passwordHash, password))) throw badRequest('비밀번호가 올바르지 않습니다.');
  return 'ok';
}

/**
 * 계정과 그 회원의 데이터를 지운다. 같은 계정의 요청이 겹치면 계정 행의 잠금으로 줄을 세우고, 뒤의 요청은 이미 지워진 것을 보고 그대로 끝난다.
 * DB 가 실패하면 아무것도 지워지지 않는다(파일·메모리도 건드리기 전). 파일 삭제가 실패해도 탈퇴는 끝난 것이고 남은 파일은 다시 지운다.
 */
export async function withdrawAccount(userId: string, storage: Storage, now = new Date()): Promise<WithdrawResult> {
  const done = await db.transaction(async (tx) => {
    const [me] = await tx.select({ id: users.id }).from(users).where(eq(users.id, userId)).for('update');
    if (!me) return null;
    // 그 회원의 전시관을 잠근다 — 진행 중인 작품 올리기·고치기(lockGallery)와 줄을 세워, 지운 뒤에 새 작품·파일이 생기지 않게 한다
    const owned = await tx.select({ id: galleries.id }).from(galleries).where(eq(galleries.ownerId, userId)).for('update');
    const galleryIds = owned.map((g) => g.id);
    const keys = galleryIds.length ? storageKeysOf(await tx.select({ imagePath: artworks.imagePath }).from(artworks).where(inArray(artworks.galleryId, galleryIds))) : [];
    const pairs = await tx
      .select({ low: friendships.userLow, high: friendships.userHigh })
      .from(friendships)
      .where(or(eq(friendships.userLow, userId), eq(friendships.userHigh, userId)));
    const counterparts = pairs.map((p) => (p.low === userId ? p.high : p.low));
    if (keys.length) await tx.insert(pendingFileDeletions).values(keys.map((key) => ({ key }))).onConflictDoNothing();
    await holdIdentity(tx, userId, now);
    await minimizeReports(tx, userId);
    // 나머지는 외래 키가 함께 지운다 (위 머리말)
    await tx.delete(users).where(eq(users.id, userId));
    return { galleryIds, keys, counterparts };
  });
  if (!done) return { alreadyDeleted: true, galleries: 0, files: 0, filesPending: 0 };

  // 확정된 뒤: 열린 연결과 메모리를 정리한다
  realtimeHooks.userSessionsEnded(userId);
  realtimeHooks.accountDeleted(userId);
  // 그 회원의 전시관에 들어와 있던 사람을 내보낸다 (전시관이 없으므로 `denied gone`)
  for (const id of done.galleryIds) realtimeHooks.galleryChanged(id);
  // 친구·요청 상대의 목록에서 빠진다
  if (done.counterparts.length) realtimeHooks.friendsChanged(done.counterparts);
  forgetRecommendViewer(userId);

  const pending = await processFileDeletions(storage, done.keys);
  return { alreadyDeleted: false, galleries: done.galleryIds.length, files: done.keys.length, filesPending: pending };
}

/**
 * 지워야 할 파일을 지운다. keys 를 주면 그것만, 아니면 쌓인 것을 오래된 것부터 limit 개.
 * 지운 파일의 행은 빼고, 실패한 것은 시도 횟수만 올려 남긴다. 남은(실패한) 수를 돌려준다.
 */
export async function processFileDeletions(storage: Storage, keys?: readonly string[], limit = 500): Promise<number> {
  const todo =
    keys ??
    (
      await db
        .select({ key: pendingFileDeletions.key })
        .from(pendingFileDeletions)
        .orderBy(asc(pendingFileDeletions.createdAt))
        .limit(limit)
    ).map((r) => r.key);
  let failed = 0;
  for (const key of todo) {
    try {
      await storage.delete(key);
      await db.delete(pendingFileDeletions).where(eq(pendingFileDeletions.key, key));
    } catch (err) {
      failed++;
      console.error('[storage] 탈퇴 회원의 파일을 지우지 못해 다음에 다시 지웁니다:', key, err);
      await db
        .update(pendingFileDeletions)
        .set({ attempts: sql`${pendingFileDeletions.attempts} + 1`, lastAttemptAt: new Date() })
        .where(eq(pendingFileDeletions.key, key))
        .catch(() => undefined);
    }
  }
  return failed;
}

// ── 탈퇴 뒤에 남기는 최소한의 것 (D-175) ─────────────────────
export const WITHDRAWN_NAME = '탈퇴한 회원';
const DAY_MS = 86_400_000;

/** 이메일을 알아볼 수 없는 값으로 (DB 밖의 비밀값으로 만든 HMAC). 같은 이메일이면 같은 값 — 재가입을 알아보는 데만 쓴다 */
export const withdrawnEmailHash = (email: string): string =>
  createHmac('sha256', env.accountHashSecret).update(`gallery-town:withdrawn-email:${normalizeEmail(email)}`).digest('hex');

/**
 * 탈퇴하는 회원의 공개 ID 를 30일 예약하고, 지금 걸려 있는 이용 제한이 있으면 이메일 해시로 이어 둔다.
 * 제한이 없으면 이메일에 대해서는 아무것도 남기지 않는다
 */
async function holdIdentity(tx: Tx, userId: string, now: Date): Promise<void> {
  const [u] = await tx.select({ handle: users.handle }).from(users).where(eq(users.id, userId));
  if (u?.handle) {
    const until = new Date(now.getTime() + WITHDRAWAL_RULES.handleHoldDays * DAY_MS);
    await tx.insert(reservedHandles).values({ handle: u.handle, reservedUntil: until }).onConflictDoUpdate({ target: reservedHandles.handle, set: { reservedUntil: sql`greatest(${reservedHandles.reservedUntil}, excluded.reserved_until)` } });
  }
  const active = await tx
    .select({ kind: userRestrictions.kind, endsAt: userRestrictions.endsAt })
    .from(userRestrictions)
    .where(and(eq(userRestrictions.userId, userId), isNull(userRestrictions.liftedAt), or(isNull(userRestrictions.endsAt), gt(userRestrictions.endsAt, now))));
  if (!active.length) return;
  const [identity] = await tx.select({ email: authIdentities.providerUserId }).from(authIdentities).where(and(eq(authIdentities.userId, userId), eq(authIdentities.provider, 'email'))).limit(1);
  if (!identity) return;
  const emailHash = withdrawnEmailHash(identity.email);
  for (const kind of new Set(active.map((r) => r.kind))) {
    const rows = active.filter((r) => r.kind === kind);
    // 여러 개면 가장 늦게 끝나는 것 (풀 때까지가 하나라도 있으면 풀 때까지)
    const restrictionEndsAt = rows.some((r) => r.endsAt === null) ? null : new Date(Math.max(...rows.map((r) => r.endsAt!.getTime())));
    const expiresAt = restrictionEndsAt ?? new Date(now.getTime() + WITHDRAWAL_RULES.indefiniteSanctionCarryDays * DAY_MS);
    await tx
      .insert(carriedRestrictions)
      .values({ emailHash, kind, restrictionEndsAt, expiresAt })
      .onConflictDoUpdate({ target: [carriedRestrictions.emailHash, carriedRestrictions.kind], set: { restrictionEndsAt, expiresAt } });
  }
}

/** 신고에 적힌 탈퇴 회원의 이름을 지운다 — 글·사유·처리 상태는 검토용으로 남긴다 (계정 행을 지우기 전에, 댓글이 아직 있을 때) */
async function minimizeReports(tx: Tx, userId: string): Promise<void> {
  await tx.update(chatReports).set({ reportedName: WITHDRAWN_NAME, reportedHandle: null }).where(eq(chatReports.reportedUserId, userId));
  await tx
    .update(commentReports)
    .set({ authorName: WITHDRAWN_NAME })
    .where(inArray(commentReports.commentId, tx.select({ id: comments.id }).from(comments).where(eq(comments.authorId, userId))));
}

/** 공개 ID 를 정할 수 있는지 — 탈퇴한 회원의 ID 는 예약 기간 동안 안 된다 */
export async function handleReserved(tx: Tx | typeof db, handle: string, now = new Date()): Promise<boolean> {
  const [r] = await tx.select({ handle: reservedHandles.handle }).from(reservedHandles).where(and(eq(reservedHandles.handle, handle), gt(reservedHandles.reservedUntil, now))).limit(1);
  return Boolean(r);
}

/**
 * 새로 가입한 계정의 이메일이 이용 제한 중에 탈퇴한 계정의 것이면 남은 제한을 다시 걸고 기록을 지운다 (가입 트랜잭션 안에서).
 * 사유는 고정 문구 — 이전 계정의 사유를 남기지 않는다
 */
export async function reapplyCarriedRestrictions(tx: Tx, userId: string, email: string, now = new Date()): Promise<number> {
  const emailHash = withdrawnEmailHash(email);
  const carried = await tx.delete(carriedRestrictions).where(eq(carriedRestrictions.emailHash, emailHash)).returning();
  const live = carried.filter((c) => c.expiresAt > now && (c.restrictionEndsAt === null || c.restrictionEndsAt > now));
  for (const c of live) await tx.insert(userRestrictions).values({ userId, kind: c.kind, reason: '탈퇴 전 이용 제한이 이어짐', endsAt: c.restrictionEndsAt, createdBy: null, createdAt: now });
  return live.length;
}

/** 기간이 지난 공개 ID 예약과 제재 기록을 지운다 (API 가 켤 때와 하루에 한 번) */
export async function purgeWithdrawalHolds(now = new Date()): Promise<{ handles: number; restrictions: number }> {
  const handles = await db.delete(reservedHandles).where(lte(reservedHandles.reservedUntil, now)).returning({ h: reservedHandles.handle });
  const restrictions = await db.delete(carriedRestrictions).where(lte(carriedRestrictions.expiresAt, now)).returning({ h: carriedRestrictions.emailHash });
  return { handles: handles.length, restrictions: restrictions.length };
}

