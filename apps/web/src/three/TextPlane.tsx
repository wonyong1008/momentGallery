import { useEffect, useMemo } from 'react';
import type { ThreeElements } from '@react-three/fiber';
import { makeTextTexture, type TextTextureOptions } from './textTexture';

type Props = Omit<ThreeElements['mesh'], 'args'> & {
  /** 월드 단위 크기 */
  size: [number, number];
  text: Omit<TextTextureOptions, 'width' | 'height'> & { pxPerUnit?: number };
};

/** 글자가 적힌 평면 (간판·안내판·작품 명패) */
export function TextPlane({ size, text, ...rest }: Props) {
  const key = JSON.stringify(text) + size.join('x');
  const texture = useMemo(() => {
    const ppu = text.pxPerUnit ?? 128;
    return makeTextTexture({ ...text, width: Math.round(size[0] * ppu), height: Math.round(size[1] * ppu) });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  useEffect(() => () => texture.dispose(), [texture]);

  return (
    <mesh {...rest} userData={{ text: text.lines }}>
      <planeGeometry args={size} />
      <meshBasicMaterial map={texture} transparent toneMapped={false} />
    </mesh>
  );
}
