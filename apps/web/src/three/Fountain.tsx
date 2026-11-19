import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { Instanced, type InstanceItem } from './Instanced';
import { patternTexture, waterfallTexture } from './proceduralTextures';

const WATER = { color: '#74cdee', emissive: '#2f9fd0', emissiveIntensity: 0.35, roughness: 0.12, metalness: 0.15 } as const;
const JET_COUNT = 8;

const lathe = (profile: number[][], segments: number) =>
  new THREE.LatheGeometry(
    profile.map(([r, y]) => new THREE.Vector2(r, y)),
    segments,
  );

/**
 * 광장 한가운데의 3단 분수. radius 는 맨 아래 수조의 반지름(충돌 범위와 같다).
 * 돌은 지오메트리 하나, 물은 수면·물줄기·떨어지는 물막으로 나누어 그린다.
 */
export function Fountain({ radius }: { radius: number }) {
  const ripples = useRef<(THREE.Mesh | null)[]>([]);
  const fall = waterfallTexture();
  useFrame(({ clock }) => {
    const t = clock.elapsedTime;
    ripples.current.forEach((m, i) => {
      if (!m) return;
      const k = (t * 0.35 + i / 3) % 1;
      m.scale.setScalar(1.9 + k * 1.25);
      (m.material as THREE.MeshBasicMaterial).opacity = 0.5 * (1 - k);
    });
    // 물막의 무늬를 아래로 흘려 떨어지는 것처럼 보이게 한다
    fall.offset.y = (t * 0.9) % 1;
  });

  const geo = useMemo(() => {
    const R = radius;
    const stone = mergeGeometries([
      // 수조: 바깥 몰딩 → 둥근 테두리 → 안쪽 벽
      lathe(
        [
          [R + 0.2, 0],
          [R + 0.2, 0.14],
          [R + 0.06, 0.2],
          [R + 0.02, 0.6],
          [R + 0.14, 0.68],
          [R + 0.14, 0.8],
          [R, 0.86],
          [R - 0.3, 0.86],
          [R - 0.42, 0.78],
          [R - 0.42, 0.4],
        ],
        48,
      ),
      // 아랫단 받침과 넓은 접시
      lathe(
        [
          [0.95, 0.4],
          [0.9, 0.7],
          [0.6, 0.86],
          [0.42, 1.2],
          [0.5, 1.5],
          [0.38, 1.72],
          [0.7, 1.9],
          [1.5, 2.08],
          [1.74, 2.22],
          [1.7, 2.3],
          [1.52, 2.24],
          [0.6, 2.06],
        ],
        28,
      ),
      // 윗단 받침과 작은 접시
      lathe(
        [
          [0.4, 2.06],
          [0.26, 2.4],
          [0.34, 2.7],
          [0.24, 2.92],
          [0.5, 3.08],
          [0.9, 3.2],
          [1.0, 3.32],
          [0.96, 3.38],
          [0.84, 3.32],
          [0.3, 3.2],
        ],
        24,
      ),
      // 꼭대기 장식
      lathe(
        [
          [0.22, 3.2],
          [0.14, 3.5],
          [0.24, 3.66],
          [0.16, 3.84],
          [0.001, 3.92],
        ],
        14,
      ),
    ])!;
    const water = mergeGeometries([
      new THREE.CircleGeometry(R - 0.42, 48).rotateX(-Math.PI / 2).translate(0, 0.7, 0),
      new THREE.CircleGeometry(1.56, 28).rotateX(-Math.PI / 2).translate(0, 2.2, 0),
      new THREE.CircleGeometry(0.86, 24).rotateX(-Math.PI / 2).translate(0, 3.3, 0),
    ])!;
    const sheets = mergeGeometries([new THREE.CylinderGeometry(1.7, 1.86, 1.52, 32, 1, true).translate(0, 1.46, 0), new THREE.CylinderGeometry(0.96, 1.06, 1.12, 24, 1, true).translate(0, 2.76, 0)])!;
    // 수조 가장자리에서 가운데로 뿜는 물줄기 한 가닥
    const arc = new THREE.QuadraticBezierCurve3(new THREE.Vector3(R - 0.8, 0.72, 0), new THREE.Vector3(R - 1.25, 2.5, 0), new THREE.Vector3(1.95, 0.72, 0));
    const jet = new THREE.TubeGeometry(arc, 10, 0.035, 5, false);
    const spout = new THREE.CylinderGeometry(0.012, 0.05, 0.5, 6).translate(0, 4.14, 0);
    return { stone, water, sheets, jet, spout };
  }, [radius]);
  useEffect(() => () => Object.values(geo).forEach((g) => g.dispose()), [geo]);

  const jets = useMemo<InstanceItem[]>(() => Array.from({ length: JET_COUNT }, (_, i) => ({ x: 0, z: 0, rotY: (i / JET_COUNT) * Math.PI * 2 + 0.2 })), []);

  return (
    <group>
      <mesh geometry={geo.stone} castShadow receiveShadow>
        <meshStandardMaterial color="#efe3d2" map={patternTexture('speckle', 8, 2)} roughness={0.85} />
      </mesh>
      <mesh geometry={geo.water}>
        <meshStandardMaterial {...WATER} />
      </mesh>
      {[0, 1, 2].map((i) => (
        <mesh
          key={i}
          ref={(m) => {
            ripples.current[i] = m;
          }}
          position-y={0.715}
          rotation-x={-Math.PI / 2}
        >
          <ringGeometry args={[0.95, 1, 40]} />
          <meshBasicMaterial color="#ffffff" transparent opacity={0.4} depthWrite={false} />
        </mesh>
      ))}
      {/* 단마다 흘러내리는 물막 */}
      <mesh geometry={geo.sheets}>
        <meshBasicMaterial map={fall} color="#e4f6ff" transparent opacity={0.7} side={THREE.DoubleSide} depthWrite={false} />
      </mesh>
      <Instanced items={jets}>
        <primitive object={geo.jet} attach="geometry" />
        <meshBasicMaterial color="#e9f8ff" transparent opacity={0.7} depthWrite={false} />
      </Instanced>
      <mesh geometry={geo.spout}>
        <meshBasicMaterial color="#e9f8ff" transparent opacity={0.75} depthWrite={false} />
      </mesh>
    </group>
  );
}
