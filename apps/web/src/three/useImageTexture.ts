import { useEffect, useState } from 'react';
import * as THREE from 'three';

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

export interface ImageTexture {
  texture: THREE.Texture;
  aspect: number;
}

/**
 * 이미지 URL 을 텍스처로 불러온다. 컴포넌트가 사라지면 텍스처를 dispose 해서
 * 전시관을 드나들 때 GPU 메모리가 쌓이지 않게 한다. 로딩 중·실패 시에는 null.
 */
export function useImageTexture(url: string | null, maxSize = MAX_TEXTURE_SIZE): ImageTexture | null {
  const [state, setState] = useState<ImageTexture | null>(null);

  useEffect(() => {
    if (!url) return;
    let cancelled = false;
    let loaded: THREE.Texture | null = null;
    loader.load(
      url,
      (tex) => {
        if (cancelled) {
          tex.dispose();
          return;
        }
        const img = tex.image as HTMLImageElement;
        const aspect = (img.naturalWidth || img.width || 4) / (img.naturalHeight || img.height || 3);
        (tex as THREE.Texture<TexImageSource>).image = downscale(img, maxSize);
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.anisotropy = 4;
        tex.needsUpdate = true;
        loaded = tex;
        setState({ texture: tex, aspect });
      },
      undefined,
      () => {
        if (!cancelled) setState(null);
      },
    );
    return () => {
      cancelled = true;
      loaded?.dispose();
      setState(null);
    };
  }, [url, maxSize]);

  return state;
}
