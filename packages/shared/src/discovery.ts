// 전시관 발견: 거리 부지 배정과 추천 목록의 순수 계산. 서버가 결과를 정하고(DB 에 저장), 서버에 닿지 않을 때는 웹이
// 번들된 큐레이터 전시관으로 같은 함수를 돌린다. 머신러닝·LLM 없이 설명 가능한 규칙만 쓴다 (D-099).
//
// 원칙
// - 공개(public)이고 작품이 한 점 이상 걸린 전시관만 후보다. 링크 공개·비공개는 서버가 후보에 넣지 않는다.
// - 거리 하나의 부지는 유형별 몫(STREET_MIX)으로 나눠 채운다: 추천 · 새로 공개 · 노출이 적은 전시 · 큐레이터.
//   몫을 채우지 못한 자리는 다른 회원 전시관으로, 그래도 남으면 큐레이터 전시관으로 채운다. 그래도 남으면 빈 부지다.
// - 같은 전시관은 한 거리에 한 번만 선다.
// - 인기(방문)만 보지 않는다: 추천 점수는 노출 대비 방문에 작품 수를 조금 더하고, 바로 전 기간에 섰던 전시관은 깎는다.
// - 결과는 (거리, 기간) 으로 정해지는 시드와 실제 노출·방문 수만으로 결정된다. 같은 입력이면 같은 결과다.

/** 거리의 부지 수 (apps/web 의 STREET.lotCount 와 같아야 한다 — 테스트가 확인한다) */
export const STREET_LOT_COUNT = 8;

export const DISCOVERY_REASONS = ['featured', 'new', 'discover', 'curator', 'friends'] as const;
export type DiscoveryReason = (typeof DISCOVERY_REASONS)[number];

/**
 * 사용자에게 보여 주는 추천 이유 (거리 건물의 입간판 첫 줄과 입장 안내, D-171). 서버가 그 방문 구성에서 실제로 고른 유형만 보인다 —
 * 웹이 방문·작품 수로 짐작하지 않는다. 입간판(폭 0.8m)에 한 줄로 들어가도록 짧게 둔다 (테스트가 길이를 본다).
 */
export const DISCOVERY_REASON_NAMES: Record<DiscoveryReason, string> = {
  featured: '인기 전시',
  new: '새로 공개',
  discover: '새롭게 발견',
  curator: '큐레이터 전시',
  friends: '친구의 전시',
};

/** 거리 하나의 유형별 몫 (합이 부지 수). 바꾸기 쉽도록 한 곳에 둔다 */
export const STREET_MIX: Readonly<Record<DiscoveryReason, number>> = { featured: 2, new: 2, discover: 2, curator: 2, friends: 0 };

/** 부지를 채우는 순서: 거리 입구 쪽 두 부지에 추천과 새 전시가 서도록 유형을 번갈아 놓는다 */
const LOT_ORDER: readonly DiscoveryReason[] = ['featured', 'new', 'curator', 'discover'];

export const DISCOVERY_SETTINGS = {
  /** 거리 배정이 유지되는 시간 (시간). 같은 기간에는 누가 언제 들어와도 같은 건물이 선다 */
  periodHours: 6,
  /** 처음 공개한 뒤 "새로 공개"로 우선 노출되는 기간 (일) */
  newWindowDays: 14,
  /** 노출 수를 세는 기간과 방문 수를 세는 기간 (일) */
  impressionWindowDays: 7,
  visitWindowDays: 14,
  /** 추천 점수: 방문 / (노출 + PRIOR) — 노출이 적은 전시관의 방문 몇 번이 점수를 크게 흔들지 않게 */
  scorePrior: 10,
  /** 바로 전 기간 거리에 섰던 전시관의 추천 점수에 곱하는 값 (같은 전시관의 연속 노출 완화) */
  recentPenalty: 0.25,
} as const;

/** 후보 하나. 서버가 DB 에서 만들고, 웹은 번들된 예시로 만든다 */
export interface DiscoveryCandidate {
  id: string;
  isOperator: boolean;
  /** 처음 전체 공개한 시각 (ISO). 수정해도 바뀌지 않는다. 모르면 null */
  publishedAt: string | null;
  artworkCount: number;
  /** 최근 visitWindowDays 일의 실제 방문 수, impressionWindowDays 일의 실제 노출 수 */
  visits: number;
  impressions: number;
}

