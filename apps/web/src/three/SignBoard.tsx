import { useEffect, useMemo } from 'react';
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { signBoardParts, type SignBoardSpec, type SignBox } from '../game/signboard';
import { makeTextTexture, type TextTextureOptions } from './textTexture';

interface Props {
  spec: SignBoardSpec;
  text: Omit<TextTextureOptions, 'width' | 'height'> & { pxPerUnit?: number };
  /** 뒷면에도 같은 글자를 붙인다 (어느 쪽에서 다가와도 읽을 수 있게) */
  doubleSided?: boolean;
  /** 지지대·판과 지붕의 색 */
  wood?: string;
  roof?: string;
}

function boxGeometry(b: SignBox, color: THREE.Color): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(b.w, b.h, b.d).toNonIndexed();
  if (b.tilt) g.rotateZ(b.tilt);
  g.translate(b.x, b.y, b.z);
  const n = g.getAttribute('position').count;
  const colors = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) colors.set([color.r, color.g, color.b], i * 3);
  g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return g;
}

/**
 * 세워 둔 안내판: 양옆 지지대 사이에 판을 끼우고 위에 작은 지붕을 얹는다. 치수는 game/signboard.ts.
 * 나무 부분은 지오메트리 하나(드로우콜 1번)이고, 글자 면은 양면이어도 텍스처 하나를 함께 쓴다.
 * 원점은 판 가운데 아래의 바닥, 정면은 로컬 +Z.
 */
export function SignBoard({ spec, text, doubleSided = false, wood = '#6b5a45', roof = '#8a5a3c' }: Props) {
  const parts = useMemo(() => signBoardParts(spec), [spec]);
  const frame = useMemo(() => {
    const woodColor = new THREE.Color(wood);
    const pieces = [
      boxGeometry(parts.board, woodColor.clone().multiplyScalar(0.92)),
      ...parts.posts.map((p) => boxGeometry(p, woodColor)),
      boxGeometry(parts.beam, woodColor),
      ...parts.roof.map((r) => boxGeometry(r, new THREE.Color(roof))),
    ];
    const merged = mergeGeometries(pieces)!;
    pieces.forEach((p) => p.dispose());
    return merged;
  }, [parts, wood, roof]);
  useEffect(() => () => frame.dispose(), [frame]);

  const key = JSON.stringify(text) + `${parts.text.w}x${parts.text.h}`;
  const texture = useMemo(() => {
    const ppu = text.pxPerUnit ?? 128;
    return makeTextTexture({ ...text, width: Math.round(parts.text.w * ppu), height: Math.round(parts.text.h * ppu) });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  useEffect(() => () => texture.dispose(), [texture]);

  return (
    <>
      <mesh geometry={frame} castShadow>
        <meshStandardMaterial vertexColors roughness={0.9} />
      </mesh>
      {(doubleSided ? [1, -1] : [1]).map((side) => (
        <mesh key={side} position={[0, parts.text.y, side * parts.text.z]} rotation-y={side === 1 ? 0 : Math.PI} userData={{ text: text.lines }}>
          <planeGeometry args={[parts.text.w, parts.text.h]} />
          <meshBasicMaterial map={texture} transparent toneMapped={false} />
        </mesh>
      ))}
    </>
  );
}
