// 전시 거리의 건물 구성 (D-170, 0.17.3). 거리에 **들어올 때마다**(새로 고침 포함) 서버가 그 사람에게 새로 뽑아 준 8채를 그린다 —
// 같은 거리·같은 채널의 다른 사람과 달라도 된다(건물 자리·문·충돌은 부지 번호로 정해져 같다).
// - 거리에 있는 동안에는 바꾸지 않는다. 실시간 연결이 끊겼다 이어져도(재연결) 그대로다 — 구성은 이 탭의 메모리에 있다.
// - 이 거리에서 전시관에 들어갔다가 30분 안에 돌아오면 같은 구성을 이어 쓴다(방금 본 거리가 사라지지 않게).
// - 실시간 Room 은 구성과 무관한 `street:<주제>:<기간>` (서버가 응답의 room 으로 준다). 같은 거리의 사람끼리 만난다.
// - 서버에 닿지 않으면 번들된 예시(큐레이터 전시관)로 같은 규칙(drawStreetVisit)을 돌린다 — Room 은 없다.
import { compareVisits, discoveryPeriod, drawStreetVisit, parseStreetAssignmentId, STREET_LOT_COUNT, streetAssignmentId, type DiscoveryReason, type StreetVisitDto } from '@gallery-town/shared';
import { api } from '../api/client';
import { useGame } from '../store';
import { exampleGalleries, removeGallery, upsertGalleries } from './galleries';
import type { CategoryId, Gallery } from './types';

export interface StreetLotGallery {
  index: number;
  reason: DiscoveryReason;
  gallery: Gallery;
}

export interface StreetPlan {
  /** 서버가 준 방문 구성의 ID (노출을 알릴 때). 예시로 만든 것은 null */
  visitId: string | null;
  /** 실시간 Room 키 (`<주제>:<기간>`). 예시면 null (Room 에 들어가지 않는다) */
  room: string | null;
  lots: StreetLotGallery[];
}

/** 전시관에 들어갔다 돌아왔을 때 같은 구성을 이어 쓰는 시간 */
export const STREET_RETURN_MS = 30 * 60_000;

const cache = new Map<CategoryId, StreetPlan>();
/** 개발 모드 확인용: 그 거리의 바로 앞 구성 (`__streets.diff` 가 자리 이동과 실제 교체를 나눠 센다) */
const previous = new Map<CategoryId, StreetPlan>();
const loading = new Map<CategoryId, Promise<StreetPlan | null>>();
/** 이 거리에서 전시관에 들어갔다: 이 시각까지 돌아오면 같은 구성 */
const returning = new Map<CategoryId, number>();
/** 마지막으로 거리에 들어온 시각 (같은 입장의 중복 호출을 알아본다) */
const lastEnter = new Map<CategoryId, number>();
const SAME_ENTRY_MS = 1500;

const bump = () => useGame.getState().bumpData();

/** 예시(번들된 큐레이터 전시관)로 만든 구성 — 들어올 때마다 다르다 */
function examplePlan(category: CategoryId): StreetPlan {
  const galleries = exampleGalleries().filter((g) => g.category === category);
  const lots = drawStreetVisit({
    candidates: galleries.map((g) => ({ id: g.id, isOperator: g.isOperator, publishedAt: g.publishedAt, artworkCount: g.artworks.length, visits: 0, impressions: 0 })),
    seed: `example:${category}:${Math.random()}`,
    now: new Date(),
  });
  const byId = new Map(galleries.map((g) => [g.id, g]));
  return { visitId: null, room: null, lots: lots.map((l) => ({ index: l.index, reason: l.reason, gallery: byId.get(l.galleryId)! })) };
}

/** 그 거리를 예시 구성으로 둔다 (서버에 닿지 않을 때, 그리고 서버 없이 거리 배치를 시험할 때) */
export function showExampleStreet(category: CategoryId): StreetPlan {
  const plan = examplePlan(category);
  cache.set(category, plan);
  bump();
  return plan;
}

const fromDto = (dto: StreetVisitDto): StreetPlan => ({ visitId: dto.visitId, room: dto.room, lots: dto.lots.map((l) => ({ index: l.index, reason: l.reason, gallery: l.gallery })) });

