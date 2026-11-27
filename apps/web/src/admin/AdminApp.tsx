// 관리자 화면 (/admin). 3D 캔버스 없이 따로 그린다. 관리자인지는 서버가 모든 요청에서 다시 확인하고(401·403),
// 이 화면은 그 결과를 보여 줄 뿐이다 (D-105). 자동으로 다시 불러오지 않는다 — "새로 고침" 을 눌러야 받는다.
import { BRAND } from '../brand/brand';
import { dismissSplash } from '../ui/loading/splash';
import { useCallback, useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import {
  DISCOVERY_REASON_NAMES,
  type RecommendReasonStat,
  ANALYTICS_RULES,
  ARTWORK_STATUS_NAMES,
  ARTWORK_KIND_NAMES,
  ARTWORK_KINDS,
  ARTWORK_STATUSES,
  COMMENT_KIND_NAMES,
  COMMENT_KINDS,
  COMMENT_REPORT_REASON_NAMES,
  COMMENT_STATUS_NAMES,
  COMMENT_STATUSES,
  MODERATION_ACTION_NAMES,
  REPORT_REASON_NAMES,
  REPORT_STATUS_NAMES,
  RESTRICTION_DURATION_NAMES,
  RESTRICTION_DURATIONS,
  VISIBILITY_NAMES,
  type RestrictionDuration,
  type AdminArtworkRow,
  type ArtworkKind,
  type AdminCommentRow,
  type AdminOverviewDto,
  type AdminPage,
  type AdminTrendPoint,
  type ArtworkStatus,
  type CommentKind,
  type CommentModerationAction,
  type CommentStatus,
  type ModerationAction,
  type ReportStatus,
} from '@gallery-town/shared';
import { loadSession, login, logout, useAuth } from '../api/auth';
import { api, ApiError } from '../api/client';
import { CATEGORIES, getCategory } from '../data/categories';
import { TrendChart } from './TrendChart';
import './admin.css';

const SECTIONS = [
  { path: '', name: '대시보드' },
  { path: 'users', name: '회원' },
  { path: 'galleries', name: '전시관' },
  { path: 'artworks', name: '작품' },
  { path: 'comments', name: '댓글·방명록' },
  { path: 'reports', name: '신고' },
  { path: 'restrictions', name: '이용 제한' },
  { path: 'actions', name: '조치 이력' },
] as const;

const n = (v: number) => v.toLocaleString('ko-KR');
const when = (iso: string) => new Date(iso).toLocaleString('ko-KR', { dateStyle: 'short', timeStyle: 'short' });
const errorText = (err: unknown) => (err instanceof ApiError ? err.message : '불러오지 못했습니다.');

export function AdminApp() {
  const user = useAuth((s) => s.user);
  const ready = useAuth((s) => s.ready);
  const location = useLocation();
  const section = location.pathname.replace(/^\/admin\/?/, '').split('/')[0] ?? '';

  useEffect(() => {
    // 관리 화면에는 3D 장면의 첫 로딩이 없다: index.html 의 첫 화면을 바로 치운다
    dismissSplash();
    document.title = `관리자 · ${BRAND.nameKo}`;
    void loadSession();
  }, []);

  if (!ready) return <div className="admin-shell center">확인하는 중…</div>;
  if (!user) return <AdminLogin />;
  if (!user.isAdmin)
    return (
      <div className="admin-shell center">
        <h1>관리자만 이용할 수 있습니다</h1>
        <p className="muted">{user.nickname} 님의 계정에는 관리자 권한이 없습니다.</p>
        <p>
          <Link to="/">광장으로 돌아가기</Link> ·{' '}
          <button type="button" className="link" onClick={() => void logout()}>
            로그아웃
          </button>
        </p>
      </div>
    );

  const current = SECTIONS.find((s) => s.path === section) ?? SECTIONS[0];
  return (
    <div className="admin-shell">
      <header className="admin-top">
        <Link to="/admin" className="admin-brand">
          {BRAND.nameKo} <span>관리자</span>
        </Link>
        <nav className="admin-nav" aria-label="관리 메뉴">
          {SECTIONS.map((s) => (
            <Link key={s.path} to={`/admin${s.path ? `/${s.path}` : ''}`} aria-current={s === current ? 'page' : undefined}>
              {s.name}
            </Link>
          ))}
        </nav>
        <div className="admin-me">
          <span>{user.nickname}</span>
          <Link to="/">광장</Link>
          <button type="button" className="link" onClick={() => void logout()}>
            로그아웃
          </button>
        </div>
      </header>
      <main className="admin-main">
        <h1>{current.name}</h1>
        {current.path === '' && <Dashboard />}
        {current.path === 'users' && <UsersSection />}
        {current.path === 'galleries' && <GalleriesSection />}
        {current.path === 'artworks' && <ArtworksSection />}
        {current.path === 'comments' && <CommentsSection />}
        {current.path === 'reports' && <ReportsSection />}
        {current.path === 'restrictions' && <RestrictionsSection />}
        {current.path === 'actions' && <ActionsSection />}
      </main>
    </div>
  );
}

function AdminLogin() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await login({ email, password });
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="admin-shell center">
      <form className="admin-card admin-login" onSubmit={(e) => void submit(e)}>
        <h1>관리자 로그인</h1>
        <p className="muted">관리자 권한이 있는 계정으로 로그인하세요.</p>
        <label>
          이메일
          <input type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} />
        </label>
        <label>
          비밀번호
          <input type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
        </label>
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <button type="submit" className="primary" disabled={busy}>
          로그인
        </button>
        <Link to="/">광장으로 돌아가기</Link>
      </form>
    </div>
  );
}

// ── 공통 ────────────────────────────────────────────────
/** 한 번 불러오고, "새로 고침" 이나 조건이 바뀔 때만 다시 부른다 (자동 폴링 없음) */
function useLoad<T>(load: () => Promise<T>, deps: unknown[]) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let alive = true;
    setLoading(true);
    load().then(
      (d) => alive && (setData(d), setError(null), setLoading(false)),
      (err: unknown) => alive && (setError(errorText(err)), setLoading(false)),
    );
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick]);
  const reload = useCallback(() => setTick((t) => t + 1), []);
  return { data, error, loading, reload };
}

/** 주소의 쿼리를 필터 상태로 쓴다 (새로 고침·뒤로 가기에도 남는다) */
function useFilters<K extends string>(keys: readonly K[]) {
  const [params, setParams] = useSearchParams();
  const values = Object.fromEntries(keys.map((k) => [k, params.get(k) ?? ''])) as Record<K, string>;
  const set = (patch: Partial<Record<K | 'page', string>>) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(patch) as [string, string | undefined][]) {
      if (v) next.set(k, v);
      else next.delete(k);
    }
    if (!('page' in patch)) next.delete('page');
    setParams(next, { replace: true });
  };
  const page = Math.max(1, Number(params.get('page')) || 1);
  return { values, set, page };
}

function Toolbar({ children, onReload, loading }: { children?: ReactNode; onReload: () => void; loading: boolean }) {
  return (
    <div className="admin-toolbar">
      {children}
      <button type="button" onClick={onReload} disabled={loading}>
        {loading ? '불러오는 중…' : '새로 고침'}
      </button>
    </div>
  );
}

function SearchBox({ value, onSearch, placeholder }: { value: string; onSearch: (q: string) => void; placeholder: string }) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  return (
    <form
      className="admin-search"
      role="search"
      onSubmit={(e) => {
        e.preventDefault();
        onSearch(text.trim());
      }}
    >
      <input type="search" aria-label={placeholder} placeholder={placeholder} value={text} maxLength={60} onChange={(e) => setText(e.target.value)} />
      <button type="submit">검색</button>
    </form>
  );
}

function Select<T extends string>({ label, value, options, onChange }: { label: string; value: string; options: [T | '', string][]; onChange: (v: string) => void }) {
  return (
    <label className="admin-select">
      <span>{label}</span>
      <select value={value} onChange={(e) => onChange(e.target.value)}>
        {options.map(([v, name]) => (
          <option key={v} value={v}>
            {name}
          </option>
        ))}
      </select>
    </label>
  );
}

function Pager({ page, onPage }: { page: AdminPage<unknown> | null; onPage: (p: number) => void }) {
  if (!page) return null;
  const last = Math.max(1, Math.ceil(page.total / page.pageSize));
  return (
    <div className="admin-pager">
      <span>
        전체 {n(page.total)}건 · {page.page} / {last} 쪽
      </span>
      <button type="button" disabled={page.page <= 1} onClick={() => onPage(page.page - 1)}>
        이전
      </button>
      <button type="button" disabled={page.page >= last} onClick={() => onPage(page.page + 1)}>
        다음
      </button>
    </div>
  );
}

interface Column<T> {
  label: string;
  render: (row: T) => ReactNode;
  className?: string;
}

