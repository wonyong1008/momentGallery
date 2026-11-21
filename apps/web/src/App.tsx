import { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { kickPresence, resetPresenceConnection } from './net/presence';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { Canvas, useThree } from '@react-three/fiber';
import { NeutralToneMapping } from 'three';
import { PerformanceMonitor } from '@react-three/drei';
import { CATEGORIES, getCategory } from './data/categories';
import { loadSession, resyncAfterReconnect, saveAvatarToAccount, useAuth } from './api/auth';
import { fetchGallery, getGallery, loadGalleriesFromApi } from './data/galleries';
import { wireRoomEvents } from './data/roomEvents';
import { wireChat } from './data/chat';
import { wireFriends } from './data/friends';
import { prefetchStreets } from './data/streets';
import type { Category, Gallery } from './data/types';
import { useKeyboard, useLookControls } from './game/controls';
import { setNavigator } from './game/nav';
import { isTouch } from './game/quality';
import { GalleryScene } from './scenes/GalleryScene';
import { PlazaScene } from './scenes/PlazaScene';
import { StreetScene } from './scenes/StreetScene';
import { useGame, useQuality } from './store';
import { Hud } from './ui/Hud';
import { Joystick } from './ui/Joystick';
import { Lightbox } from './ui/Lightbox';
import { useMailLinks } from './ui/AccountPanel';
import { useDecorMode } from './ui/DecoratePanel';
import { Panels } from './ui/Panels';
import { useKeyboardInset } from './ui/Social';

/** 세로로 긴 화면(휴대폰)에서는 좌우가 좁게 보이므로 시야각을 넓힌다. */
function ResponsiveFov() {
  const camera = useThree((s) => s.camera);
  const aspect = useThree((s) => s.size.width / s.size.height);
  useEffect(() => {
    const cam = camera as import('three').PerspectiveCamera;
    cam.fov = aspect < 0.75 ? 74 : aspect < 1.1 ? 62 : 55;
    cam.updateProjectionMatrix();
  }, [camera, aspect]);
  return null;
}

const RECONNECT_INTERVAL_MS = 15_000;

type Route =
  | { scene: 'plaza' }
  | { scene: 'street'; category: Category }
  | { scene: 'gallery'; gallery: Gallery }
  /** 목록에 없는 전시관: 서버에 물어보는 중 */
  | { scene: 'loading'; galleryId: string }
  /** 보고 있던 전시관을 더는 볼 수 없게 됐다 (주인이 비공개로 바꿨거나 지웠다, D-144) */
  | { scene: 'revoked' }
  | { scene: 'notFound' };

function parseRoute(pathname: string, missing: ReadonlySet<string>, lost: ReadonlySet<string>): Route {
  const parts = pathname.split('/').filter(Boolean);
  // 메일의 링크(비밀번호 재설정, 이메일 인증)는 광장 위에 패널을 띄운다.
  if (parts.length === 0 || pathname === '/reset-password' || pathname === '/verify-email') return { scene: 'plaza' };
  // 공개 프로필 주소(/u/<공개 ID>)는 광장 위에 프로필 패널을 띄운다
  if (parts.length === 2 && parts[0] === 'u') return { scene: 'plaza' };
  if (parts.length === 2 && parts[0] === 'street') {
    const category = getCategory(parts[1]);
    if (category) return { scene: 'street', category };
  }
  if (parts.length === 2 && parts[0] === 'gallery') {
    const id = decodeURIComponent(parts[1]);
    if (lost.has(id)) return { scene: 'revoked' };
    const gallery = getGallery(id);
    // 비공개 전시관은 서버가 주인에게만 내려주므로, 목록에 있다면 볼 수 있는 것이다.
    if (gallery) return { scene: 'gallery', gallery };
    if (!missing.has(id)) return { scene: 'loading', galleryId: id };
  }
  return { scene: 'notFound' };
}


export function App() {
  const location = useLocation();
  const navigate = useNavigate();
  const stage = useRef<HTMLDivElement>(null);
  const touch = isTouch;
  const quality = useQuality();
  // 프레임이 계속 떨어지면 품질 설정과 별개로 해상도 배율을 1로 낮춘다.
  const [throttled, setThrottled] = useState(false);
  const maxDpr = throttled ? 1 : quality.maxDpr;
  // 첫 화면이 그려질 때까지 로딩 화면을 보여준다.
  const [booted, setBooted] = useState(false);
  const fading = useGame((s) => s.fading);
  const dataVersion = useGame((s) => s.dataVersion);
  /** 서버에도 없다고 확인된 전시관 ID */
  const [missing, setMissing] = useState<ReadonlySet<string>>(() => new Set());
  const lost = useGame((s) => s.lostGalleries);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- dataVersion: 전시관 목록이 바뀌면 다시 계산
  const route = useMemo(() => parseRoute(location.pathname, missing, lost), [location.pathname, missing, lost, dataVersion]);
  const loadingId = route.scene === 'loading' ? route.galleryId : null;

  useKeyboard();
  // 화면 키보드가 가린 높이(--kb) — 댓글·방명록의 입력창이 가리지 않게 한다
  useKeyboardInset();
  useLookControls(stage);
  useMailLinks();
  useDecorMode(route.scene === 'gallery' ? route.gallery : null);
  const decorating = useGame((s) => s.decor !== null);
  const decorView = useGame((s) => s.decor?.view ?? null);

  // 시작할 때 로그인 상태와 전시관 목록을 서버에서 받는다. 서버가 없으면 번들된 운영자 전시관만 보인다.
  useEffect(() => {
    void loadSession();
    // 광장의 대표 전시관을 받고, 거리 배정을 미리 받아 둔다 (모든 전시관을 한꺼번에 받지 않는다)
    void loadGalleriesFromApi().then((ok) => ok && prefetchStreets(CATEGORIES.map((c) => c.id)));
    // 실시간 서버가 알려 온 것(볼 수 없게 된 전시관, 내용이 바뀐 전시관, 받지 않는 거리 배정)을 화면의 자료에 반영한다 (D-144)
    const unwire = wireRoomEvents();
    // Room 채팅(채널이 바뀌면 비움)과 친구·초대 알림 (D-150, D-156)
    const unwireChat = wireChat();
    const unwireFriends = wireFriends();
    // 로그인 중에 캐릭터를 꾸미면 계정에도 저장한다.
    const unsubscribe = useGame.subscribe((s, prev) => {
      if (s.avatar !== prev.avatar) saveAvatarToAccount(s.avatar);
    });
    return () => {
      unwire();
      unwireChat();
      unwireFriends();
      unsubscribe();
    };
  }, []);

  // 서버에 닿지 않는 동안에는 주기적으로 다시 시도한다. 돌아오면 예시 데이터가 서버 데이터로 바뀌고 로그인도 복구된다.
  const serverReachable = useGame((s) => s.serverReachable);
  useEffect(() => {
    // 서버에 다시 닿았다: 실시간 연결도 기다리지 않고 바로 다시 이어 본다 (D-145)
    if (serverReachable === true) kickPresence();
    if (serverReachable !== false) return;
    const timer = window.setInterval(() => {
      // 목록 요청이 성공하면 serverReachable 이 true 로 바뀐다. 그때 로그인 상태도 다시 맞춘다.
      void loadGalleriesFromApi().then(() => {
        if (useGame.getState().serverReachable) void resyncAfterReconnect();
      });
    }, RECONNECT_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [serverReachable]);

  // 목록에 없는 전시관(방금 만든 것, 내 비공개 전시관, 다른 사람의 새 전시관)은 서버에 직접 물어본다.
  useEffect(() => {
    if (!loadingId) return;
    let alive = true;
    void fetchGallery(loadingId).then((g) => {
      if (alive && !g) setMissing((m) => new Set(m).add(loadingId));
    });
    return () => {
      alive = false;
    };
  }, [loadingId]);

  useEffect(() => {
    setNavigator((path) => navigate(path));
  }, [navigate]);

  const authReady = useAuth((s) => s.ready);
  const myId = useAuth((s) => s.user?.id ?? null);
  // 로그인·로그아웃하면 신원이 바뀐다: 연결을 새 쿠키로 다시 맺는다 (첫 확인 때는 아직 맺은 것이 없다)
  const lastIdentity = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    if (!authReady) return;
    if (lastIdentity.current !== undefined && lastIdentity.current !== myId) {
      resetPresenceConnection();
      // 볼 수 없던 전시관도 새 신원으로 다시 묻는다 (주인으로 로그인했을 수 있다)
      useGame.getState().clearLostGalleries();
    }
    lastIdentity.current = myId;
  }, [authReady, myId]);

  // "볼 수 없는 전시관" 표시는 그 주소에 있는 동안만 둔다. 다른 곳으로 갔다가 다시 오면 서버에 새로 묻는다 (D-144)
  useEffect(() => {
    useGame.getState().clearLostGalleries();
  }, [location.pathname]);

  // 장면이 바뀌면 열려 있던 확대 보기를 닫는다 — 앱 안의 이동(goTo)은 떠나기 전에 닫지만, 브라우저의 뒤로·앞으로 가기는 여기서만 잡힌다.
  // 영상 감상 패널이 이것으로 닫히며 플레이어가 멈추고 없어진다 (다른 장면에서 영상이 계속 재생되지 않는다, D-124).
  useEffect(() => {
    useGame.getState().closeLightbox();
  }, [location.pathname]);

  // 장면이 바뀐 뒤 화면을 다시 밝힌다.
  useEffect(() => {
    const t = window.setTimeout(() => useGame.getState().setFading(false), 140);
    return () => window.clearTimeout(t);
  }, [location.pathname]);

  let label = '길을 잃었어요';
  if (route.scene === 'plaza') label = '메인 광장';
  else if (route.scene === 'street') label = route.category.streetName;
  else if (route.scene === 'gallery') label = route.gallery.title;
  else if (route.scene === 'loading') label = '전시관 찾는 중';
  else if (route.scene === 'revoked') label = '볼 수 없는 전시관';

  useEffect(() => {
    document.title = route.scene === 'plaza' ? 'Gallery Town' : `${label} · Gallery Town`;
  }, [route.scene, label]);

  return (
    <div className={decorating ? 'app decorating' : 'app'}>
      <div className="stage" ref={stage}>
        {/* 안티앨리어싱은 렌더러를 만들 때만 정할 수 있어 바뀌면 캔버스를 새로 만든다. */}
        <Canvas
          key={quality.antialias ? 'aa' : 'no-aa'}
          dpr={[1, maxDpr]}
          shadows={quality.shadowMapSize > 0 ? 'percentage' : false}
          camera={{ fov: 55, near: 0.1, far: 5000, position: [0, 6, 22] }}
          // 톤 매핑: 밝은 부분만 눌러 주고 파스텔 색은 바래지 않게 둔다 (ACES 는 색이 탁해진다).
          gl={{ antialias: quality.antialias, powerPreference: 'high-performance', toneMapping: NeutralToneMapping }}
          onCreated={({ gl, scene }) => {
            // 개발 모드에서만: 드로우콜·삼각형 수·텍스처 메모리를 콘솔에서 확인할 수 있게 한다 (__perf())
            if (import.meta.env.DEV) Object.assign(window, { __gl: gl, __scene: scene });
            // 셰이더 컴파일과 첫 프레임이 끝난 뒤 로딩 화면을 걷는다.
            window.setTimeout(() => setBooted(true), 350);
          }}
        >
          <PerformanceMonitor onDecline={() => setThrottled(true)} />
          <ResponsiveFov />
          <Suspense fallback={null}>
            {/* key 를 경로로 두어 장면이 바뀔 때 이전 장면의 리소스를 모두 해제한다. */}
            {route.scene === 'plaza' && <PlazaScene key="plaza" />}
            {route.scene === 'street' && <StreetScene key={location.pathname} category={route.category} />}
            {route.scene === 'gallery' && <GalleryScene key={location.pathname} gallery={route.gallery} />}
          </Suspense>
        </Canvas>
      </div>

      <Hud locationLabel={label} gallery={route.scene === 'gallery' ? route.gallery : null} touch={touch} />
      {/* 위에서 보기에서는 화면을 끌어서 옮기므로 조이스틱을 치운다 */}
      {touch && route.scene !== 'notFound' && route.scene !== 'revoked' && decorView !== 'top' && <Joystick />}
      <Panels gallery={route.scene === 'gallery' ? route.gallery : null} />
      <Lightbox />

      {route.scene === 'notFound' && (
        <div className="not-found">
          <h1>전시관을 찾을 수 없습니다</h1>
          <p>주소가 잘못되었거나, 비공개 또는 친구에게만 공개된 전시관입니다. 친구 공개 전시관은 만든 사람과 친구가 되면 들어갈 수 있습니다.</p>
          <Link to="/">메인 광장으로 가기</Link>
        </div>
      )}

      {route.scene === 'revoked' && (
        <div className="not-found" role="alert">
          <h1>지금은 볼 수 없는 전시관입니다</h1>
          <p>둘러보는 사이에 공개 범위가 바뀌었거나(비공개·친구 공개), 친구 관계가 끝났거나, 없어진 전시관입니다.</p>
          <Link to="/">메인 광장으로 가기</Link>
        </div>
      )}

      <div className={fading ? 'fade on' : 'fade'} aria-hidden />
      <div className={(booted && route.scene !== 'loading') || route.scene === 'notFound' || route.scene === 'revoked' ? 'boot done' : 'boot'} aria-hidden={booted}>
        <strong>Gallery Town</strong>
        <p>{route.scene === 'loading' ? '전시관을 불러오고 있어요' : '광장을 준비하고 있어요'}</p>
        <i />
      </div>
    </div>
  );
}
