// 전시관 탐색 패널: 추천 목록(관심 주제·추천·새로 공개·새롭게 발견·큐레이터), 주제별 목록, 제목 검색, 주소로 바로 가기.
// 목록은 서버가 고르고 한 쪽씩 받는다 (모든 전시관을 한꺼번에 받지 않는다, D-102). 서버에 닿지 않으면 번들된 예시에서 고른다.
import { useEffect, useState, type FormEvent } from 'react';
import { ProfileFriendActions } from './Friends';
import {
  artworkImageUrl,
  DISCOVERY_SETTINGS,
  discoveryPeriod,
  discoverySectionsOf,
  type CategoryId,
  type DiscoveryDto,
  type DiscoverySection,
  type GallerySummaryDto,
  type PublicProfileDto,
  type PublicUserDto,
  handleQuery,
} from '@gallery-town/shared';
import { api, ApiError } from '../api/client';
import { CATEGORIES, getCategory } from '../data/categories';
import { exampleGalleries } from '../data/galleries';
import { myInterests } from '../data/interests';
import type { Gallery } from '../data/types';
import { goTo } from '../game/nav';
import { useGame } from '../store';

type Tab = 'picks' | 'topics' | 'search';
const TABS: { id: Tab; label: string }[] = [
  { id: 'picks', label: '추천' },
  { id: 'topics', label: '주제별' },
  { id: 'search', label: '검색' },
];
const SECTION_TITLES: Record<DiscoverySection, { title: string; note: string }> = {
  topic: { title: '관심 주제의 전시관', note: '자주 들른 주제에서 골랐습니다' },
  recommended: { title: '추천 전시', note: '작품을 채운 전시관과 방문이 이어지는 전시관' },
  fresh: { title: '새로 공개된 전시관', note: `공개한 지 ${DISCOVERY_SETTINGS.newWindowDays}일 안의 회원 전시관` },
  discover: { title: '새롭게 발견할 전시관', note: '아직 많이 보이지 않은 회원 전시관' },
  curator: { title: '큐레이터 전시', note: '운영팀이 CC0 작품으로 꾸민 전시' },
};
const SECTION_ORDER: DiscoverySection[] = ['topic', 'recommended', 'fresh', 'discover', 'curator'];
const PAGE = 12;

