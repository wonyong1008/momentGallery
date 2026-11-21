// 행동 이벤트 수집과 일별 집계 (D-107, D-108). 기준과 이유는 docs/ANALYTICS.md.
//
// - 집계에 들어가는 이벤트만 원본(analytics_events)에 남기고, 같은 트랜잭션에서 일별 집계를 1 올린다.
//   그래서 "원본 행 수 = 집계 수" 가 늘 맞고, 집계는 원본에서 다시 만들 수 있다 (보존 기간 안에서).
// - 같은 방문자의 되풀이(새로 고침, 들락날락)는 원본에서 최근 이벤트를 찾아 거른다. 방문자마다 advisory lock 을 잡아
//   동시에 온 같은 이벤트가 둘 다 들어가지 않게 한다. (이전의 프로세스 메모리 거르기를 대체 — 서버를 다시 켜도 유지된다)
// - 방문자는 회원 ID 나 접속 주소를 그대로 저장하지 않고, 날마다 바뀌는 소금으로 만든 해시로만 구분한다.
// - 주인 자신, 운영 계정(관리자·운영팀), 시드, NPC 는 세지 않는다. NPC 는 브라우저 안의 시뮬레이션이라 요청을 보내지 않는다.
import { createHash, randomBytes } from 'node:crypto';
import { and, desc, eq, gt, inArray, lt, sql } from 'drizzle-orm';
import { ANALYTICS_RULES, artworkStatusOf, DISCOVERY_REASONS, statsDay, type DiscoveryReason, type EventType } from '@gallery-town/shared';
import { db, type Tx } from './db/client';
import { analyticsEvents, analyticsSalts, artworkDailyStats, galleryDailyStats, recommendDailyStats, siteDailyStats } from './db/schema';

/** 요청한 사람. key 는 메모리에만 쓰는 원래 식별값(회원 ID 또는 접속 주소)이고 저장하지 않는다 */
export interface Viewer {
  key: string;
  userId: string | null;
  /** 운영 계정(관리자·운영팀)이면 true — 그 행동은 세지 않는다 */
  staff: boolean;
}

export type SkipReason = 'staff' | 'owner' | 'duplicate' | 'no_session' | 'not_visible';
export interface RecordResult {
  counted: boolean;
  reason?: SkipReason;
}
const skip = (reason: SkipReason): RecordResult => ({ counted: false, reason });
const COUNTED: RecordResult = { counted: true };

const MINUTE = 60_000;
const DAY = 86_400_000;

// ── 방문자 해시 ─────────────────────────────────────────
const saltCache = new Map<string, string>();

async function saltFor(day: string, create: boolean): Promise<string | null> {
  const cached = saltCache.get(day);
  if (cached) return cached;
  if (create) await db.insert(analyticsSalts).values({ day, salt: randomBytes(32).toString('hex') }).onConflictDoNothing();
  const [row] = await db.select({ salt: analyticsSalts.salt }).from(analyticsSalts).where(eq(analyticsSalts.day, day)).limit(1);
  if (!row) return null;
  if (saltCache.size > 8) saltCache.clear();
  saltCache.set(day, row.salt);
  return row.salt;
}

const hashWith = (salt: string, key: string) => createHash('sha256').update(`${salt}:${key}`).digest('hex').slice(0, 32);

/**
 * 이 방문자의 해시들: [지금 날짜의 것, (창이 날짜를 넘으면) 전날의 것]. 날짜가 바뀌는 자정 무렵에도 중복을 거르기 위해서다.
 * 전날 소금이 없으면(그날 이벤트가 없었으면) 만들지 않는다.
 */
async function visitorHashes(key: string, at: Date, windowMinutes: number): Promise<{ today: string; all: string[] }> {
  const day = statsDay(at);
  const today = hashWith((await saltFor(day, true))!, key);
  const earliest = statsDay(at.getTime() - windowMinutes * MINUTE);
  if (earliest === day) return { today, all: [today] };
  const prevSalt = await saltFor(earliest, false);
  return { today, all: prevSalt ? [today, hashWith(prevSalt, key)] : [today] };
}

// ── 공통 ────────────────────────────────────────────────
interface Lookup {
  visitors: string[];
  type: EventType;
  galleryId?: string | null;
  artworkId?: string | null;
  since: Date;
}

