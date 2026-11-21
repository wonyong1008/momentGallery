// 친구·차단·접속 상태 공개 설정·따라가기·초대 (D-147~D-149, D-154~D-156).
//
// - 친구 관계는 두 사람 사이에 행 하나(friendships, user_low < user_high). 요청·수락·거절·취소·삭제와 차단은 두 사람의 잠금
//   (pg_advisory_xact_lock) 안에서 확인하고 바꾼다 — 동시에 서로 요청하거나, 요청과 차단이 겹쳐도 어긋나지 않는다.
// - 응답에는 별명·공개 ID 와 관계·요청·차단 행의 ID 만 담는다. 회원 ID·이메일은 내보내지 않는다.
// - 접속 상태와 있는 곳은 실시간 허브(서버 메모리)에서 읽는다. 상대의 공개 설정(presence_visible·location_shared)을 따른다.
// - 따라가기·초대는 들어갈 권한을 이 단계에서 한 번, 실제로 들어갈 때(socket.ts) 다시 확인한다. 친구라는 이유로 볼 수 없는 전시관에 들어가지 못한다.
import { and, count, eq, inArray, or, sql } from 'drizzle-orm';
import {
  CATEGORIES,
  FRIEND_RULES,
  JOIN_ERRORS,
  normalizeHandle,
  handleQuery,
  parseStreetAssignmentId,
  placeLabel,
  streetPeriodOpen,
  roomBaseOf,
  targetOfBase,
  type BlockDto,
  type CategoryId,
  type FriendDto,
  type FriendPlaceDto,
  type FriendRelationDto,
  type FriendRequestDto,
  type FriendsDto,
  type FriendUserDto,
  type JoinError,
  type JoinTicketDto,
  type PrivacyDto,
  type RoomTarget,
} from '@gallery-town/shared';
import { db } from './db/client';
import { friendships, galleries, userBlocks, users, type UserRow } from './db/schema';
import { ApiError, badRequest, conflict, notFound } from './lib/errors';
import { rateLimit } from './lib/rateLimit';
import { realtimeHooks } from './realtime/hooks';
import { authorize, realtime } from './realtime/socket';
import { acceptedFriendIds } from './galleryData';

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

const pairOf = (a: string, b: string): [string, string] => (a < b ? [a, b] : [b, a]);
/** 두 사람 사이의 일을 한 번에 하나씩 하게 잠근다 (트랜잭션이 끝나면 풀린다) */
const lockPair = (tx: Tx, a: string, b: string) => {
  const [low, high] = pairOf(a, b);
  return tx.execute(sql`select pg_advisory_xact_lock(hashtext(${low}), hashtext(${high}))`);
};
const joinError = (code: JoinError) => conflict(code, JOIN_ERRORS[code]);
const friendUser = (u: { nickname: string; handle: string | null }): FriendUserDto => ({ nickname: u.nickname, handle: u.handle ?? null });

/** 공개 ID 로 찾을 수 있는 회원 (운영팀 시스템 계정은 친구가 될 수 없다) */
async function findByHandle(raw: string): Promise<UserRow | undefined> {
  const handle = normalizeHandle(raw);
  if (!handleQuery(handle)) return undefined;
  const [row] = await db.select().from(users).where(and(eq(users.handle, handle), sql`${users.role} <> 'operator'`)).limit(1);
  return row;
}

async function blockBetween(tx: Tx | typeof db, a: string, b: string): Promise<{ byMe: boolean; byThem: boolean }> {
  const rows = await tx
    .select({ blocker: userBlocks.blockerId })
    .from(userBlocks)
    .where(or(and(eq(userBlocks.blockerId, a), eq(userBlocks.blockedId, b)), and(eq(userBlocks.blockerId, b), eq(userBlocks.blockedId, a))));
  return { byMe: rows.some((r) => r.blocker === a), byThem: rows.some((r) => r.blocker === b) };
}

async function friendCount(tx: Tx, userId: string): Promise<number> {
  const [r] = await tx
    .select({ n: count() })
    .from(friendships)
    .where(and(eq(friendships.status, 'accepted'), or(eq(friendships.userLow, userId), eq(friendships.userHigh, userId))));
  return r?.n ?? 0;
}

const notify = (...userIds: string[]) => realtimeHooks.friendsChanged(userIds);

