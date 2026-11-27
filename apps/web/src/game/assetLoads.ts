// 그림(작품·건물 표지·바닥과 벽의 사진 재질)을 받는 중인 수를 센다 (D-179).
// 텍스처를 받는 곳(three/useImageTexture, three/proceduralTextures)이 시작과 끝을 알리고,
// 로딩 화면(three/SceneReady)이 "그림이 다 왔는지"와 진행률을 여기서 읽는다 — 시간으로 짐작하지 않는다.

let started = 0;
let settled = 0;

/** 그림 하나를 받기 시작했다. 돌려준 함수를 받았을 때·실패했을 때 한 번 부른다 (두 번 불러도 한 번만 센다) */
export function beginAssetLoad(): () => void {
  started++;
  let done = false;
  return () => {
    if (done) return;
    done = true;
    settled++;
  };
}

export interface AssetLoadCounts {
  started: number;
  settled: number;
}

export function assetLoadCounts(): AssetLoadCounts {
  return { started, settled };
}

/**
 * since 뒤로 시작한 그림 가운데 끝난 비율과, 지금 받는 중인 것이 없는지.
 * 그 뒤로 시작한 것이 없으면 기다릴 것이 없다 (1, 다 끝남).
 */
export function assetProgress(since: AssetLoadCounts, now: AssetLoadCounts = assetLoadCounts()): { fraction: number; idle: boolean } {
  const idle = now.settled >= now.started;
  const begun = now.started - since.started;
  if (begun <= 0) return { fraction: 1, idle };
  return { fraction: Math.min(1, Math.max(0, (now.settled - since.settled) / begun)), idle };
}

/** 테스트용 */
export function resetAssetLoads(): void {
  started = 0;
  settled = 0;
}
