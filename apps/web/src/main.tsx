import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { App } from './App';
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

if (hasWebGL()) {
  root.render(
    <StrictMode>
      <BrowserRouter>
        <App />
      </BrowserRouter>
    </StrictMode>,
  );
} else {
  root.render(
    <div className="not-found">
      <h1>3D 화면을 표시할 수 없습니다</h1>
      <p>이 브라우저 또는 기기에서 WebGL 을 사용할 수 없습니다. 최신 브라우저에서 하드웨어 가속을 켜고 다시 시도해 주세요.</p>
    </div>,
  );
}

// 개발 모드에서만: 브라우저 콘솔·자동 검증에서 게임 상태를 들여다볼 수 있게 한다.
if (import.meta.env.DEV) {
  void Promise.all([import('./three/Player'), import('./game/input'), import('./store')]).then(([player, inputModule, store]) => {
    Object.assign(window, { __gt: { player: player.playerPosition, input: inputModule.input, store: store.useGame } });
  });
}