const toSummary = (g: Gallery): GallerySummaryDto => ({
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

/** 서버에 닿지 않을 때: 번들된 예시 전시관으로 같은 규칙의 목록을 만든다 */
function exampleDiscovery(topics: readonly CategoryId[]): DiscoveryDto {
  const list = exampleGalleries();
  const period = discoveryPeriod(new Date());
  const ids = discoverySectionsOf(
    list.map((g) => ({ id: g.id, category: g.category, isOperator: g.isOperator, publishedAt: g.publishedAt, artworkCount: g.artworks.length, visits: 0, impressions: 0 })),
    { seed: `explore:${period.key}`, now: period.start, topics },
  );
  const byId = new Map(list.map((g) => [g.id, toSummary(g)]));
  const pick = (xs: string[]) => xs.map((id) => byId.get(id)!);
  return {
    periodKey: period.key,
    sections: { topic: pick(ids.topic), recommended: pick(ids.recommended), fresh: pick(ids.fresh), discover: pick(ids.discover), curator: pick(ids.curator) },
    counts: Object.fromEntries(CATEGORIES.map((c) => [c.id, list.filter((g) => g.category === c.id).length])) as Record<CategoryId, number>,
  };
}

function exampleBrowse(opts: { category?: CategoryId; q?: string; cursor?: string | null }): { items: GallerySummaryDto[]; nextCursor: string | null } {
  const q = opts.q?.trim().toLowerCase();
  const all = exampleGalleries()
    .filter((g) => (!opts.category || g.category === opts.category) && (!q || g.title.toLowerCase().includes(q)))
    .map(toSummary);
  const start = Number(opts.cursor ?? 0);
  return { items: all.slice(start, start + PAGE), nextCursor: start + PAGE < all.length ? String(start + PAGE) : null };
}

const isFresh = (g: GallerySummaryDto) => !g.isOperator && g.publishedAt !== null && Date.now() - Date.parse(g.publishedAt) < DISCOVERY_SETTINGS.newWindowDays * 86_400_000;

export function GalleryRow({ g }: { g: GallerySummaryDto }) {
  const category = getCategory(g.category);
  return (
    <button type="button" className="gallery-row" onClick={() => goTo(`/gallery/${g.id}`)}>
      <img src={g.coverImageUrl ? artworkImageUrl(g.coverImageUrl, 'thumb') : undefined} alt="" loading="lazy" />
      <span>
        <strong>
          {g.title}
          {g.isOperator ? <i className="curator-badge">큐레이터 전시</i> : g.friendsOnly ? <i className="friends-badge">친구 공개</i> : isFresh(g) && <i className="new-badge">새로 공개</i>}
        </strong>
        <em>
          {category?.name} · {g.isOperator ? g.ownerName : `만든 이 ${g.ownerName}`} · 작품 {g.artworkCount}점
        </em>
      </span>
    </button>
  );
}

/** 서버(또는 예시)의 한 쪽씩 받는 목록 */
function PagedList({ category, q, empty }: { category?: CategoryId; q?: string; empty: string }) {
  const source = useGame((s) => s.gallerySource);
  const [items, setItems] = useState<GallerySummaryDto[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');

  const load = async (from: string | null, append: boolean) => {
    setState('loading');
    try {
      const page = source === 'server' ? await api.explore({ category, q, cursor: from, limit: PAGE }) : exampleBrowse({ category, q, cursor: from });
      setItems((prev) => (append ? [...prev, ...page.items] : page.items));
      setCursor(page.nextCursor);
      setState('ready');
    } catch {
      setState('error');
    }
  };
  useEffect(() => {
    setItems([]);
    void load(null, false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [category, q, source]);

  return (
    <div className="explore-list" aria-busy={state === 'loading'}>
      {items.map((g) => (
        <GalleryRow key={g.id} g={g} />
      ))}
      {state === 'ready' && items.length === 0 && <p className="panel-note">{empty}</p>}
      {state === 'error' && (
        <p className="form-error" role="alert">
          목록을 받지 못했습니다.{' '}
          <button type="button" className="link" onClick={() => void load(cursor, items.length > 0)}>
            다시 시도
          </button>
        </p>
      )}
      {state === 'loading' && <p className="panel-note">불러오는 중…</p>}
      {state === 'ready' && cursor && (
        <button type="button" className="wide" onClick={() => void load(cursor, true)}>
          더 보기
        </button>
      )}
    </div>
  );
}

/** 추천 목록들 */
function Picks() {
  const source = useGame((s) => s.gallerySource);
  const [data, setData] = useState<DiscoveryDto | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const topics = myInterests();
    if (source !== 'server') {
      setData(exampleDiscovery(topics));
      return;
    }
    let alive = true;
    setFailed(false);
    api
      .discovery(topics)
      .then((d) => alive && setData(d))
      .catch(() => alive && (setFailed(true), setData(exampleDiscovery(topics))));
    return () => {
      alive = false;
    };
  }, [source]);
  if (!data) return <p className="panel-note">불러오는 중…</p>;
  return (
    <>
      {failed && <p className="form-error">서버에서 추천을 받지 못해 예시 전시관에서 골랐습니다.</p>}
      {SECTION_ORDER.map((key) => {
        const list = data.sections[key];
        if (list.length === 0) return null;
        return (
          <div key={key} className="explore-group">
            <h3>
              {SECTION_TITLES[key].title}
              <small>{SECTION_TITLES[key].note}</small>
            </h3>
            {list.map((g) => (
              <GalleryRow key={g.id} g={g} />
            ))}
          </div>
        );
      })}
    </>
  );
}

/** 주제별 목록: 주제를 고르면 그 주제의 공개 전시관을 최신 공개순으로 */
function Topics() {
  const [category, setCategory] = useState<CategoryId>(() => myInterests()[0] ?? CATEGORIES[0].id);
  return (
    <>
      <div className="chip-row" role="radiogroup" aria-label="주제">
        {CATEGORIES.map((c) => (
          <button type="button" key={c.id} role="radio" aria-checked={category === c.id} className={category === c.id ? 'chip selected' : 'chip'} style={{ ['--chip' as string]: c.color }} onClick={() => setCategory(c.id)}>
            {c.name}
          </button>
        ))}
      </div>
      <div className="row">
        <button type="button" className="wide" onClick={() => goTo(`/street/${category}`)}>
          {getCategory(category)?.streetName}로 걸어가기
        </button>
      </div>
      <PagedList category={category} empty="이 주제에는 아직 공개된 전시관이 없습니다." />
    </>
  );
}

/** 주소나 ID 에서 전시관 ID 를 꺼낸다 */
export function galleryIdFrom(text: string): string | null {
  const t = text.trim();
  const m = /\/gallery\/([A-Za-z0-9_-]{1,80})/.exec(t);
  if (m) return m[1]!;
  return /^[A-Za-z0-9_-]{1,80}$/.test(t) ? t : null;
}

/** @아이디로 사용자를 찾는다 (D-103). 결과를 누르면 공개 프로필 */
function UserSearch() {
  const source = useGame((s) => s.gallerySource);
  const [text, setText] = useState('');
  const [result, setResult] = useState<PublicUserDto[] | null>(null);
  const [error, setError] = useState('');
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const q = handleQuery(text);
    if (!q) {
      setResult([]);
      return;
    }
    setError('');
    try {
      setResult(await api.searchUsers(q));
    } catch {
      setError(source === 'server' ? '사용자를 찾지 못했습니다. 잠시 후 다시 시도해 주세요.' : '서버에 연결되어 있지 않아 사용자를 찾을 수 없습니다.');
    }
  };
  return (
    <>
      <form className="search-row" onSubmit={(e) => void submit(e)} role="search">
        <input type="search" maxLength={21} placeholder="@아이디" aria-label="사용자 공개 ID 검색" autoCapitalize="none" autoCorrect="off" spellCheck={false} value={text} onChange={(e) => setText(e.target.value)} />
        <button type="submit" className="primary">
          찾기
        </button>
      </form>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      {result && result.length === 0 && <p className="panel-note">그 @아이디로 시작하는 사용자가 없습니다.</p>}
      {result?.map((u) => (
        <button type="button" key={u.handle} className="user-row" onClick={() => useGame.getState().openProfile(u.handle)}>
          <i aria-hidden>{u.nickname.slice(0, 1)}</i>
          <span>
            <strong>@{u.handle}</strong>
            <em>
              {u.nickname} · 공개 전시관 {u.publicGalleryCount}곳
            </em>
          </span>
        </button>
      ))}
    </>
  );
}

function Search() {
  const [mode, setMode] = useState<'gallery' | 'user'>('gallery');
  return (
    <>
      <div className="chip-row" role="radiogroup" aria-label="무엇을 찾을까요">
        <button type="button" role="radio" aria-checked={mode === 'gallery'} className={mode === 'gallery' ? 'chip selected' : 'chip'} onClick={() => setMode('gallery')}>
          전시관 제목
        </button>
        <button type="button" role="radio" aria-checked={mode === 'user'} className={mode === 'user' ? 'chip selected' : 'chip'} onClick={() => setMode('user')}>
          사용자 @아이디
        </button>
      </div>
      {mode === 'gallery' ? <GallerySearch /> : <UserSearch />}
    </>
  );
}

function GallerySearch() {
  const [text, setText] = useState('');
  const [q, setQ] = useState('');
  const [address, setAddress] = useState('');
  const [addressError, setAddressError] = useState('');
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setQ(text.trim());
  };
  return (
    <>
      <form className="search-row" onSubmit={submit} role="search">
        <input type="search" maxLength={40} placeholder="전시관 제목" aria-label="전시관 제목 검색" value={text} onChange={(e) => setText(e.target.value)} />
        <button type="submit" className="primary">
          찾기
        </button>
      </form>
      {q ? <PagedList q={q} empty={`「${q}」 이(가) 들어간 공개 전시관이 없습니다.`} /> : <p className="panel-note">전체 공개된 전시관을 제목으로 찾습니다. 링크 공개 전시관은 받은 주소로 들어가세요.</p>}
      <form
        className="search-row"
        onSubmit={(e) => {
          e.preventDefault();
          const id = galleryIdFrom(address);
          if (!id) {
            setAddressError('전시관 주소(…/gallery/…)나 ID 를 넣어 주세요.');
            return;
          }
          setAddressError('');
          goTo(`/gallery/${id}`);
        }}
      >
        <input placeholder="받은 주소로 바로 가기" aria-label="전시관 주소" value={address} onChange={(e) => setAddress(e.target.value)} />
        <button type="submit">가기</button>
      </form>
      {addressError && (
        <p className="form-error" role="alert">
          {addressError}
        </p>
      )}
    </>
  );
}

export function ExplorePanel() {
  const [tab, setTab] = useState<Tab>('picks');
  return (
    <>
      <div className="tabs" role="tablist" aria-label="탐색">
        {TABS.map((t) => (
          <button type="button" role="tab" key={t.id} aria-selected={tab === t.id} className={tab === t.id ? 'selected' : ''} onClick={() => setTab(t.id)}>
            {t.label}
          </button>
        ))}
      </div>
      <p className="panel-note">전시관을 고르면 걸어가지 않고 바로 입장합니다.</p>
      {tab === 'picks' && <Picks />}
      {tab === 'topics' && <Topics />}
      {tab === 'search' && <Search />}
    </>
  );
}

let countsCache: { key: string; counts: Record<CategoryId, number> } | null = null;

/** 주제별 공개 전시관 수 (주제 선택 패널). 서버의 탐색 목록에서 함께 받고 기간 동안 기억한다 */
export function useCategoryCounts(): Record<CategoryId, number> | null {
  const source = useGame((s) => s.gallerySource);
  const key = `${source}:${discoveryPeriod(new Date()).key}`;
  const [counts, setCounts] = useState(countsCache?.key === key ? countsCache.counts : null);
  useEffect(() => {
    if (countsCache?.key === key) return;
    if (source !== 'server') {
      setCounts(exampleDiscovery([]).counts);
      return;
    }
    let alive = true;
    api
      .discovery([])
      .then((d) => {
        countsCache = { key, counts: d.counts };
        if (alive) setCounts(d.counts);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [key, source]);
  return counts;
}


/**
 * 공개 프로필 패널: 그 사람의 @아이디·별명과 전체 공개 전시관 (D-103). 링크 공개·비공개 전시관은 서버가 뺀다.
 * 내가 그 사람의 친구면 친구 공개 전시관도 서버가 넣어 준다 (D-168)
 * 로그인한 회원에게는 친구 요청·차단 버튼이 함께 보인다 (D-147, D-148). 비회원은 프로필만 본다.
 */
export function ProfilePanel() {
  const handle = useGame((s) => s.profileHandle);
  const [state, setState] = useState<{ handle: string; profile: PublicProfileDto | null; error: string } | null>(null);
  useEffect(() => {
    if (!handle) return;
    let alive = true;
    setState(null);
    api
      .userProfile(handle)
      .then((profile) => alive && setState({ handle, profile, error: '' }))
      .catch((e: unknown) => alive && setState({ handle, profile: null, error: e instanceof ApiError && e.status === 404 ? `@${handle} 사용자를 찾을 수 없습니다.` : '프로필을 받지 못했습니다. 잠시 후 다시 시도해 주세요.' }));
    return () => {
      alive = false;
    };
  }, [handle]);
  if (!handle) return <p className="panel-note">찾을 사용자를 고르세요.</p>;
  if (!state) return <p className="panel-note">불러오는 중…</p>;
  const back = (
    <button type="button" className="link" onClick={() => useGame.getState().setPanel('explore')}>
      ← 탐색으로
    </button>
  );
  if (!state.profile)
    return (
      <>
        <p className="form-error" role="alert">
          {state.error}
        </p>
        {back}
      </>
    );
  const p = state.profile;
  return (
    <>
      <div className="profile-head">
        <i aria-hidden>{p.nickname.slice(0, 1)}</i>
        <span>
          <strong>{p.nickname}</strong>
          <em>@{p.handle}</em>
        </span>
      </div>
      <ProfileFriendActions handle={p.handle} />
      <h3>
        전체 공개 전시관 {p.publicGalleryCount}곳
        {p.galleries.some((g) => g.friendsOnly) && ` · 친구 공개 ${p.galleries.filter((g) => g.friendsOnly).length}곳`}
      </h3>
      {p.galleries.length === 0 ? <p className="panel-note">아직 전체 공개한 전시관이 없습니다.</p> : p.galleries.map((g) => <GalleryRow key={g.id} g={g} />)}
      {p.galleries.some((g) => g.friendsOnly) && <p className="panel-note">「친구 공개」 전시관은 친구인 나에게만 보입니다.</p>}
      {back}
    </>
  );
}