// ── 요청 ────────────────────────────────────────────────
/**
 * 친구 요청을 보낸다. 상대가 이미 나에게 요청해 두었으면 그것을 수락한 것으로 한다 (둘 다 원했으므로).
 * 보내는 사람도 공개 ID 가 있어야 한다 — 받는 사람이 누가 보냈는지 알 수 있게.
 */
export async function sendFriendRequest(me: UserRow, handle: string): Promise<FriendRelationDto> {
  if (!me.handle) throw new ApiError(400, 'HANDLE_REQUIRED', '친구 요청을 보내려면 먼저 내 정보에서 공개 ID(@아이디)를 정해 주세요.');
  const target = await findByHandle(handle);
  if (!target) throw notFound('그 공개 ID 의 사용자를 찾을 수 없습니다.');
  if (target.id === me.id) throw badRequest('나에게는 친구 요청을 보낼 수 없습니다.');
  rateLimit.hit(`friend-req-hour:${me.id}`, FRIEND_RULES.requestsPerHour, 3600_000);
  rateLimit.hit(`friend-req-day:${me.id}`, FRIEND_RULES.requestsPerDay, 86_400_000);
  rateLimit.hit(`friend-req-pair:${me.id}:${target.id}`, FRIEND_RULES.samePairPerDay, 86_400_000);
  const [low, high] = pairOf(me.id, target.id);
  const result = await db.transaction(async (tx) => {
    await lockPair(tx, me.id, target.id);
    const blocks = await blockBetween(tx, me.id, target.id);
    if (blocks.byMe) throw conflict('BLOCKED', '차단한 사용자입니다. 차단을 풀어야 친구 요청을 보낼 수 있습니다.');
    // 상대가 나를 차단했다는 것은 알리지 않는다
    if (blocks.byThem) throw new ApiError(403, 'CANNOT_REQUEST', '이 사용자에게는 친구 요청을 보낼 수 없습니다.');
    const [row] = await tx.select().from(friendships).where(and(eq(friendships.userLow, low), eq(friendships.userHigh, high))).for('update');
    if (row?.status === 'accepted') throw conflict('ALREADY_FRIENDS', '이미 친구입니다.');
    if (row && row.requestedBy === me.id) throw conflict('ALREADY_REQUESTED', '이미 친구 요청을 보냈습니다. 상대가 수락하기를 기다려 주세요.');
    if ((await friendCount(tx, me.id)) >= FRIEND_RULES.maxFriends) throw conflict('TOO_MANY_FRIENDS', `친구는 ${FRIEND_RULES.maxFriends}명까지입니다.`);
    if (row) {
      // 상대가 먼저 보낸 요청이 있다: 수락
      if ((await friendCount(tx, target.id)) >= FRIEND_RULES.maxFriends) throw new ApiError(403, 'CANNOT_REQUEST', '이 사용자에게는 친구 요청을 보낼 수 없습니다.');
      await tx.update(friendships).set({ status: 'accepted', acceptedAt: new Date() }).where(eq(friendships.id, row.id));
      return { relation: 'friends' as const, id: row.id };
    }
    const [{ n } = { n: 0 }] = await tx.select({ n: count() }).from(friendships).where(and(eq(friendships.requestedBy, me.id), eq(friendships.status, 'pending')));
    if (n >= FRIEND_RULES.maxOutgoing) throw conflict('TOO_MANY_REQUESTS', `처리 전 보낸 요청은 ${FRIEND_RULES.maxOutgoing}개까지입니다. 오래된 요청을 취소해 주세요.`);
    const [created] = await tx.insert(friendships).values({ userLow: low, userHigh: high, requestedBy: me.id }).returning({ id: friendships.id });
    return { relation: 'outgoing' as const, id: created!.id };
  });
  notify(me.id, target.id);
  return result;
}

