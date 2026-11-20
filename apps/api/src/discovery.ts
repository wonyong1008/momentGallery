// 전시관 발견: 후보 조회, 거리 배정의 저장과 조회, 탐색 목록, 검색·페이지, 실제 노출·방문 수 (D-099~D-102).
// 고르는 규칙 자체는 packages/shared 의 discovery.ts(순수 함수)에 있고, 여기서는 DB 에서 후보와 수를 모아 넘긴다.
import { and, desc, eq, ilike, inArray, sql, type SQL } from 'drizzle-orm';
import {
  assignStreet,
  CATEGORY_SLUGS,
  DISCOVERY_SETTINGS,
  discoveryPeriod,
  discoveryPools,
  discoverySectionsOf,
  parseStreetAssignmentId,
  previousPeriod,
  settleAssignment,
  streetAssignmentId,
  type CategoryId,
  type DiscoveryCandidate,
  type DiscoveryDto,
  type GalleryDto,
  type GalleryPageDto,
  type GallerySummaryDto,
  type StreetAssignmentDto,
  type StreetAssignmentPlan,
} from '@gallery-town/shared';
import { db } from './db/client';
import { artworks, categories, galleries, galleryDailyStats, streetAssignments, users } from './db/schema';
import { loadGalleries } from './galleryData';
import { badRequest, notFound } from './lib/errors';

const DAY_MS = 86_400_000;
const dayOf = (d: Date): string => d.toISOString().slice(0, 10);

/** 발견 대상: 전체 공개이고 작품이 한 점 이상 걸린 전시관 (D-099) */
const hasArtworks = sql<boolean>`exists (select 1 from ${artworks} where ${artworks.galleryId} = ${galleries.id})`;
export const discoverable: SQL = and(eq(galleries.visibility, 'public'), hasArtworks)!;

type Candidate = DiscoveryCandidate & { category: CategoryId };

/** 조건에 맞는 발견 후보와 최근 노출·방문 수 */
async function loadCandidates(where: SQL | undefined, now: Date): Promise<Candidate[]> {
  const impressionsSince = dayOf(new Date(now.getTime() - DISCOVERY_SETTINGS.impressionWindowDays * DAY_MS));
  const visitsSince = dayOf(new Date(now.getTime() - DISCOVERY_SETTINGS.visitWindowDays * DAY_MS));
  const rows = await db
    .select({
      id: galleries.id,
      isOperator: sql<boolean>`${users.role} = 'operator'`,
      publishedAt: galleries.publishedAt,
      category: categories.slug,
      artworkCount: sql<number>`(select count(*)::int from ${artworks} where ${artworks.galleryId} = ${galleries.id})`,
      impressions: sql<number>`coalesce((select sum(${galleryDailyStats.impressions})::int from ${galleryDailyStats} where ${galleryDailyStats.galleryId} = ${galleries.id} and ${galleryDailyStats.day} >= ${impressionsSince}), 0)`,
      visits: sql<number>`coalesce((select sum(${galleryDailyStats.visits})::int from ${galleryDailyStats} where ${galleryDailyStats.galleryId} = ${galleries.id} and ${galleryDailyStats.day} >= ${visitsSince}), 0)`,
    })
    .from(galleries)
    .innerJoin(users, eq(users.id, galleries.ownerId))
    .innerJoin(categories, eq(categories.id, galleries.categoryId))
    .where(and(discoverable, where));
  return rows.map((r) => ({ ...r, category: r.category as CategoryId, publishedAt: r.publishedAt?.toISOString() ?? null }));
}

/** 목록·검색용 요약 */
export const toSummary = (g: GalleryDto): GallerySummaryDto => ({
  id: g.id,
  title: g.title,
  description: g.description,
  category: g.category,
  ownerName: g.ownerName,
  isOperator: g.isOperator,
  exterior: g.exterior,
  exteriorColor: g.exteriorColor,
  coverImageUrl: g.coverImageUrl,
  artworkCount: g.artworks.length,
  publishedAt: g.publishedAt,
  createdAt: g.createdAt,
});