/** 그 거리의 지금 구성. 받는 중이면 null (부지는 비어 보인다) */
export function streetPlan(category: CategoryId): StreetPlan | null {
  return cache.get(category) ?? null;
}

/** 그 거리의 부지별 전시관 (부지 번호 → 전시관). 빈 부지·받는 중은 null */
export function streetLots(category: CategoryId): (StreetLotGallery | null)[] {
  const plan = streetPlan(category);
  return Array.from({ length: STREET_LOT_COUNT }, (_, i) => plan?.lots.find((l) => l.index === i) ?? null);
}

function fetchVisit(category: CategoryId): Promise<StreetPlan | null> {
  const pending = loading.get(category);
  if (pending) return pending;
  const p = api
    .streetVisit(category)
    .then((dto) => {
      const plan = fromDto(dto);
      const before = cache.get(category);
      if (before) previous.set(category, before);
      cache.set(category, plan);
      upsertGalleries(dto.lots.map((l) => l.gallery));
      bump();
      return plan;
    })
    .catch(() => {
      // 서버에 닿지 않으면 예시 구성 (거리에 있는 동안 그대로)
      if (!cache.has(category)) showExampleStreet(category);
      return null;
    })
    .finally(() => loading.delete(category));
  loading.set(category, p);
  return p;
}

/**
 * 거리에 들어올 때 부른다: 이 거리에서 전시관에 들어갔다 30분 안에 돌아온 것이면 같은 구성을 이어 쓰고, 아니면 새 구성을 받는다.
 * 받는 동안 부지는 비어 있다 (이전 구성이 잠깐 보였다 바뀌지 않게).
 */
export function enterStreet(category: CategoryId): Promise<StreetPlan | null> {
  // 같은 입장에서 곧바로 다시 불리면(React 개발 모드의 effect 두 번 실행) 방금 정한 구성을 그대로 — 두 번째 호출이
  // "돌아옴" 표시를 이미 쓴 뒤라 새 구성을 받아 버리는 일이 있었다
  const last = lastEnter.get(category);
  lastEnter.set(category, Date.now());
  if (last !== undefined && Date.now() - last < SAME_ENTRY_MS) {
    const now = cache.get(category);
    if (now) return Promise.resolve(now);
    if (loading.has(category)) return loading.get(category)!;
  }
  const back = returning.get(category);
  returning.delete(category);
  const cached = cache.get(category);
  if (cached && back !== undefined && back > Date.now()) return Promise.resolve(cached);
  // 같은 입장에서 두 번 불려도(React 개발 모드의 effect 두 번 실행) 한 번만 받는다
  if (loading.has(category)) return loading.get(category)!;
  if (cached) {
    previous.set(category, cached);
    cache.delete(category);
    bump();
  }
  return fetchVisit(category);
}

/** 거리의 문으로 막 들어간 전시관 (입장을 알릴 때 그 방문 구성의 ID 를 함께 보낸다 — 추천 유형별 입장 수, D-172) */
let streetEntry: { galleryId: string; visitId: string; at: number } | null = null;
/** 문을 누른 뒤 전시관 장면이 입장을 알리기까지 기다려 주는 시간 (서버 연결·로그인 확인을 기다리는 동안) */
export const STREET_ENTRY_MS = 2 * 60_000;

/** 이 거리에서 전시관에 들어간다 — 30분 안에 돌아오면 같은 구성 */
export function leaveStreetForGallery(category: CategoryId, galleryId?: string): void {
  returning.set(category, Date.now() + STREET_RETURN_MS);
  const visitId = streetPlan(category)?.visitId ?? null;
  streetEntry = galleryId && visitId ? { galleryId, visitId, at: Date.now() } : null;
}

/**
 * 이 전시관에 거리의 문으로 막 들어왔으면 그 방문 구성의 ID (한 번만 꺼낸다). 다른 길(탐색 목록·주소·친구 따라가기)로 왔으면 null.
 * 서버는 이 ID 가 이 사람의 것인지, 그 구성에 이 전시관이 있었는지, 노출을 센 것인지 다시 확인하고 유형은 자기 기록에서 읽는다 —
 * 브라우저는 유형을 보내지 않는다.
 */
