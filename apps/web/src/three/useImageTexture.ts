import { useEffect, useState } from 'react';
import { useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { artworkImageUrl, hasImageVariants, VIDEO_THUMB_MIN_WIDTH, youtubeThumbUrl } from '@gallery-town/shared';
import { beginAssetLoad } from '../game/assetLoads';
import { playerPosition } from '../game/playerState';

const loader = new THREE.TextureLoader();
/** 사진 텍스처의 긴 변 최대 크기. 이보다 큰 이미지는 줄여서 GPU 메모리를 아낀다. */
const MAX_TEXTURE_SIZE = 1024;

function downscale(image: HTMLImageElement, maxSize: number): HTMLImageElement | HTMLCanvasElement {
  const w = image.naturalWidth || image.width;
  const h = image.naturalHeight || image.height;
  const scale = Math.min(1, maxSize / Math.max(w, h));
  if (scale >= 1) return image;
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(w * scale);
  canvas.height = Math.round(h * scale);
  canvas.getContext('2d')!.drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvas;
}

/** 받아 보니 기대한 그림이 아니었던 주소 (큰 썸네일이 없는 영상). 가까이 올 때마다 다시 받지 않게 기억해 둔다 */
const unusable = new Set<string>();

export interface ImageTexture {
  texture: THREE.Texture;
  aspect: number;
}

/**
 * 이미지 URL 을 텍스처로 불러온다. 컴포넌트가 사라지면 텍스처를 dispose 해서
 * 전시관을 드나들 때 GPU 메모리가 쌓이지 않게 한다. 로딩 중·실패 시에는 null.
 */
export function useImageTexture(url: string | null, maxSize = MAX_TEXTURE_SIZE, minWidth = 0): ImageTexture | null {
  const [state, setState] = useState<ImageTexture | null>(null);

  useEffect(() => {
    if (!url || unusable.has(url)) return;
    let cancelled = false;
    let loaded: THREE.Texture | null = null;
    // 받는 중인 그림 수 (로딩 화면이 "그림이 다 왔는지"를 여기서 안다)
    const settle = beginAssetLoad();
    loader.load(
      url,
      (tex) => {
        settle();
        if (cancelled) {
          tex.dispose();
          return;
        }
        const img = tex.image as HTMLImageElement;
        // 기대한 그림이 아니면 버린다 (YouTube 는 큰 썸네일이 없는 영상에 120px 짜리 빈 그림을 준다)
        if (minWidth > 0 && (img.naturalWidth || img.width) < minWidth) {
          unusable.add(url);
          tex.dispose();
          return;
        }
        // 같은 사진의 크기별 파일은 반올림 때문에 비율이 조금씩 다르다. 액자 크기가 흔들리지 않게 소수 둘째 자리까지만 쓴다
        const aspect = Math.round(((img.naturalWidth || img.width || 4) / (img.naturalHeight || img.height || 3)) * 100) / 100;
        (tex as THREE.Texture<TexImageSource>).image = downscale(img, maxSize);
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.anisotropy = 4;
        tex.needsUpdate = true;
        loaded = tex;
        setState({ texture: tex, aspect });
      },
      undefined,
      () => {
        settle();
        if (minWidth > 0) unusable.add(url);
        if (!cancelled) setState(null);
      },
    );
    return () => {
      cancelled = true;
      loaded?.dispose();
      setState(null);
    };
  }, [url, maxSize, minWidth]);

  return state;
}

/**
 * 액자에서 이 거리(m) 안으로 들어오면 큰 파일을 불러오고, 더 멀어지면 내려놓는다 (경계에서 오락가락하지 않게 두 값을 둔다).
 * 거리는 내 캐릭터와 카메라 중 가까운 쪽에서 잰다 — 카메라는 캐릭터 뒤로 물러나 있어, 작품 앞에 서 있어도 카메라는 멀다.
 */
const DETAIL_NEAR = 8;
const DETAIL_FAR = 10.5;

/**
 * 벽에 건 액자의 텍스처. 크기별 파일이 있는 작품(운영자 전시의 사진)은 먼저 작은 파일(긴 변 360px)을 보여 주고,
 * 내 캐릭터나 카메라가 가까이 오면 큰 파일로 바꾼다. 멀어지면 큰 텍스처를 dispose 해 GPU 메모리를 돌려준다.
 * 방 안의 모든 작품을 큰 해상도로 한꺼번에 올리지 않기 위함이다. 크기별 파일이 없는 이미지는 그대로 한 번만 불러온다.
 * @param at 액자의 위치
 * @param detail 가까이서 쓸 텍스처의 긴 변 최대 크기 (작은 액자는 작게)
 * @param sharp 가까이서 가장 큰 파일(크게 보기용)을 쓸지 — 벽 하나를 채우는 메인 작품
 * @param videoId YouTube 영상 작품이면 그 영상 ID. 영상 액자는 YouTube 의 썸네일만 그린다 — 멀리서는 320×180,
 *   가까이서는 1280×720 (없는 영상은 작은 것을 그대로 둔다). 플레이어(iframe)는 3D 장면에 만들지 않는다 (D-122)
 */
export function useFrameTexture(imageUrl: string, at: { x: number; y: number; z: number }, detail: number, sharp = false, videoId?: string): ImageTexture | null {
  const lod = videoId !== undefined || hasImageVariants(imageUrl);
  const camera = useThree((s) => s.camera);
  const [near, setNear] = useState(false);
  const { x, y, z } = at;
  useEffect(() => {
    if (!lod) return;
    const check = () => {
      const d = Math.min(Math.hypot(camera.position.x - x, camera.position.y - y, camera.position.z - z), Math.hypot(playerPosition.x - x, playerPosition.z - z));
      setNear((was) => (was ? d < DETAIL_FAR : d < DETAIL_NEAR));
    };
    // 장면이 막 열렸을 때는 캐릭터가 아직 시작 자리에 놓이기 전이다. 첫 판단은 조금 뒤에 한다 (그 사이에는 작은 파일이 보인다)
    const timer = window.setInterval(check, 400);
    return () => window.clearInterval(timer);
  }, [lod, camera, x, y, z]);
  const base = useImageTexture(videoId ? youtubeThumbUrl(videoId, 'thumb') : lod ? artworkImageUrl(imageUrl, 'thumb') : imageUrl, lod ? 512 : detail);
  const closeUrl = !lod || !near ? null : videoId ? youtubeThumbUrl(videoId, 'full') : artworkImageUrl(imageUrl, sharp ? 'full' : 'texture');
  const close = useImageTexture(closeUrl, detail, videoId ? VIDEO_THUMB_MIN_WIDTH : 0);
  return close ?? base;
}
