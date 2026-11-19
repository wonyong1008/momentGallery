import { useEffect, useState } from 'react';
import type * as THREE from 'three';
import { useQuality } from '../store';
import { patternTexture, photoTexture, type PatternKind, type PhotoTextureName } from './proceduralTextures';

export interface Surface {
  /** 사진 재질(CC0). 품질 '낮음'에서는 쓰지 않는다 */
  photo?: PhotoTextureName;
  /** 사진 재질 한 장이 덮는 길이(m) */
  photoTile?: number;
  /** 사진이 없거나 아직 받는 중일 때 쓰는 코드로 그린 무늬와 한 장이 덮는 길이(m) */
  pattern: PatternKind;
  patternTile: number;
}

const round = (n: number) => Math.max(0.5, Math.round(n * 2) / 2);

/**
 * 바닥·벽 재질의 텍스처를 고른다. 면의 크기(m)에 맞춰 반복 횟수를 정하므로 벽 길이가 달라도 무늬 크기가 같다.
 * 사진 재질은 처음 쓸 때 내려받고, 그동안은 무늬로 대신한다.
 */
export function useSurface(surface: Surface, width: number, height: number): { map: THREE.Texture; isPhoto: boolean } {
  const usePhoto = useQuality().photoTextures && surface.photo !== undefined;
  const tile = surface.photoTile ?? surface.patternTile;
  const px = round(width / tile);
  const py = round(height / tile);
  const [photo, setPhoto] = useState<THREE.Texture | null>(null);

  useEffect(() => {
    if (!usePhoto || !surface.photo) {
      setPhoto(null);
      return;
    }
    let alive = true;
    const ready = photoTexture(surface.photo, px, py, (tex) => {
      if (alive) setPhoto(tex);
    });
    setPhoto(ready);
    return () => {
      alive = false;
    };
  }, [usePhoto, surface.photo, px, py]);

  if (photo) return { map: photo, isPhoto: true };
  return { map: patternTexture(surface.pattern, round(width / surface.patternTile), round(height / surface.patternTile)), isPhoto: false };
}
