// "내 전시관" 패널: 로그인·회원가입, 내 프로필, 내 전시관 만들기·고치기, 작품 올리기와 배치.
import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { copyText } from './copyText';
import { ARTWORK_STATUS_NAMES, DEFAULT_INTERIOR_THEME, EXTERIOR_COLORS, EXTERIOR_STYLES, INTERIOR_THEMES, LIMITS, normalizeDecor, type ExteriorStyle, type FramePlacement, type GalleryDto, type UserDto, type VideoLookupDto, VISIBILITIES, VISIBILITY_NAMES, HANDLE_MAX, HANDLE_MIN, handleIssue, normalizeHandle, parseYouTubeVideoId, VIDEO_CHECK_MESSAGES, YOUTUBE_URL_MAX, youtubeThumbUrl, youtubeWatchUrl } from '@gallery-town/shared';
import { login, logout, refreshUser, signup, useAuth, withdrawAccount } from '../api/auth';
import { api, ApiError, type GalleryInput } from '../api/client';
import { CATEGORIES } from '../data/categories';
import { loadGalleriesFromApi, removeGalleriesOf, removeGallery, upsertGallery } from '../data/galleries';
import { refreshStreets } from '../data/streets';
import { FRAME_SIZE_NAMES, SLOT_NAMES, WALL_NAMES } from '../game/layouts/galleryLayout';
import { FADE_MS, goTo } from '../game/nav';
import { GALLERY_THEMES } from '../scenes/galleryThemes';
import { useGame } from '../store';

const EXTERIOR_NAMES: Record<ExteriorStyle, string> = { classic: '클래식', modern: '모던', cottage: '코티지' };
const ACCEPT = 'image/jpeg,image/png,image/webp';

const message = (e: unknown) => (e instanceof ApiError ? e.message : '문제가 생겼습니다. 다시 시도해 주세요.');

function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <label className="field">
      <span>{label}</span>
      {children}
      {hint && <small>{hint}</small>}
    </label>
  );
}

/** 요청을 보내는 동안 버튼을 잠그고, 결과 메시지를 보여주는 공통 처리 */
function useSubmit() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const run = async (fn: () => Promise<string | void>) => {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const done = await fn();
      if (done) setNotice(done);
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  };
  const status = (
    <>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      {notice && (
        <p className="form-notice" role="status">
          {notice}
        </p>
      )}
    </>
  );
  return { busy, run, status };
}

/** 메일의 링크로 들어왔을 때 주소에 실려 온 토큰 */
const mailLinkToken = (pathname: string) => (window.location.pathname === pathname ? new URLSearchParams(window.location.search).get('token') : null);
/** 토큰을 쓴 뒤에는 주소에서 지운다 (새로고침·뒤로 가기로 다시 보내지 않도록, 주소를 복사해도 토큰이 따라가지 않도록). */
const clearMailLink = () => window.history.replaceState(null, '', '/');

export function AccountPanel() {
  const user = useAuth((s) => s.user);
  const ready = useAuth((s) => s.ready);
  const offline = useAuth((s) => s.offline);
  // 패널이 열려 있는 동안에는 주소를 정리한 뒤에도 인증 결과를 계속 보여 준다.
  const [verifyToken] = useState(() => mailLinkToken('/verify-email'));

  if (!ready) return <p className="panel-note">로그인 상태를 확인하고 있습니다…</p>;
  if (offline) {
    return (
      <>
        <p>서버에 연결할 수 없어 로그인과 내 전시관 기능을 쓸 수 없습니다.</p>
        <p className="panel-note">지금 보이는 전시관은 예시이거나 마지막으로 받아 온 내용입니다. 둘러볼 수는 있지만 저장되지는 않습니다. 연결되면 자동으로 다시 시도합니다.</p>
        {import.meta.env.DEV && <p className="panel-note">개발 환경: API 서버(npm run dev:api)와 데이터베이스(npm run db:up)가 켜져 있는지 확인하세요.</p>}
      </>
    );
  }
  return (
    <>
      {verifyToken && <VerifyEmailLink token={verifyToken} />}
      {!user ? (
        <AuthForms />
      ) : !user.emailVerified ? (
        <>
          <VerifyEmailNotice user={user} />
          <Profile user={user} />
          <Withdraw user={user} />
        </>
      ) : (
        <>
          <MyGallery user={user} />
          <Profile user={user} />
          <Withdraw user={user} />
        </>
      )}
    </>
  );
}

// ── 이메일 인증 ──────────────────────────────────────────
/** 같은 토큰을 두 번 보내지 않는다 (개발 모드의 이중 실행, 패널을 닫았다 여는 경우). */
const verifyAttempts = new Map<string, Promise<void>>();

/** 메일의 인증 링크로 들어온 경우: 토큰을 서버에 보내고 결과를 알려 준다. */
function VerifyEmailLink({ token }: { token: string }) {
  const user = useAuth((s) => s.user);
  const [state, setState] = useState<'working' | 'done' | 'failed'>('working');
  const [error, setError] = useState('');

  useEffect(() => {
    let alive = true;
    let attempt = verifyAttempts.get(token);
    if (!attempt) {
      attempt = api
        .confirmEmailVerification(token)
        .then(() => refreshUser())
        .then(() => undefined);
      verifyAttempts.set(token, attempt);
    }
    attempt.then(
      () => {
        clearMailLink();
        if (alive) setState('done');
      },
      (e: unknown) => {
        if (!(e instanceof ApiError) || e.status !== 0) clearMailLink(); // 연결 문제였다면 새로고침으로 다시 시도할 수 있게 둔다
        if (alive) {
          setError(message(e));
          setState('failed');
        }
      },
    );
    return () => {
      alive = false;
    };
  }, [token]);

  if (state === 'working') return <p className="panel-note">이메일 인증을 확인하고 있습니다…</p>;
  if (state === 'done' || user?.emailVerified) {
    return (
      <p className="form-notice verify-result" role="status">
        {state === 'done' ? '이메일 인증을 마쳤습니다.' : '이미 이메일 인증을 마친 계정입니다.'} {user ? '이제 전시관을 만들고 사진을 올릴 수 있습니다.' : '로그인하면 전시관을 만들 수 있습니다.'}
      </p>
    );
  }
  return (
    <p className="form-error verify-result" role="alert">
      {error} {!user && '로그인한 뒤 인증 메일을 다시 받을 수 있습니다.'}
    </p>
  );
}