export interface StreetLotAssignment {
  index: number;
  galleryId: string;
  reason: DiscoveryReason;
}

export interface StreetAssignmentPlan {
  lots: StreetLotAssignment[];
  /** 배정된 전시관이 나중에 비공개가 되거나 지워졌을 때 그 자리를 채울 예비 후보 (순서대로) */
  reserve: { galleryId: string; reason: DiscoveryReason }[];
}

// ── 시드 ────────────────────────────────────────────────
/** 문자열의 32비트 해시 (FNV-1a) */
export function hash32(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** 시드와 ID 로 정한 0~1 사이의 값 (같은 기간 안에서는 같다) */
export const seededUnit = (seed: string, id: string): number => hash32(`${seed}|${id}`) / 0x100000000;

// ── 기간과 배정 ID ───────────────────────────────────────
/** 그 시각이 속한 배정 기간 (UTC 기준 periodHours 단위). key 예: `20261120T06` */
export function discoveryPeriod(now: Date, hours: number = DISCOVERY_SETTINGS.periodHours): { key: string; start: Date; end: Date } {
  const ms = hours * 3600_000;
  const start = new Date(Math.floor(now.getTime() / ms) * ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  const key = `${start.getUTCFullYear()}${pad(start.getUTCMonth() + 1)}${pad(start.getUTCDate())}T${pad(start.getUTCHours())}`;
  return { key, start, end: new Date(start.getTime() + ms) };
}

/** 그 기간 바로 앞 기간 */
export const previousPeriod = (now: Date, hours: number = DISCOVERY_SETTINGS.periodHours) => discoveryPeriod(new Date(discoveryPeriod(now, hours).start.getTime() - 1), hours);

/**
 * 그 기간의 거리 배정으로 지금 Room 에 들어갈 수 있는지 — 지금 기간이거나 바로 앞 기간이면 된다 (D-139, D-146).
 * 실시간 서버의 입장 확인과 친구 목록의 "따라갈 수 있는지"가 같은 규칙을 쓴다 (D-158)
 */
export const streetPeriodOpen = (periodKey: string, now: Date, hours: number = DISCOVERY_SETTINGS.periodHours): boolean =>
  periodKey === discoveryPeriod(now, hours).key || periodKey === previousPeriod(now, hours).key;

/** 거리 배정 ID: `<주제>:<기간>`. 같은 ID 를 받은 사람은 같은 건물 구성을 본다 (나중의 Room 도 이 ID 를 나눠 가진다) */
export const streetAssignmentId = (category: string, periodKey: string): string => `${category}:${periodKey}`;
const ASSIGNMENT_ID = /^([a-z]+):(\d{8}T\d{2})$/;
export function parseStreetAssignmentId(id: string): { category: string; periodKey: string } | null {
  const m = ASSIGNMENT_ID.exec(id);
  return m ? { category: m[1]!, periodKey: m[2]! } : null;
}

// ── 후보 정렬 ────────────────────────────────────────────
const DAY = 86_400_000;
const isNew = (c: DiscoveryCandidate, now: Date) => c.publishedAt !== null && now.getTime() - Date.parse(c.publishedAt) < DISCOVERY_SETTINGS.newWindowDays * DAY;

/** 추천 점수: 노출 대비 방문(평활) + 작품을 채운 정도. 최근에 섰던 전시관은 깎고, 기간마다 조금씩 흔든다 */
export function featuredScore(c: DiscoveryCandidate, seed: string, recent: ReadonlySet<string>): number {
  const rate = c.visits / (c.impressions + DISCOVERY_SETTINGS.scorePrior);
  const filled = Math.min(c.artworkCount, 10) / 10;
  const base = rate + 0.15 * filled + 0.12 * seededUnit(seed, c.id);
  return recent.has(c.id) ? base * DISCOVERY_SETTINGS.recentPenalty : base;
}

/** 노출이 적은 순 (같으면 기간 시드로) — "새로 공개"·"새롭게 발견"의 순서. 최근에 섰던 전시관은 뒤로 */
function byFewestImpressions(seed: string, recent: ReadonlySet<string>) {
  return (a: DiscoveryCandidate, b: DiscoveryCandidate) =>
    Number(recent.has(a.id)) - Number(recent.has(b.id)) || a.impressions - b.impressions || seededUnit(seed, a.id) - seededUnit(seed, b.id);
}

/**
 * 유형별 후보 줄. 회원 전시관만 추천·새 전시·발견에 들어가고, 큐레이터 전시관은 큐레이터 줄에만 들어간다.
 * 작품이 없는 전시관은 어느 줄에도 넣지 않는다.
 */
export function discoveryPools(candidates: readonly DiscoveryCandidate[], opts: { seed: string; now: Date; recent?: ReadonlySet<string> }): Record<Exclude<DiscoveryReason, 'friends'>, string[]> {
  const recent = opts.recent ?? new Set<string>();
  const shown = candidates.filter((c) => c.artworkCount > 0);
  const members = shown.filter((c) => !c.isOperator);
  const fresh = members.filter((c) => isNew(c, opts.now)).sort(byFewestImpressions(opts.seed, recent));
  const older = members.filter((c) => !isNew(c, opts.now)).sort(byFewestImpressions(opts.seed, recent));
  const featured = [...members].sort((a, b) => featuredScore(b, opts.seed, recent) - featuredScore(a, opts.seed, recent) || (a.id < b.id ? -1 : 1));
  const curator = shown
    .filter((c) => c.isOperator)
    .sort((a, b) => Number(recent.has(a.id)) - Number(recent.has(b.id)) || seededUnit(opts.seed, a.id) - seededUnit(opts.seed, b.id));
  return { featured: featured.map((c) => c.id), new: fresh.map((c) => c.id), discover: older.map((c) => c.id), curator: curator.map((c) => c.id) };
}

/**
 * 거리 하나의 부지 배정. candidates 는 그 주제의 공개 전시관이다 (서버가 고른다).
 * seed 는 배정 ID, recent 는 바로 전 기간에 그 거리에 섰던 전시관이다.
 */
export function assignStreet(
  candidates: readonly DiscoveryCandidate[],
  opts: { seed: string; now: Date; recent?: ReadonlySet<string>; mix?: Readonly<Record<DiscoveryReason, number>>; lots?: number },
): StreetAssignmentPlan {
  const lots = opts.lots ?? STREET_LOT_COUNT;
  const mix = opts.mix ?? STREET_MIX;
  const pools = discoveryPools(candidates, opts);
  const used = new Set<string>();
  const picked: Record<DiscoveryReason, string[]> = { featured: [], new: [], discover: [], curator: [], friends: [] };
  const take = (reason: DiscoveryReason, from: readonly string[], count: number) => {
    for (const id of from) {
      if (picked.featured.length + picked.new.length + picked.discover.length + picked.curator.length >= lots || count <= 0) return;
      if (used.has(id)) continue;
      used.add(id);
      picked[reason].push(id);
      count--;
    }
  };
  // 1) 유형별 몫: 새 전시와 노출이 적은 전시를 먼저 (추천이 같은 전시관을 먼저 가져가지 않게), 그다음 추천, 큐레이터
  take('new', pools.new, mix.new);
  take('discover', pools.discover, mix.discover);
  take('featured', pools.featured, mix.featured);
  take('curator', pools.curator, mix.curator);
  // 2) 남은 자리: 회원 전시관(추천 순) → 큐레이터 전시관
  take('featured', pools.featured, lots);
  take('curator', pools.curator, lots);

  // 부지에 놓는 순서: 유형을 번갈아
  const queues = new Map<DiscoveryReason, string[]>(DISCOVERY_REASONS.map((r) => [r, [...picked[r]]]));
  const out: StreetLotAssignment[] = [];
  while (out.length < lots && [...queues.values()].some((q) => q.length > 0)) {
    for (const reason of LOT_ORDER) {
      const id = queues.get(reason)!.shift();
      if (id !== undefined && out.length < lots) out.push({ index: out.length, galleryId: id, reason });
    }
  }
  // 예비 후보: 회원 전시관 다음 큐레이터 전시관 (배정된 것이 빠지면 이 순서로 채운다)
  const reserve = [
    ...pools.featured.filter((id) => !used.has(id)).map((galleryId) => ({ galleryId, reason: 'featured' as const })),
    ...pools.curator.filter((id) => !used.has(id)).map((galleryId) => ({ galleryId, reason: 'curator' as const })),
  ].slice(0, lots * 2);
  return { lots: out, reserve };
}

/**
 * 저장된 배정을 지금 볼 수 있는 전시관에 맞춘다: 비공개가 되거나 지워진 전시관의 자리는 예비 후보로 채운다.
 * 예비 후보도 순서가 정해져 있으므로 같은 배정을 받은 사람은 여전히 같은 구성을 본다.
 */
export function settleAssignment(plan: StreetAssignmentPlan, available: ReadonlySet<string>): StreetLotAssignment[] {
  const used = new Set<string>();
  const reserve = plan.reserve.filter((r) => available.has(r.galleryId));
  const out: StreetLotAssignment[] = [];
  for (const lot of plan.lots) {
    if (available.has(lot.galleryId) && !used.has(lot.galleryId)) {
      used.add(lot.galleryId);
      out.push(lot);
      continue;
    }
    const next = reserve.find((r) => !used.has(r.galleryId));
    if (!next) continue;
    used.add(next.galleryId);
    out.push({ index: lot.index, galleryId: next.galleryId, reason: next.reason });
  }
  return out;
}

// ── 탐색 목록 ────────────────────────────────────────────
export const DISCOVERY_SECTIONS = ['recommended', 'fresh', 'discover', 'topic', 'curator'] as const;
export type DiscoverySection = (typeof DISCOVERY_SECTIONS)[number];

/**
 * 탐색 패널의 목록들 (여러 주제를 함께 본다). topics 는 이 브라우저가 기억해 둔 관심 주제(없으면 주제 목록은 비어 있다).
 * 한 전시관은 한 목록에만 나온다 (위 목록이 먼저 가져간다). 3D 거리 배정과는 관계없다 — 개인화는 여기에만 쓴다.
 */
export function discoverySectionsOf(
  candidates: readonly (DiscoveryCandidate & { category: string })[],
  opts: { seed: string; now: Date; topics?: readonly string[]; size?: number },
): Record<DiscoverySection, string[]> {
  const size = opts.size ?? 6;
  const pools = discoveryPools(candidates, opts);
  const used = new Set<string>();
  const pick = (from: readonly string[], n = size) => {
    const out: string[] = [];
    for (const id of from) {
      if (out.length >= n) break;
      if (used.has(id)) continue;
      used.add(id);
      out.push(id);
    }
    return out;
  };
  const topics = new Set(opts.topics ?? []);
  const inTopic = (id: string) => topics.has(candidates.find((c) => c.id === id)!.category);
  // 관심 주제: 회원 전시관(추천 순) 다음 큐레이터 전시관
  const topic = topics.size ? pick([...pools.featured.filter(inTopic), ...pools.curator.filter(inTopic)]) : [];
  const fresh = pick(pools.new);
  const discover = pick(pools.discover);
  // 추천: 회원 전시관이 모자라면 큐레이터 전시관으로 채운다
  const recommended = pick([...pools.featured, ...pools.curator]);
  const curator = pick(pools.curator);
  return { recommended, fresh, discover, topic, curator };
}

// ── 관심 주제 (이 브라우저에만) ────────────────────────────
/** 들어가 본 횟수에서 관심 주제를 고른다: 두 번 이상 들어간 주제 중 많은 순 두 개. 기록이 없으면 빈 목록 */
export function topInterests(counts: Readonly<Record<string, number>>, max = 2, minCount = 2): string[] {
  return Object.entries(counts)
    .filter(([, n]) => typeof n === 'number' && n >= minCount)
    .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))
    .slice(0, max)
    .map(([k]) => k);
}

