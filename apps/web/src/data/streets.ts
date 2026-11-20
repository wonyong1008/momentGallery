// 전시 거리의 부지 배정. 서버가 (주제, 기간)마다 정해 둔 것을 받아 기간이 끝날 때까지 그대로 쓴다 (D-100).
// 같은 배정 ID 를 받은 사람은 같은 건물을 보고, 거리에 들어와 있는 동안 건물이 바뀌지 않는다.
// 서버에 닿지 않으면 번들된 예시(큐레이터 전시관)로 같은 규칙(packages/shared 의 assignStreet)을 돌린다.
import { assignStreet, discoveryPeriod, STREET_LOT_COUNT, streetAssignmentId, type DiscoveryReason, type StreetAssignmentDto } from '@gallery-town/shared';
import { api } from '../api/client';
import { useGame } from '../store';
import { exampleGalleries, upsertGalleries } from './galleries';
import type { CategoryId, Gallery } from './types';

export interface StreetLotGallery {
  index: number;
  reason: DiscoveryReason;
  gallery: Gallery;
}

export interface StreetPlan {
  /** 배정 ID. 예시 데이터로 만든 것은 `example:` 로 시작한다 */
  id: string;
  /** 이 배정이 끝나는 시각 (ms) */
  until: number;
  lots: StreetLotGallery[];
  /**
   * 친구를 따라가려고 받아 둔 배정이면, 이 시각까지는 기간이 지났어도 새로 받지 않는다 (0.16.1).
   * 친구가 6시간 경계를 넘겨 앞 기간의 배정에 남아 있을 때, 거리 장면이 뜨며 지금 기간의 배정으로 바뀌면 다른 Room 에 들어가게 된다
   */
  pinnedUntil?: number;
}

/** 친구의 배정을 붙들어 두는 시간: 장면을 옮겨 그 거리에 들어갈 때까지. 들어간 뒤에는 거리에 있는 동안 배정을 바꾸지 않는다 (D-139) */
const PIN_MS = 60_000;
const pinned = (plan: StreetPlan | undefined): plan is StreetPlan => Boolean(plan?.pinnedUntil && plan.pinnedUntil > Date.now());

const cache = new Map<CategoryId, StreetPlan>();
const loading = new Map<CategoryId, Promise<StreetPlan | null>>();

/** 예시(번들된 큐레이터 전시관)로 만든 배정 */
function examplePlan(category: CategoryId, now = new Date()): StreetPlan {
  const period = discoveryPeriod(now);
  const galleries = exampleGalleries().filter((g) => g.category === category);
  const plan = assignStreet(
    galleries.map((g) => ({ id: g.id, isOperator: g.isOperator, publishedAt: g.publishedAt, artworkCount: g.artworks.length, visits: 0, impressions: 0 })),
    { seed: streetAssignmentId(category, period.key), now: period.start },
  );
  const byId = new Map(galleries.map((g) => [g.id, g]));
  return { id: `example:${category}:${period.key}`, until: period.end.getTime(), lots: plan.lots.map((l) => ({ index: l.index, reason: l.reason, gallery: byId.get(l.galleryId)! })) };
}

const fromDto = (dto: StreetAssignmentDto): StreetPlan => ({ id: dto.id, until: Date.parse(dto.periodEnd), lots: dto.lots.map((l) => ({ index: l.index, reason: l.reason, gallery: l.gallery })) });

/**
 * 그 거리의 지금 배정. 받아 둔 것이 있으면 그것(기간이 지나도 거리에 있는 동안에는 그대로 — 새로 들어올 때 다시 받는다),
 * 없으면 예시로 만든 배정. 서버의 배정은 loadStreet 로 받는다.
 */
export function streetPlan(category: CategoryId): StreetPlan {
  return cache.get(category) ?? examplePlan(category);
}

/** 그 거리의 부지별 전시관 (부지 번호 → 전시관). 빈 부지는 null */
export function streetLots(category: CategoryId): (StreetLotGallery | null)[] {
  const plan = streetPlan(category);
  return Array.from({ length: STREET_LOT_COUNT }, (_, i) => plan.lots.find((l) => l.index === i) ?? null);
}

/**
 * 서버에서 지금 기간의 배정을 받는다. 받아 둔 것이 아직 유효하면 다시 받지 않는다 (force 면 다시 받는다).
 * 실패하면 null (예시 배정을 그대로 쓴다).
 */
