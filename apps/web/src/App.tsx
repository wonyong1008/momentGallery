import { Component, Suspense, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { kickPresence, resetPresenceConnection } from './net/presence';
import { useLocation, useNavigate } from 'react-router-dom';
import { Canvas, useThree } from '@react-three/fiber';
import { NeutralToneMapping } from 'three';
import { PerformanceMonitor } from '@react-three/drei';
import { getCategory } from './data/categories';
import { loadSession, resyncAfterReconnect, saveAvatarToAccount, useAuth } from './api/auth';
import { ApiError, api } from './api/client';
import { BRAND } from './brand/brand';
import { getGallery, loadGalleriesFromApi, upsertGallery } from './data/galleries';
import { wireRoomEvents } from './data/roomEvents';
import { wireChat } from './data/chat';
import { wireFriends } from './data/friends';
import type { Category, Gallery } from './data/types';
import { useKeyboard, useLookControls } from './game/controls';
import { setNavigator } from './game/nav';
import { isTouch } from './game/quality';
import { GalleryScene } from './scenes/GalleryScene';
import { PlazaScene } from './scenes/PlazaScene';
import { StreetScene } from './scenes/StreetScene';
import { coverDone, ensureLoading, failLoading, fillPoster, loadingToken, reportAppTask, useLoading } from './loadingState';
import { useGame, useQuality } from './store';
import { Hud } from './ui/Hud';
import { Joystick } from './ui/Joystick';
import { Lightbox } from './ui/Lightbox';
import { LoadingLayer } from './ui/loading/LoadingLayer';
import { driveSplash } from './ui/loading/splash';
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
  /** 서버에 닿지 않아 전시관을 받지 못했다 (없는 전시관과는 다르다 — 다시 시도할 수 있다) */
  | { scene: 'unreachable' }
  | { scene: 'notFound' };

function parseRoute(pathname: string, missing: ReadonlySet<string>, lost: ReadonlySet<string>, unreachable: string | null): Route {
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
    if (unreachable === id) return { scene: 'unreachable' };
    if (!missing.has(id)) return { scene: 'loading', galleryId: id };
  }
  return { scene: 'notFound' };
}

/**
 * 3D 장면을 만들다 난 오류를 받아 오류 화면으로 바꾼다 — 캔버스가 빈 채로 로딩 화면이 끝없이 남지 않게 한다 (D-179).
 * 캔버스 안에서 난 오류는 R3F 가 바깥의 경계로 넘겨 준다.
 */
class SceneBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(error: unknown) {
    console.error('장면을 만들지 못했습니다', error);
    failLoading('scene');
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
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
  const dataVersion = useGame((s) => s.dataVersion);
  /** 서버에도 없다고 확인된 전시관 ID */
  const [missing, setMissing] = useState<ReadonlySet<string>>(() => new Set());
  /** 서버에 닿지 않아 받지 못한 전시관 ID (다시 시도하면 지운다) */
  const [unreachable, setUnreachable] = useState<string | null>(null);
  const lost = useGame((s) => s.lostGalleries);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- dataVersion: 전시관 목록이 바뀌면 다시 계산
  const route = useMemo(() => parseRoute(location.pathname, missing, lost, unreachable), [location.pathname, missing, lost, unreachable, dataVersion]);
  const loadingId = route.scene === 'loading' ? route.galleryId : null;
  // 로딩·전환 상태 (D-179): 로딩 화면이 덮고 있는 동안에는 아래 화면을 조작하지 못한다
  const loadingPhase = useLoading((s) => s.phase);
  const loadingAttempt = useLoading((s) => s.attempt);
  const busy = loadingPhase === 'initializing' || loadingPhase === 'loading' || loadingPhase === 'transitioning';

  useKeyboard();
  // 화면 키보드가 가린 높이(--kb) — 댓글·방명록의 입력창이 가리지 않게 한다
  useKeyboardInset();
  useLookControls(stage);
  useMailLinks();
  useDecorMode(route.scene === 'gallery' ? route.gallery : null);
  const decorating = useGame((s) => s.decor !== null);
  const decorView = useGame((s) => s.decor?.view ?? null);

  // index.html 의 첫 화면을 이어받아 실제 준비 단계에 맞춰 문구·진행 막대를 바꾼다. 앱이 떴다는 것이 첫 단계다
  useEffect(() => {
    const stop = driveSplash();
    reportAppTask('app');
    // 앱이 떴다: 첫 로딩이 "뜨는 중"에서 "준비 중"으로 넘어간다 (다른 로딩이 이미 시작됐으면 아무 일도 없다)
    coverDone(loadingToken());
    return stop;
  }, []);