/** 가입은 했지만 아직 이메일을 확인하지 않은 회원에게 보여 주는 안내 */
function VerifyEmailNotice({ user }: { user: UserDto }) {
  const { busy, run, status } = useSubmit();

  // 다른 탭이나 메일 앱에서 인증을 마치고 돌아오면 바로 반영한다.
  useEffect(() => {
    const check = () => {
      if (document.visibilityState === 'visible') void refreshUser().catch(() => undefined);
    };
    window.addEventListener('focus', check);
    document.addEventListener('visibilitychange', check);
    return () => {
      window.removeEventListener('focus', check);
      document.removeEventListener('visibilitychange', check);
    };
  }, []);

  return (
    <section className="verify-box">
      <h3>이메일 인증이 필요합니다</h3>
      <p>
        <strong>{user.email}</strong> 로 인증 메일을 보냈습니다. 메일의 링크를 누르면 전시관을 만들고 사진을 올릴 수 있습니다. 링크는 24시간 동안 한 번만 쓸 수 있습니다.
      </p>
      <p className="panel-note">인증 전에도 광장과 전시관 둘러보기, 캐릭터 꾸미기는 그대로 할 수 있습니다.</p>
      {import.meta.env.DEV && <p className="panel-note">개발 환경: 메일은 실제로 발송되지 않고 Mailpit(http://localhost:8025)에 쌓입니다.</p>}
      {status}
      <div className="row">
        <button
          type="button"
          className="primary"
          disabled={busy}
          onClick={() =>
            void run(async () => {
              const fresh = await refreshUser();
              if (fresh && !fresh.emailVerified) return '아직 인증되지 않았습니다. 메일의 링크를 눌러 주세요.';
            })
          }
        >
          인증을 마쳤어요
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() =>
            void run(async () => {
              try {
                await api.resendEmailVerification();
              } catch (e) {
                // 그사이 다른 곳에서 인증을 마친 경우
                if (e instanceof ApiError && e.code === 'ALREADY_VERIFIED') return void (await refreshUser());
                throw e;
              }
              return '인증 메일을 다시 보냈습니다. 이전에 받은 링크는 더 쓸 수 없습니다.';
            })
          }
        >
          인증 메일 다시 보내기
        </button>
      </div>
    </section>
  );
}

// ── 로그인·회원가입·비밀번호 재설정 ───────────────────────
function AuthForms() {
  const [resetToken] = useState(() => mailLinkToken('/reset-password'));
  const sessionExpired = useAuth((s) => s.sessionExpired);
  const withdrawn = useAuth((s) => s.withdrawn);
  const [mode, setMode] = useState<'login' | 'signup' | 'forgot' | 'reset'>(resetToken ? 'reset' : 'login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [nickname, setNickname] = useState('');
  const { busy, run, status } = useSubmit();

  const submit = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => {
      if (mode === 'login') {
        await login({ email, password });
        await loadGalleriesFromApi({ reselect: false });
      } else if (mode === 'signup') {
        await signup({ email, password, nickname });
      } else if (mode === 'forgot') {
        await api.requestPasswordReset(email);
        return `가입된 주소라면 비밀번호를 다시 정하는 메일을 보냈습니다. 링크는 30분 동안 쓸 수 있습니다.${import.meta.env.DEV ? ' (개발 환경: Mailpit http://localhost:8025 에서 확인)' : ''}`;
      } else if (resetToken) {
        await api.confirmPasswordReset(resetToken, password);
        clearMailLink();
        setMode('login');
        setPassword('');
        return '비밀번호를 바꿨습니다. 새 비밀번호로 로그인하세요.';
      }
    });
  };

  const emailField = (
    <Field label="이메일">
      <input type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
    </Field>
  );
  const passwordField = (label: string, auto: string) => (
    <Field label={label} hint={mode === 'login' ? undefined : `${LIMITS.passwordMin}자 이상`}>
      <input type="password" autoComplete={auto} required minLength={mode === 'login' ? 1 : LIMITS.passwordMin} maxLength={LIMITS.passwordMax} value={password} onChange={(e) => setPassword(e.target.value)} />
    </Field>
  );

  return (
    <form className="form" onSubmit={submit}>
      {mode !== 'reset' && mode !== 'forgot' && (
        <div className="tabs" role="tablist">
          <button type="button" role="tab" aria-selected={mode === 'login'} className={mode === 'login' ? 'selected' : ''} onClick={() => setMode('login')}>
            로그인
          </button>
          <button type="button" role="tab" aria-selected={mode === 'signup'} className={mode === 'signup' ? 'selected' : ''} onClick={() => setMode('signup')}>
            회원가입
          </button>
        </div>
      )}
      {withdrawn && mode === 'login' && (
        <p className="form-notice" role="status">
          회원 탈퇴를 마쳤습니다. 계정과 전시관·작품·댓글·친구 관계를 지웠고 이 브라우저는 로그아웃되었습니다. 그동안 이용해 주셔서 고맙습니다.
        </p>
      )}
      {mode === 'login' && (
        <>
          {sessionExpired && (
            <p className="form-error" role="alert">
              로그인이 만료되었습니다. 방금 하려던 작업은 저장되지 않았습니다. 다시 로그인해 주세요.
            </p>
          )}
          {emailField}
          {passwordField('비밀번호', 'current-password')}
        </>
      )}
      {mode === 'signup' && (
        <>
          <p className="panel-note">가입하면 지금 꾸민 캐릭터 모습이 계정에 저장됩니다. 입력한 주소로 인증 메일을 보내 드리며, 메일의 링크를 눌러야 내 전시관을 만들 수 있습니다.</p>
          {emailField}
          <Field label="별명" hint={`${LIMITS.nicknameMin}~${LIMITS.nicknameMax}자. 전시관에 '만든 이'로 표시됩니다`}>
            <input autoComplete="nickname" required minLength={LIMITS.nicknameMin} maxLength={LIMITS.nicknameMax} value={nickname} onChange={(e) => setNickname(e.target.value)} />
          </Field>
          {passwordField('비밀번호', 'new-password')}
        </>
      )}
      {mode === 'forgot' && (
        <>
          <p className="panel-note">가입한 이메일을 입력하면 비밀번호를 다시 정하는 링크를 보내 드립니다.</p>
          {emailField}
        </>
      )}
      {mode === 'reset' && passwordField('새 비밀번호', 'new-password')}
      {status}
      <button type="submit" className="primary wide" disabled={busy}>
        {mode === 'login' ? '로그인' : mode === 'signup' ? '가입하기' : mode === 'forgot' ? '재설정 메일 보내기' : '비밀번호 바꾸기'}
      </button>
      {mode === 'login' && (
        <button type="button" className="link" onClick={() => setMode('forgot')}>
          비밀번호를 잊으셨나요?
        </button>
      )}
      {(mode === 'forgot' || mode === 'reset') && (
        <button type="button" className="link" onClick={() => setMode('login')}>
          로그인으로 돌아가기
        </button>
      )}
    </form>
  );
}

