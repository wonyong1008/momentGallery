// 전시 거리·광장의 개인화 혼합 추천 (D-170, 0.17.3). 고르는 규칙은 packages/shared 의 drawStreetVisit·drawPlazaPick(순수 함수),
// 여기서는 후보를 모으고(공용 풀은 짧게 캐시, 친구 풀은 요청마다) 권한을 확인하고, 방문 구성과 최근 본 전시관을 **메모리에만** 둔다.
//
// - 방문마다(거리에 들어올 때·새로 고침) 새 구성. 같은 거리·같은 채널의 다른 사람과 달라도 된다 — 건물 자리·문·충돌은 부지로 정해져 같다.
// - 일반 후보는 전체 공개(작품 ≥1)만, 친구 후보는 보는 사람의 **수락된 친구**의 전체 공개·친구 공개 전시관만 (D-168).
// - 새로 고침마다 DB 에 쓰지 않는다: 방문 구성(노출 검증용)과 최근 본 전시관은 서버 메모리에 TTL·개수 한도로 (D-165, 서버 한 대).
// - 노출은 서버가 준 visitId 의 전시관만 센다 (브라우저가 보낸 전시관 ID 를 믿지 않는다).
import { randomBytes } from 'node:crypto';
import { and, eq, inArray } from 'drizzle-orm';
import {
  CATEGORY_SLUGS,
  discoveryPeriod,
  drawPlazaPick,
  drawStreetVisit,
  streetAssignmentId,
  VISIT_SETTINGS,
  type CategoryId,
  type DiscoveryCandidate,
  type GalleryDto,
  type StreetLotAssignment,
  type StreetVisitDto,
} from '@gallery-town/shared';
import { db } from './db/client';
import { categories, galleries } from './db/schema';
import { recordImpressions, type Viewer } from './analytics';
import { discoverable, hasArtworks, loadCandidates } from './discovery';
import { acceptedFriendIds, loadGalleries } from './galleryData';
import { notFound, rateLimited } from './lib/errors';
import { rateLimit } from './lib/rateLimit';

export const RECOMMEND_RULES = {
  /** 주제별 공용 후보(전체 공개)를 다시 읽는 간격. 그사이 공개 범위가 바뀐 것은 고른 뒤 다시 확인해 뺀다 */
  candidateTtlMs: 30_000,
  /** 방문 구성을 기억하는 시간과 개수 (노출 검증·전시관에서 돌아왔을 때 같은 구성을 다시 달라는 요청용) */
  visitTtlMs: 2 * 3600_000,
  visitsPerViewer: 5,
  maxVisits: 20_000,
  /** 최근 본 전시관을 기억하는 시간과 사람 수 */
  recentTtlMs: 6 * 3600_000,
  maxViewers: 20_000,
  /** 새 거리 구성은 사람마다 분당 이만큼 — 넘으면 직전 구성을 다시 준다 (화면이 비지 않게) */
  visitsPerMinute: 30,
  plazaPerMinute: 120,
} as const;

interface StoredVisit {
  viewerKey: string;
  category: CategoryId;
  lots: StreetLotAssignment[];
  at: number;
  viewed: boolean;
}

/** 서버 한 대의 메모리 (D-165). 재시작하면 비지만 잃어도 반복이 조금 늘고 노출 하나를 못 셀 뿐이다 */
const state = {
  visits: new Map<string, StoredVisit>(),
  /** 보는 사람 → 최근 방문 구성들의 ID (오래된 것부터) */
  visitsByViewer: new Map<string, string[]>(),
  recent: new Map<string, { ids: string[]; at: number }>(),
  candidates: new Map<CategoryId, { at: number; list: DiscoveryCandidate[] }>(),
};

/** 테스트용: 메모리를 비운다 */
export function resetRecommendState(): void {
  state.visits.clear();
  state.visitsByViewer.clear();
  state.recent.clear();
  state.candidates.clear();
}

/**
 * 탈퇴한 회원을 잊는다 (D-173): 그 회원의 방문 구성·최근 본 것을 지우고, 그 회원의 전시관이 들어 있을 수 있는 공용 후보 캐시를 비운다.
 * 캐시를 비우지 않아도 응답 직전의 권한 확인(`stillAllowed`·`loadGalleries`)이 지워진 전시관을 거르지만, 30초 동안 빈 부지가 생기지 않게 한다
 */