/** 받은 요청을 수락하거나 거절한다 (거절하면 행을 지운다 — 보낸 사람에게 따로 알리지 않고 목록에서 사라진다) */
export async function answerFriendRequest(me: UserRow, requestId: string, accept: boolean): Promise<FriendRelationDto> {
  const row = await pendingFor(requestId, me.id, 'incoming');
  const other = row.requestedBy;
  const result = await db.transaction(async (tx) => {
    await lockPair(tx, me.id, other);
    const [locked] = await tx.select().from(friendships).where(eq(friendships.id, requestId)).for('update');
    if (!locked || locked.status !== 'pending' || locked.requestedBy === me.id) throw notFound('친구 요청을 찾을 수 없습니다.');
    if (!accept) {
      await tx.delete(friendships).where(eq(friendships.id, requestId));
      return { relation: 'none' as const, id: null };
    }
    if ((await blockBetween(tx, me.id, other)).byMe) throw conflict('BLOCKED', '차단한 사용자입니다. 차단을 풀어야 수락할 수 있습니다.');
    if ((await friendCount(tx, me.id)) >= FRIEND_RULES.maxFriends) throw conflict('TOO_MANY_FRIENDS', `친구는 ${FRIEND_RULES.maxFriends}명까지입니다.`);
    if ((await friendCount(tx, other)) >= FRIEND_RULES.maxFriends) throw conflict('TOO_MANY_FRIENDS', '상대의 친구 수가 가득 찼습니다.');
    await tx.update(friendships).set({ status: 'accepted', acceptedAt: new Date() }).where(eq(friendships.id, requestId));
    return { relation: 'friends' as const, id: requestId };
  });
  notify(me.id, other);
  return result;
}

/** 내가 보낸 요청을 취소한다 */
export async function cancelFriendRequest(me: UserRow, requestId: string): Promise<void> {
  const row = await pendingFor(requestId, me.id, 'outgoing');
  const other = row.userLow === me.id ? row.userHigh : row.userLow;
  await db.delete(friendships).where(and(eq(friendships.id, requestId), eq(friendships.status, 'pending'), eq(friendships.requestedBy, me.id)));
  notify(me.id, other);
}

async function pendingFor(id: string, meId: string, side: 'incoming' | 'outgoing') {
  if (!/^[0-9a-f-]{36}$/.test(id)) throw notFound('친구 요청을 찾을 수 없습니다.');
  const [row] = await db.select().from(friendships).where(eq(friendships.id, id)).limit(1);
  const mine = row && (row.userLow === meId || row.userHigh === meId);
  if (!row || !mine || row.status !== 'pending' || (side === 'incoming') === (row.requestedBy === meId)) throw notFound('친구 요청을 찾을 수 없습니다.');
  return row;
}

/** 친구를 끊는다 (어느 쪽이든). 둘 사이의 초대도 거둔다 */
export async function removeFriend(me: UserRow, friendshipId: string): Promise<void> {
  const row = await acceptedFor(friendshipId, me.id);
  const other = row.userLow === me.id ? row.userHigh : row.userLow;
  await db.delete(friendships).where(eq(friendships.id, friendshipId));
  realtime.hub()?.dropInvitesBetween(me.id, other);
  // 두 사람의 친구 공개 전시관에 들어와 있던 상대는 바로 나가게 된다 (D-168)
  realtimeHooks.friendshipEnded(me.id, other);
  notify(me.id, other);
}

async function acceptedFor(id: string, meId: string) {
  if (!/^[0-9a-f-]{36}$/.test(id)) throw notFound('친구를 찾을 수 없습니다.');
  const [row] = await db.select().from(friendships).where(eq(friendships.id, id)).limit(1);
  if (!row || row.status !== 'accepted' || (row.userLow !== meId && row.userHigh !== meId)) throw notFound('친구를 찾을 수 없습니다.');
  return row;
}