// ── 프로필 ───────────────────────────────────────────────
function Profile({ user }: { user: UserDto }) {
  const [nickname, setNickname] = useState(user.nickname);
  const [handle, setHandle] = useState(user.handle ?? '');
  const handleSave = useSubmit();
  const normalized = normalizeHandle(handle);
  const handleProblem = normalized ? handleIssue(normalized) : null;
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const profile = useSubmit();
  const pw = useSubmit();

  return (
    <details className="section">
      <summary>
        내 프로필 <em>{user.email}</em>
      </summary>
      <form
        className="form"
        onSubmit={(e) => {
          e.preventDefault();
          void handleSave.run(async () => {
            const saved = await api.updateMe({ handle: normalized || null });
            useAuth.getState().setUser(saved);
            setHandle(saved.handle ?? '');
            return saved.handle ? `공개 ID 를 @${saved.handle} 로 정했습니다. 친구가 탐색 → 검색에서 찾을 수 있습니다.` : '공개 ID 를 지웠습니다. 이제 @아이디로 찾을 수 없습니다.';
          });
        }}
      >
        <Field label="공개 ID (@아이디)" hint={`친구가 @아이디로 나를 찾아 전체 공개 전시관을 볼 수 있습니다. 영문 소문자로 시작, ${HANDLE_MIN}~${HANDLE_MAX}자(소문자·숫자·_). 이메일은 보이지 않습니다.`}>
          <input value={handle} maxLength={HANDLE_MAX + 1} placeholder="예: mina_photo" autoCapitalize="none" autoCorrect="off" spellCheck={false} onChange={(e) => setHandle(e.target.value)} />
        </Field>
        {handleProblem && <p className="form-error">{handleProblem}</p>}
        {handleSave.status}
        <div className="row">
          <button type="submit" disabled={handleSave.busy || Boolean(handleProblem) || normalized === (user.handle ?? '')}>
            {user.handle ? '공개 ID 바꾸기' : '공개 ID 정하기'}
          </button>
          {user.handle && <CopyProfileLink handle={user.handle} />}
        </div>
      </form>
      <form
        className="form"
        onSubmit={(e) => {
          e.preventDefault();
          void profile.run(async () => {
            useAuth.getState().setUser(await api.updateMe({ nickname }));
            await loadGalleriesFromApi({ reselect: false });
            return '별명을 바꿨습니다.';
          });
        }}
      >
        <Field label="별명">
          <input required minLength={LIMITS.nicknameMin} maxLength={LIMITS.nicknameMax} value={nickname} onChange={(e) => setNickname(e.target.value)} />
        </Field>
        {profile.status}
        <button type="submit" disabled={profile.busy || nickname === user.nickname}>
          별명 저장
        </button>
      </form>
      <form
        className="form"
        onSubmit={(e) => {
          e.preventDefault();
          void pw.run(async () => {
            await api.changePassword({ currentPassword, newPassword });
            setCurrentPassword('');
            setNewPassword('');
            return '비밀번호를 바꿨습니다. 다른 기기에서는 다시 로그인해야 합니다.';
          });
        }}
      >
        <Field label="현재 비밀번호">
          <input type="password" autoComplete="current-password" required value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)} />
        </Field>
        <Field label="새 비밀번호" hint={`${LIMITS.passwordMin}자 이상`}>
          <input type="password" autoComplete="new-password" required minLength={LIMITS.passwordMin} maxLength={LIMITS.passwordMax} value={newPassword} onChange={(e) => setNewPassword(e.target.value)} />
        </Field>
        {pw.status}
        <button type="submit" disabled={pw.busy}>
          비밀번호 바꾸기
        </button>
      </form>
      <button
        type="button"
        className="wide"
        onClick={() => {
          void logout().then(() => loadGalleriesFromApi({ reselect: false }));
        }}
      >
        로그아웃
      </button>
    </details>
  );
}

// ── 회원 탈퇴 (D-173) ─────────────────────────────────────
/** 확인 칸에 그대로 적어야 하는 낱말 */
const WITHDRAW_WORD = '탈퇴';