export function forgetRecommendViewer(userId: string): void {
  const key = `u:${userId}`;
  for (const id of state.visitsByViewer.get(key) ?? []) state.visits.delete(id);
  state.visitsByViewer.delete(key);
  state.recent.delete(key);
  state.candidates.clear();
}

/** 지금 메모리에 든 수 (관리자 실시간 통계·테스트에서 폭증하지 않는지 본다) */
export const recommendStats = () => ({ visits: state.visits.size, viewers: state.visitsByViewer.size, recent: state.recent.size, cachedCategories: state.candidates.size });

const now = () => Date.now();

function prune(at = now()): void {
  for (const [id, v] of state.visits) {
    if (at - v.at <= RECOMMEND_RULES.visitTtlMs && state.visits.size <= RECOMMEND_RULES.maxVisits) break; // 넣은 순서 = 오래된 순서
    state.visits.delete(id);
  }
  for (const [key, r] of state.recent) {
    if (at - r.at <= RECOMMEND_RULES.recentTtlMs && state.recent.size <= RECOMMEND_RULES.maxViewers) break;
    state.recent.delete(key);
  }
  for (const [key, ids] of state.visitsByViewer) {
    const alive = ids.filter((id) => state.visits.has(id));
    if (alive.length) state.visitsByViewer.set(key, alive);
    else state.visitsByViewer.delete(key);
    if (state.visitsByViewer.size <= RECOMMEND_RULES.maxViewers) break;
  }
}

function recentOf(viewerKey: string): Set<string> {
  const r = state.recent.get(viewerKey);
  return new Set(r && now() - r.at <= RECOMMEND_RULES.recentTtlMs ? r.ids : []);
}

function remember(viewerKey: string, ids: readonly string[]): void {
  const prev = state.recent.get(viewerKey)?.ids ?? [];
  const merged = [...prev.filter((id) => !ids.includes(id)), ...ids].slice(-VISIT_SETTINGS.recentLimit);
  // 넣은 순서를 "최근 쓴 순서"로 유지한다 (prune 이 앞에서부터 지운다)
  state.recent.delete(viewerKey);
  state.recent.set(viewerKey, { ids: merged, at: now() });
}

async function categoryId(category: CategoryId): Promise<number | null> {
  const [cat] = await db.select({ id: categories.id }).from(categories).where(eq(categories.slug, category)).limit(1);
  return cat?.id ?? null;
}

/** 그 주제의 공용 후보 (전체 공개·작품 ≥1, 노출·방문 수 포함) — 짧게 캐시 */
async function publicCandidates(category: CategoryId): Promise<DiscoveryCandidate[]> {
  const hit = state.candidates.get(category);
  if (hit && now() - hit.at < RECOMMEND_RULES.candidateTtlMs) return hit.list;
  const id = await categoryId(category);
  const list = id === null ? [] : await loadCandidates(eq(galleries.categoryId, id), new Date());
  state.candidates.set(category, { at: now(), list });
  return list;
}

/**
 * 보는 사람의 친구 전시관 (그 주제): 수락된 친구의 전체 공개·친구 공개이고 정상 공개 작품이 한 점 이상. 캐시하지 않는다 —
 * 친구를 끊거나 공개 범위를 바꾸면 다음 방문부터 바로 빠진다
 */
async function friendCandidates(userId: string | null, category: CategoryId): Promise<{ id: string }[]> {
  if (!userId) return [];
  const friends = [...(await acceptedFriendIds(userId))];
  if (!friends.length) return [];
  const id = await categoryId(category);
  if (id === null) return [];
  return db
    .select({ id: galleries.id })
    .from(galleries)
    .where(and(inArray(galleries.ownerId, friends), inArray(galleries.visibility, ['public', 'friends']), eq(galleries.categoryId, id), hasArtworks));
}

/** 고른 전시관이 **지금도** 이 사람에게 추천해도 되는지 다시 본다 (공용 후보 캐시가 30초 늦을 수 있다) */
async function stillAllowed(ids: readonly string[], friendIds: ReadonlySet<string>): Promise<Set<string>> {
  if (!ids.length) return new Set();
  const publicOk = await db.select({ id: galleries.id }).from(galleries).where(and(discoverable, inArray(galleries.id, [...ids])));
  return new Set([...publicOk.map((r) => r.id), ...ids.filter((id) => friendIds.has(id))]);
}