  // 시작할 때 로그인 상태와 전시관 목록을 서버에서 받는다. 서버가 없으면 번들된 운영자 전시관만 보인다.
  useEffect(() => {
    void loadSession();
    // 광장의 대표 전시관을 받는다 (사람마다·들어올 때마다 새로 고른다, D-170). 거리의 구성은 거리에 들어갈 때 받는다
    void loadGalleriesFromApi();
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
  // 없거나 볼 수 없는 것(404)과 서버에 닿지 않은 것을 나눈다 — 뒤의 것은 다시 시도할 수 있다.
  // 다른 곳으로 가 버린 뒤에 온 응답은 화면에 쓰지 않는다 (alive).
  useEffect(() => {
    if (!loadingId) return;
    let alive = true;
    api.gallery(loadingId).then(
      (g) => {
        if (alive) upsertGallery(g);
      },
      (err: unknown) => {
        if (!alive) return;
        if (err instanceof ApiError && err.status !== 0 && err.status < 500) setMissing((m) => new Set(m).add(loadingId));
        else setUnreachable(loadingId);
      },
    );
    return () => {
      alive = false;
    };
  }, [loadingId]);
  // "다시 시도"·다른 곳으로 이동: 받지 못했다는 표시를 지워 다시 묻게 한다
  useEffect(() => {
    setUnreachable(null);
  }, [loadingAttempt, location.pathname]);

  // 주소가 가리키는 장면과 로딩 상태를 맞춘다 (D-179).
  // 앱 안의 이동(goTo)은 떠나기 전에 로딩을 시작해 두므로 여기서는 그대로 지나가고,
  // 브라우저의 뒤로·앞으로 가기처럼 장면이 먼저 바뀐 경우에만 화면을 바로 덮고 로딩을 시작한다.
  // 갈 수 없는 곳이면 로딩을 끝내고 오류 화면으로 — 로딩 화면이 끝없이 남지 않는다.
  const routeScene = route.scene;
  const routeGallery = route.scene === 'gallery' ? route.gallery : null;
  useEffect(() => {
    if (routeScene === 'notFound' || routeScene === 'revoked') failLoading(routeScene);
    else if (routeScene === 'unreachable') failLoading('network');
    else {
      ensureLoading(location.pathname);
      // 주소로 바로 들어온 전시관: 받아 온 자료로 입장 화면을 채운다 (볼 수 있다는 것이 확인된 뒤다)
      if (routeGallery) fillPoster(routeGallery);
    }
  }, [routeScene, routeGallery, location.pathname]);

  useEffect(() => {
    setNavigator((path) => navigate(path));
  }, [navigate]);

  const authReady = useAuth((s) => s.ready);
  // 로그인 상태 확인이 끝났다 (첫 로딩의 한 단계)
  useEffect(() => {
    if (authReady) reportAppTask('session');
  }, [authReady]);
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

  let label = '길을 잃었어요';
  if (route.scene === 'plaza') label = '메인 광장';
  else if (route.scene === 'street') label = route.category.streetName;
  else if (route.scene === 'gallery') label = route.gallery.title;
  else if (route.scene === 'loading') label = '전시관 찾는 중';
  else if (route.scene === 'revoked') label = '볼 수 없는 전시관';
  else if (route.scene === 'unreachable') label = '전시관을 불러오지 못함';

  useEffect(() => {
    document.title = route.scene === 'plaza' ? `${BRAND.nameKo} ${BRAND.nameEn}` : `${label} · ${BRAND.nameKo}`;
  }, [route.scene, label]);
  const stopped = route.scene === 'notFound' || route.scene === 'revoked' || route.scene === 'unreachable';

  return (
    <div className={decorating ? 'app decorating' : 'app'} aria-busy={busy}>
      {/* 로딩 화면이 덮고 있는 동안 아래 화면은 보조 기술·키보드 초점에서도 빠진다 (inert) */}
      <div className="stage" ref={stage} inert={busy}>
        <SceneBoundary>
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
            // 렌더러가 만들어졌다 (첫 로딩의 한 단계). 장면이 실제로 그려진 것은 장면의 SceneReady 가 알린다
            reportAppTask('renderer');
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
        </SceneBoundary>
      </div>

      <Hud locationLabel={label} gallery={route.scene === 'gallery' ? route.gallery : null} touch={touch} />
      {/* 위에서 보기에서는 화면을 끌어서 옮기므로 조이스틱을 치운다 */}
      {touch && !stopped && decorView !== 'top' && <Joystick />}
      <Panels gallery={route.scene === 'gallery' ? route.gallery : null} />
      <Lightbox />

      {/* 로딩·전환·오류 화면은 한 곳에서 (전시관 포스터, 거리 이름, 짧은 페이드, 오류와 다시 시도) */}
      <LoadingLayer />
    </div>
  );
}