function Withdraw({ user }: { user: UserDto }) {
  const [agreed, setAgreed] = useState(false);
  const [word, setWord] = useState('');
  const [password, setPassword] = useState('');
  const { busy, run, status } = useSubmit();
  const ready = agreed && word.trim() === WITHDRAW_WORD && password.length > 0;

  return (
    <details className="section withdraw">
      <summary>회원 탈퇴</summary>
      {user.isAdmin ? (
        <p className="panel-note">관리자 계정은 탈퇴할 수 없습니다. 운영 담당자에게 관리자 권한을 거둬 달라고 한 뒤에 탈퇴해 주세요.</p>
      ) : (
        <form
          className="form"
          onSubmit={(e) => {
            e.preventDefault();
            if (!ready) return;
            void run(async () => {
              await withdrawAccount(password);
              setPassword('');
              removeGalleriesOf(user.ownerKey);
              // 내 전시관이 더는 없다: 받아 둔 목록을 새로 받고 광장(첫 화면)으로 간다
              await loadGalleriesFromApi({ reselect: false }).catch(() => undefined);
              // 광장으로 옮긴 뒤 이 패널(로그아웃 화면)을 다시 열어 완료 안내를 보인다 — 장면 이동은 패널을 닫는다
              if (window.location.pathname !== '/') {
                goTo('/');
                window.setTimeout(() => useGame.getState().setPanel('my'), FADE_MS + 100);
              }
            });
          }}
        >
          <p className="panel-note">탈퇴하면 되돌릴 수 없습니다. 아래 내용을 확인해 주세요.</p>
          <div className="withdraw-lists">
            <div>
              <strong>바로 지워지는 것</strong>
              <ul>
                <li>계정: 이메일, 비밀번호, 별명, 공개 ID{user.handle ? ` (@${user.handle})` : ''}, 캐릭터 모습, 로그인된 모든 기기</li>
                <li>내 전시관 전부(공개 범위와 관계없이)와 작품·올린 사진 파일·영상 연결, 꾸미기·가구</li>
                <li>내 전시관에 다른 사람이 남긴 댓글·방명록</li>
                <li>내가 다른 전시관에 쓴 댓글·방명록과 누른 좋아요</li>
                <li>친구·친구 요청·차단 목록, 받거나 보낸 초대</li>
              </ul>
            </div>
            <div>
              <strong>남는 것</strong>
              <ul>
                <li>누가 했는지 알 수 없는 방문·조회 수(통계)</li>
                <li>신고와 운영팀의 조치 기록 — 운영에 필요한 내용(신고된 글·사유·처리 결과)만 남고, 신고에 적힌 이름은 「탈퇴한 회원」으로 바뀝니다</li>
                <li>공개 ID{user.handle ? ` (@${user.handle})` : ''} 는 30일 동안 아무도 쓸 수 없게 예약됩니다(다시 가입해도). 그 뒤에는 다른 사람이 쓸 수 있습니다</li>
                <li>채팅 이용 제한 중이라면: 같은 이메일로 다시 가입할 때 남은 제한을 다시 걸기 위해, 이메일을 알아볼 수 없는 값으로 바꿔 제한이 끝날 때까지만 보관합니다</li>
                <li>이미 다른 사람의 화면에 떠 있던 채팅 글(채팅은 서버에 저장하지 않습니다)</li>
              </ul>
            </div>
          </div>
          <p className="panel-note">같은 이메일로 다시 가입하면 새 계정이 됩니다(예전 전시관·친구는 돌아오지 않습니다).</p>
          <label className="check">
            <input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} />
            <span>위 내용을 확인했고, 지운 것은 되돌릴 수 없다는 것을 압니다</span>
          </label>
          <Field label={`확인을 위해 「${WITHDRAW_WORD}」라고 적어 주세요`}>
            <input value={word} autoComplete="off" onChange={(e) => setWord(e.target.value)} />
          </Field>
          <Field label="비밀번호">
            <input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
          </Field>
          {status}
          <button type="submit" className="danger wide" disabled={busy || !ready}>
            {busy ? '탈퇴하는 중…' : '회원 탈퇴'}
          </button>
        </form>
      )}
    </details>
  );
}

