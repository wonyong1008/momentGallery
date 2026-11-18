import { useLayoutEffect, useRef, type ReactNode } from 'react';
import * as THREE from 'three';

export interface InstanceItem {
  x: number;
  z: number;
  y?: number;
  rotY?: number;
  /** 균등 배율, 또는 [x, y, z] 배율 */
  scale?: number | [number, number, number];
  /** 인스턴스별 색 (재질 색에 곱해진다) */
  color?: string;
}

const dummy = new THREE.Object3D();
const color = new THREE.Color();

interface Props {
  items: readonly InstanceItem[];
  children: ReactNode;
  castShadow?: boolean;
  receiveShadow?: boolean;
}

/** 같은 지오메트리·재질을 여러 곳에 그릴 때 드로우콜 1번으로 처리한다 (나무, 가로등 등). */
export function Instanced({ items, children, castShadow, receiveShadow }: Props) {
  const ref = useRef<THREE.InstancedMesh>(null);

  useLayoutEffect(() => {
    const mesh = ref.current;
    if (!mesh) return;
    items.forEach((it, i) => {
      dummy.position.set(it.x, it.y ?? 0, it.z);
      dummy.rotation.set(0, it.rotY ?? 0, 0);
      if (Array.isArray(it.scale)) dummy.scale.set(...it.scale);
      else dummy.scale.setScalar(it.scale ?? 1);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
      if (it.color) mesh.setColorAt(i, color.set(it.color));
    });
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingSphere();
  }, [items]);

  if (items.length === 0) return null;
  return (
    <instancedMesh ref={ref} args={[undefined, undefined, items.length]} castShadow={castShadow} receiveShadow={receiveShadow}>
      {children}
    </instancedMesh>
  );
}
