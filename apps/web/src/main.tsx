import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { createBrowserRouter, RouterProvider } from 'react-router-dom';
import { App } from './App';
import { dismissSplash } from './ui/loading/splash';
import './styles.css';

function hasWebGL(): boolean {
  try {
    const canvas = document.createElement('canvas');
    return Boolean(canvas.getContext('webgl2') || canvas.getContext('webgl'));
  } catch {
    return false;
  }
}

const root = createRoot(document.getElementById('root')!);
// 주소 해석은 App 이 직접 한다 (경로 = 장면). 데이터 라우터를 쓰는 이유는 이동을 붙잡아 둘 수 있어서다:
// 꾸미기 모드에서 저장하지 않은 변경이 있을 때 뒤로 가기·다른 장면으로 가기를 막고 먼저 묻는다 (ui/DecoratePanel 의 useBlocker).
// 관리자 화면(/admin)은 3D 캔버스 없이 따로 그리고, 필요할 때만 코드를 받는다 (관람 화면의 번들을 키우지 않는다)
const router = createBrowserRouter([
  { path: '/admin/*', lazy: async () => ({ Component: (await import('./admin/AdminApp')).AdminApp }) },
  { path: '*', element: <App /> },
]);

if (hasWebGL()) {
  root.render(
    <StrictMode>
      <RouterProvider router={router} />
    </StrictMode>,
  );
} else {
  dismissSplash();
  root.render(
    <div className="load-error">
      <h1>3D 화면을 표시할 수 없습니다</h1>
      <p>이 브라우저 또는 기기에서 WebGL 을 사용할 수 없습니다. 최신 브라우저에서 하드웨어 가속을 켜고 다시 시도해 주세요.</p>
    </div>,
  );
}

// 개발 모드에서만: 브라우저 콘솔·자동 검증에서 게임 상태를 들여다볼 수 있게 한다.
if (import.meta.env.DEV) {
  void Promise.all([import('./three/Player'), import('./game/input'), import('./store')]).then(([player, inputModule, store]) => {
    Object.assign(window, { __gt: { player: player.playerPosition, input: inputModule.input, store: store.useGame } });
    // 성능 측정: 약 2.5초 동안의 평균 FPS 와 렌더러 통계, 장면이 쓰는 텍스처의 추정 GPU 메모리(MB)
    Object.assign(window, {
      // 글자 면 점검: 잘린 글자와, 여러 시점에서 다른 물체에 가리는 간판·안내판·명패를 찾는다 (dev/textAudit.ts)
      __audit: async (opts?: import('./dev/textAudit').TextAuditOptions) => {
        const { auditTexts } = await import('./dev/textAudit');
        return auditTexts((window as unknown as { __scene: import('three').Scene }).__scene, opts);
      },
      __perf: async () => {
        const w = window as unknown as { __gl: import('three').WebGLRenderer; __scene: import('three').Scene };
        const fps = await new Promise<number | string>((resolve) => {
          let n = 0;
          const t0 = performance.now();
          const tick = () => {
            n++;
            const dt = performance.now() - t0;
            if (dt >= 2500) resolve(Math.round((n / dt) * 10000) / 10);
            else requestAnimationFrame(tick);
          };
          requestAnimationFrame(tick);
          window.setTimeout(() => resolve(`화면이 숨겨져 측정 불가 (${n}프레임)`), 6000);
        });
        const seen = new Set<string>();
        let bytes = 0;
        w.__scene.traverse((obj) => {
          const mat = (obj as import('three').Mesh).material;
          for (const m of Array.isArray(mat) ? mat : mat ? [mat] : []) {
            for (const value of Object.values(m)) {
              const tex = value as import('three').Texture | null;
              if (!tex || !tex.isTexture || seen.has(tex.source.uuid)) continue;
              seen.add(tex.source.uuid);
              const img = tex.image as { width?: number; height?: number } | undefined;
              // RGBA 8비트 + 밉맵(약 1.33배) 기준 추정
              bytes += (img?.width ?? 0) * (img?.height ?? 0) * 4 * (tex.generateMipmaps ? 1.33 : 1);
            }
          }
        });
        const info = w.__gl.info;
        const canvas = w.__gl.domElement;
        return {
          path: location.pathname,
          fps,
          drawCalls: info.render.calls,
          triangles: info.render.triangles,
          geometries: info.memory.geometries,
          textures: info.memory.textures,
          textureMB: Math.round((bytes / 1048576) * 10) / 10,
          canvas: `${canvas.width}x${canvas.height}`,
        };
      },
    });
  });
}