/** ID 순서대로 전시관을 불러온다 (없는 것은 빠진다) */
async function galleriesByIds(ids: readonly string[]): Promise<GalleryDto[]> {
  if (ids.length === 0) return [];
  const list = await loadGalleries(inArray(galleries.id, [...ids]));
  const byId = new Map(list.map((g) => [g.id, g]));
  return ids.flatMap((id) => (byId.has(id) ? [byId.get(id)!] : []));
}

// ── 거리 배정 ────────────────────────────────────────────
const assignmentNotFound = () => notFound('거리 배정을 찾을 수 없습니다. 지금 기간의 배정을 받아 주세요.');

async function storedPlan(id: string): Promise<StreetAssignmentPlan | null> {
  const [row] = await db.select({ plan: streetAssignments.plan }).from(streetAssignments).where(eq(streetAssignments.id, id)).limit(1);
  return row?.plan ?? null;
}

/**
 * 거리 배정을 돌려준다. 저장된 것이 있으면 그것을, 지금 기간의 것이 아직 없으면 계산해 저장한다 (동시에 와도 한 번만 저장된다).
 * 지난 기간인데 저장된 것이 없으면 404 — 아무도 보지 않은 배정을 지금의 수로 지어내지 않는다.
 */
export async function streetAssignment(id: string, now = new Date()): Promise<StreetAssignmentDto> {
  const parsed = parseStreetAssignmentId(id);
  if (!parsed || !(CATEGORY_SLUGS as readonly string[]).includes(parsed.category)) throw assignmentNotFound();
  const category = parsed.category as CategoryId;
  const current = discoveryPeriod(now);
  let plan = await storedPlan(id);
  if (!plan) {
    if (parsed.periodKey !== current.key) throw assignmentNotFound();
    const [cat] = await db.select({ id: categories.id }).from(categories).where(eq(categories.slug, category)).limit(1);
    if (!cat) throw assignmentNotFound();
    const candidates = await loadCandidates(eq(galleries.categoryId, cat.id), current.start);
    // 바로 전 기간에 이 거리에 섰던 전시관은 이번에는 조금 뒤로 (같은 전시관의 연속 노출 완화)
    const previous = await storedPlan(streetAssignmentId(category, previousPeriod(now).key));
    const recent = new Set(previous?.lots.map((l) => l.galleryId) ?? []);
    const computed = assignStreet(candidates, { seed: id, now: current.start, recent });
    await db
      .insert(streetAssignments)
      .values({ id, category, periodStart: current.start, periodEnd: current.end, plan: computed })
      .onConflictDoNothing({ target: streetAssignments.id });
    plan = (await storedPlan(id)) ?? computed;
  }
  // 그사이 비공개가 되었거나 지워진 전시관의 자리는 예비 후보로 채운다 (같은 배정을 받은 사람은 같은 결과를 본다)
  const ids = [...new Set([...plan.lots.map((l) => l.galleryId), ...plan.reserve.map((r) => r.galleryId)])];
  const available = ids.length ? await db.select({ id: galleries.id }).from(galleries).where(and(discoverable, inArray(galleries.id, ids))) : [];
  const lots = settleAssignment(plan, new Set(available.map((r) => r.id)));
  const dtos = new Map((await galleriesByIds(lots.map((l) => l.galleryId))).map((g) => [g.id, g]));
  const { start, end } = discoveryPeriodOfKey(parsed.periodKey);
  return {
    id,
    category,
    periodStart: start.toISOString(),
    periodEnd: end.toISOString(),
    lots: lots.flatMap((l) => (dtos.has(l.galleryId) ? [{ index: l.index, reason: l.reason, gallery: dtos.get(l.galleryId)! }] : [])),
  };
}

/** 기간 키(`20261120T06`)의 시작·끝 */
function discoveryPeriodOfKey(key: string): { start: Date; end: Date } {
  const start = new Date(Date.UTC(+key.slice(0, 4), +key.slice(4, 6) - 1, +key.slice(6, 8), +key.slice(9, 11)));
  return discoveryPeriod(start);
}