// ── 목록·관계 ───────────────────────────────────────────
/** 친구 목록(접속 상태·있는 곳), 받은 요청, 보낸 요청 */
export async function listFriends(me: UserRow): Promise<FriendsDto> {
  const rows = await db
    .select({ f: friendships, other: { id: users.id, nickname: users.nickname, handle: users.handle, presenceVisible: users.presenceVisible, locationShared: users.locationShared } })
    .from(friendships)
    .innerJoin(users, sql`${users.id} = case when ${friendships.userLow} = ${me.id} then ${friendships.userHigh} else ${friendships.userLow} end`)
    .where(or(eq(friendships.userLow, me.id), eq(friendships.userHigh, me.id)));
  const hub = realtime.hub();
  // 친구가 있는 곳 가운데 전시관이면 제목·공개 범위를 한 번에 읽는다
  const located = new Map<string, NonNullable<ReturnType<NonNullable<typeof hub>['locate']>>>();
  for (const r of rows) {
    if (r.f.status !== 'accepted' || !hub || !r.other.presenceVisible || !r.other.locationShared) continue;
    const at = hub.locate(r.other.id);
    if (at) located.set(r.other.id, at);
  }
  const galleryIds = [...new Set([...located.values()].map((l) => targetOfBase(l.base)).flatMap((t) => (t?.kind === 'gallery' ? [t.galleryId] : [])))];
  const galleryRows = galleryIds.length ? await db.select({ id: galleries.id, title: galleries.title, visibility: galleries.visibility, ownerId: galleries.ownerId }).from(galleries).where(inArray(galleries.id, galleryIds)) : [];
  const galleryById = new Map(galleryRows.map((g) => [g.id, g]));

  const myFriends = new Set(rows.filter((r) => r.f.status === 'accepted').map((r) => r.other.id));
  const friends: FriendDto[] = [];
  const incoming: FriendRequestDto[] = [];
  const outgoing: FriendRequestDto[] = [];
  for (const r of rows) {
    const user = friendUser(r.other);
    if (r.f.status === 'pending') {
      (r.f.requestedBy === me.id ? outgoing : incoming).push({ id: r.f.id, user, createdAt: r.f.createdAt.toISOString() });
      continue;
    }
    const online = Boolean(hub && r.other.presenceVisible && hub.online(r.other.id));
    const at = online ? located.get(r.other.id) : undefined;
    let place: FriendPlaceDto | null = null;
    if (at) {
      const target = targetOfBase(at.base);
      if (target) {
        const p = describePlace(target, me.id, galleryById, myFriends);
        place = {
          kind: target.kind,
          label: p.label,
          channel: at.instance,
          followable: p.allowed && !at.full,
          blocked: !p.allowed ? (p.stale ? 'stale' : 'private') : at.full ? 'full' : null,
          room: p.allowed ? target : null,
        };
      }
    }
    friends.push({ id: r.f.id, user, since: (r.f.acceptedAt ?? r.f.createdAt).toISOString(), online, place });
  }
  // 온라인을 먼저, 그다음 이름순
  friends.sort((a, b) => Number(b.online) - Number(a.online) || a.user.nickname.localeCompare(b.user.nickname, 'ko'));
  incoming.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  outgoing.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return { friends, incoming, outgoing };
}

/**
 * 친구가 있는 곳을 나에게 어떻게 보여 줄지. 따라갈 수 있는 곳은 광장·거리와 **전체 공개** 전시관(또는 내 전시관)뿐이다 —
 * 링크 공개·비공개 전시관에 있는 친구의 위치로는 전시관 제목도 주소도 알려 주지 않는다 (위치 공유가 링크를 퍼뜨리지 않게, D-154).
 * 링크 공개 전시관으로는 친구가 직접 초대할 수 있다.
 */
function describePlace(
  target: RoomTarget,
  viewerId: string,
  galleryById: Map<string, { title: string; visibility: string; ownerId: string }>,
  /** 보는 사람(나)의 수락된 친구들 — 친구 공개 전시관은 내가 그 주인의 친구일 때만 이름을 보이고 따라갈 수 있다 (D-168) */
  viewerFriends: ReadonlySet<string> = new Set(),
): { label: string; allowed: boolean; stale: boolean; category: CategoryId | null } {
  if (target.kind === 'plaza') return { label: placeLabel('plaza'), allowed: true, stale: false, category: null };
  if (target.kind === 'street') {
    const parsed = parseStreetAssignmentId(target.assignmentId);
    const category = (parsed?.category ?? null) as CategoryId | null;
    // 친구가 두 기간 넘게 같은 거리에 머물렀으면 그 배정의 Room 은 새로 들어갈 수 없다 (입장 확인과 같은 규칙, D-158)
    const stale = parsed !== null && !streetPeriodOpen(parsed.periodKey, realtime.now());
    return { label: placeLabel('street', CATEGORIES.find((c) => c.slug === category)?.name), allowed: category !== null && !stale, stale, category };
  }
  const g = galleryById.get(target.galleryId);
  if (g && (g.visibility === 'public' || g.ownerId === viewerId || (g.visibility === 'friends' && viewerFriends.has(g.ownerId))))
    return { label: placeLabel('gallery', null, g.title), allowed: true, stale: false, category: null };
  return { label: placeLabel('gallery'), allowed: false, stale: false, category: null };
}