/** 조건에 맞는 가장 최근 이벤트 */
async function latest(tx: Tx, q: Lookup) {
  const [row] = await tx
    .select({ id: analyticsEvents.id, occurredAt: analyticsEvents.occurredAt, props: analyticsEvents.props })
    .from(analyticsEvents)
    .where(
      and(
        inArray(analyticsEvents.visitor, q.visitors),
        eq(analyticsEvents.type, q.type),
        q.galleryId === undefined ? undefined : q.galleryId === null ? sql`${analyticsEvents.galleryId} is null` : eq(analyticsEvents.galleryId, q.galleryId),
        q.artworkId ? eq(analyticsEvents.artworkId, q.artworkId) : undefined,
        gt(analyticsEvents.occurredAt, q.since),
      ),
    )
    .orderBy(desc(analyticsEvents.occurredAt))
    .limit(1);
  return row;
}

interface NewEvent {
  type: EventType;
  galleryId?: string | null;
  artworkId?: string | null;
  props?: Record<string, unknown>;
}

/** 원본에 한 줄을 넣는다. 그날 이 방문자의 첫 이벤트면 사이트 방문자 수도 1 올린다 */
async function insertEvent(tx: Tx, ctx: { visitor: string; day: string; at: Date; member: boolean }, ev: NewEvent): Promise<void> {
  const [seen] = await tx
    .select({ one: sql`1` })
    .from(analyticsEvents)
    .where(and(eq(analyticsEvents.visitor, ctx.visitor), eq(analyticsEvents.day, ctx.day)))
    .limit(1);
  await tx.insert(analyticsEvents).values({
    occurredAt: ctx.at,
    day: ctx.day,
    type: ev.type,
    galleryId: ev.galleryId ?? null,
    artworkId: ev.artworkId ?? null,
    visitor: ctx.visitor,
    actor: ctx.member ? 'member' : 'guest',
    props: ev.props ?? {},
  });
  if (!seen) {
    const field = ctx.member ? 'memberVisitors' : 'guestVisitors';
    await tx
      .insert(siteDailyStats)
      .values({ day: ctx.day, [field]: 1 })
      .onConflictDoUpdate({ target: siteDailyStats.day, set: { [field]: sql`${siteDailyStats[field]} + 1` } });
  }
}

async function bumpGallery(tx: Tx, galleryId: string, day: string, add: { impressions?: number; visits?: number; exits?: number; dwellSeconds?: number }) {
  const set: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(add)) set[k] = sql`${galleryDailyStats[k as keyof typeof add]} + ${v}`;
  await tx
    .insert(galleryDailyStats)
    .values({ galleryId, day, ...add })
    .onConflictDoUpdate({ target: [galleryDailyStats.galleryId, galleryDailyStats.day], set });
}

/** 추천 유형별 노출·입장 (D-172) */
async function bumpRecommend(tx: Tx, reason: DiscoveryReason, day: string, field: 'impressions' | 'enters') {
  await tx
    .insert(recommendDailyStats)
    .values({ day, reason, [field]: 1 })
    .onConflictDoUpdate({ target: [recommendDailyStats.day, recommendDailyStats.reason], set: { [field]: sql`${recommendDailyStats[field]} + 1` } });
}

const isReason = (v: unknown): v is DiscoveryReason => typeof v === 'string' && (DISCOVERY_REASONS as readonly string[]).includes(v);

/**
 * 거리의 문으로 들어온 입장을 이을 노출 (D-172): 같은 방문자·같은 전시관의 집계된 노출(6시간 안) 가운데 가장 최근 것이고,
 * 추천 유형이 적혀 있으며(v2 방문 구성), 아직 다른 입장에 이어지지 않은 것. 없으면 null — 입장은 그대로 세고 유형에는 넣지 않는다.
 * 그래서 유형별 입장은 노출 한 번에 많아야 한 번이다 (노출 대비 입장 비율이 100% 를 넘지 않는다).
 */
async function impressionForEntry(tx: Tx, visitors: string[], galleryId: string, at: Date): Promise<{ id: number; reason: DiscoveryReason } | null> {
  const shown = await latest(tx, { visitors, type: 'gallery_impression', galleryId, since: since(at, ANALYTICS_RULES.impressionDedupeMinutes) });
  if (!shown || !isReason(shown.props.reason)) return null;
  const [used] = await tx
    .select({ one: sql`1` })
    .from(analyticsEvents)
    .where(and(inArray(analyticsEvents.visitor, visitors), eq(analyticsEvents.type, 'gallery_enter'), eq(analyticsEvents.galleryId, galleryId), sql`${analyticsEvents.props}->>'impression' = ${String(shown.id)}`))
    .limit(1);
  return used ? null : { id: shown.id, reason: shown.props.reason };
}