/** 지금 기간의 거리 배정 */
export const currentStreetAssignment = (category: CategoryId, now = new Date()) => streetAssignment(streetAssignmentId(category, discoveryPeriod(now).key), now);

/** 광장의 대표 전시관: 주제마다 지금 거리 배정의 첫 부지 (거리와 같은 공유 결과) */
export async function plazaGalleries(now = new Date()): Promise<GalleryDto[]> {
  const out: GalleryDto[] = [];
  for (const category of CATEGORY_SLUGS) {
    const first = (await currentStreetAssignment(category, now)).lots[0];
    if (first) out.push(first.gallery);
  }
  return out;
}

// ── 탐색 목록 ────────────────────────────────────────────
export async function discoverySections(topics: readonly CategoryId[], now = new Date()): Promise<DiscoveryDto> {
  const period = discoveryPeriod(now);
  const candidates = await loadCandidates(undefined, period.start);
  const sections = discoverySectionsOf(candidates, { seed: `explore:${period.key}`, now: period.start, topics });
  const all = await galleriesByIds([...new Set(Object.values(sections).flat())]);
  const byId = new Map(all.map((g) => [g.id, toSummary(g)]));
  const pick = (ids: string[]) => ids.flatMap((id) => (byId.has(id) ? [byId.get(id)!] : []));
  const counts = Object.fromEntries(CATEGORY_SLUGS.map((c) => [c, candidates.filter((x) => x.category === c).length])) as Record<CategoryId, number>;
  return {
    periodKey: period.key,
    sections: { recommended: pick(sections.recommended), fresh: pick(sections.fresh), discover: pick(sections.discover), topic: pick(sections.topic), curator: pick(sections.curator) },
    counts,
  };
}

/** 이 전시관과 같은 주제의 다른 전시관 (전시관 안의 "다른 전시관"). 모자라면 다른 주제에서 채운다 */
export async function relatedGalleries(gallery: { id: string; categoryId: number }, limit: number, now = new Date()): Promise<GallerySummaryDto[]> {
  const period = discoveryPeriod(now);
  const seed = `related:${gallery.id}:${period.key}`;
  const all = (await loadCandidates(undefined, period.start)).filter((c) => c.id !== gallery.id);
  const [cat] = await db.select({ slug: categories.slug }).from(categories).where(eq(categories.id, gallery.categoryId)).limit(1);
  const order = (list: Candidate[]) => {
    const pools = discoveryPools(list, { seed, now: period.start });
    return [...pools.featured, ...pools.curator];
  };
  const ids = [...new Set([...order(all.filter((c) => c.category === cat?.slug)), ...order(all.filter((c) => c.category !== cat?.slug))])].slice(0, limit);
  return (await galleriesByIds(ids)).map(toSummary);
}

// ── 목록·검색 (페이지 나누기) ────────────────────────────
const sortKey = sql`coalesce(${galleries.publishedAt}, ${galleries.createdAt})`;

function decodeCursor(cursor: string): { at: string; id: string } {
  try {
    const [at, id] = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as [unknown, unknown];
    if (typeof at === 'string' && typeof id === 'string' && !Number.isNaN(Date.parse(at))) return { at, id };
  } catch {
    // 아래에서 400
  }
  throw badRequest('cursor 값이 올바르지 않습니다.');
}
const encodeCursor = (at: Date, id: string) => Buffer.from(JSON.stringify([at.toISOString(), id]), 'utf8').toString('base64url');

/** LIKE 의 특수 문자를 글자 그대로 찾도록 바꾼다 */
const likeEscape = (text: string) => text.replace(/[\\%_]/g, (m) => `\\${m}`);

/**
 * 공개 전시관 목록: 최신 공개순, 주제·제목 검색, 다음 쪽 커서. 한 번에 limit 개만 읽는다 (D-102).
 */