/** 고른 구성 → 응답 (보는 사람의 권한으로 걸러진 전시관만) */
async function toVisitDto(visitId: string, visit: StoredVisit, viewer: Viewer): Promise<StreetVisitDto> {
  const ids = visit.lots.map((l) => l.galleryId);
  const list = ids.length ? await loadGalleries(inArray(galleries.id, ids), { userId: viewer.userId }) : [];
  const byId = new Map(list.map((g) => [g.id, g]));
  return {
    visitId,
    category: visit.category,
    room: streetAssignmentId(visit.category, discoveryPeriod(new Date()).key),
    lots: visit.lots.flatMap((l) => (byId.has(l.galleryId) ? [{ index: l.index, reason: l.reason, gallery: byId.get(l.galleryId)! }] : [])),
  };
}

/**
 * 거리에 들어올 때의 새 구성 (최대 8채). 분당 한도를 넘으면 그 거리의 직전 구성을 다시 확인해 돌려준다.
 */
export async function newStreetVisit(category: CategoryId, viewer: Viewer): Promise<StreetVisitDto> {
  if (!(CATEGORY_SLUGS as readonly string[]).includes(category)) throw notFound('없는 주제입니다.');
  prune();
  if (!rateLimit.allow(`street-visit:${viewer.key}`, RECOMMEND_RULES.visitsPerMinute)) {
    const last = (state.visitsByViewer.get(viewer.key) ?? []).map((id) => [id, state.visits.get(id)] as const).reverse().find(([, v]) => v?.category === category);
    if (last && last[1]) return revalidated(last[0], last[1], viewer);
    throw rateLimited();
  }
  const [candidates, friends] = await Promise.all([publicCandidates(category), friendCandidates(viewer.userId, category)]);
  const friendIds = new Set(friends.map((f) => f.id));
  const recent = recentOf(viewer.key);
  const seed = randomBytes(12).toString('base64url');
  let lots = drawStreetVisit({ candidates, friends, recent, seed, now: new Date() });
  // 캐시(30초)가 늦어 그사이 볼 수 없게 된 것이 끼었으면: 캐시를 버리고 **새로 읽은** 후보로 다시 뽑는다.
  // 그래도 마지막 확인을 지나지 못한 것은 내보내지 않는다 (그 자리는 빈 부지 — 권한이 없는 전시관을 보이는 것보다 낫다)
  let allowed = await stillAllowed(lots.map((l) => l.galleryId), friendIds);
  if (lots.some((l) => !allowed.has(l.galleryId))) {
    state.candidates.delete(category);
    lots = drawStreetVisit({ candidates: await publicCandidates(category), friends, recent, seed, now: new Date() });
    allowed = await stillAllowed(lots.map((l) => l.galleryId), friendIds);
    lots = lots.filter((l) => allowed.has(l.galleryId));
  }
  const visitId = randomBytes(16).toString('base64url');
  const visit: StoredVisit = { viewerKey: viewer.key, category, lots, at: now(), viewed: false };
  state.visits.set(visitId, visit);
  const mine = [...(state.visitsByViewer.get(viewer.key) ?? []), visitId];
  for (const old of mine.splice(0, Math.max(0, mine.length - RECOMMEND_RULES.visitsPerViewer))) state.visits.delete(old);
  state.visitsByViewer.set(viewer.key, mine);
  remember(viewer.key, lots.map((l) => l.galleryId));
  return toVisitDto(visitId, visit, viewer);
}

/** 기억해 둔 구성을 지금 권한으로 다시 걸러 준다 (친구를 끊었거나 비공개가 된 전시관은 빠진다) */
async function revalidated(visitId: string, visit: StoredVisit, viewer: Viewer): Promise<StreetVisitDto> {
  const friends = new Set((await friendCandidates(viewer.userId, visit.category)).map((f) => f.id));
  const allowed = await stillAllowed(visit.lots.map((l) => l.galleryId), friends);
  return toVisitDto(visitId, { ...visit, lots: visit.lots.filter((l) => allowed.has(l.galleryId)) }, viewer);
}

