import { useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { assetLoadCounts, assetProgress } from '../game/assetLoads';
import { IMAGE_WAIT_MS } from '../game/loading';
import { reportTask } from '../loadingState';

/** 장면을 만든 뒤 이만큼의 프레임이 그려지면 "첫 화면이 그려졌다"로 본다 (첫 프레임에서 셰이더를 컴파일한다) */
const SETTLE_FRAMES = 3;

/**
 * 장면이 실제로 준비된 것을 로딩 상태에 알린다 (D-179). 장면마다 하나씩 둔다 (Canvas 안).
 * ① 자료가 왔다(`ready`) → ② 그 뒤 몇 프레임이 실제로 그려졌다 → ③ 받는 중인 그림 텍스처가 없다 — 차례로 알리고 멈춘다.
 * 시간으로 짐작하지 않는다. 다만 그림은 IMAGE_WAIT_MS 까지만 기다린다 (그림 하나가 늦는다고 입장을 붙잡지 않는다).
 * @param sceneKey 이 장면의 열쇠 (game/loading 의 sceneKeyOf). 다른 장면으로 가는 로딩에는 섞이지 않는다
 * @param ready 장면에 필요한 자료를 받았는지 (거리는 건물 구성, 첫 화면의 광장은 대표 전시관)
 */
export function SceneReady({ sceneKey, ready = true }: { sceneKey: string; ready?: boolean }) {
  const stage = useRef<'data' | 'frames' | 'images' | 'done'>('data');
  const frames = useRef(0);
  const since = useRef(assetLoadCounts());
  const imagesFrom = useRef(0);
  const lastFraction = useRef(-1);

  useFrame(() => {
    if (stage.current === 'done' || !ready) return;
    if (stage.current === 'data') {
      reportTask(sceneKey, 'data');
      stage.current = 'frames';
      frames.current = 0;
      return;
    }
    if (stage.current === 'frames') {
      if (++frames.current < SETTLE_FRAMES) return;
      reportTask(sceneKey, 'scene');
      stage.current = 'images';
      imagesFrom.current = performance.now();
      return;
    }
    const { fraction, idle } = assetProgress(since.current);
    if (idle || performance.now() - imagesFrom.current > IMAGE_WAIT_MS) {
      reportTask(sceneKey, 'images');
      stage.current = 'done';
    } else if (fraction !== lastFraction.current) {
      lastFraction.current = fraction;
      // 다 받기 전에는 1 이 되지 않게 둔다 (받는 중인 것이 남아 있다)
      reportTask(sceneKey, 'images', Math.min(0.95, fraction));
    }
  });
  return null;
}