/** 공개 프로필에서 본 관계 */
export async function relationTo(me: UserRow, handle: string): Promise<FriendRelationDto> {
  const target = await findByHandle(handle);
  if (!target) throw notFound('그 공개 ID 의 사용자를 찾을 수 없습니다.');
  if (target.id === me.id) return { relation: 'self', id: null };
  const [block] = await db.select({ id: userBlocks.id }).from(userBlocks).where(and(eq(userBlocks.blockerId, me.id), eq(userBlocks.blockedId, target.id))).limit(1);
  if (block) return { relation: 'blocked', id: block.id };
  const [low, high] = pairOf(me.id, target.id);
  const [row] = await db.select().from(friendships).where(and(eq(friendships.userLow, low), eq(friendships.userHigh, high))).limit(1);
  if (!row) return { relation: 'none', id: null };
  if (row.status === 'accepted') return { relation: 'friends', id: row.id };
  return { relation: row.requestedBy === me.id ? 'outgoing' : 'incoming', id: row.id };
}

// ── 차단 ────────────────────────────────────────────────
/**
 * 차단한다: 공개 ID 로, 또는 채팅에서 받은 글로 (공개 ID 가 없는 회원도 차단할 수 있게 — 그 글을 받은 사람만, 15분 안).
 * 친구였거나 요청이 오가던 중이면 그 관계를 지우고, 둘 사이의 초대를 거두며, 서로의 채팅을 받지 않게 한다. 상대에게 알리지 않는다.
 */
export async function blockUser(me: UserRow, by: { handle: string } | { messageId: string }): Promise<BlockDto> {
  rateLimit.hit(`block-hour:${me.id}`, FRIEND_RULES.blocksPerHour, 3600_000);
  let targetId: string | null = null;
  if ('handle' in by) targetId = (await findByHandle(by.handle))?.id ?? null;
  else targetId = realtime.hub()?.chatEvidence(by.messageId, me.id)?.message.senderId ?? null;
  if (!targetId) throw notFound('차단할 사용자를 찾을 수 없습니다.');
  if (targetId === me.id) throw badRequest('나를 차단할 수 없습니다.');
  const [target] = await db.select().from(users).where(eq(users.id, targetId)).limit(1);
  if (!target || target.role === 'operator') throw notFound('차단할 사용자를 찾을 수 없습니다.');
  const [low, high] = pairOf(me.id, target.id);
  const row = await db.transaction(async (tx) => {
    await lockPair(tx, me.id, target.id);
    await tx.insert(userBlocks).values({ blockerId: me.id, blockedId: target.id }).onConflictDoNothing();
    await tx.delete(friendships).where(and(eq(friendships.userLow, low), eq(friendships.userHigh, high)));
    const [b] = await tx.select().from(userBlocks).where(and(eq(userBlocks.blockerId, me.id), eq(userBlocks.blockedId, target.id))).limit(1);
    return b!;
  });
  realtimeHooks.blocksChanged(me.id, target.id, true);
  realtimeHooks.friendshipEnded(me.id, target.id);
  notify(me.id, target.id);
  return { id: row.id, user: friendUser(target), createdAt: row.createdAt.toISOString() };
}

export async function unblockUser(me: UserRow, blockId: string): Promise<void> {
  if (!/^[0-9a-f-]{36}$/.test(blockId)) throw notFound('차단을 찾을 수 없습니다.');
  const [row] = await db.delete(userBlocks).where(and(eq(userBlocks.id, blockId), eq(userBlocks.blockerId, me.id))).returning();
  if (!row) throw notFound('차단을 찾을 수 없습니다.');
  // 상대도 나를 차단했으면 둘 사이는 여전히 막혀 있다
  const still = await blockBetween(db, me.id, row.blockedId);
  if (!still.byThem) realtimeHooks.blocksChanged(me.id, row.blockedId, false);
}