// ── 내 전시관 ────────────────────────────────────────────
function MyGallery({ user }: { user: UserDto }) {
  const [gallery, setGallery] = useState<GalleryDto | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState('');

  useEffect(() => {
    let alive = true;
    api
      .myGalleries()
      .then((list) => {
        if (!alive) return;
        // 지금은 회원당 1개. 여러 개가 되면 여기서 목록을 보여준다.
        setGallery(list[0] ?? null);
        list.forEach(upsertGallery);
        setLoaded(true);
      })
      .catch((e) => alive && setLoadError(message(e)));
    return () => {
      alive = false;
    };
  }, [user.id]);

  const apply = (g: GalleryDto) => {
    // 공개 범위·주제가 바뀌었으면 거리 배정을 다시 받는다 (비공개가 된 내 전시관은 거리에서 빠진다)
    if (gallery && (gallery.visibility !== g.visibility || gallery.category !== g.category)) refreshStreets([gallery.category, g.category]);
    setGallery(g);
    upsertGallery(g);
  };
  /** 작품이 바뀐 뒤 서버의 최신 상태(슬롯·대표 이미지 포함)를 다시 받는다. */
  const refresh = async (id: string) => apply(await api.gallery(id));

  if (loadError) return <p className="form-error">{loadError}</p>;
  if (!loaded) return <p className="panel-note">내 전시관을 불러오는 중…</p>;

  if (!gallery) {
    return (
      <>
        <p>
          <strong>{user.nickname}</strong> 님, 아직 전시관이 없습니다. 이름과 분위기를 정하고 사진을 걸어 보세요.
        </p>
        <GalleryForm onSaved={apply} />
      </>
    );
  }

  return (
    <>
      <div className="row">
        <button type="button" className="primary" onClick={() => goTo(`/gallery/${gallery.id}`)}>
          내 전시관으로 가기
        </button>
        <button
          type="button"
          onClick={() => {
            // 전시관 안으로 들어가 꾸미기 모드를 연다 (이미 안에 있으면 바로 연다).
            const game = useGame.getState();
            game.setDecorRequest(gallery.id);
            if (window.location.pathname === `/gallery/${gallery.id}`) game.setPanel(null);
            else goTo(`/gallery/${gallery.id}`);
          }}
        >
          꾸미기
        </button>
        <CopyLink id={gallery.id} />
      </div>
      <p className="panel-note">꾸미기에서는 전시관 안을 위에서 내려다보며 작품 자리를 옮기고 액자·벽 색·바닥을 바꿀 수 있습니다.</p>
      <p className="panel-note" data-visibility={gallery.visibility}>
        <strong>{VISIBILITY_NAMES[gallery.visibility].name}</strong> — {VISIBILITY_NAMES[gallery.visibility].summary}.
        {gallery.visibility === 'public' && gallery.artworks.length === 0 && ' 작품을 한 점 이상 걸어야 거리·탐색·검색에 나옵니다.'}
      </p>
      <Artworks gallery={gallery} onChanged={() => refresh(gallery.id)} />
      <details className="section">
        <summary>전시관 정보·분위기 바꾸기</summary>
        <GalleryForm gallery={gallery} onSaved={apply} />
        <DeleteGallery
          gallery={gallery}
          onDeleted={() => {
            removeGallery(gallery.id);
            refreshStreets([gallery.category]);
            setGallery(null);
          }}
        />
      </details>
    </>
  );
}

/** 내 공개 프로필 주소 복사 (/u/<공개 ID>) */
function CopyProfileLink({ handle }: { handle: string }) {
  const [copied, setCopied] = useState(false);
  const url = `${window.location.origin}/u/${handle}`;
  return (
    <button
      type="button"
      onClick={() => {
        void copyText(url).then((ok) => {
          if (!ok) return;
          setCopied(true);
          window.setTimeout(() => setCopied(false), 1800);
        });
      }}
    >
      {copied ? '복사됨' : '프로필 주소 복사'}
    </button>
  );
}

function CopyLink({ id }: { id: string }) {
  const [copied, setCopied] = useState(false);
  const url = `${window.location.origin}/gallery/${id}`;
  return (
    <button
      type="button"
      onClick={() => {
        void copyText(url).then((ok) => {
          if (!ok) return;
          setCopied(true);
          window.setTimeout(() => setCopied(false), 1800);
        });
      }}
    >
      {copied ? '복사됨' : '링크 복사'}
    </button>
  );
}