export async function browseGalleries(opts: { category?: CategoryId; q?: string; cursor?: string; limit: number }): Promise<GalleryPageDto> {
  const conditions: (SQL | undefined)[] = [discoverable];
  if (opts.category) {
    const [cat] = await db.select({ id: categories.id }).from(categories).where(eq(categories.slug, opts.category)).limit(1);
    if (!cat) return { items: [], nextCursor: null };
    conditions.push(eq(galleries.categoryId, cat.id));
  }
  const q = opts.q?.trim();
  if (q) conditions.push(ilike(galleries.title, `%${likeEscape(q)}%`));
  if (opts.cursor) {
    const c = decodeCursor(opts.cursor);
    conditions.push(sql`(${sortKey}, ${galleries.id}) < (${c.at}::timestamptz, ${c.id})`);
  }
  const rows = await db
    .select({ id: galleries.id, at: sql<Date>`${sortKey}`.mapWith((v: string | Date) => new Date(v)) })
    .from(galleries)
    .where(and(...conditions))
    .orderBy(desc(sortKey), desc(galleries.id))
    .limit(opts.limit + 1);
  const page = rows.slice(0, opts.limit);
  const items = (await galleriesByIds(page.map((r) => r.id))).map(toSummary);
  const last = page[page.length - 1];
  return { items, nextCursor: rows.length > opts.limit && last ? encodeCursor(last.at, last.id) : null };
}

// ── 실제 노출·방문 수 (D-101) ─────────────────────────────
// 같은 사람의 되풀이(새로 고침, 들락날락)를 거르는 짧은 기억. 프로세스 메모리에만 두고 DB·로그에는 남기지 않는다.
const seen = new Map<string, number>();
const SEEN_MAX = 50_000;
function firstTime(key: string, ttlMs: number): boolean {
  const now = Date.now();
  const until = seen.get(key);
  if (until !== undefined && until > now) return false;
  if (seen.size >= SEEN_MAX) for (const [k, t] of seen) if (t <= now) seen.delete(k);
  if (seen.size >= SEEN_MAX) return false;
  seen.set(key, now + ttlMs);
  return true;
}
/** 테스트용: 기억을 비운다 */
export const resetSeen = () => seen.clear();

async function bump(galleryIds: readonly string[], field: 'impressions' | 'visits', now: Date): Promise<void> {
  if (galleryIds.length === 0) return;
  const day = dayOf(now);
  await db
    .insert(galleryDailyStats)
    .values(galleryIds.map((galleryId) => ({ galleryId, day, [field]: 1 })))
    .onConflictDoUpdate({
      target: [galleryDailyStats.galleryId, galleryDailyStats.day],
      set: { [field]: sql`${galleryDailyStats[field]} + 1` },
    });
}

/**
 * 거리에 들어가 건물을 본 것을 센다: 그 배정의 건물마다 노출 1. 같은 사람이 같은 배정을 다시 봐도 한 번만.
 * 자기 전시관은 세지 않는다. 지금 볼 수 있는 배정이 아니면 404.
 */
export async function recordStreetView(assignmentId: string, viewer: { key: string; userId: string | null }, now = new Date()): Promise<void> {
  const assignment = await streetAssignment(assignmentId, now);
  if (!firstTime(`street:${viewer.key}:${assignmentId}`, DISCOVERY_SETTINGS.periodHours * 3600_000)) return;
  const ids = assignment.lots.filter((l) => l.gallery.ownerId !== viewer.userId).map((l) => l.gallery.id);
  await bump(ids, 'impressions', now);
}

/** 전시관에 들어온 것을 센다: 다른 사람의 방문만, 같은 사람은 30분에 한 번 */
export async function recordVisit(gallery: { id: string; ownerId: string }, viewer: { key: string; userId: string | null }, now = new Date()): Promise<boolean> {
  if (gallery.ownerId === viewer.userId) return false;
  if (!firstTime(`visit:${viewer.key}:${gallery.id}`, 30 * 60_000)) return false;
  await bump([gallery.id], 'visits', now);
  return true;
}