export async function listBlocks(me: UserRow): Promise<BlockDto[]> {
  const rows = await db
    .select({ b: userBlocks, nickname: users.nickname, handle: users.handle })
    .from(userBlocks)
    .innerJoin(users, eq(users.id, userBlocks.blockedId))
    .where(eq(userBlocks.blockerId, me.id))
    .orderBy(sql`${userBlocks.createdAt} desc`);
  return rows.map((r) => ({ id: r.b.id, user: friendUser(r), createdAt: r.b.createdAt.toISOString() }));
}

// ── 공개 설정 ───────────────────────────────────────────
export const privacyOf = (u: UserRow): PrivacyDto => ({ presenceVisible: u.presenceVisible, locationShared: u.locationShared });

export async function setPrivacy(me: UserRow, input: Partial<PrivacyDto>): Promise<PrivacyDto> {
  const [row] = await db
    .update(users)
    .set({ ...(input.presenceVisible !== undefined ? { presenceVisible: input.presenceVisible } : {}), ...(input.locationShared !== undefined ? { locationShared: input.locationShared } : {}), updatedAt: new Date() })
    .where(eq(users.id, me.id))
    .returning();
  // 친구들의 목록이 바뀐다
  const ids = await friendIdsOf(me.id);
  if (ids.length) notify(...ids);
  return privacyOf(row!);
}

async function friendIdsOf(userId: string): Promise<string[]> {
  const rows = await db
    .select({ low: friendships.userLow, high: friendships.userHigh })
    .from(friendships)
    .where(and(eq(friendships.status, 'accepted'), or(eq(friendships.userLow, userId), eq(friendships.userHigh, userId))));
  return rows.map((r) => (r.low === userId ? r.high : r.low));
}

// ── 따라가기·초대 ───────────────────────────────────────
async function galleryMap(target: RoomTarget) {
  if (target.kind !== 'gallery') return new Map<string, { title: string; visibility: string; ownerId: string }>();
  const rows = await db.select({ id: galleries.id, title: galleries.title, visibility: galleries.visibility, ownerId: galleries.ownerId }).from(galleries).where(eq(galleries.id, target.galleryId));
  return new Map(rows.map((g) => [g.id, g]));
}

function ticketDto(target: RoomTarget, channel: number, ticket: string, expiresAt: number, label: string): JoinTicketDto {
  const category = target.kind === 'street' ? ((parseStreetAssignmentId(target.assignmentId)?.category ?? null) as CategoryId | null) : null;
  return { room: target, channel, ticket, label, category, expiresAt: new Date(expiresAt).toISOString() };
}

/**
 * 친구가 지금 있는 채널로 따라간다 (D-155). 그 채널의 자리를 30초 동안 잡아 두는 1회용 입장권을 돌려준다.
 * 친구가 접속 상태·위치를 숨겼거나, 들어갈 수 없는 곳(링크 공개·비공개 전시관)이거나, 채널이 가득 찼으면 409 — 다른 채널을 고르지 않는다.
 */
export async function followFriend(me: UserRow, friendshipId: string): Promise<JoinTicketDto> {
  rateLimit.hit(`follow:${me.id}`, FRIEND_RULES.followsPerMinute);
  const row = await acceptedFor(friendshipId, me.id);
  const otherId = row.userLow === me.id ? row.userHigh : row.userLow;
  const [other] = await db.select().from(users).where(eq(users.id, otherId)).limit(1);
  const hub = realtime.hub();
  if (!other || !hub || !other.presenceVisible || !hub.online(otherId)) throw joinError('FRIEND_OFFLINE');
  if (!other.locationShared) throw joinError('LOCATION_HIDDEN');
  const at = hub.locate(otherId);
  const target = at && targetOfBase(at.base);
  if (!at || !target) throw joinError('FRIEND_NOWHERE');
  const place = describePlace(target, me.id, await galleryMap(target), target.kind === 'gallery' ? await acceptedFriendIds(me.id) : undefined);
  if (place.stale) throw joinError('PLACE_EXPIRED');
  if (!place.allowed || !(await authorize(target, me.id, realtime.now())).ok) throw joinError('PLACE_PRIVATE');
  const issued = hub.issueTicket(me.id, otherId, roomBaseOf(target), at.instance);
  if (!issued.ok) throw joinError(issued.reason === 'full' ? 'CHANNEL_FULL' : 'FRIEND_MOVED');
  return ticketDto(target, at.instance, issued.ticket, issued.expiresAt, place.label);
}