function GalleryForm({ gallery, onSaved }: { gallery?: GalleryDto; onSaved: (g: GalleryDto) => void }) {
  const [form, setForm] = useState<GalleryInput>(() => ({
    title: gallery?.title ?? '',
    description: gallery?.description ?? '',
    category: gallery?.category ?? 'photo',
    interiorTheme: gallery?.interiorTheme ?? DEFAULT_INTERIOR_THEME,
    exterior: gallery?.exterior ?? 'cottage',
    exteriorColor: gallery?.exteriorColor ?? EXTERIOR_COLORS[0],
    visibility: gallery?.visibility ?? 'public',
    commentsEnabled: gallery?.commentsEnabled ?? true,
    guestbookEnabled: gallery?.guestbookEnabled ?? true,
  }));
  const { busy, run, status } = useSubmit();
  const set = <K extends keyof GalleryInput>(key: K, value: GalleryInput[K]) => setForm((f) => ({ ...f, [key]: value }));

  return (
    <form
      className="form"
      onSubmit={(e) => {
        e.preventDefault();
        void run(async () => {
          onSaved(gallery ? await api.updateGallery(gallery.id, form) : await api.createGallery(form));
          return gallery ? '저장했습니다. 전시관에 바로 반영됩니다.' : undefined;
        });
      }}
    >
      <Field label="전시관 이름">
        <input required maxLength={LIMITS.galleryTitleMax} value={form.title} onChange={(e) => set('title', e.target.value)} />
      </Field>
      <Field label="주제" hint="공개 전시관은 이 주제의 전시 거리에 세워집니다">
        <select value={form.category} onChange={(e) => set('category', e.target.value as GalleryInput['category'])}>
          {CATEGORIES.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      </Field>
      <Field label="소개">
        <textarea rows={2} maxLength={LIMITS.galleryDescriptionMax} value={form.description} onChange={(e) => set('description', e.target.value)} />
      </Field>
      <fieldset className="choice">
        <legend>내부 분위기</legend>
        {gallery && Object.keys(normalizeDecor(gallery.layout)).length > 0 && (
          <p className="panel-note">꾸미기에서 따로 고른 액자·벽 색·바닥은 분위기를 바꿔도 그대로입니다. 꾸미기에서 "테마 기본"을 고르면 분위기를 따릅니다.</p>
        )}
        <div className="theme-grid">
          {INTERIOR_THEMES.map((id) => {
            const t = GALLERY_THEMES[id];
            return (
              <button type="button" key={id} aria-pressed={form.interiorTheme === id} className={form.interiorTheme === id ? 'theme selected' : 'theme'} onClick={() => set('interiorTheme', id)}>
                <i style={{ background: `linear-gradient(135deg, ${t.wall.color} 0 55%, ${t.floor.color} 55% 100%)` }} />
                <strong>{t.name}</strong>
                <span>{t.summary}</span>
              </button>
            );
          })}
        </div>
      </fieldset>
      <fieldset className="choice">
        <legend>건물 모양과 외벽 색</legend>
        <div className="tabs">
          {EXTERIOR_STYLES.map((s) => (
            <button type="button" key={s} aria-pressed={form.exterior === s} className={form.exterior === s ? 'selected' : ''} onClick={() => set('exterior', s)}>
              {EXTERIOR_NAMES[s]}
            </button>
          ))}
        </div>
        <div className="swatches">
          {EXTERIOR_COLORS.map((c) => (
            <button type="button" key={c} className={c === form.exteriorColor ? 'swatch selected' : 'swatch'} style={{ background: c }} aria-label={`외벽 색 ${c}`} aria-pressed={c === form.exteriorColor} onClick={() => set('exteriorColor', c)} />
          ))}
        </div>
      </fieldset>
      <fieldset>
        <legend>공개 범위</legend>
        <div className="visibility-options" role="radiogroup" aria-label="공개 범위">
          {VISIBILITIES.map((v) => (
            <label key={v} className={form.visibility === v ? 'check selected' : 'check'}>
              <input type="radio" name="visibility" checked={form.visibility === v} onChange={() => set('visibility', v)} />
              <span>
                <strong>{VISIBILITY_NAMES[v].name}</strong> — {VISIBILITY_NAMES[v].summary}
              </span>
            </label>
          ))}
        </div>
      </fieldset>
      <fieldset>
        <legend>방문자의 글</legend>
        <div className="visibility-options">
          <label className="check">
            <input type="checkbox" checked={form.commentsEnabled ?? true} onChange={(e) => set('commentsEnabled', e.target.checked)} />
            <span>
              <strong>작품 댓글 받기</strong> — 작품을 크게 본 화면에서 방문자가 댓글을 남깁니다
            </span>
          </label>
          <label className="check">
            <input type="checkbox" checked={form.guestbookEnabled ?? true} onChange={(e) => set('guestbookEnabled', e.target.checked)} />
            <span>
              <strong>방명록 받기</strong> — 전시관 메뉴의 방명록에 방문자가 인사를 남깁니다
            </span>
          </label>
        </div>
        <p className="panel-note">꺼도 이미 받은 글은 지워지지 않습니다. 방문자에게만 보이지 않고, 다시 켜면 돌아옵니다. 좋아요는 언제나 받을 수 있습니다.</p>
      </fieldset>
      {status}
      <button type="submit" className="primary wide" disabled={busy}>
        {gallery ? '저장' : '전시관 만들기'}
      </button>
    </form>
  );
}

function DeleteGallery({ gallery, onDeleted }: { gallery: GalleryDto; onDeleted: () => void }) {
  const [confirming, setConfirming] = useState(false);
  const { busy, run, status } = useSubmit();
  if (!confirming) {
    return (
      <button type="button" className="danger wide" onClick={() => setConfirming(true)}>
        전시관 삭제
      </button>
    );
  }
  return (
    <div className="form">
      <p className="form-error">전시관과 걸어 둔 작품 {gallery.artworks.length}점이 모두 지워지고 되돌릴 수 없습니다.</p>
      {status}
      <div className="row">
        <button
          type="button"
          className="danger"
          disabled={busy}
          onClick={() =>
            void run(async () => {
              await api.deleteGallery(gallery.id);
              if (window.location.pathname === `/gallery/${gallery.id}`) goTo('/');
              onDeleted();
            })
          }
        >
          삭제합니다
        </button>
        <button type="button" onClick={() => setConfirming(false)}>
          취소
        </button>
      </div>
    </div>
  );
}

// ── 작품 ─────────────────────────────────────────────────
/** 큰 사진은 올리기 전에 브라우저에서 줄인다 (전송량 절약, 촬영 위치 같은 메타데이터도 함께 빠진다). 서버도 다시 검증·정리한다. */
async function prepareImage(file: File): Promise<File> {
  if (file.size < 1.5 * 1024 * 1024) return file;
  try {
    const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
    const scale = Math.min(1, LIMITS.imageMaxEdge / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.9));
    return blob ? new File([blob], 'upload.jpg', { type: 'image/jpeg' }) : file;
  } catch {
    return file;
  }
}

type NewArtworkKind = 'photo' | 'youtube';

