import * as THREE from 'three';
import { glowTexture, patternTexture } from './proceduralTextures';
import { TextPlane } from './TextPlane';

interface Props {
  x: number;
  z: number;
  rotY: number;
  label: string;
  sub?: string;
  color: string;
}

/** 거리 입구 아치. 양쪽 기둥 사이로 지나다닌다. */
export function Gate({ x, z, rotY, label, sub, color }: Props) {
  const glow = glowTexture();
  const sign = { lines: sub ? [label, sub] : [label], color: '#ffffff', fontSize: sub ? 62 : 80, subScale: 0.46, subColor: '#ffffffd0' };
  return (
    <group position={[x, 0, z]} rotation-y={rotY}>
      {[-3.2, 3.2].map((px) => (
        <group key={px} position-x={px}>
          <mesh position-y={0.3} castShadow>
            <boxGeometry args={[1.35, 0.6, 1.35]} />
            <meshStandardMaterial color="#a89f90" map={patternTexture('tiles', 1, 0.5)} roughness={1} />
          </mesh>
          <mesh position-y={2.6} castShadow receiveShadow>
            <boxGeometry args={[1, 4, 1]} />
            <meshStandardMaterial color="#efe6d6" map={patternTexture('speckle', 1, 3)} roughness={0.95} />
          </mesh>
          <mesh position-y={4.72} castShadow>
            <boxGeometry args={[1.3, 0.26, 1.3]} />
            <meshStandardMaterial color="#a89f90" roughness={1} />
          </mesh>
          {/* 기둥 위 등 */}
          <mesh position-y={5.12}>
            <sphereGeometry args={[0.3, 12, 10]} />
            <meshBasicMaterial color="#ffe6a8" toneMapped={false} />
          </mesh>
          <sprite position-y={5.12} scale={[2.6, 2.6, 1]}>
            <spriteMaterial map={glow} color="#ffd98a" transparent opacity={0.5} depthWrite={false} blending={THREE.AdditiveBlending} />
          </sprite>
          {/* 주제 색 깃발 */}
          {[-0.52, 0.52].map((pz) => (
            <mesh key={pz} position={[0, 3, pz]} rotation-y={pz < 0 ? Math.PI : 0}>
              <planeGeometry args={[0.66, 1.9]} />
              <meshStandardMaterial color={color} roughness={0.9} />
            </mesh>
          ))}
        </group>
      ))}
      {/* 아치 */}
      <mesh position-y={4.72} scale={[1, 0.55, 1]} castShadow>
        <torusGeometry args={[3.2, 0.3, 10, 28, Math.PI]} />
        <meshStandardMaterial color={color} roughness={0.7} />
      </mesh>
      {/* 간판 (앞뒤 양면): 양쪽 기둥에 물려 있는 가로판. 기둥 안쪽 면(±2.7)보다 조금 길게 해 기둥에 닿게 한다 */}
      <mesh position-y={4.55} castShadow>
        <boxGeometry args={[5.5, 1.35, 0.2]} />
        <meshStandardMaterial color={color} roughness={0.8} />
      </mesh>
      <TextPlane position={[0, 4.55, 0.11]} size={[4.7, 1.2]} text={sign} />
      <TextPlane position={[0, 4.55, -0.11]} rotation-y={Math.PI} size={[4.7, 1.2]} text={sign} />
    </group>
  );
}