export function loadStreet(category: CategoryId, opts: { force?: boolean } = {}): Promise<StreetPlan | null> {
  const cached = cache.get(category);
  if (!opts.force && cached && !cached.id.startsWith('example:') && (cached.until > Date.now() || pinned(cached))) return Promise.resolve(cached);
  const pending = loading.get(category);
  if (pending) return pending;
  const p = api
    .street(category)
    .then((dto) => {
      // 받는 사이에 친구의 배정을 붙들어 두었으면 그것을 덮어쓰지 않는다
      const held = cache.get(category);
      if (!opts.force && pinned(held)) return held;
      const plan = fromDto(dto);
      cache.set(category, plan);
      upsertGalleries(dto.lots.map((l) => l.gallery));
      useGame.getState().bumpData();
      return plan;
    })
    .catch(() => null)
    .finally(() => loading.delete(category));
  loading.set(category, p);
  return p;
}

/** 거리에 들어가 건물을 본 것을 서버에 알린다 (실제 노출). 예시 배정이면 아무것도 하지 않는다 */
export function reportStreetView(plan: StreetPlan): void {
  if (plan.id.startsWith('example:')) return;
  void api.streetViewed(plan.id).catch(() => {});
}

/** 기간이 지난 배정을 버린다 (거리에 새로 들어올 때 새 배정을 받게) */
export function dropExpiredStreets(now = Date.now()): void {
  for (const [category, plan] of cache) if (plan.until <= now) cache.delete(category);
}

/**
 * 받아 둔 배정을 버리고 (예: 내 전시관의 공개 범위·주제를 바꾼 뒤) 다시 받는다.
 * 서버의 배정은 그대로이고, 비공개가 된 전시관의 자리는 서버가 예비 후보로 채워 준다.
 */
export function refreshStreets(categories: readonly CategoryId[]): void {
  for (const c of categories) {
    cache.delete(c);
    void loadStreet(c, { force: true });
  }
}

const refused = new Set<string>();

/**
 * 서버가 그 배정의 Room 을 받지 않았다 (D-146): 거리에 두 기간(12시간) 넘게 머문 뒤 연결이 끊겨 다시 이으려 한 경우다.
 * 그 배정으로는 다른 사람과 만날 수 없으므로 지금 기간의 배정을 다시 받는다 — 건물이 새 배정으로 바뀌고 그 Room 에 들어간다.
 * (거리에 있는 동안 건물을 바꾸지 않는다는 규칙의 하나뿐인 예외다. 연결이 이어져 있는 동안에는 일어나지 않는다.)
 * 같은 배정으로 되풀이하지 않는다.
 */
export function streetRefused(assignmentId: string): void {
  if (refused.has(assignmentId)) return;
  refused.add(assignmentId);
  for (const [category, plan] of cache) if (plan.id === assignmentId) void loadStreet(category, { force: true });
}

/**
 * 친구를 따라 그 거리에 들어갈 때: 친구가 보고 있는 배정(앞 기간의 것일 수 있다)을 받아 그 거리의 배정으로 쓴다 (D-155).
 * 같은 배정이어야 같은 Room 이고 같은 건물이 선다. 받은 배정은 잠깐 붙들어 둔다(`pinnedUntil`) — 거리 장면이 뜨며 부르는
 * `loadStreet` 가 "기간이 지났다"고 지금 기간의 배정으로 바꾸면 친구와 다른 Room 에 들어가게 된다 (0.16.1).
 */
export async function pinStreet(category: CategoryId, assignmentId: string): Promise<boolean> {
  const cached = cache.get(category);
  if (cached?.id === assignmentId) {
    // 이미 같은 배정을 보고 있다: 기간이 지난 것이어도 들어갈 때까지 붙들어 둔다
    cached.pinnedUntil = Date.now() + PIN_MS;
    return true;
  }
  try {
    const dto = await api.streetAssignment(assignmentId);
    cache.set(category, { ...fromDto(dto), pinnedUntil: Date.now() + PIN_MS });
    upsertGalleries(dto.lots.map((l) => l.gallery));
    useGame.getState().bumpData();
    return true;
  } catch {
    return false;
  }
}

/** 시작할 때 모든 거리의 배정을 미리 받아 둔다 (거리에 들어갈 때 건물이 바로 서도록) */
export function prefetchStreets(categories: readonly CategoryId[]): void {
  for (const c of categories) void loadStreet(c);
}