function Artworks({ gallery, onChanged }: { gallery: GalleryDto; onChanged: () => Promise<void> }) {
  // 올릴 작품의 유형: 사진 파일 또는 YouTube 영상 주소 (D-121). 한도(전시관마다 10점)와 벽은 함께 쓴다
  const [kind, setKind] = useState<NewArtworkKind>('photo');
  const [file, setFile] = useState<File | null>(null);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [inputKey, setInputKey] = useState(0);
  const { busy, run, status } = useSubmit();
  const full = gallery.artworks.length >= LIMITS.artworksPerGallery;
  const ordered = [...gallery.artworks].sort((a, b) => a.slot - b.slot);
  const reset = () => {
    setFile(null);
    setTitle('');
    setDescription('');
    setInputKey((k) => k + 1);
  };

  return (
    <section className="artworks">
      <h3>
        작품 {gallery.artworks.length} / {LIMITS.artworksPerGallery}
      </h3>
      {ordered.map((a) => (
        <ArtworkRow key={a.id} artwork={a} placed={gallery.layout.frames?.[a.id]} busy={busy} run={run} onChanged={onChanged} />
      ))}
      {status}
      {full ? (
        <p className="panel-note">전시관에는 작품(사진·영상)을 {LIMITS.artworksPerGallery}점까지 걸 수 있습니다.</p>
      ) : (
        <>
          <div className="kind-tabs" role="radiogroup" aria-label="올릴 작품의 유형">
            {(['photo', 'youtube'] as const).map((k) => (
              <button type="button" key={k} role="radio" aria-checked={kind === k} className={kind === k ? 'selected' : ''} disabled={busy} onClick={() => setKind(k)}>
                {k === 'photo' ? '사진 올리기' : 'YouTube 영상'}
              </button>
            ))}
          </div>
          {kind === 'photo' ? (
            <form
              className="form upload"
              onSubmit={(e) => {
                e.preventDefault();
                if (!file) return;
                void run(async () => {
                  if (file.size > LIMITS.uploadMaxBytes) throw new ApiError(413, 'PAYLOAD_TOO_LARGE', `사진은 ${LIMITS.uploadMaxBytes / 1024 / 1024}MB 이하만 올릴 수 있습니다.`);
                  await api.uploadArtwork(gallery.id, { image: await prepareImage(file), title, description });
                  reset();
                  await onChanged();
                  return '사진을 걸었습니다. 전시관에서 바로 볼 수 있습니다.';
                });
              }}
            >
              <Field label="사진 올리기" hint="JPG · PNG · WebP. 촬영 위치 같은 정보는 저장할 때 지워집니다">
                <input key={inputKey} type="file" accept={ACCEPT} required onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
              </Field>
              <Field label="제목">
                <input required maxLength={LIMITS.artworkTitleMax} value={title} onChange={(e) => setTitle(e.target.value)} />
              </Field>
              <Field label="설명">
                <input maxLength={LIMITS.artworkDescriptionMax} value={description} onChange={(e) => setDescription(e.target.value)} />
              </Field>
              <button type="submit" className="primary" disabled={busy || !file}>
                {busy ? '올리는 중…' : '벽에 걸기'}
              </button>
            </form>
          ) : (
            <VideoForm key={inputKey} galleryId={gallery.id} title={title} setTitle={setTitle} description={description} setDescription={setDescription} busy={busy} run={run} onAdded={reset} onChanged={onChanged} />
          )}
        </>
      )}
    </section>
  );
}

/**
 * YouTube 영상 작품 등록 (D-121~D-123). 주소를 넣으면 브라우저가 먼저 모양을 보고(영상 ID 를 꺼낼 수 있는지),
 * 서버에 그 영상이 있는지·다른 사이트에서 재생할 수 있는지 물어 미리 보기와 함께 알려 준다. 저장되는 것은 영상 ID 와 내가 적은 제목·설명뿐이다.
 * iframe 코드나 다른 사이트 주소는 받지 않는다 — 서버가 다시 확인한다.
 */