/**
 * 내가 지금 있는 채널로 친구를 초대한다 (D-156). 친구가 지금 접속해 있어야 한다 (초대는 저장하지 않는다 — 2분 동안 서버 메모리에만).
 * 친구가 그곳을 볼 수 있어야 한다: 비공개 전시관(친구가 주인이 아니면)은 초대할 수 없다. 링크 공개 전시관은 링크를 직접 보내는 것과 같으므로 초대할 수 있다.
 */
export async function inviteFriend(me: UserRow, friendshipId: string): Promise<{ id: string; expiresAt: number }> {
  rateLimit.hit(`invite-min:${me.id}`, FRIEND_RULES.invitesPerMinute);
  rateLimit.hit(`invite-hour:${me.id}`, FRIEND_RULES.invitesPerHour, 3600_000);
  const row = await acceptedFor(friendshipId, me.id);
  const otherId = row.userLow === me.id ? row.userHigh : row.userLow;
  const [other] = await db.select().from(users).where(eq(users.id, otherId)).limit(1);
  const hub = realtime.hub();
  // 접속 상태를 숨긴 친구는 초대가 닿는지로 온라인임을 알 수 있으므로 오프라인과 같게 다룬다
  if (!other || !hub || !other.presenceVisible || !hub.online(otherId)) throw joinError('FRIEND_OFFLINE');
  const at = hub.locate(me.id);
  const target = at && targetOfBase(at.base);
  if (!at || !target) throw joinError('NOT_IN_PLACE');
  const period = target.kind === 'street' ? parseStreetAssignmentId(target.assignmentId)?.periodKey : undefined;
  if (period && !streetPeriodOpen(period, realtime.now())) throw joinError('INVITE_PLACE_EXPIRED');
  if (!(await authorize(target, otherId, realtime.now())).ok) throw new ApiError(403, 'PLACE_PRIVATE', '친구가 볼 수 없는 곳입니다. 비공개 전시관, 또는 그 친구가 주인과 친구가 아닌 친구 공개 전시관에는 초대할 수 없습니다.');
  const gm = await galleryMap(target);
  const g = target.kind === 'gallery' ? gm.get(target.galleryId) : undefined;
  const label = target.kind === 'gallery' ? placeLabel('gallery', null, g?.title) : describePlace(target, me.id, gm).label;
  const invite = hub.invite({ fromId: me.id, from: friendUser(me), toId: otherId, base: at.base, instance: at.instance, place: { kind: target.kind, label, channel: at.instance } });
  if (!invite) throw joinError('NOT_IN_PLACE');
  return { id: invite.id, expiresAt: invite.expiresAt };
}

/**
 * 받은 초대를 수락한다. 1회용이고 받은 사람만 쓸 수 있다. 들어갈 권한을 지금 다시 본다 (그사이 비공개로 바뀌었을 수 있다).
 * 초대한 친구가 그 채널을 떠났으면 INVITER_MOVED, 가득 찼으면 CHANNEL_FULL (다른 채널을 고르지 않는다).
 */
export async function acceptInvite(me: UserRow, inviteId: string): Promise<JoinTicketDto> {
  const hub = realtime.hub();
  const invite = hub?.peekInvite(inviteId, me.id);
  if (!hub || !invite) throw joinError('INVITE_EXPIRED');
  const target = targetOfBase(invite.base);
  if (!target || !(await authorize(target, me.id, realtime.now())).ok) {
    hub.answerInvite(inviteId, me.id, false, me.nickname);
    throw new ApiError(403, 'PLACE_PRIVATE', '지금은 들어갈 수 없는 곳입니다.');
  }
  const answer = hub.answerInvite(inviteId, me.id, true, me.nickname);
  if (!answer.ok) throw joinError(answer.reason === 'full' ? 'CHANNEL_FULL' : answer.reason === 'moved' ? 'INVITER_MOVED' : 'INVITE_EXPIRED');
  return ticketDto(target, invite.instance, answer.ticket, answer.expiresAt, invite.place.label);
}

export function declineInvite(me: UserRow, inviteId: string): void {
  realtime.hub()?.answerInvite(inviteId, me.id, false, me.nickname);
}