// ── v2: 방문마다 달라지는 혼합 추천 (D-170, 0.17.3) ─────────────
// 거리에 들어올 때마다(새로 고침 포함) 그 사람의 8채를 새로 뽑는다. 같은 거리·같은 채널의 다른 사람과 달라도 된다 —
// 건물 자리·문·충돌은 부지 번호로 정해져 같고, 전시관과 입장 대상만 사람마다 다르다. 같은 시드·같은 후보면 같은 결과(테스트용).

/** 거리 하나의 유형별 몫 (합이 부지 수). 확정값이 아니라 후보 수를 보며 고치는 설정이다 */
export const STREET_MIX_V2: Readonly<Record<DiscoveryReason, number>> = { featured: 2, new: 2, discover: 2, curator: 1, friends: 1 };

export const VISIT_SETTINGS = {
  /** 인기 후보: 추천 점수 상위 몇 곳 안에서 무작위로 고르는가 (상위 한두 곳만 반복되지 않게) */
  popularPoolSize: 12,
  /** 최근에 본 전시관의 뽑힐 무게 (0 이면 아예 빼지만, 후보가 적을 때 빈 부지가 생기므로 아주 작게 남긴다) */
  recentWeight: 0.05,
  /** 사람마다 기억하는 최근 본 전시관 수 (서버 메모리) */
  recentLimit: 24,
} as const;