function VideoForm({
  galleryId,
  title,
  setTitle,
  description,
  setDescription,
  busy,
  run,
  onAdded,
  onChanged,
}: {
  galleryId: string;
  title: string;
  setTitle: (v: string) => void;
  description: string;
  setDescription: (v: string) => void;
  busy: boolean;
  run: (fn: () => Promise<string | void>) => Promise<void>;
  onAdded: () => void;
  onChanged: () => Promise<void>;
}) {
  const [url, setUrl] = useState('');
  const videoId = parseYouTubeVideoId(url);
  const [lookup, setLookup] = useState<VideoLookupDto | null>(null);
  // 주소가 영상 하나를 가리키면 잠깐 뒤에 확인한다 (입력하는 동안 글자마다 묻지 않는다)
  useEffect(() => {
    setLookup(null);
    if (!videoId) return;
    let alive = true;
    const timer = window.setTimeout(() => {
      void api
        .lookupVideo(videoId)
        .then((r) => alive && setLookup(r))
        .catch(() => alive && setLookup({ videoId, status: 'unknown' }));
    }, 450);
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [videoId]);
  const checked = lookup && lookup.videoId === videoId ? lookup : null;
  const blocked = checked?.status === 'not_found' || checked?.status === 'not_embeddable';
  const typed = url.trim().length > 0;

  return (
    <form
      className="form upload"
      onSubmit={(e) => {
        e.preventDefault();
        if (!videoId || blocked) return;
        void run(async () => {
          const created = await api.addVideoArtwork(galleryId, { url: url.trim(), title, description });
          onAdded();
          await onChanged();
          return created.videoCheck === 'unknown'
            ? '영상을 걸었습니다. 다만 YouTube 에서 영상을 확인하지 못했습니다 — 전시관에서 재생되는지 한 번 확인해 주세요.'
            : '영상을 걸었습니다. 전시관에서 액자를 누르면 재생할 수 있습니다.';
        });
      }}
    >
      <Field label="YouTube 주소" hint="youtube.com/watch?v=… · youtu.be/… · youtube.com/shorts/… · youtube.com/embed/…">
        <input type="url" inputMode="url" autoComplete="off" spellCheck={false} required maxLength={YOUTUBE_URL_MAX} placeholder="https://www.youtube.com/watch?v=…" value={url} onChange={(e) => setUrl(e.target.value)} aria-invalid={typed && !videoId} />
      </Field>
      {typed && !videoId && (
        <p className="form-error" role="alert">
          YouTube 영상 주소가 아닙니다. 영상 페이지의 주소를 그대로 붙여 넣어 주세요. (퍼가기용 iframe 코드, 재생 목록·채널 주소는 쓸 수 없습니다)
        </p>
      )}
      {videoId && (
        <div className="video-preview">
          <img src={youtubeThumbUrl(videoId, 'thumb')} alt="" width={160} height={90} />
          <div>
            {!checked && <p className="panel-note">YouTube 에서 영상을 확인하는 중…</p>}
            {checked?.status === 'ok' && (
              <>
                <strong>{checked.title ?? '제목을 알 수 없는 영상'}</strong>
                {checked.channel && <small>YouTube 채널 · {checked.channel}</small>}
                {checked.title && !title && (
                  <button type="button" className="link" onClick={() => setTitle(checked.title!.slice(0, LIMITS.artworkTitleMax))}>
                    이 제목 쓰기
                  </button>
                )}
              </>
            )}
            {checked && checked.status !== 'ok' && (
              <p className={blocked ? 'form-error' : 'panel-note'} role={blocked ? 'alert' : 'status'}>
                {VIDEO_CHECK_MESSAGES[checked.status]}
              </p>
            )}
          </div>
        </div>
      )}
      <Field label="제목">
        <input required maxLength={LIMITS.artworkTitleMax} value={title} onChange={(e) => setTitle(e.target.value)} />
      </Field>
      <Field label="설명">
        <input maxLength={LIMITS.artworkDescriptionMax} value={description} onChange={(e) => setDescription(e.target.value)} />
      </Field>
      <p className="panel-note">
        다른 사이트에서 재생이 허용된 공개 영상만 걸 수 있습니다. 영상 파일은 Gallery Town 에 저장되지 않고 YouTube 의 플레이어로 재생됩니다. 영상을 걸어도 그 영상의 권리가 생기지는 않습니다 — 남의 영상은 원본 채널의
        것으로 표시됩니다.
      </p>
      <button type="submit" className="primary" disabled={busy || !videoId || blocked}>
        {busy ? '거는 중…' : '벽에 걸기'}
      </button>
    </form>
  );
}

function ArtworkRow({
  artwork,
  placed,
  busy,
  run,
  onChanged,
}: {
  artwork: GalleryDto['artworks'][number];
  /** 꾸미기에서 따로 정한 액자 배치 (없으면 정해진 자리 10곳 중 하나) */
  placed: FramePlacement | undefined;
  busy: boolean;
  run: (fn: () => Promise<string | void>) => Promise<void>;
  onChanged: () => Promise<void>;
}) {
  const [title, setTitle] = useState(artwork.title);
  const [description, setDescription] = useState(artwork.description);
  const dirty = title !== artwork.title || description !== artwork.description;
  const save = (input: Parameters<typeof api.updateArtwork>[1]) =>
    run(async () => {
      await api.updateArtwork(artwork.id, input);
      await onChanged();
    });

  // 공개 상태 (D-106): 내가 숨긴 것은 다시 공개할 수 있고, 운영팀이 숨기거나 삭제 처리한 것은 풀 수 없다
  const status = artwork.status ?? 'active';
  const moderated = status === 'admin_hidden' || status === 'removed';

  return (
    <div className={status === 'active' ? 'artwork-row' : 'artwork-row hidden-artwork'}>
      <img src={artwork.imageUrl} alt="" loading="lazy" />
      <div>
        {artwork.kind === 'youtube' && (
          <p className="artwork-kind">
            <span className="kind-badge">YouTube 영상</span>
            {artwork.video && (
              <a href={youtubeWatchUrl(artwork.video.videoId)} target="_blank" rel="noopener">
                원본 보기 ↗
              </a>
            )}
          </p>
        )}
        {status !== 'active' && (
          <p className="moderation-notice" role="note">
            <b>{ARTWORK_STATUS_NAMES[status]}</b>{' '}
            {status === 'owner_hidden'
              ? '다른 사람에게 보이지 않습니다.'
              : status === 'admin_hidden'
                ? '운영팀이 숨겨 다른 사람에게 보이지 않습니다. 직접 다시 공개할 수 없습니다.'
                : '운영팀이 삭제 처리해 누구에게도 보이지 않습니다. 내릴 수 있습니다.'}
            {moderated && artwork.moderationReason && <span> 사유: {artwork.moderationReason}</span>}
          </p>
        )}
        <input aria-label="제목" placeholder="제목" maxLength={LIMITS.artworkTitleMax} value={title} onChange={(e) => setTitle(e.target.value)} />
        <input aria-label="설명" placeholder="설명" maxLength={LIMITS.artworkDescriptionMax} value={description} onChange={(e) => setDescription(e.target.value)} />
        <div className="row">
          {placed ? (
            // 꾸미기에서 크기와 자리를 정한 전시관: 자리는 꾸미기에서 옮긴다
            <span className="artwork-place" title="크기와 자리는 꾸미기에서 바꿀 수 있습니다">
              {WALL_NAMES[placed.wallId]} · {FRAME_SIZE_NAMES[placed.size].name}
            </span>
          ) : (
            // 걸 자리. 이미 작품이 있는 자리를 고르면 서로 자리를 바꾼다.
            <select aria-label="걸 자리" value={artwork.slot} disabled={busy} onChange={(e) => void save({ slot: Number(e.target.value) })}>
              {SLOT_NAMES.map((name, i) => (
                <option key={name} value={i}>
                  {name}
                </option>
              ))}
            </select>
          )}
          {dirty && (
            <button type="button" disabled={busy} onClick={() => void save({ title, description })}>
              저장
            </button>
          )}
          {!moderated && (
            <button type="button" disabled={busy} onClick={() => void save({ hidden: status === 'active' })} title={status === 'active' ? '다른 사람에게 보이지 않게 합니다 (나만 보기)' : '다시 모두에게 보이게 합니다'}>
              {status === 'active' ? '숨기기' : '다시 공개'}
            </button>
          )}
          <button
            type="button"
            className="danger"
            disabled={busy}
            onClick={() =>
              void run(async () => {
                await api.deleteArtwork(artwork.id);
                await onChanged();
              })
            }
          >
            내리기
          </button>
        </div>
      </div>
    </div>
  );
}

/** 주소가 메일의 링크(비밀번호 재설정, 이메일 인증)이면 패널을 자동으로 연다. */
export function useMailLinks(): void {
  useEffect(() => {
    if (window.location.pathname === '/reset-password' || window.location.pathname === '/verify-email') useGame.getState().setPanel('my');
    // 공개 프로필 주소 (/u/<공개 ID>)
    const profile = /^\/u\/([^/]+)\/?$/.exec(window.location.pathname);
    if (profile) useGame.getState().openProfile(decodeURIComponent(profile[1]!));
  }, []);
}