export function takeStreetEntry(galleryId: string, now = Date.now()): string | null {
  const entry = streetEntry;
  if (!entry || entry.galleryId !== galleryId) return null;
  streetEntry = null;
  return now - entry.at <= STREET_ENTRY_MS ? entry.visitId : null;
}

/** 거리에 들어가 건물을 본 것을 서버에 알린다 (실제 노출, 한 방문에 한 번). 예시 구성이면 아무것도 하지 않는다 */
export function reportStreetView(plan: StreetPlan | null): void {
  if (!plan?.visitId) return;
  void api.streetVisitViewed(plan.visitId).catch(() => {});
}

/**
 * 내 전시관의 공개 범위·주제를 바꾼 뒤: 돌아올 때 이어 쓰지 않고 새 구성을 받게 한다 (지금 거리에 있는 동안의 화면은 그대로).
 */
export function refreshStreets(categories: readonly CategoryId[]): void {
  for (const c of categories) returning.delete(c);
}

/**
 * 서버가 그 거리 Room 을 받지 않았다 (D-146): 거리에 두 기간(12시간) 넘게 머문 뒤 연결이 끊겨 다시 이으려 한 경우다.
 * 건물 구성은 Room 과 무관하므로 그대로 두고 Room 키만 지금 기간의 것으로 바꿔 다시 들어간다 (0.17.3 — 전에는 건물도 바뀌었다).
 */
export function streetRefused(roomKey: string): void {
  const category = parseStreetAssignmentId(roomKey)?.category as CategoryId | undefined;
  if (!category) return;
  const plan = cache.get(category);
  if (!plan || plan.room !== roomKey) return;
  const fresh = streetAssignmentId(category, discoveryPeriod(new Date()).key);
  if (fresh === roomKey) return;
  cache.set(category, { ...plan, room: fresh });
  bump();
}

/**
 * 친구 관계가 바뀌었거나(끊기·차단) 로그아웃했을 때: 지금 구성에 서 있는 **친구 공개** 전시관 가운데 더는 볼 수 없는 것을 내린다.
 * 서버에 그 방문 구성을 다시 물어(서버가 지금 권한으로 거른다) 빠진 것만 지운다 — 나머지 건물은 그대로(거리에 있는 동안 바꾸지 않는다).
 * 서버가 그 구성을 모르면(재시작·로그아웃으로 다른 사람이 됨) 친구 공개 전시관을 모두 내린다. 지운 전시관은 이 탭의 목록에서도 뺀다.
 */
export async function recheckStreets(): Promise<void> {
  for (const [category, plan] of [...cache]) {
    if (!plan.lots.some((l) => l.gallery.visibility === 'friends')) continue;
    let keep: Set<string>;
    try {
      if (!plan.visitId) throw new Error('example');
      const dto = await api.streetVisitAgain(plan.visitId);
      keep = new Set(dto.lots.map((l) => l.gallery.id));
    } catch {
      keep = new Set(plan.lots.filter((l) => l.gallery.visibility !== 'friends').map((l) => l.gallery.id));
    }
    const gone = plan.lots.filter((l) => !keep.has(l.gallery.id));
    if (!gone.length) continue;
    cache.set(category, { ...plan, lots: plan.lots.filter((l) => keep.has(l.gallery.id)) });
    for (const l of gone) removeGallery(l.gallery.id);
    bump();
  }
}

// 개발 모드 콘솔: `__streets.plan('photo')` 로 지금 그 거리의 구성(visitId·room·부지별 전시관)을 본다
if (import.meta.env.DEV && typeof window !== 'undefined') {
  (window as unknown as { __streets: unknown }).__streets = {
    plan: (category: CategoryId) => {
      const p = cache.get(category);
      return p && { visitId: p.visitId, room: p.room, lots: p.lots.map((l) => ({ index: l.index, reason: l.reason, id: l.gallery.id, title: l.gallery.title, visibility: l.gallery.visibility })) };
    },
    /** 바로 앞 구성과 비교: kept(같은 자리) · moved(자리만 바뀜) · replaced(새 전시관) */
    diff: (category: CategoryId) => {
      const a = previous.get(category);
      const b = cache.get(category);
      const lots = (p: StreetPlan) => p.lots.map((l) => ({ index: l.index, galleryId: l.gallery.id }));
      return a && b ? compareVisits(lots(a), lots(b)) : null;
    },
  };
}