/** 넓은 화면에서는 표, 좁은 화면(모바일)에서는 줄마다 카드로 보인다 (각 칸에 이름표가 붙는다) */
function DataTable<T>({ rows, columns, rowKey, empty, error }: { rows: T[] | undefined; columns: Column<T>[]; rowKey: (r: T) => string; empty: string; error: string | null }) {
  if (error)
    return (
      <p className="form-error" role="alert">
        {error}
      </p>
    );
  if (!rows) return <p className="muted">불러오는 중…</p>;
  if (rows.length === 0) return <p className="muted">{empty}</p>;
  return (
    <table className="admin-table">
      <thead>
        <tr>
          {columns.map((c) => (
            <th key={c.label} className={c.className}>
              {c.label}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={rowKey(r)}>
            {columns.map((c) => (
              <td key={c.label} data-label={c.label} className={c.className}>
                {c.render(r)}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

const StatusBadge = ({ status }: { status: ArtworkStatus }) => <span className={`badge status-${status}`}>{ARTWORK_STATUS_NAMES[status]}</span>;
/** 작품 유형 배지와, 영상이면 YouTube 영상 ID·원본 링크 (D-127). 링크는 새 탭에서 연다 */
function MediaInfo({ media }: { media: { kind: ArtworkKind; videoId: string | null; watchUrl: string | null } }) {
  return (
    <span className="media-info">
      <span className={`badge media-${media.kind}`}>{ARTWORK_KIND_NAMES[media.kind]}</span>
      {media.videoId && media.watchUrl && (
        <a href={media.watchUrl} target="_blank" rel="noopener" title="YouTube 에서 원본 영상 열기">
          <code>{media.videoId}</code> ↗
        </a>
      )}
    </span>
  );
}
const KindBadge = ({ curator }: { curator: boolean }) => <span className={curator ? 'badge curator' : 'badge member'}>{curator ? '큐레이터' : '회원'}</span>;
const Thumb = ({ src, alt }: { src: string | null; alt: string }) => (src ? <img className="thumb" src={src} alt={alt} loading="lazy" /> : <span className="thumb empty" aria-hidden />);

// ── 대시보드 ────────────────────────────────────────────
const METRICS: { key: keyof Omit<AdminTrendPoint, 'day'>; name: string; unit: string }[] = [
  { key: 'visits', name: '전시관 방문', unit: '회' },
  { key: 'artworkViews', name: '작품 유효 조회', unit: '회' },
  { key: 'artworkExpands', name: '작품 상세 확대', unit: '회' },
  { key: 'videoPlays', name: '영상 재생 시작', unit: '회' },
  { key: 'impressions', name: '거리 노출', unit: '회' },
  { key: 'searches', name: '전시관 검색', unit: '회' },
  { key: 'visitors', name: '방문자', unit: '명' },
];

function Dashboard() {
  const { data, error, loading, reload } = useLoad<AdminOverviewDto>(() => api.admin.overview(), []);
  const [range, setRange] = useState<7 | 30>(7);
  const [metric, setMetric] = useState<(typeof METRICS)[number]['key']>('visits');
  const m = METRICS.find((x) => x.key === metric)!;
  const series = useMemo(() => (data ? (range === 7 ? data.trend7 : data.trend30).map((d) => ({ day: d.day, value: d[metric] })) : []), [data, range, metric]);

  return (
    <>
      <Toolbar onReload={reload} loading={loading}>
        {data && <span className="muted">기준 시각 {when(data.generatedAt)} · 오늘 = {data.today} (한국 시간)</span>}
      </Toolbar>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      {data && (
        <>
          <div className="stat-grid">
            <Stat label="전체 회원" value={data.members.total} note={`이메일 인증 ${n(data.members.verified)} · 관리자 ${n(data.members.admins)} · 시스템 ${n(data.members.system)}(따로 셈)`} />
            <Stat label="오늘 가입" value={data.members.today} />
            <Stat label="오늘 전시관 방문" value={data.visitsToday} />
            <Stat label="처리 전 작품 신고" value={data.openReports} to="/admin/reports" />
            <Stat label="처리 전 댓글·방명록 신고" value={data.openCommentReports} to="/admin/reports?target=comment" />
            <Stat label="처리 전 채팅 신고" value={data.openChatReports} to="/admin/reports?target=chat" />
            <Stat label="채팅 이용 제한 중" value={data.activeRestrictions} unit="명" to="/admin/restrictions" />
            <Stat
              label="좋아요"
              value={data.social.likes}
              note={`작품 댓글 ${n(data.social.comments)} · 방명록 ${n(data.social.guestbook)} · 관리자 숨김 ${n(data.social.hiddenComments)}`}
              to="/admin/comments"
            />
            <Stat label="전체 전시관" value={data.galleries.total} note={`회원 ${n(data.galleries.member)} · 큐레이터 ${n(data.galleries.curator)}`} />
            <Stat
              label="공개 범위"
              value={data.galleries.byVisibility.public}
              unit="전체 공개"
              note={`친구 공개 ${n(data.galleries.byVisibility.friends)} · 링크 공개 ${n(data.galleries.byVisibility.unlisted)} · 비공개 ${n(data.galleries.byVisibility.private)}`}
            />
            <Stat label="전체 작품" value={data.artworks.total} note={`회원 업로드 ${n(data.artworks.uploaded)} · 큐레이터 ${n(data.artworks.curator)}`} />
            <Stat label="영상 작품" value={data.artworks.byKind.youtube} unit="YouTube" note={`사진 ${n(data.artworks.byKind.photo)}`} to="/admin/artworks?media=youtube" />
            <Stat
              label="숨김·삭제 작품"
              value={data.artworks.byStatus.admin_hidden + data.artworks.byStatus.removed + data.artworks.byStatus.owner_hidden}
              note={`관리자 숨김 ${n(data.artworks.byStatus.admin_hidden)} · 삭제 처리 ${n(data.artworks.byStatus.removed)} · 사용자 비공개 ${n(data.artworks.byStatus.owner_hidden)}`}
              to="/admin/artworks?status=admin_hidden"
            />
          </div>

          <section className="admin-card">
            <div className="card-head">
              <h2>추이</h2>
              <div className="seg" role="group" aria-label="기간">
                {([7, 30] as const).map((r) => (
                  <button key={r} type="button" aria-pressed={range === r} onClick={() => setRange(r)}>
                    최근 {r}일
                  </button>
                ))}
              </div>
              <Select label="지표" value={metric} options={METRICS.map((x) => [x.key, x.name])} onChange={(v) => setMetric(v as typeof metric)} />
            </div>
            <TrendChart data={series} label={`${m.name} (최근 ${range}일)`} unit={m.unit} />
          </section>

          <RecommendCard data={data.recommend} />

          <div className="two-col">
            <section className="admin-card">
              <h2>많이 방문한 전시관 (최근 30일)</h2>
              <DataTable
                rows={data.topGalleries}
                rowKey={(g) => g.id}
                error={null}
                empty="아직 방문 기록이 없습니다."
                columns={[
                  { label: '전시관', render: (g) => <a href={`/gallery/${encodeURIComponent(g.id)}`} target="_blank" rel="noreferrer">{g.title}</a> },
                  { label: '구분', render: (g) => <KindBadge curator={g.isCurator} /> },
                  { label: '방문', render: (g) => n(g.visits), className: 'num' },
                ]}
              />
            </section>
            <section className="admin-card">
              <h2>많이 조회된 작품 (최근 30일)</h2>
              <DataTable
                rows={data.topArtworks}
                rowKey={(a) => a.id}
                error={null}
                empty="아직 유효 조회가 없습니다."
                columns={[
                  { label: '작품', render: (a) => <span className="with-thumb"><Thumb src={a.thumbUrl} alt="" />{a.title}{a.kind === 'youtube' && <span className="badge media-youtube">영상</span>}<small>{a.galleryTitle}</small></span> },
                  { label: '조회', render: (a) => n(a.views), className: 'num' },
                  { label: '확대', render: (a) => n(a.expands), className: 'num' },
                  { label: '재생', render: (a) => (a.kind === 'youtube' ? n(a.plays) : '–'), className: 'num' },
                ]}
              />
            </section>
          </div>

          <details className="admin-card criteria">
            <summary>집계 기준</summary>
            <ul>
              <li>회원 = 가입한 일반 회원. 관리자 계정과 운영팀 시스템 계정은 따로 세고, NPC 는 회원이 아니라 세지 않습니다.</li>
              <li>전시관 방문 = 다른 사람이 전시관에 들어온 것. 같은 방문자는 {ANALYTICS_RULES.enterDedupeMinutes}분에 한 번(새로 고침·들락날락 포함). 주인·관리자·NPC·시드는 세지 않습니다.</li>
              <li>작품 유효 조회 = 작품 앞 감상 거리에서 정면으로 {ANALYTICS_RULES.viewDwellSeconds}초 이상 보거나 상세 확대를 연 것. 같은 방문자·같은 작품은 {ANALYTICS_RULES.artworkDedupeMinutes}분에 한 번. 화면에 잠깐 비친 것은 세지 않습니다.</li>
              <li>상세 확대 = 확대 보기를 연 횟수(같은 방문자·같은 작품 {ANALYTICS_RULES.artworkDedupeMinutes}분에 한 번). 조회와 따로 셉니다. 영상 작품에서는 감상 패널(플레이어)을 연 횟수입니다.</li>
              <li>영상 재생 시작 = 영상 작품의 감상 패널에서 방문자가 플레이어의 재생을 실제로 시작한 것(같은 방문자·같은 작품 {ANALYTICS_RULES.artworkDedupeMinutes}분에 한 번). 아뜰 안에서 센 수이며 YouTube 의 조회수와는 관계가 없습니다.</li>
              <li>거리 노출 = 전시 거리에 들어가 그 건물을 본 것(같은 방문자에게 6시간에 한 번). 검색 = 탐색 패널의 제목 검색 첫 쪽.</li>
              <li>
                추천 유형별 노출 = 거리 노출 가운데 서버가 그 방문에서 고른 유형(인기·새로 공개·새롭게 발견·큐레이터·친구)으로 센 것. 같은 전시관이 6시간 안에 다른 유형으로 다시 서면 처음 센
                노출의 유형만 남습니다. 유형별 입장 = 거리의 문으로 들어와 집계된 방문 가운데 그 노출(6시간 안)에 이어진 첫 입장 — 노출 한 번에 입장은 많아야 한 번이라 비율은 100% 를 넘지
                않습니다. 탐색 목록·주소·친구 따라가기로 들어온 방문은 유형에 넣지 않습니다. 광장의 대표 전시관은 유형별로 세지 않습니다.
              </li>
              <li>방문자 = 그날 이벤트를 하나 이상 남긴 사람. IP·이메일을 저장하지 않고 날마다 바뀌는 익명 값으로만 셉니다.</li>
              <li>좋아요·댓글·방명록은 조회·방문과 별개로 셉니다. 댓글·방명록 수는 지금 보이는 글(지우거나 숨기지 않은 것)입니다. 글을 남겨도 방문 수는 늘지 않습니다.</li>
              <li>날짜는 한국 시간 기준. 데이터가 없는 날은 0 입니다. 원본 이벤트는 {ANALYTICS_RULES.rawRetentionDays}일 뒤 지우고 일별 수는 남깁니다.</li>
            </ul>
          </details>
        </>
      )}
    </>
  );
}

/** 추천 유형별 효과 (D-172): 거리에서 본 건물(노출)과 그 노출에서 이어진 입장, 입장 비율 */
function RecommendCard({ data }: { data: { since: string | null; last7: RecommendReasonStat[]; last30: RecommendReasonStat[] } }) {
  const [range, setRange] = useState<7 | 30>(7);
  const list = range === 7 ? data.last7 : data.last30;
  const total = list.reduce((a, r) => ({ impressions: a.impressions + r.impressions, enters: a.enters + r.enters }), { impressions: 0, enters: 0 });
  const rate = (r: { impressions: number; enters: number }) => (r.impressions ? `${((r.enters / r.impressions) * 100).toFixed(1)}%` : '–');
  // 7일과 30일을 함께 보이면 최근 한 주가 평소보다 나은지 바로 보인다
  const other = range === 7 ? data.last30 : data.last7;
  return (
    <section className="admin-card">
      <div className="card-head">
        <h2>추천 유형별 효과</h2>
        <div className="seg" role="group" aria-label="기간">
          {([7, 30] as const).map((r) => (
            <button key={r} type="button" aria-pressed={range === r} onClick={() => setRange(r)}>
              최근 {r}일
            </button>
          ))}
        </div>
      </div>
      <DataTable
        rows={[...list.map((r) => ({ ...r, key: r.reason })), { reason: null, ...total, key: 'total' }]}
        rowKey={(r) => r.key}
        error={null}
        empty=""
        columns={[
          { label: '유형', render: (r) => (r.reason ? DISCOVERY_REASON_NAMES[r.reason] : <b>합계</b>) },
          { label: '노출', render: (r) => n(r.impressions), className: 'num' },
          { label: '입장', render: (r) => n(r.enters), className: 'num' },
          { label: '입장 비율', render: (r) => rate(r), className: 'num' },
          {
            label: `최근 ${range === 7 ? 30 : 7}일 비율`,
            render: (r) => rate(r.reason ? other.find((o) => o.reason === r.reason)! : other.reduce((a, o) => ({ impressions: a.impressions + o.impressions, enters: a.enters + o.enters }), { impressions: 0, enters: 0 })),
            className: 'num muted',
          },
        ]}
      />
      <p className="muted small">
        {data.since ? `${data.since} 부터 센 수입니다 (그 전의 노출에는 유형이 없습니다).` : '아직 기록이 없습니다 — 0.17.4 부터 거리 방문에서 셉니다.'} 노출이 적은 유형의 비율은 몇 번의 입장으로 크게 흔들립니다.
      </p>
    </section>
  );
}

function Stat({ label, value, note, unit, to }: { label: string; value: number; note?: string; unit?: string; to?: string }) {
  const body = (
    <>
      <span className="stat-label">{label}</span>
      <b className="stat-value">
        {n(value)}
        {unit && <small> {unit}</small>}
      </b>
      {note && <span className="stat-note">{note}</span>}
    </>
  );
  return to ? (
    <Link className="stat" to={to}>
      {body}
    </Link>
  ) : (
    <div className="stat">{body}</div>
  );
}

// ── 회원 ────────────────────────────────────────────────
function UsersSection() {
  const f = useFilters(['q', 'role'] as const);
  const { data, error, loading, reload } = useLoad(() => api.admin.users({ ...f.values, page: f.page }), [f.values.q, f.values.role, f.page]);
  const [restricting, setRestricting] = useState<RestrictTarget | null>(null);
  const [done, setDone] = useState<string | null>(null);
  return (
    <>
      <Toolbar onReload={reload} loading={loading}>
        <SearchBox value={f.values.q} onSearch={(q) => f.set({ q })} placeholder="별명·@아이디·이메일" />
        <Select label="역할" value={f.values.role} options={[['', '전체'], ['user', '회원'], ['admin', '관리자'], ['operator', '시스템']]} onChange={(role) => f.set({ role })} />
      </Toolbar>
      <p className="muted small">이메일은 앞 두 글자만 보입니다. 관리자 지정은 화면이 아니라 서버의 `npm run admin:grant` 로만 합니다. 이용 제한은 운영팀이 거는 것이고, 회원끼리의 차단과는 별개입니다.</p>
      {done && (
        <p className="admin-done" role="status">
          {done}
        </p>
      )}
      <DataTable
        rows={data?.items}
        error={error}
        rowKey={(u) => u.id}
        empty="조건에 맞는 회원이 없습니다."
        columns={[
          { label: '별명', render: (u) => u.nickname },
          { label: '@아이디', render: (u) => (u.handle ? `@${u.handle}` : <span className="muted">없음</span>) },
          { label: '이메일', render: (u) => u.emailMasked },
          { label: '역할', render: (u) => <span className={`badge role-${u.role}`}>{u.role === 'user' ? '회원' : u.role === 'admin' ? '관리자' : '시스템'}</span> },
          { label: '인증', render: (u) => (u.emailVerified ? '완료' : <span className="muted">전</span>) },
          { label: '전시관', render: (u) => n(u.galleryCount), className: 'num' },
          { label: '채팅 신고', render: (u) => (u.chatReports ? <Link to="/admin/reports?target=chat">{u.chatReports}</Link> : '0'), className: 'num' },
          {
            label: '채팅 제한',
            render: (u) =>
              u.role !== 'user' ? (
                <span className="muted">-</span>
              ) : u.chatRestriction ? (
                <span className="stack">
                  <span className="badge report-received">{restrictionUntil(u.chatRestriction)}</span>
                  <Link to={`/admin/restrictions?userId=${u.id}`}>보기·풀기</Link>
                </span>
              ) : (
                <button type="button" onClick={() => setRestricting({ userId: u.id, name: `${u.nickname}${u.handle ? ` @${u.handle}` : ''}` })}>
                  제한
                </button>
              ),
          },
          { label: '가입', render: (u) => when(u.createdAt) },
        ]}
      />
      <Pager page={data} onPage={(p) => f.set({ page: String(p) })} />
      {restricting && (
        <RestrictDialog
          target={restricting}
          onClose={() => setRestricting(null)}
          onDone={(m) => {
            setRestricting(null);
            setDone(m);
            reload();
          }}
        />
      )}
    </>
  );
}

// ── 채팅 이용 제한 (D-153) ──────────────────────────────
const restrictionUntil = (v: string | null) => (v === null || v === 'permanent' ? '풀 때까지' : `${when(v)} 까지`);
interface RestrictTarget {
  userId: string;
  name: string;
  /** 채팅 신고에서 열었으면 그 신고 (조치 완료로 닫을 수 있다) */
  reportId?: string;
}

/** 채팅 이용 제한 걸기: 기간과 사유(필수). 걸면 그 회원의 열린 연결에서도 바로 채팅이 막힌다 */
function RestrictDialog({ target, onClose, onDone }: { target: RestrictTarget; onClose: () => void; onDone: (message: string) => void }) {
  const [duration, setDuration] = useState<RestrictionDuration>('1d');
  const [reason, setReason] = useState('');
  const [closeReport, setCloseReport] = useState(Boolean(target.reportId));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (reason.trim().length < 2) return;
    setBusy(true);
    setError(null);
    try {
      const r = await api.admin.restrict(target.userId, { duration, reason: reason.trim(), reportId: closeReport ? target.reportId : undefined });
      onDone(`${target.name} 님의 채팅을 제한했습니다 (${restrictionUntil(r.endsAt ?? 'permanent')}).`);
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  };
  return (
    <div className="admin-modal" role="dialog" aria-modal="true" aria-labelledby="restrict-title" onClick={onClose}>
      <form className="admin-card" onClick={(e) => e.stopPropagation()} onSubmit={(e) => void submit(e)}>
        <h2 id="restrict-title">채팅 이용 제한: {target.name}</h2>
        <p className="muted small">운영팀이 거는 제한입니다 (회원끼리의 차단과 다릅니다). 기간 동안 모든 장소에서 채팅을 쓸 수 없고, 읽기·관람은 그대로입니다. 걸고 푸는 것은 조치 이력에 남습니다.</p>
        <label>
          기간
          <select value={duration} onChange={(e) => setDuration(e.target.value as RestrictionDuration)}>
            {(Object.keys(RESTRICTION_DURATIONS) as RestrictionDuration[]).map((d) => (
              <option key={d} value={d}>
                {RESTRICTION_DURATION_NAMES[d]}
              </option>
            ))}
          </select>
        </label>
        <label>
          사유 (필수, 조치 이력에 남습니다)
          <textarea rows={3} required minLength={2} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} autoFocus />
        </label>
        {target.reportId && (
          <label className="check">
            <input type="checkbox" checked={closeReport} onChange={(e) => setCloseReport(e.target.checked)} />이 신고를 "조치 완료" 로 닫기
          </label>
        )}
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <div className="dialog-actions">
          <button type="button" onClick={onClose}>
            취소
          </button>
          <button type="submit" className="danger" disabled={busy || reason.trim().length < 2}>
            제한하기
          </button>
        </div>
      </form>
    </div>
  );
}

function RestrictionsSection() {
  const f = useFilters(['active', 'userId'] as const);
  const active = f.values.active !== 'all';
  const { data, error, loading, reload } = useLoad(() => api.admin.restrictions({ active: active ? '1' : undefined, userId: f.values.userId, page: f.page }), [active, f.values.userId, f.page]);
  const [lifting, setLifting] = useState<{ id: string; name: string } | null>(null);
  const [reason, setReason] = useState('');
  const [done, setDone] = useState<string | null>(null);
  const lift = async () => {
    if (!lifting || reason.trim().length < 2) return;
    try {
      await api.admin.liftRestriction(lifting.id, reason.trim());
      setDone(`${lifting.name} 님의 채팅 제한을 풀었습니다.`);
      setLifting(null);
      setReason('');
      reload();
    } catch (err) {
      setDone(errorText(err));
    }
  };
  return (
    <>
      <Toolbar onReload={reload} loading={loading}>
        <Select label="상태" value={active ? '' : 'all'} options={[['', '지금 걸려 있는 것'], ['all', '전체 (풀린 것 포함)']]} onChange={(v) => f.set({ active: v })} />
        {f.values.userId && (
          <button type="button" className="link" onClick={() => f.set({ userId: '' })}>
            한 회원만 보는 중 · 모두 보기
          </button>
        )}
      </Toolbar>
      <p className="muted small">채팅 이용 제한은 운영팀이 거는 것입니다. 새로 걸려면 회원 목록이나 채팅 신고에서 "제한" 을 누르세요.</p>
      {done && (
        <p className="admin-done" role="status">
          {done}
        </p>
      )}
      <DataTable
        rows={data?.items}
        error={error}
        rowKey={(r) => r.id}
        empty="해당하는 제한이 없습니다."
        columns={[
          { label: '회원', render: (r) => <span className="stack">{r.nickname}<small className="muted">{r.handle ? `@${r.handle}` : '공개 ID 없음'}</small></span> },
          { label: '종류', render: () => '채팅' },
          { label: '기간', render: (r) => restrictionUntil(r.endsAt) },
          { label: '사유', render: (r) => r.reason },
          { label: '건 사람', render: (r) => <span className="stack">{r.createdByName ?? <span className="muted">탈퇴</span>}<small className="muted">{when(r.createdAt)}</small></span> },
          {
            label: '상태',
            render: (r) =>
              r.active ? (
                <button type="button" onClick={() => setLifting({ id: r.id, name: r.nickname })}>
                  풀기
                </button>
              ) : (
                <span className="muted">{r.liftedAt ? `풀림 · ${when(r.liftedAt)}` : '끝남'}</span>
              ),
          },
        ]}
      />
      <Pager page={data} onPage={(p) => f.set({ page: String(p) })} />
      {lifting && (
        <div className="admin-modal" role="dialog" aria-modal="true" aria-labelledby="lift-title" onClick={() => setLifting(null)}>
          <form
            className="admin-card"
            onClick={(e) => e.stopPropagation()}
            onSubmit={(e) => {
              e.preventDefault();
              void lift();
            }}
          >
            <h2 id="lift-title">채팅 제한 풀기: {lifting.name}</h2>
            <label>
              사유 (필수, 조치 이력에 남습니다)
              <textarea rows={3} required minLength={2} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} autoFocus />
            </label>
            <div className="dialog-actions">
              <button type="button" onClick={() => setLifting(null)}>
                취소
              </button>
              <button type="submit" className="primary" disabled={reason.trim().length < 2}>
                풀기
              </button>
            </div>
          </form>
        </div>
      )}
    </>
  );
}

// ── 전시관 ──────────────────────────────────────────────
function GalleriesSection() {
  const f = useFilters(['q', 'kind', 'visibility', 'category', 'sort'] as const);
  const { data, error, loading, reload } = useLoad(() => api.admin.galleries({ ...f.values, page: f.page }), [f.values.q, f.values.kind, f.values.visibility, f.values.category, f.values.sort, f.page]);
  return (
    <>
      <Toolbar onReload={reload} loading={loading}>
        <SearchBox value={f.values.q} onSearch={(q) => f.set({ q })} placeholder="제목·ID·소유자" />
        <Select label="구분" value={f.values.kind} options={[['', '전체'], ['member', '회원'], ['curator', '큐레이터']]} onChange={(kind) => f.set({ kind })} />
        <Select label="공개" value={f.values.visibility} options={[['', '전체'], ['public', '전체 공개'], ['friends', '친구 공개'], ['unlisted', '링크 공개'], ['private', '비공개']]} onChange={(visibility) => f.set({ visibility })} />
        <Select label="주제" value={f.values.category} options={[['', '전체'], ...CATEGORIES.map((c): [string, string] => [c.id, c.name])]} onChange={(category) => f.set({ category })} />
        <Select label="정렬" value={f.values.sort} options={[['', '최근 만든 순'], ['visits7', '최근 7일 방문'], ['visits', '누적 방문']]} onChange={(sort) => f.set({ sort })} />
      </Toolbar>
      <DataTable
        rows={data?.items}
        error={error}
        rowKey={(g) => g.id}
        empty="조건에 맞는 전시관이 없습니다."
        columns={[
          {
            label: '전시관',
            render: (g) => (
              <span className="stack">
                <a href={`/gallery/${encodeURIComponent(g.id)}`} target="_blank" rel="noreferrer">
                  {g.title}
                </a>
                <small className="muted">{g.id}</small>
              </span>
            ),
          },
          { label: '구분', render: (g) => <KindBadge curator={g.isCurator} /> },
          { label: '소유자', render: (g) => `${g.ownerName}${g.ownerHandle ? ` @${g.ownerHandle}` : ''}` },
          { label: '주제', render: (g) => getCategory(g.category)?.name ?? g.category },
          { label: '공개', render: (g) => <span className={`badge vis-${g.visibility}`}>{VISIBILITY_NAMES[g.visibility].name}</span> },
          {
            label: '작품',
            render: (g) => (
              <Link to={`/admin/artworks?galleryId=${encodeURIComponent(g.id)}`}>
                {n(g.artworkCount)}
                {g.hiddenArtworkCount > 0 && ` (숨김 ${g.hiddenArtworkCount})`}
              </Link>
            ),
            className: 'num',
          },
          { label: '누적 방문', render: (g) => n(g.visitsTotal), className: 'num' },
          { label: '7일 방문', render: (g) => n(g.visits7), className: 'num' },
          { label: '거리 노출', render: (g) => n(g.impressionsTotal), className: 'num' },
          { label: '최근 활동', render: (g) => <span className="stack small"><span>수정 {when(g.updatedAt)}</span><span className="muted">방문 {g.lastVisitDay ?? '없음'}</span></span> },
        ]}
      />
      <Pager page={data} onPage={(p) => f.set({ page: String(p) })} />
    </>
  );
}

// ── 작품 ────────────────────────────────────────────────
interface ModerationTarget {
  artwork: Pick<AdminArtworkRow, 'id' | 'title' | 'status' | 'thumbUrl' | 'galleryTitle' | 'openReports' | 'kind' | 'videoId' | 'watchUrl'>;
  action: ModerationAction;
}

function ArtworksSection() {
  const f = useFilters(['q', 'status', 'media', 'kind', 'reported', 'sort', 'galleryId'] as const);
  const { data, error, loading, reload } = useLoad(
    () => api.admin.artworks({ ...f.values, page: f.page }),
    [f.values.q, f.values.status, f.values.media, f.values.kind, f.values.reported, f.values.sort, f.values.galleryId, f.page],
  );
  const [target, setTarget] = useState<ModerationTarget | null>(null);
  const [done, setDone] = useState<string | null>(null);

  return (
    <>
      <Toolbar onReload={reload} loading={loading}>
        <SearchBox value={f.values.q} onSearch={(q) => f.set({ q })} placeholder="작품·전시관 제목, ID, 영상 ID, 소유자" />
        <Select label="유형" value={f.values.media} options={[['', '전체'], ...ARTWORK_KINDS.map((k): [string, string] => [k, ARTWORK_KIND_NAMES[k]])]} onChange={(media) => f.set({ media })} />
        <Select label="상태" value={f.values.status} options={[['', '전체'], ...ARTWORK_STATUSES.map((s): [string, string] => [s, ARTWORK_STATUS_NAMES[s]])]} onChange={(status) => f.set({ status })} />
        <Select label="구분" value={f.values.kind} options={[['', '전체'], ['member', '회원 업로드'], ['curator', '큐레이터']]} onChange={(kind) => f.set({ kind })} />
        <Select label="신고" value={f.values.reported} options={[['', '전체'], ['1', '처리 전 신고 있음']]} onChange={(reported) => f.set({ reported })} />
        <Select label="정렬" value={f.values.sort} options={[['', '최근 등록 순'], ['views', '조회 많은 순'], ['reports', '신고 많은 순']]} onChange={(sort) => f.set({ sort })} />
      </Toolbar>
      {f.values.galleryId && (
        <p className="filter-chip">
          전시관 {f.values.galleryId} 의 작품만{' '}
          <button type="button" className="link" onClick={() => f.set({ galleryId: '' })}>
            모두 보기
          </button>
        </p>
      )}
      {done && (
        <p className="admin-done" role="status">
          {done}
        </p>
      )}
      <DataTable
        rows={data?.items}
        error={error}
        rowKey={(a) => a.id}
        empty="조건에 맞는 작품이 없습니다."
        columns={[
          { label: '작품', render: (a) => <span className="with-thumb"><Thumb src={a.thumbUrl} alt="" /><span className="stack">{a.title}<small className="muted">{a.id}</small></span></span> },
          { label: '유형', render: (a) => <MediaInfo media={a} /> },
          { label: '전시관', render: (a) => <span className="stack"><a href={`/gallery/${encodeURIComponent(a.galleryId)}`} target="_blank" rel="noreferrer">{a.galleryTitle}</a><small className="muted">{VISIBILITY_NAMES[a.galleryVisibility].name}</small></span> },
          { label: '소유자', render: (a) => <span className="stack">{a.ownerName}<KindBadge curator={a.isCurator} /></span> },
          { label: '상태', render: (a) => <span className="stack"><StatusBadge status={a.status} />{a.moderationReason && <small className="muted">{a.moderationReason}</small>}</span> },
          { label: '유효 조회', render: (a) => n(a.views), className: 'num' },
          { label: '확대', render: (a) => n(a.expands), className: 'num' },
          { label: '재생', render: (a) => (a.kind === 'youtube' ? n(a.plays) : '–'), className: 'num' },
          { label: '신고', render: (a) => (a.openReports ? <Link to="/admin/reports">{a.openReports}</Link> : '0'), className: 'num' },
          { label: '등록', render: (a) => when(a.createdAt) },
          { label: '조치', render: (a) => <ModerationButtons artwork={a} onPick={(action) => setTarget({ artwork: a, action })} /> },
        ]}
      />
      <Pager page={data} onPage={(p) => f.set({ page: String(p) })} />
      {target && (
        <ModerationDialog
          target={target}
          onClose={() => setTarget(null)}
          onDone={(message) => {
            setTarget(null);
            setDone(message);
            reload();
          }}
        />
      )}
    </>
  );
}

function ModerationButtons({ artwork, onPick }: { artwork: Pick<AdminArtworkRow, 'status'>; onPick: (a: ModerationAction) => void }) {
  const moderated = artwork.status === 'admin_hidden' || artwork.status === 'removed';
  return (
    <span className="actions">
      {artwork.status !== 'admin_hidden' && artwork.status !== 'removed' && (
        <button type="button" onClick={() => onPick('hide')}>
          숨김
        </button>
      )}
      {artwork.status !== 'removed' && (
        <button type="button" className="danger" onClick={() => onPick('remove')}>
          삭제 처리
        </button>
      )}
      {moderated && (
        <button type="button" onClick={() => onPick('restore')}>
          다시 공개
        </button>
      )}
    </span>
  );
}

const ACTION_HELP: Record<ModerationAction, string> = {
  hide: '전시관·확대 보기·검색·추천에서 빠지고 이미지 주소도 막힙니다. 소유자에게는 사유와 함께 "관리자 숨김" 으로 보이고, 소유자는 풀 수 없습니다.',
  remove: '숨김과 같고, 소유자에게도 이미지를 주지 않습니다(빈 액자와 안내만). 파일은 지우지 않으므로 다시 공개할 수 있습니다.',
  restore: '관리자 조치를 풀어 다시 보이게 합니다. 소유자가 직접 숨긴 작품이면 숨긴 채로 남습니다.',
};

function ModerationDialog({ target, onClose, onDone }: { target: ModerationTarget; onClose: () => void; onDone: (message: string) => void }) {
  const { artwork, action } = target;
  const [reason, setReason] = useState('');
  const [resolveReports, setResolveReports] = useState(action !== 'restore' && artwork.openReports > 0);
  const [confirmText, setConfirmText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // 삭제 처리는 한 번 더 확인한다 (실수 방지)
  const needsTyping = action === 'remove';
  const ready = reason.trim().length >= 2 && (!needsTyping || confirmText.trim() === '삭제 처리');

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!ready) return;
    setBusy(true);
    setError(null);
    try {
      const r = await api.admin.moderate(artwork.id, { action, reason: reason.trim(), resolveReports });
      onDone(`「${artwork.title}」 ${MODERATION_ACTION_NAMES[action]} 완료 → ${ARTWORK_STATUS_NAMES[r.status as ArtworkStatus] ?? r.status}${r.resolvedReportIds.length ? ` · 신고 ${r.resolvedReportIds.length}건 조치 완료` : ''}`);
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  };

  return (
    <div className="admin-modal" role="dialog" aria-modal="true" aria-labelledby="mod-title" onClick={onClose}>
      <form className="admin-card" onClick={(e) => e.stopPropagation()} onSubmit={(e) => void submit(e)}>
        <h2 id="mod-title">
          작품 {MODERATION_ACTION_NAMES[action]}: 「{artwork.title}」
        </h2>
        <div className="with-thumb">
          <Thumb src={artwork.thumbUrl} alt="" />
          <span className="stack">
            {artwork.galleryTitle}
            <StatusBadge status={artwork.status} />
            <MediaInfo media={artwork} />
          </span>
        </div>
        <p className="muted small">{ACTION_HELP[action]}</p>
        <label>
          사유 (필수, 소유자에게 보이고 조치 이력에 남습니다)
          <textarea rows={3} required minLength={2} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} autoFocus />
        </label>
        {action !== 'restore' && artwork.openReports > 0 && (
          <label className="check">
            <input type="checkbox" checked={resolveReports} onChange={(e) => setResolveReports(e.target.checked)} />이 작품의 처리 전 신고 {artwork.openReports}건을 "조치 완료" 로 닫기
          </label>
        )}
        {needsTyping && (
          <label>
            확인을 위해 <b>삭제 처리</b> 라고 입력하세요
            <input value={confirmText} onChange={(e) => setConfirmText(e.target.value)} />
          </label>
        )}
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <div className="dialog-actions">
          <button type="button" onClick={onClose}>
            취소
          </button>
          <button type="submit" className={action === 'restore' ? 'primary' : 'danger'} disabled={!ready || busy}>
            {MODERATION_ACTION_NAMES[action]}
          </button>
        </div>
      </form>
    </div>
  );
}

// ── 신고 ────────────────────────────────────────────────
/** 신고는 대상에 따라 두 목록이다: 작품 / 댓글·방명록. 처리 흐름(검토 → 조치 완료·기각)은 같다 */
function ReportsSection() {
  const f = useFilters(['target'] as const);
  const target = f.values.target === 'comment' ? 'comment' : f.values.target === 'chat' ? 'chat' : 'artwork';
  return (
    <>
      <div className="admin-tabs" role="tablist" aria-label="신고 대상">
        <button type="button" role="tab" aria-selected={target === 'artwork'} onClick={() => f.set({ target: '' })}>
          작품 신고
        </button>
        <button type="button" role="tab" aria-selected={target === 'comment'} onClick={() => f.set({ target: 'comment' })}>
          댓글·방명록 신고
        </button>
        <button type="button" role="tab" aria-selected={target === 'chat'} onClick={() => f.set({ target: 'chat' })}>
          채팅 신고
        </button>
      </div>
      {target === 'artwork' ? <ArtworkReports /> : target === 'comment' ? <CommentReports /> : <ChatReports />}
    </>
  );
}

function ArtworkReports() {
  const f = useFilters(['status'] as const);
  const status = f.values.status || 'open';
  const { data, error, loading, reload } = useLoad(() => api.admin.reports({ status: status === 'all' ? undefined : status, page: f.page }), [status, f.page]);
  const [target, setTarget] = useState<ModerationTarget | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const [closing, setClosing] = useState<{ id: string; title: string; next: 'resolved' | 'rejected' } | null>(null);

  const setReport = async (id: string, next: Exclude<ReportStatus, 'received'>, note = '') => {
    setBusyId(id);
    try {
      await api.admin.updateReport(id, { status: next, note });
      setDone(`신고를 "${REPORT_STATUS_NAMES[next]}" 로 바꿨습니다.`);
      reload();
    } catch (err) {
      setDone(errorText(err));
    } finally {
      setBusyId(null);
    }
  };

  return (
    <>
      <Toolbar onReload={reload} loading={loading}>
        <Select
          label="처리 상태"
          value={status}
          options={[['open', '처리 전 (접수·검토 중)'], ['all', '전체'], ...(['received', 'reviewing', 'resolved', 'rejected'] as const).map((s): [string, string] => [s, REPORT_STATUS_NAMES[s]])]}
          onChange={(v) => f.set({ status: v === 'open' ? '' : v })}
        />
      </Toolbar>
      <p className="muted small">신고만으로는 작품이 숨겨지지 않습니다. 작품을 보고 숨김·삭제 처리를 하거나 기각하세요.</p>
      {done && (
        <p className="admin-done" role="status">
          {done}
        </p>
      )}
      <DataTable
        rows={data?.items}
        error={error}
        rowKey={(r) => r.id}
        empty="해당하는 신고가 없습니다."
        columns={[
          { label: '작품', render: (r) => <span className="with-thumb"><Thumb src={r.thumbUrl} alt="" /><span className="stack">{r.artworkTitle}{r.artworkStatus ? <StatusBadge status={r.artworkStatus} /> : <small className="muted">작품이 지워짐</small>}{r.artworkKind && <MediaInfo media={{ kind: r.artworkKind, videoId: r.videoId, watchUrl: r.watchUrl }} />}</span></span> },
          { label: '사유', render: (r) => <span className="stack"><b>{REPORT_REASON_NAMES[r.reason]}</b>{r.detail && <small>{r.detail}</small>}</span> },
          { label: '신고자', render: (r) => r.reporterName ?? <span className="muted">탈퇴</span> },
          { label: '접수', render: (r) => when(r.createdAt) },
          { label: '상태', render: (r) => <span className="stack"><span className={`badge report-${r.status}`}>{REPORT_STATUS_NAMES[r.status]}</span>{r.handledByName && <small className="muted">{r.handledByName} · {r.handledAt && when(r.handledAt)}</small>}{r.resolutionNote && <small className="muted">{r.resolutionNote}</small>}</span> },
          {
            label: '처리',
            render: (r) =>
              r.status === 'received' || r.status === 'reviewing' ? (
                <span className="actions">
                  {r.status === 'received' && (
                    <button type="button" disabled={busyId === r.id} onClick={() => void setReport(r.id, 'reviewing')}>
                      검토 시작
                    </button>
                  )}
                  {r.artworkId && r.artworkStatus && r.artworkStatus !== 'admin_hidden' && r.artworkStatus !== 'removed' && (
                    <button type="button" onClick={() => setTarget({ artwork: { id: r.artworkId!, title: r.artworkTitle, status: r.artworkStatus!, thumbUrl: r.thumbUrl ?? '', galleryTitle: '', openReports: 1, kind: r.artworkKind ?? 'photo', videoId: r.videoId, watchUrl: r.watchUrl }, action: 'hide' })}>
                      작품 숨김
                    </button>
                  )}
                  <button type="button" disabled={busyId === r.id} onClick={() => setClosing({ id: r.id, title: r.artworkTitle, next: 'resolved' })}>
                    조치 완료
                  </button>
                  <button type="button" disabled={busyId === r.id} onClick={() => setClosing({ id: r.id, title: r.artworkTitle, next: 'rejected' })}>
                    기각
                  </button>
                </span>
              ) : (
                <span className="muted">끝남</span>
              ),
          },
        ]}
      />
      <Pager page={data} onPage={(p) => f.set({ page: String(p) })} />
      {target && (
        <ModerationDialog
          target={target}
          onClose={() => setTarget(null)}
          onDone={(message) => {
            setTarget(null);
            setDone(message);
            reload();
          }}
        />
      )}
      {closing && (
        <ReportCloseDialog
          title={closing.title}
          next={closing.next}
          onClose={() => setClosing(null)}
          onConfirm={(note) => {
            const c = closing;
            setClosing(null);
            void setReport(c.id, c.next, note);
          }}
        />
      )}
    </>
  );
}

function ReportCloseDialog({ title, next, subject = '작품', onClose, onConfirm }: { title: string; next: 'resolved' | 'rejected'; subject?: '작품' | '글'; onClose: () => void; onConfirm: (note: string) => void }) {
  const [note, setNote] = useState('');
  return (
    <div className="admin-modal" role="dialog" aria-modal="true" aria-labelledby="report-close-title" onClick={onClose}>
      <form
        className="admin-card"
        onClick={(e) => e.stopPropagation()}
        onSubmit={(e) => {
          e.preventDefault();
          onConfirm(note.trim());
        }}
      >
        <h2 id="report-close-title">
          신고 {REPORT_STATUS_NAMES[next]}: 「{title}」
        </h2>
        <p className="muted small">{next === 'rejected' ? `${subject}은 그대로 둡니다.` : `${subject}을 숨기려면 이 창을 닫고 "${subject} 숨김" 을 쓰세요. 여기서는 신고 상태만 바뀝니다.`}</p>
        <label>
          {next === 'rejected' ? '기각 사유' : '처리 내용'} (조치 이력에 남습니다)
          <textarea rows={3} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} autoFocus />
        </label>
        <div className="dialog-actions">
          <button type="button" onClick={onClose}>
            취소
          </button>
          <button type="submit" className="primary">
            {REPORT_STATUS_NAMES[next]}
          </button>
        </div>
      </form>
    </div>
  );
}

// ── 댓글·방명록 (D-116~D-118) ──────────────────────────
const CommentStatusBadge = ({ status }: { status: CommentStatus }) => <span className={`badge comment-${status}`}>{COMMENT_STATUS_NAMES[status]}</span>;
const CommentKindBadge = ({ kind }: { kind: CommentKind }) => <span className={`badge kind-${kind}`}>{COMMENT_KIND_NAMES[kind]}</span>;
/** 글이 달린 곳: 전시관(새 창으로 열림)과, 작품 댓글이면 작품 제목 */
const CommentPlace = ({ galleryId, galleryTitle, artworkTitle }: { galleryId: string | null; galleryTitle: string | null; artworkTitle: string | null }) => (
  <span className="stack">
    {galleryId ? (
      <a href={`/gallery/${encodeURIComponent(galleryId)}`} target="_blank" rel="noreferrer">
        {galleryTitle ?? galleryId}
      </a>
    ) : (
      <span className="muted">전시관이 지워짐</span>
    )}
    {artworkTitle && <small className="muted">작품 「{artworkTitle}」</small>}
  </span>
);

interface CommentTarget {
  comment: { id: string; body: string; kind: CommentKind; authorName: string; openReports: number };
  action: CommentModerationAction;
}

function CommentsSection() {
  const f = useFilters(['q', 'kind', 'status', 'reported', 'galleryId'] as const);
  const { data, error, loading, reload } = useLoad(() => api.admin.comments({ ...f.values, page: f.page }), [f.values.q, f.values.kind, f.values.status, f.values.reported, f.values.galleryId, f.page]);
  const [target, setTarget] = useState<CommentTarget | null>(null);
  const [done, setDone] = useState<string | null>(null);
  return (
    <>
      <Toolbar onReload={reload} loading={loading}>
        <SearchBox value={f.values.q} onSearch={(q) => f.set({ q })} placeholder="글 내용, 작성자, 전시관 제목" />
        <Select label="종류" value={f.values.kind} options={[['', '전체'], ...COMMENT_KINDS.map((k): [string, string] => [k, COMMENT_KIND_NAMES[k]])]} onChange={(kind) => f.set({ kind })} />
        <Select label="상태" value={f.values.status} options={[['', '전체'], ...COMMENT_STATUSES.map((st): [string, string] => [st, COMMENT_STATUS_NAMES[st]])]} onChange={(status) => f.set({ status })} />
        <Select label="신고" value={f.values.reported} options={[['', '전체'], ['1', '처리 전 신고 있음']]} onChange={(reported) => f.set({ reported })} />
      </Toolbar>
      <p className="muted small">숨긴 글은 누구에게도 보이지 않고 댓글 수에서 빠집니다. 지우지 않으므로 다시 보이게 할 수 있습니다. "지움" 은 작성자나 전시관 주인이 지운 글입니다.</p>
      {done && (
        <p className="admin-done" role="status">
          {done}
        </p>
      )}
      <DataTable
        rows={data?.items}
        error={error}
        rowKey={(c) => c.id}
        empty="조건에 맞는 글이 없습니다."
        columns={[
          { label: '글', render: (c) => <span className="stack comment-cell"><span className="comment-text">{c.body}</span><CommentKindBadge kind={c.kind} /></span> },
          { label: '작성자', render: (c) => <span className="stack">{c.authorName}{c.authorHandle && <small className="muted">@{c.authorHandle}</small>}</span> },
          { label: '대상', render: (c) => <CommentPlace galleryId={c.galleryId} galleryTitle={c.galleryTitle} artworkTitle={c.artworkTitle} /> },
          { label: '상태', render: (c) => <span className="stack"><CommentStatusBadge status={c.status} />{c.status === 'deleted' && <small className="muted">{c.deletedBy === 'owner' ? '전시관 주인이 지움' : '작성자가 지움'}</small>}{c.moderationReason && <small className="muted">{c.moderationReason}</small>}</span> },
          { label: '신고', render: (c) => (c.openReports ? <Link to="/admin/reports?target=comment">{c.openReports}</Link> : '0'), className: 'num' },
          { label: '작성', render: (c) => when(c.createdAt) },
          { label: '조치', render: (c) => <CommentModerationButtons comment={c} onPick={(action) => setTarget({ comment: c, action })} /> },
        ]}
      />
      <Pager page={data} onPage={(p) => f.set({ page: String(p) })} />
      {target && (
        <CommentModerationDialog
          target={target}
          onClose={() => setTarget(null)}
          onDone={(message) => {
            setTarget(null);
            setDone(message);
            reload();
          }}
        />
      )}
    </>
  );
}

function CommentModerationButtons({ comment, onPick }: { comment: Pick<AdminCommentRow, 'status' | 'moderationReason'>; onPick: (a: CommentModerationAction) => void }) {
  if (comment.status === 'hidden' || (comment.status === 'deleted' && comment.moderationReason))
    return (
      <span className="actions">
        <button type="button" onClick={() => onPick('restore')}>
          다시 보이기
        </button>
      </span>
    );
  if (comment.status === 'deleted') return <span className="muted">지운 글</span>;
  return (
    <span className="actions">
      <button type="button" onClick={() => onPick('hide')}>
        숨김
      </button>
    </span>
  );
}

function CommentModerationDialog({ target, onClose, onDone }: { target: CommentTarget; onClose: () => void; onDone: (message: string) => void }) {
  const { comment, action } = target;
  const name = action === 'hide' ? '숨김' : '다시 보이기';
  const [reason, setReason] = useState('');
  const [resolveReports, setResolveReports] = useState(action === 'hide' && comment.openReports > 0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ready = reason.trim().length >= 2;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!ready) return;
    setBusy(true);
    setError(null);
    try {
      const r = await api.admin.moderateComment(comment.id, { action, reason: reason.trim(), resolveReports });
      onDone(`${COMMENT_KIND_NAMES[comment.kind]} ${name} 완료 → ${COMMENT_STATUS_NAMES[r.status as CommentStatus] ?? r.status}${r.resolvedReportIds.length ? ` · 신고 ${r.resolvedReportIds.length}건 조치 완료` : ''}`);
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  };

  return (
    <div className="admin-modal" role="dialog" aria-modal="true" aria-labelledby="comment-mod-title" onClick={onClose}>
      <form className="admin-card" onClick={(e) => e.stopPropagation()} onSubmit={(e) => void submit(e)}>
        <h2 id="comment-mod-title">
          {COMMENT_KIND_NAMES[comment.kind]} {name}
        </h2>
        <blockquote className="comment-quote">
          <span className="comment-text">{comment.body}</span>
          <small className="muted">— {comment.authorName}</small>
        </blockquote>
        <p className="muted small">
          {action === 'hide' ? '이 글이 누구에게도 보이지 않게 됩니다(작성자·전시관 주인 포함). 글은 지워지지 않아 다시 보이게 할 수 있습니다.' : '관리자 숨김을 풀어 다시 보이게 합니다. 작성자나 주인이 이미 지운 글은 지운 채로 남습니다.'}
        </p>
        <label>
          사유 (필수, 조치 이력에 남습니다)
          <textarea rows={3} required minLength={2} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} autoFocus />
        </label>
        {action === 'hide' && comment.openReports > 0 && (
          <label className="check">
            <input type="checkbox" checked={resolveReports} onChange={(e) => setResolveReports(e.target.checked)} />이 글의 처리 전 신고 {comment.openReports}건을 "조치 완료" 로 닫기
          </label>
        )}
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <div className="dialog-actions">
          <button type="button" onClick={onClose}>
            취소
          </button>
          <button type="submit" className={action === 'restore' ? 'primary' : 'danger'} disabled={!ready || busy}>
            {name}
          </button>
        </div>
      </form>
    </div>
  );
}

/** 댓글·방명록 신고. 작품 신고와 같은 흐름: 검토 시작 → 글 숨김(신고 함께 닫기) 또는 조치 완료·기각 */
function CommentReports() {
  const f = useFilters(['target', 'status', 'kind'] as const);
  const status = f.values.status || 'open';
  const { data, error, loading, reload } = useLoad(() => api.admin.commentReports({ status: status === 'all' ? undefined : status, kind: f.values.kind, page: f.page }), [status, f.values.kind, f.page]);
  const [target, setTarget] = useState<CommentTarget | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [closing, setClosing] = useState<{ id: string; title: string; next: 'resolved' | 'rejected' } | null>(null);
  const short = (body: string) => (body.length > 24 ? `${body.slice(0, 24)}…` : body);

  const setReport = async (id: string, next: Exclude<ReportStatus, 'received'>, note = '') => {
    setBusyId(id);
    try {
      await api.admin.updateCommentReport(id, { status: next, note });
      setDone(`신고를 "${REPORT_STATUS_NAMES[next]}" 로 바꿨습니다.`);
      reload();
    } catch (err) {
      setDone(errorText(err));
    } finally {
      setBusyId(null);
    }
  };

  return (
    <>
      <Toolbar onReload={reload} loading={loading}>
        <Select
          label="처리 상태"
          value={status}
          options={[['open', '처리 전 (접수·검토 중)'], ['all', '전체'], ...(['received', 'reviewing', 'resolved', 'rejected'] as const).map((st): [string, string] => [st, REPORT_STATUS_NAMES[st]])]}
          onChange={(v) => f.set({ status: v === 'open' ? '' : v })}
        />
        <Select label="종류" value={f.values.kind} options={[['', '전체'], ...COMMENT_KINDS.map((k): [string, string] => [k, COMMENT_KIND_NAMES[k]])]} onChange={(kind) => f.set({ kind })} />
      </Toolbar>
      <p className="muted small">신고만으로는 글이 숨겨지지 않습니다. 글을 보고 숨기거나 기각하세요. 아래의 글 내용은 신고할 때의 것입니다.</p>
      {done && (
        <p className="admin-done" role="status">
          {done}
        </p>
      )}
      <DataTable
        rows={data?.items}
        error={error}
        rowKey={(r) => r.id}
        empty="해당하는 신고가 없습니다."
        columns={[
          { label: '글', render: (r) => <span className="stack comment-cell"><span className="comment-text">{r.body}</span><span className="actions"><CommentKindBadge kind={r.kind} />{r.commentStatus ? <CommentStatusBadge status={r.commentStatus} /> : <small className="muted">글이 지워짐</small>}</span></span> },
          { label: '작성자', render: (r) => r.authorName },
          { label: '대상', render: (r) => <CommentPlace galleryId={r.galleryId} galleryTitle={r.galleryTitle} artworkTitle={r.artworkTitle} /> },
          { label: '사유', render: (r) => <span className="stack"><b>{COMMENT_REPORT_REASON_NAMES[r.reason]}</b>{r.detail && <small>{r.detail}</small>}</span> },
          { label: '신고자', render: (r) => r.reporterName ?? <span className="muted">탈퇴</span> },
          { label: '접수', render: (r) => when(r.createdAt) },
          { label: '상태', render: (r) => <span className="stack"><span className={`badge report-${r.status}`}>{REPORT_STATUS_NAMES[r.status]}</span>{r.handledByName && <small className="muted">{r.handledByName} · {r.handledAt && when(r.handledAt)}</small>}{r.resolutionNote && <small className="muted">{r.resolutionNote}</small>}</span> },
          {
            label: '처리',
            render: (r) =>
              r.status === 'received' || r.status === 'reviewing' ? (
                <span className="actions">
                  {r.status === 'received' && (
                    <button type="button" disabled={busyId === r.id} onClick={() => void setReport(r.id, 'reviewing')}>
                      검토 시작
                    </button>
                  )}
                  {r.commentId && r.commentStatus === 'visible' && (
                    <button type="button" onClick={() => setTarget({ comment: { id: r.commentId!, body: r.body, kind: r.kind, authorName: r.authorName, openReports: 1 }, action: 'hide' })}>
                      글 숨김
                    </button>
                  )}
                  <button type="button" disabled={busyId === r.id} onClick={() => setClosing({ id: r.id, title: short(r.body), next: 'resolved' })}>
                    조치 완료
                  </button>
                  <button type="button" disabled={busyId === r.id} onClick={() => setClosing({ id: r.id, title: short(r.body), next: 'rejected' })}>
                    기각
                  </button>
                </span>
              ) : (
                <span className="muted">끝남</span>
              ),
          },
        ]}
      />
      <Pager page={data} onPage={(p) => f.set({ page: String(p) })} />
      {target && (
        <CommentModerationDialog
          target={target}
          onClose={() => setTarget(null)}
          onDone={(message) => {
            setTarget(null);
            setDone(message);
            reload();
          }}
        />
      )}
      {closing && (
        <ReportCloseDialog
          title={closing.title}
          next={closing.next}
          subject="글"
          onClose={() => setClosing(null)}
          onConfirm={(note) => {
            const c = closing;
            setClosing(null);
            void setReport(c.id, c.next, note);
          }}
        />
      )}
    </>
  );
}

/**
 * 채팅 신고 (D-152). 채팅은 저장하지 않으므로 신고된 글과 같은 사람이 바로 앞에 쓴 글(최대 4개)만 남아 있다.
 * 조치는 글을 숨기는 것이 아니라(이미 지나간 실시간 글이다) 보낸 사람에게 채팅 이용 제한을 거는 것이다.
 */
function ChatReports() {
  const f = useFilters(['target', 'status'] as const);
  const status = f.values.status || 'open';
  const { data, error, loading, reload } = useLoad(() => api.admin.chatReports({ status: status === 'all' ? undefined : status, page: f.page }), [status, f.page]);
  const [done, setDone] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [closing, setClosing] = useState<{ id: string; title: string; next: 'resolved' | 'rejected' } | null>(null);
  const [restricting, setRestricting] = useState<RestrictTarget | null>(null);
  const setReport = async (id: string, next: Exclude<ReportStatus, 'received'>, note = '') => {
    setBusyId(id);
    try {
      await api.admin.updateChatReport(id, { status: next, note });
      setDone(`신고를 "${REPORT_STATUS_NAMES[next]}" 로 바꿨습니다.`);
      reload();
    } catch (err) {
      setDone(errorText(err));
    } finally {
      setBusyId(null);
    }
  };
  return (
    <>
      <Toolbar onReload={reload} loading={loading}>
        <Select
          label="처리 상태"
          value={status}
          options={[['open', '처리 전 (접수·검토 중)'], ['all', '전체'], ...(['received', 'reviewing', 'resolved', 'rejected'] as const).map((st): [string, string] => [st, REPORT_STATUS_NAMES[st]])]}
          onChange={(v) => f.set({ status: v === 'open' ? '' : v })}
        />
      </Toolbar>
      <p className="muted small">채팅은 서버에 저장되지 않습니다. 아래 글은 신고할 때 남긴 증거(신고된 글과 같은 사람이 바로 앞에 쓴 글)이고, 처리한 뒤 90일이 지나면 지워집니다.</p>
      {done && (
        <p className="admin-done" role="status">
          {done}
        </p>
      )}
      <DataTable
        rows={data?.items}
        error={error}
        rowKey={(r) => r.id}
        empty="해당하는 신고가 없습니다."
        columns={[
          {
            label: '글',
            render: (r) =>
              r.body === null ? (
                <span className="muted">보존 기간이 지나 지움</span>
              ) : (
                <span className="stack comment-cell">
                  {r.context.map((c, i) => (
                    <small key={i} className="muted comment-text">
                      {c.text}
                    </small>
                  ))}
                  <span className="comment-text">
                    <b>{r.body}</b>
                  </span>
                  <small className="muted">{when(r.messageAt)}</small>
                </span>
              ),
          },
          {
            label: '보낸 사람',
            render: (r) => (
              <span className="stack">
                {r.reportedName}
                <small className="muted">{r.reportedHandle ? `@${r.reportedHandle}` : '공개 ID 없음'} · 신고 {r.reportedCount}건</small>
                {r.reportedRestriction && <span className="badge report-received">채팅 제한 {restrictionUntil(r.reportedRestriction)}</span>}
              </span>
            ),
          },
          { label: '장소', render: (r) => `${r.roomLabel} · ${r.channel}채널` },
          { label: '사유', render: (r) => <span className="stack"><b>{COMMENT_REPORT_REASON_NAMES[r.reason]}</b>{r.detail && <small>{r.detail}</small>}</span> },
          { label: '신고자', render: (r) => r.reporterName ?? <span className="muted">탈퇴</span> },
          { label: '접수', render: (r) => when(r.createdAt) },
          { label: '상태', render: (r) => <span className="stack"><span className={`badge report-${r.status}`}>{REPORT_STATUS_NAMES[r.status]}</span>{r.handledByName && <small className="muted">{r.handledByName} · {r.handledAt && when(r.handledAt)}</small>}{r.resolutionNote && <small className="muted">{r.resolutionNote}</small>}</span> },
          {
            label: '처리',
            render: (r) =>
              r.status === 'received' || r.status === 'reviewing' ? (
                <span className="actions">
                  {r.status === 'received' && (
                    <button type="button" disabled={busyId === r.id} onClick={() => void setReport(r.id, 'reviewing')}>
                      검토 시작
                    </button>
                  )}
                  {r.reportedUserId && !r.reportedRestriction && (
                    <button type="button" onClick={() => setRestricting({ userId: r.reportedUserId!, name: `${r.reportedName}${r.reportedHandle ? ` @${r.reportedHandle}` : ''}`, reportId: r.id })}>
                      채팅 제한
                    </button>
                  )}
                  <button type="button" disabled={busyId === r.id} onClick={() => setClosing({ id: r.id, title: `${r.reportedName} 의 채팅`, next: 'resolved' })}>
                    조치 완료
                  </button>
                  <button type="button" disabled={busyId === r.id} onClick={() => setClosing({ id: r.id, title: `${r.reportedName} 의 채팅`, next: 'rejected' })}>
                    기각
                  </button>
                </span>
              ) : (
                <span className="muted">끝남</span>
              ),
          },
        ]}
      />
      <Pager page={data} onPage={(p) => f.set({ page: String(p) })} />
      {restricting && (
        <RestrictDialog
          target={restricting}
          onClose={() => setRestricting(null)}
          onDone={(m) => {
            setRestricting(null);
            setDone(m);
            reload();
          }}
        />
      )}
      {closing && (
        <ReportCloseDialog
          title={closing.title}
          next={closing.next}
          subject="글"
          onClose={() => setClosing(null)}
          onConfirm={(note) => {
            const c = closing;
            setClosing(null);
            void setReport(c.id, c.next, note);
          }}
        />
      )}
    </>
  );
}

// ── 조치 이력 ───────────────────────────────────────────
const ACTION_NAMES: Record<string, string> = {
  restrict_chat: '채팅 이용 제한',
  lift_restriction: '이용 제한 풀기',
  artwork_hide: '작품 숨김',
  artwork_remove: '작품 삭제 처리',
  artwork_restore: '작품 다시 공개',
  comment_hide: '글 숨김',
  comment_restore: '글 다시 보이기',
  report_status: '신고 상태 변경',
};
const TARGET_NAMES: Record<string, string> = { artwork: '작품', report: '작품 신고', comment: '댓글·방명록', comment_report: '댓글·방명록 신고', chat_report: '채팅 신고', user: '회원 (이용 제한)' };
const describe = (v: Record<string, unknown>) =>
  Object.entries(v)
    .filter(([k]) => k === 'status' || k === 'moderation')
    .map(([k, x]) => (k === 'status' ? (ARTWORK_STATUS_NAMES[x as ArtworkStatus] ?? REPORT_STATUS_NAMES[x as ReportStatus] ?? COMMENT_STATUS_NAMES[x as CommentStatus] ?? String(x)) : null))
    .filter(Boolean)
    .join(', ');

function ActionsSection() {
  const f = useFilters(['targetType', 'targetId'] as const);
  const { data, error, loading, reload } = useLoad(() => api.admin.actions({ ...f.values, page: f.page }), [f.values.targetType, f.values.targetId, f.page]);
  const navigate = useNavigate();
  return (
    <>
      <Toolbar onReload={reload} loading={loading}>
        <Select label="대상" value={f.values.targetType} options={[['', '전체'], ...Object.entries(TARGET_NAMES)]} onChange={(targetType) => f.set({ targetType })} />
        {f.values.targetId && (
          <button type="button" className="link" onClick={() => f.set({ targetId: '' })}>
            {f.values.targetId} 만 보는 중 · 모두 보기
          </button>
        )}
      </Toolbar>
      <p className="muted small">모든 관리자의 조치가 남습니다. 이력은 고치거나 지울 수 없습니다.</p>
      <DataTable
        rows={data?.items}
        error={error}
        rowKey={(a) => String(a.id)}
        empty="아직 조치 이력이 없습니다."
        columns={[
          { label: '시각', render: (a) => when(a.createdAt) },
          { label: '관리자', render: (a) => a.adminName },
          { label: '조치', render: (a) => <span className="stack">{ACTION_NAMES[a.action] ?? a.action}<small className="muted">{TARGET_NAMES[a.targetType] ?? a.targetType}</small></span> },
          {
            label: '대상',
            render: (a) => (
              <span className="stack">
                {a.targetLabel || a.targetId}
                <button type="button" className="link small" onClick={() => (a.targetType === 'artwork' ? navigate(`/admin/artworks?q=${encodeURIComponent(a.targetId)}`) : f.set({ targetId: a.targetId }))} title="이 대상의 이력만 보기">
                  {a.targetId}
                </button>
              </span>
            ),
          },
          { label: '변경', render: (a) => `${describe(a.before) || '-'} → ${describe(a.after) || '-'}` },
          { label: '사유', render: (a) => a.reason || <span className="muted">없음</span> },
        ]}
      />
      <Pager page={data} onPage={(p) => f.set({ page: String(p) })} />
    </>
  );
}