/**
 * 그 방문 구성을 다시 받는다 (전시관에서 거리로 돌아왔을 때 등). 그 구성을 받은 사람만 — 남의 visitId 로는 404.
 * 지금 볼 수 없는 전시관은 빠진다 (그 자리는 빈 부지).
 */
export async function getStreetVisit(visitId: string, viewer: Viewer): Promise<StreetVisitDto> {
  const visit = state.visits.get(visitId);
  if (!visit || visit.viewerKey !== viewer.key || now() - visit.at > RECOMMEND_RULES.visitTtlMs) throw notFound('거리 구성을 찾을 수 없습니다. 거리에 다시 들어와 주세요.');
  return revalidated(visitId, visit, viewer);
}

/**
 * 거리에 들어가 건물을 본 것을 센다: 그 방문 구성의 전시관마다 노출 1 (같은 방문자·같은 전시관은 6시간에 한 번, 자기 전시관·운영 계정 제외).
 * 서버가 준 visitId 의 전시관만 — 브라우저가 보낸 목록을 믿지 않는다. 한 방문은 한 번만 센다.
 */
export async function recordVisitViews(visitId: string, viewer: Viewer): Promise<number> {
  const visit = state.visits.get(visitId);
  if (!visit || visit.viewerKey !== viewer.key) throw notFound('거리 구성을 찾을 수 없습니다.');
  if (visit.viewed) return 0;
  visit.viewed = true;
  const ids = visit.lots.map((l) => l.galleryId);
  if (!ids.length) return 0;
  const owners = await db.select({ id: galleries.id, ownerId: galleries.ownerId }).from(galleries).where(inArray(galleries.id, ids));
  // 노출마다 그 방문 구성에서 실제로 고른 유형을 함께 남긴다 (추천 유형별 노출, D-172) — 서버 메모리의 구성에서 읽는다
  const reasonOf = new Map(visit.lots.map((l) => [l.galleryId, l.reason]));
  return recordImpressions(
    owners.map((o) => ({ ...o, reason: reasonOf.get(o.id) })),
    viewer,
    `visit:${visit.category}`,
  );
}

/**
 * 거리의 문으로 들어왔다는 브라우저의 말을 믿어도 되는지 (D-172): 그 방문 구성이 이 사람의 것이고, 아직 기억하고 있고(2시간·재시작 전),
 * 노출을 센 구성이며(거리에 실제로 들어갔다), 그 구성에 이 전시관이 있었다. 하나라도 아니면 false — 입장은 그대로 세고 유형에만 넣지 않는다
 * (오류를 내지 않는다: 서버를 다시 켠 뒤의 입장도 정상으로 들어온다).
 */
export function streetEntryAllowed(visitId: string, galleryId: string, viewer: Viewer): boolean {
  const visit = state.visits.get(visitId);
  if (!visit || visit.viewerKey !== viewer.key || now() - visit.at > RECOMMEND_RULES.visitTtlMs) return false;
  return visit.viewed && visit.lots.some((l) => l.galleryId === galleryId);
}

/**
 * 광장의 대표 전시관: 주제마다 하나씩, 사람마다·요청마다 새로 고른다 (전체 공개만 — 광장에는 친구 공개를 세우지 않는다).
 * 최근 본 것은 피하고, 고른 것은 최근 본 목록에 더한다.
 */
export async function plazaPicks(viewer: Viewer): Promise<GalleryDto[]> {
  rateLimit.hit(`plaza:${viewer.key}`, RECOMMEND_RULES.plazaPerMinute);
  prune();
  const recent = recentOf(viewer.key);
  const ids: string[] = [];
  for (const category of CATEGORY_SLUGS) {
    const pick = drawPlazaPick(await publicCandidates(category), { seed: randomBytes(9).toString('base64url'), now: new Date(), recent });
    if (pick) ids.push(pick);
  }
  const allowed = await stillAllowed(ids, new Set());
  const list = await loadGalleries(inArray(galleries.id, ids.filter((id) => allowed.has(id))), { userId: viewer.userId });
  remember(viewer.key, list.map((g) => g.id));
  const order = new Map(ids.map((id, i) => [id, i]));
  return list.sort((a, b) => order.get(a.id)! - order.get(b.id)!);
}