async function bumpArtwork(tx: Tx, artworkId: string, galleryId: string, day: string, field: 'views' | 'expands' | 'plays') {
  await tx
    .insert(artworkDailyStats)
    .values({ artworkId, galleryId, day, [field]: 1 })
    .onConflictDoUpdate({ target: [artworkDailyStats.artworkId, artworkDailyStats.day], set: { [field]: sql`${artworkDailyStats[field]} + 1` } });
}

/** 방문자 단위로 잠근 트랜잭션 안에서 실행한다 (같은 사람의 동시 요청이 중복 확인을 함께 통과하지 않게) */
async function withVisitor<T>(viewer: Viewer, at: Date, windowMinutes: number, fn: (tx: Tx, v: { visitor: string; visitors: string[]; day: string; at: Date; member: boolean }) => Promise<T>): Promise<T> {
  const hashes = await visitorHashes(viewer.key, at, windowMinutes);
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${hashes.today}, 0))`);
    return fn(tx, { visitor: hashes.today, visitors: hashes.all, day: statsDay(at), at, member: viewer.userId !== null });
  });
}

const since = (at: Date, minutes: number) => new Date(at.getTime() - minutes * MINUTE);

// ── 이벤트별 기록 ───────────────────────────────────────
/**
 * 전시관 방문 (gallery_enter). 같은 방문자·같은 전시관은 30분에 한 번.
 * fromStreet: 서버가 확인한 거리 방문 구성의 문으로 들어왔다 (routes/events 가 recommend.streetEntryAllowed 로 정한다) —
 * 그러면 그 노출의 추천 유형에 입장 1 을 더한다 (D-172). 유형은 브라우저가 아니라 노출 기록에서 읽는다.
 */
export async function recordEnter(gallery: { id: string; ownerId: string }, viewer: Viewer, at = new Date(), opts: { fromStreet?: boolean } = {}): Promise<RecordResult> {
  if (viewer.staff) return skip('staff');
  if (gallery.ownerId === viewer.userId) return skip('owner');
  // 노출을 찾으려면 6시간 창의 방문자 해시가 필요하다 (자정을 넘긴 노출)
  const windowMinutes = opts.fromStreet ? Math.max(ANALYTICS_RULES.enterDedupeMinutes, ANALYTICS_RULES.impressionDedupeMinutes) : ANALYTICS_RULES.enterDedupeMinutes;
  return withVisitor(viewer, at, windowMinutes, async (tx, v) => {
    if (await latest(tx, { visitors: v.visitors, type: 'gallery_enter', galleryId: gallery.id, since: since(at, ANALYTICS_RULES.enterDedupeMinutes) })) return skip('duplicate');
    const from = opts.fromStreet ? await impressionForEntry(tx, v.visitors, gallery.id, at) : null;
    await insertEvent(tx, v, { type: 'gallery_enter', galleryId: gallery.id, props: from ? { via: 'street', reason: from.reason, impression: String(from.id) } : {} });
    await bumpGallery(tx, gallery.id, v.day, { visits: 1 });
    if (from) await bumpRecommend(tx, from.reason, v.day, 'enters');
    return COUNTED;
  });
}

/**
 * 전시관 이탈 (gallery_exit). 4시간 안에 집계된 입장이 있어야 받고, 그 입장 뒤의 첫 이탈만 센다.
 * 체류 시간은 서버가 입장 기록에서 잰다 (브라우저가 보낸 값을 쓰지 않는다).
 */
export async function recordExit(gallery: { id: string; ownerId: string }, viewer: Viewer, at = new Date()): Promise<RecordResult> {
  if (viewer.staff) return skip('staff');
  if (gallery.ownerId === viewer.userId) return skip('owner');
  return withVisitor(viewer, at, ANALYTICS_RULES.sessionMinutes, async (tx, v) => {
    const enter = await latest(tx, { visitors: v.visitors, type: 'gallery_enter', galleryId: gallery.id, since: since(at, ANALYTICS_RULES.sessionMinutes) });
    if (!enter) return skip('no_session');
    if (await latest(tx, { visitors: v.visitors, type: 'gallery_exit', galleryId: gallery.id, since: new Date(enter.occurredAt.getTime() - 1) })) return skip('duplicate');
    const dwellSeconds = Math.max(0, Math.min(ANALYTICS_RULES.sessionMinutes * 60, Math.round((at.getTime() - enter.occurredAt.getTime()) / 1000)));
    await insertEvent(tx, v, { type: 'gallery_exit', galleryId: gallery.id, props: { dwellSeconds } });
    await bumpGallery(tx, gallery.id, v.day, { exits: 1, dwellSeconds });
    return COUNTED;
  });
}

export interface ArtworkTarget {
  id: string;
  galleryId: string;
  ownerHidden: boolean;
  moderation: string;
}

async function artworkEvent(
  tx: Tx,
  v: { visitor: string; visitors: string[]; day: string; at: Date; member: boolean },
  artwork: ArtworkTarget,
  type: 'artwork_view' | 'artwork_expand' | 'video_play',
  props: Record<string, unknown>,
): Promise<RecordResult> {
  if (await latest(tx, { visitors: v.visitors, type, galleryId: artwork.galleryId, artworkId: artwork.id, since: since(v.at, ANALYTICS_RULES.artworkDedupeMinutes) })) return skip('duplicate');
  await insertEvent(tx, v, { type, galleryId: artwork.galleryId, artworkId: artwork.id, props });
  await bumpArtwork(tx, artwork.id, artwork.galleryId, v.day, type === 'artwork_view' ? 'views' : type === 'artwork_expand' ? 'expands' : 'plays');
  return COUNTED;
}

/** 작품의 공통 확인: 운영 계정·주인 제외, 정상 공개 작품만, 그 전시관에 들어온 기록(4시간 안)이 있어야 한다 */
async function artworkGate(
  tx: Tx,
  v: { visitors: string[]; at: Date },
  artwork: ArtworkTarget,
): Promise<RecordResult | null> {
  if (artworkStatusOf(artwork) !== 'active') return skip('not_visible');
  const enter = await latest(tx, { visitors: v.visitors, type: 'gallery_enter', galleryId: artwork.galleryId, since: since(v.at, ANALYTICS_RULES.sessionMinutes) });
  return enter ? null : skip('no_session');
}

/** 작품 유효 조회 (artwork_view): 정면에서 3초 이상 감상(웹이 잰다). 같은 방문자·같은 작품은 30분에 한 번 */
export async function recordArtworkView(artwork: ArtworkTarget, ownerId: string, viewer: Viewer, at = new Date()): Promise<RecordResult> {
  if (viewer.staff) return skip('staff');
  if (ownerId === viewer.userId) return skip('owner');
  return withVisitor(viewer, at, ANALYTICS_RULES.sessionMinutes, async (tx, v) => (await artworkGate(tx, v, artwork)) ?? artworkEvent(tx, v, artwork, 'artwork_view', { via: 'dwell' }));
}

/**
 * 작품 상세 확대 (artwork_expand): 확대 보기를 연 것. 같은 방문자·같은 작품은 30분에 한 번.
 * 확대를 연 것은 그 작품을 본 것이기도 하므로, 30분 안에 조회가 없었다면 유효 조회도 1 올린다 (via: expand).
 */
export async function recordArtworkExpand(artwork: ArtworkTarget, ownerId: string, viewer: Viewer, at = new Date()): Promise<{ expand: RecordResult; view: RecordResult }> {
  if (viewer.staff) return { expand: skip('staff'), view: skip('staff') };
  if (ownerId === viewer.userId) return { expand: skip('owner'), view: skip('owner') };
  return withVisitor(viewer, at, ANALYTICS_RULES.sessionMinutes, async (tx, v) => {
    const gate = await artworkGate(tx, v, artwork);
    if (gate) return { expand: gate, view: gate };
    const expand = await artworkEvent(tx, v, artwork, 'artwork_expand', {});
    const view = await artworkEvent(tx, v, artwork, 'artwork_view', { via: 'expand' });
    return { expand, view };
  });
}

/**
 * 영상 재생 시작 (video_play, D-125): 영상 작품의 감상 패널에서 YouTube 플레이어가 실제로 재생 상태가 된 것 (사용자가 플레이어를 눌렀다).
 * 같은 방문자·같은 작품은 30분에 한 번. 패널을 연 것(artwork_expand)·작품을 본 것(artwork_view)과 따로 센다 —
 * 재생은 패널을 연 뒤에만 일어나므로 조회는 이미 세어져 있어 여기서 다시 올리지 않는다.
 * Gallery Town 안에서의 재생 시작 수일 뿐 YouTube 의 조회수와는 관계가 없다. 사진 작품에는 없다 (라우트가 400 으로 거른다).
 */
export async function recordVideoPlay(artwork: ArtworkTarget, ownerId: string, viewer: Viewer, at = new Date()): Promise<RecordResult> {
  if (viewer.staff) return skip('staff');
  if (ownerId === viewer.userId) return skip('owner');
  return withVisitor(viewer, at, ANALYTICS_RULES.sessionMinutes, async (tx, v) => (await artworkGate(tx, v, artwork)) ?? artworkEvent(tx, v, artwork, 'video_play', {}));
}

/**
 * 거리 노출 (gallery_impression): 거리에 들어가 본 배정의 건물들. 같은 방문자에게 같은 전시관은 6시간에 한 번. 자기 전시관은 빼고 센다.
 * reason 이 있으면(v2 방문 구성) 원본에 함께 적고 추천 유형별 노출도 1 올린다 (D-172) — 걸러진 중복 노출은 유형에도 세지 않는다.
 */
export async function recordImpressions(list: readonly { id: string; ownerId: string; reason?: DiscoveryReason }[], viewer: Viewer, assignmentId: string, at = new Date()): Promise<number> {
  if (viewer.staff) return 0;
  const targets = list.filter((g) => g.ownerId !== viewer.userId);
  if (targets.length === 0) return 0;
  return withVisitor(viewer, at, ANALYTICS_RULES.impressionDedupeMinutes, async (tx, v) => {
    let n = 0;
    for (const g of targets) {
      if (await latest(tx, { visitors: v.visitors, type: 'gallery_impression', galleryId: g.id, since: since(at, ANALYTICS_RULES.impressionDedupeMinutes) })) continue;
      await insertEvent(tx, v, { type: 'gallery_impression', galleryId: g.id, props: g.reason ? { assignmentId, reason: g.reason } : { assignmentId } });
      await bumpGallery(tx, g.id, v.day, { impressions: 1 });
      if (g.reason) await bumpRecommend(tx, g.reason, v.day, 'impressions');
      n++;
    }
    return n;
  });
}

/**
 * 전시관 검색 (gallery_search): 탐색 패널에서 제목 검색을 한 것 (서버가 목록 요청에서 직접 남긴다. 다음 쪽 요청은 세지 않는다).
 * 같은 방문자의 같은 검색어는 30분에 한 번. 검색어는 원본에만(보존 기간 동안) 40자까지 남기고 집계에는 횟수만 둔다.
 */
export async function recordSearch(q: string, opts: { category?: string; results: number }, viewer: Viewer, at = new Date()): Promise<RecordResult> {
  if (viewer.staff) return skip('staff');
  const query = q.trim().toLowerCase().slice(0, 40);
  if (!query) return skip('not_visible');
  return withVisitor(viewer, at, ANALYTICS_RULES.searchDedupeMinutes, async (tx, v) => {
    const recent = await tx
      .select({ id: analyticsEvents.id })
      .from(analyticsEvents)
      .where(
        and(
          inArray(analyticsEvents.visitor, v.visitors),
          eq(analyticsEvents.type, 'gallery_search'),
          sql`${analyticsEvents.props}->>'q' = ${query}`,
          gt(analyticsEvents.occurredAt, since(at, ANALYTICS_RULES.searchDedupeMinutes)),
        ),
      )
      .limit(1);
    if (recent.length) return skip('duplicate');
    await insertEvent(tx, v, { type: 'gallery_search', props: { q: query, ...(opts.category ? { category: opts.category } : {}), results: opts.results } });
    await tx
      .insert(siteDailyStats)
      .values({ day: v.day, searches: 1 })
      .onConflictDoUpdate({ target: siteDailyStats.day, set: { searches: sql`${siteDailyStats.searches} + 1` } });
    return COUNTED;
  });
}

// ── 보존 기간 ───────────────────────────────────────────
/**
 * 보존 기간(90일)이 지난 원본 이벤트와, 이틀 지난 방문자 소금을 지운다. 일별 집계는 개인을 알 수 없는 수만 있으므로 남긴다.
 * 서버가 하루에 한 번, 그리고 `npm run analytics:prune` 으로 부른다.
 */
export async function pruneAnalytics(now = new Date()): Promise<{ events: number; salts: number }> {
  const eventCutoff = statsDay(now.getTime() - ANALYTICS_RULES.rawRetentionDays * DAY);
  const saltCutoff = statsDay(now.getTime() - 2 * DAY);
  const events = await db.delete(analyticsEvents).where(lt(analyticsEvents.day, eventCutoff)).returning({ id: analyticsEvents.id });
  const salts = await db.delete(analyticsSalts).where(lt(analyticsSalts.day, saltCutoff)).returning({ day: analyticsSalts.day });
  for (const s of salts) saltCache.delete(s.day);
  return { events: events.length, salts: salts.length };
}

/** 테스트용: 메모리의 소금 캐시를 비운다 (DB 를 비운 뒤) */
export const resetAnalyticsCache = () => saltCache.clear();