/** 자리가 모자랄 때 다른 유형에서 채우는 순서 (앞에서부터) */
const FALLBACK_ORDER: readonly DiscoveryReason[] = ['discover', 'featured', 'new', 'curator', 'friends'];
/** 몫을 채우는 순서: 친구·새 전시·노출이 적은 전시를 먼저 (인기 전시가 그 자리를 먼저 가져가지 않게), 그다음 인기, 큐레이터 */
const MIX_ORDER: readonly DiscoveryReason[] = ['friends', 'new', 'discover', 'featured', 'curator'];

/** 시드로 정해지는 0~1 난수열 (mulberry32) */
export function seededRng(seed: string): () => number {
  let a = hash32(seed) || 1;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 무게를 따라 중복 없이 하나 뽑는다. 다 0 이면 null */
function weightedPick(items: readonly { id: string; w: number }[], used: ReadonlySet<string>, rng: () => number): string | null {
  const open = items.filter((x) => x.w > 0 && !used.has(x.id));
  const total = open.reduce((a, x) => a + x.w, 0);
  if (total <= 0) return null;
  let r = rng() * total;
  for (const x of open) {
    r -= x.w;
    if (r <= 0) return x.id;
  }
  return open[open.length - 1]!.id;
}

/**
 * 유형별 후보와 무게. 무게가 클수록 자주 뽑힌다 — 최근에 본 것은 아주 작게.
 * - 인기: 추천 점수(노출 대비 방문 + 작품 수, D-099) 상위 popularPoolSize 안에서 고르게
 * - 새 전시: 처음 공개 14일 안, 노출이 적을수록 무겁게
 * - 발견: 그 밖의 회원 전시관, 노출이 평균보다 적을수록 무겁게 (노출이 적은 전시의 기회)
 * - 큐레이터: 고르게
 * - 친구: 보는 사람의 친구의 전시관 (서버가 권한까지 확인해 넘긴다), 고르게
 */
export function visitPools(
  candidates: readonly DiscoveryCandidate[],
  friends: readonly { id: string }[],
  opts: { seed: string; now: Date; recent?: ReadonlySet<string> },
): Record<DiscoveryReason, { id: string; w: number }[]> {
  const recent = opts.recent ?? new Set<string>();
  const damp = (id: string, w: number) => (recent.has(id) ? w * VISIT_SETTINGS.recentWeight : w);
  const shown = candidates.filter((c) => c.artworkCount > 0);
  const members = shown.filter((c) => !c.isOperator);
  const avgImpressions = members.length ? members.reduce((a, c) => a + c.impressions, 0) / members.length : 0;
  const popular = [...members]
    .sort((a, b) => featuredScore(b, opts.seed, new Set()) - featuredScore(a, opts.seed, new Set()) || (a.id < b.id ? -1 : 1))
    .slice(0, VISIT_SETTINGS.popularPoolSize);
  return {
    featured: popular.map((c) => ({ id: c.id, w: damp(c.id, 1) })),
    new: members.filter((c) => isNew(c, opts.now)).map((c) => ({ id: c.id, w: damp(c.id, 1 / (1 + c.impressions)) })),
    discover: members.filter((c) => !isNew(c, opts.now)).map((c) => ({ id: c.id, w: damp(c.id, 1 / (1 + c.impressions / (avgImpressions + 1))) })),
    curator: shown.filter((c) => c.isOperator).map((c) => ({ id: c.id, w: damp(c.id, 1) })),
    friends: friends.map((f) => ({ id: f.id, w: damp(f.id, 1) })),
  };
}

/**
 * 한 번의 거리 방문에 세울 전시관 (최대 lots 채, 같은 전시관은 한 번만, 부지 자리는 무작위).
 * candidates 는 그 주제의 **전체 공개** 후보(서버가 고른다), friends 는 보는 사람의 친구의 전체 공개·친구 공개 전시관(그 주제),
 * recent 는 그 사람이 최근에 본 전시관이다. 몫을 못 채운 유형의 자리는 FALLBACK_ORDER 로 채우고, 그래도 없으면 빈 부지.
 */
export function drawStreetVisit(input: {
  candidates: readonly DiscoveryCandidate[];
  friends?: readonly { id: string }[];
  recent?: ReadonlySet<string>;
  seed: string;
  now: Date;
  mix?: Readonly<Record<DiscoveryReason, number>>;
  lots?: number;
}): StreetLotAssignment[] {
  const lots = input.lots ?? STREET_LOT_COUNT;
  const mix = input.mix ?? STREET_MIX_V2;
  const rng = seededRng(input.seed);
  const pools = visitPools(input.candidates, input.friends ?? [], { seed: input.seed, now: input.now, recent: input.recent });
  const used = new Set<string>();
  const picked: { galleryId: string; reason: DiscoveryReason }[] = [];
  const take = (reason: DiscoveryReason, count: number) => {
    for (let i = 0; i < count && picked.length < lots; i++) {
      const id = weightedPick(pools[reason], used, rng);
      if (id === null) return;
      used.add(id);
      picked.push({ galleryId: id, reason });
    }
  };
  for (const reason of MIX_ORDER) take(reason, mix[reason]);
  for (const reason of FALLBACK_ORDER) take(reason, lots - picked.length);
  // 자리를 섞는다 (Fisher–Yates) — 입구 쪽에 늘 같은 유형이 서지 않게
  for (let i = picked.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [picked[i], picked[j]] = [picked[j]!, picked[i]!];
  }
  return picked.map((p, index) => ({ index, ...p }));
}

/**
 * 광장의 그 주제 대표 전시관 하나 (사람마다·들어올 때마다 다르다). 회원 전시관(인기·새 전시·발견)과 큐레이터 전시관을 섞어
 * 고르고, 최근 본 것은 피한다. 후보가 없으면 null
 */
export function drawPlazaPick(candidates: readonly DiscoveryCandidate[], opts: { seed: string; now: Date; recent?: ReadonlySet<string> }): string | null {
  const rng = seededRng(`${opts.seed}:plaza`);
  const pools = visitPools(candidates, [], opts);
  // 유형을 먼저 고르고(후보가 있는 것만, 고르게) 그 안에서 무게대로
  const kinds = (['featured', 'new', 'discover', 'curator'] as const).filter((k) => pools[k].some((x) => x.w > 0));
  if (!kinds.length) return null;
  const kind = kinds[Math.floor(rng() * kinds.length)]!;
  return weightedPick(pools[kind], new Set(), rng);
}

/**
 * 두 방문 구성의 차이 (추천 다양성 측정, 0.17.4): 같은 부지에 같은 전시관(kept), 다른 부지로 자리만 옮긴 전시관(moved),
 * 앞 구성에 없던 전시관(replaced). 후보가 적은 주제에서는 새로 고쳐도 replaced 가 작고 moved 가 크다 — 자리만 섞인 것이다.
 */
export function compareVisits(prev: readonly { index: number; galleryId: string }[], next: readonly { index: number; galleryId: string }[]): { kept: number; moved: number; replaced: number } {
  const before = new Map(prev.map((l) => [l.galleryId, l.index]));
  let kept = 0;
  let moved = 0;
  let replaced = 0;
  for (const l of next) {
    const at = before.get(l.galleryId);
    if (at === undefined) replaced++;
    else if (at === l.index) kept++;
    else moved++;
  }
  return { kept, moved, replaced };
}
