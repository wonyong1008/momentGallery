import { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { Canvas } from '@react-three/fiber';
import { PerformanceMonitor } from '@react-three/drei';
import { getCategory } from './data/categories';
import { getGallery } from './data/galleries';
import type { Category, Gallery } from './data/types';
import { useKeyboard, useLookControls } from './game/controls';
import { setNavigator } from './game/nav';
import { isTouch, quality } from './game/quality';
import { GalleryScene } from './scenes/GalleryScene';
import { PlazaScene } from './scenes/PlazaScene';
import { StreetScene } from './scenes/StreetScene';
import { useGame } from './store';
import { Hud } from './ui/Hud';
import { Joystick } from './ui/Joystick';
import { Lightbox } from './ui/Lightbox';
import { Panels } from './ui/Panels';

type Route =
  | { scene: 'plaza' }
  | { scene: 'street'; category: Category }
  | { scene: 'gallery'; gallery: Gallery }
  | { scene: 'notFound' };

function parseRoute(pathname: string): Route {
  const parts = pathname.split('/').filter(Boolean);
  if (parts.length === 0) return { scene: 'plaza' };
  if (parts.length === 2 && parts[0] === 'street') {
    const category = getCategory(parts[1]);
    if (category) return { scene: 'street', category };
  }
  if (parts.length === 2 && parts[0] === 'gallery') {
    const gallery = getGallery(decodeURIComponent(parts[1]));
    // 비공개 전시관은 존재 여부도 드러내지 않는다 (소유자 확인은 Phase 4 에서 추가).
    if (gallery?.isPublic) return { scene: 'gallery', gallery };
  }
  return { scene: 'notFound' };
}


export function App() {
  const location = useLocation();
  const navigate = useNavigate();
  const stage = useRef<HTMLDivElement>(null);
  const touch = isTouch;
  // 모바일은 픽셀 밀도를 낮게 제한하고, 프레임이 떨어지면 더 낮춘다.
  const [maxDpr, setMaxDpr] = useState(quality.maxDpr);
  // 첫 화면이 그려질 때까지 로딩 화면을 보여준다.
  const [booted, setBooted] = useState(false);
  const fading = useGame((s) => s.fading);
  const route = useMemo(() => parseRoute(location.pathname), [location.pathname]);

  useKeyboard();
  useLookControls(stage);

  useEffect(() => {
    setNavigator((path) => navigate(path));
  }, [navigate]);

  // 장면이 바뀐 뒤 화면을 다시 밝힌다.
  useEffect(() => {
    const t = window.setTimeout(() => useGame.getState().setFading(false), 140);
    return () => window.clearTimeout(t);
  }, [location.pathname]);

  let label = '길을 잃었어요';
  if (route.scene === 'plaza') label = '메인 광장';
  else if (route.scene === 'street') label = route.category.streetName;
  else if (route.scene === 'gallery') label = route.gallery.title;

  useEffect(() => {
    document.title = route.scene === 'plaza' ? 'Gallery Town' : `${label} · Gallery Town`;
  }, [route.scene, label]);

  return (
    <div className="app">
      <div className="stage" ref={stage}>
        <Canvas
          dpr={[1, maxDpr]}
          shadows={quality.shadows ? 'percentage' : false}
          camera={{ fov: 55, near: 0.1, far: 5000, position: [0, 6, 22] }}
          gl={{ antialias: !touch, powerPreference: 'high-performance' }}
          onCreated={({ gl }) => {
            // 개발 모드에서만: 드로우콜·삼각형 수를 콘솔에서 확인할 수 있게 한다 (__gl.info.render)
            if (import.meta.env.DEV) Object.assign(window, { __gl: gl });
            // 셰이더 컴파일과 첫 프레임이 끝난 뒤 로딩 화면을 걷는다.
            window.setTimeout(() => setBooted(true), 350);
          }}
        >
          <PerformanceMonitor onDecline={() => setMaxDpr(1)} />
          <Suspense fallback={null}>
            {/* key 를 경로로 두어 장면이 바뀔 때 이전 장면의 리소스를 모두 해제한다. */}
            {route.scene === 'plaza' && <PlazaScene key="plaza" />}
            {route.scene === 'street' && <StreetScene key={location.pathname} category={route.category} />}
            {route.scene === 'gallery' && <GalleryScene key={location.pathname} gallery={route.gallery} />}
          </Suspense>
        </Canvas>
      </div>

      <Hud locationLabel={label} gallery={route.scene === 'gallery' ? route.gallery : null} touch={touch} />
      {touch && route.scene !== 'notFound' && <Joystick />}
      <Panels />
      <Lightbox />

      {route.scene === 'notFound' && (
        <div className="not-found">
          <h1>전시관을 찾을 수 없습니다</h1>
          <p>주소가 잘못되었거나 비공개 전시관입니다.</p>
          <Link to="/">메인 광장으로 가기</Link>
        </div>
      )}

      <div className={fading ? 'fade on' : 'fade'} aria-hidden />
      <div className={booted || route.scene === 'notFound' ? 'boot done' : 'boot'} aria-hidden={booted}>
        <strong>Gallery Town</strong>
        <p>광장을 준비하고 있어요</p>
        <i />
      </div>
    </div>
  );
}
