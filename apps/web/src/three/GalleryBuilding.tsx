import { useEffect, useMemo, useRef, useState } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { getCategory } from '../data/categories';
import type { Gallery } from '../data/types';
import { BUILDING } from '../game/layouts/common';
import { playerPosition } from '../game/playerState';
import { useQuality } from '../store';
import { Instanced } from './Instanced';
import { glowTexture, patternTexture } from './proceduralTextures';
import { TextPlane } from './TextPlane';
import { useImageTexture } from './useImageTexture';

interface Props {
  gallery: Gallery;
  x: number;
  z: number;
  rotY: number;
}


const W = BUILDING.width;
const D = BUILDING.depth;
const H = BUILDING.height;
const FRONT = D / 2;
const WARM_LIGHT = '#ffdf9e';
const TRIM_LIGHT = '#f6f0e4';
const TIMBER = '#5e4435';
/** 네 모서리의 목재 기둥 */
const POSTS = [-1, 1].flatMap((sx) => [-1, 1].map((sz) => ({ x: sx * (W / 2), z: sz * (D / 2), y: H / 2 })));

function shade(hex: string, factor: number): string {
  return `#${new THREE.Color(hex).multiplyScalar(factor).getHexString()}`;
}

/** 전시관 건물 외관. 원점은 건물 바닥 중심, 정면(문)은 +Z 쪽. */
export function GalleryBuilding({ gallery, x, z, rotY }: Props) {
  // 이 거리 안에 들어와야 문·창·간판·대표 이미지 같은 세부를 그린다 (멀리 있는 건물은 몸체와 지붕만).
  const DETAIL_DISTANCE = useQuality().buildingDetailDistance;
  const [detailed, setDetailed] = useState(() => Math.hypot(x - playerPosition.x, z - playerPosition.z) < DETAIL_DISTANCE);
  const tick = useRef(0);
  useFrame(() => {
    if (tick.current++ % 20 !== 0) return;
    const d = Math.hypot(x - playerPosition.x, z - playerPosition.z);
    // 경계에서 깜빡이지 않도록 들어올 때와 나갈 때 기준을 다르게 둔다.
    if (!detailed && d < DETAIL_DISTANCE) setDetailed(true);
    else if (detailed && d > DETAIL_DISTANCE + 6) setDetailed(false);
  });

  const wall = gallery.exteriorColor;
  const accent = getCategory(gallery.category)?.color ?? '#555';

  return (
    <group position={[x, 0, z]} rotation-y={rotY}>
      <mesh position-y={H / 2} castShadow receiveShadow>
        <boxGeometry args={[W, H, D]} />
        <meshStandardMaterial color={wall} map={patternTexture('speckle', 3, 2)} roughness={0.95} />
      </mesh>
      {/* 기단 */}
      <mesh position-y={0.2} receiveShadow>
        <boxGeometry args={[W + 0.3, 0.4, D + 0.3]} />
        <meshStandardMaterial color="#a89f90" map={patternTexture('tiles', 6, 0.5)} roughness={1} />
      </mesh>
      <Instanced items={POSTS} castShadow>
        <boxGeometry args={[0.34, H, 0.34]} />
        <meshStandardMaterial color={TIMBER} roughness={0.9} />
      </Instanced>
      {/* 지붕은 주제 색: 멀리서도 어떤 주제의 전시관인지 알 수 있다 */}
      <Roof style={gallery.exterior} wall={wall} roof={accent} />
      {detailed && <Facade gallery={gallery} accent={accent} />}
    </group>
  );
}

/** 삼각 지붕(박공). 삼각형 면이 ±Z 를 향하고 바닥 중심이 원점이다. */
function Gable({ w, h, d, color, shingles }: { w: number; h: number; d: number; color: string; shingles?: boolean }) {
  const geometry = useMemo(() => {
    const shape = new THREE.Shape();
    shape.moveTo(-w / 2, 0);
    shape.lineTo(w / 2, 0);
    shape.lineTo(0, h);
    shape.closePath();
    return new THREE.ExtrudeGeometry(shape, { depth: d, bevelEnabled: false }).translate(0, 0, -d / 2);
  }, [w, h, d]);
  useEffect(() => () => geometry.dispose(), [geometry]);
  return (
    <mesh geometry={geometry} castShadow>
      <meshStandardMaterial color={color} map={shingles ? patternTexture('shingles', 0.45, 0.45) : null} roughness={0.9} />
    </mesh>
  );
}

function Roof({ style, wall, roof }: { style: Gallery['exterior']; wall: string; roof: string }) {
  if (style === 'cottage') {
    return (
      <>
        <group position-y={H} rotation-y={Math.PI / 2}>
          <Gable w={D + 1.4} h={2.5} d={W + 1} color={roof} shingles />
        </group>
        <mesh position={[2.6, H + 1.7, -1]} castShadow>
          <boxGeometry args={[0.8, 1.8, 0.8]} />
          <meshStandardMaterial color="#9a6b58" map={patternTexture('tiles', 1, 2)} roughness={1} />
        </mesh>
        <mesh position={[2.6, H + 2.65, -1]}>
          <boxGeometry args={[1, 0.14, 1]} />
          <meshStandardMaterial color="#5d4a42" roughness={1} />
        </mesh>
      </>
    );
  }
  if (style === 'modern') {
    return (
      <>
        <mesh position-y={H + 0.14} castShadow>
          <boxGeometry args={[W + 1.2, 0.28, D + 1.2]} />
          <meshStandardMaterial color={roof} map={patternTexture('shingles', 3, 0.3)} roughness={0.8} />
        </mesh>
        <mesh position={[-W * 0.18, H + 0.95, -0.4]} castShadow>
          <boxGeometry args={[W * 0.52, 1.45, D * 0.66]} />
          <meshStandardMaterial color={shade(wall, 0.86)} map={patternTexture('speckle', 2, 1)} roughness={0.95} />
        </mesh>
        <mesh position={[-W * 0.18, H + 1.74, -0.4]}>
          <boxGeometry args={[W * 0.52 + 0.5, 0.16, D * 0.66 + 0.5]} />
          <meshStandardMaterial color={roof} roughness={0.8} />
        </mesh>
        {/* 옥상 창: 따뜻한 실내 불빛 */}
        <mesh position={[-W * 0.18, H + 1, -0.4 + D * 0.33 + 0.01]}>
          <planeGeometry args={[W * 0.4, 0.8]} />
          <meshBasicMaterial color={WARM_LIGHT} toneMapped={false} />
        </mesh>
      </>
    );
  }
  // classic: 처마 돌림띠와 정면 박공
  return (
    <>
      <mesh position={[0, H + 0.17, 0.5]} castShadow>
        <boxGeometry args={[W + 0.8, 0.34, D + 1.8]} />
        <meshStandardMaterial color={TRIM_LIGHT} roughness={0.9} />
      </mesh>
      <group position={[0, H + 0.34, 0.5]}>
        <Gable w={W + 0.8} h={1.5} d={D + 1.8} color={roof} shingles />
      </group>
    </>
  );
}

function Facade({ gallery, accent }: { gallery: Gallery; accent: string }) {
  // 외벽의 대표 이미지는 작게 보이므로 텍스처도 작게 올린다.
  const cover = useImageTexture(gallery.coverImageUrl, 512);
  const category = getCategory(gallery.category);
  const glow = glowTexture();
  return (
    <group position-z={FRONT}>
      {/* 문 */}
      <mesh position={[0, 1.5, 0.04]} castShadow>
        <boxGeometry args={[2.2, 3, 0.3]} />
        <meshStandardMaterial color={TRIM_LIGHT} roughness={0.9} />
      </mesh>
      <mesh position={[0, 1.32, 0.17]}>
        <boxGeometry args={[1.7, 2.64, 0.1]} />
        <meshStandardMaterial color="#70492f" map={patternTexture('planks', 1, 1)} roughness={0.7} />
      </mesh>
      <mesh position={[0, 1.9, 0.23]}>
        <planeGeometry args={[1.1, 1]} />
        <meshBasicMaterial color={WARM_LIGHT} toneMapped={false} />
      </mesh>
      <mesh position={[0.62, 1.2, 0.25]}>
        <sphereGeometry args={[0.06, 10, 8]} />
        <meshStandardMaterial color="#d8b25a" roughness={0.3} metalness={0.8} />
      </mesh>
      <mesh position={[0, 0.06, 0.75]} receiveShadow>
        <boxGeometry args={[2.8, 0.12, 1.2]} />
        <meshStandardMaterial color="#b9ae9c" map={patternTexture('tiles', 2, 1)} roughness={1} />
      </mesh>

      {/* 차양: 주제 색 줄무늬 */}
      <group position={[0, 3.2, 0.62]} rotation-x={0.28}>
        <mesh castShadow>
          <boxGeometry args={[3, 0.07, 1.25]} />
          <meshStandardMaterial color={accent} map={patternTexture('fabric', 1.5, 1)} roughness={0.9} />
        </mesh>
        <mesh position={[0, -0.13, 0.62]}>
          <boxGeometry args={[3, 0.26, 0.04]} />
          <meshStandardMaterial color={accent} roughness={0.9} />
        </mesh>
      </group>

      {/* 제목 간판 */}
      <mesh position={[0, 4.0, 0.08]} castShadow>
        <boxGeometry args={[6.7, 1.05, 0.16]} />
        <meshStandardMaterial color="#3b2f28" roughness={0.8} />
      </mesh>
      <TextPlane position={[0, 4.0, 0.17]} size={[6.5, 0.88]} text={{ lines: [gallery.title], color: '#2c2622', bg: '#fbf5e6', radius: 10, fontSize: 62 }} />
      {[-2.4, 2.4].map((lx) => (
        <mesh key={lx} position={[lx, 4.66, 0.3]} rotation-x={0.6}>
          <cylinderGeometry args={[0.07, 0.11, 0.26, 8]} />
          <meshStandardMaterial color="#2f3640" roughness={0.5} metalness={0.5} />
        </mesh>
      ))}

      {/* 왼쪽: 대표 작품 진열창 */}
      <mesh position={[-2.95, 1.85, 0.05]} castShadow>
        <boxGeometry args={[2.46, 1.96, 0.16]} />
        <meshStandardMaterial color="#3b2f28" roughness={0.8} />
      </mesh>
      <mesh position={[-2.95, 1.85, 0.14]}>
        <planeGeometry args={[2.2, 1.66]} />
        {/* key 로 재질을 새로 만든다 (map 유무가 바뀌면 셰이더를 다시 컴파일해야 한다). */}
        <meshBasicMaterial key={cover ? 'loaded' : 'empty'} map={cover?.texture ?? null} color={cover ? '#ffffff' : '#d9d4c8'} toneMapped={false} />
      </mesh>

      {/* 오른쪽: 불 켜진 창 */}
      <mesh position={[2.95, 1.85, 0.05]} castShadow>
        <boxGeometry args={[2.46, 1.96, 0.16]} />
        <meshStandardMaterial color={TRIM_LIGHT} roughness={0.9} />
      </mesh>
      <mesh position={[2.95, 1.85, 0.14]}>
        <planeGeometry args={[2.2, 1.7]} />
        <meshBasicMaterial color={WARM_LIGHT} toneMapped={false} />
      </mesh>
      <mesh position={[2.95, 1.85, 0.16]}>
        <boxGeometry args={[0.08, 1.7, 0.05]} />
        <meshStandardMaterial color={TRIM_LIGHT} roughness={0.9} />
      </mesh>
      <mesh position={[2.95, 2.1, 0.16]}>
        <boxGeometry args={[2.2, 0.08, 0.05]} />
        <meshStandardMaterial color={TRIM_LIGHT} roughness={0.9} />
      </mesh>
      {[-2.95, 2.95].map((sx) => (
        <mesh key={sx} position={[sx, 0.82, 0.2]}>
          <boxGeometry args={[2.6, 0.1, 0.36]} />
          <meshStandardMaterial color={TRIM_LIGHT} roughness={0.9} />
        </mesh>
      ))}

      {/* 문 옆 벽등 */}
      {[-1.45, 1.45].map((lx) => (
        <group key={lx} position={[lx, 2.55, 0.2]}>
          <mesh>
            <boxGeometry args={[0.2, 0.34, 0.2]} />
            <meshBasicMaterial color={WARM_LIGHT} toneMapped={false} />
          </mesh>
          <sprite scale={[1.5, 1.5, 1]}>
            <spriteMaterial map={glow} color="#ffcf7a" transparent opacity={0.5} depthWrite={false} blending={THREE.AdditiveBlending} />
          </sprite>
        </group>
      ))}

      {/* 화분 */}
      {[-4.05, 4.05].map((px) => (
        <group key={px} position={[px, 0, 0.6]}>
          <mesh position-y={0.3} castShadow>
            <boxGeometry args={[0.8, 0.6, 0.8]} />
            <meshStandardMaterial color="#8a5a3c" map={patternTexture('planks', 1, 1)} roughness={0.9} />
          </mesh>
          <mesh position-y={0.95} castShadow>
            <icosahedronGeometry args={[0.52, 1]} />
            <meshStandardMaterial color="#5c9a55" roughness={1} flatShading />
          </mesh>
        </group>
      ))}

      {/* 입간판: 주제와 작품 수 */}
      <group position={[1.95, 0, 1.25]} rotation-y={-0.35}>
        <mesh position-y={0.62} rotation-x={-0.14} castShadow>
          <boxGeometry args={[0.92, 1.24, 0.06]} />
          <meshStandardMaterial color="#3b2f28" roughness={0.8} />
        </mesh>
        <TextPlane
          position={[0, 0.63, 0.045]}
          rotation-x={-0.14}
          size={[0.8, 1.1]}
          text={{
            lines: [category?.name ?? '', `작품 ${gallery.artworks.length}점`, gallery.isOperator ? '운영자 전시관' : gallery.ownerName],
            color: accent,
            subColor: '#4a4038',
            bg: '#fbf5e6',
            radius: 8,
            fontSize: 24,
            subScale: 0.72,
            pxPerUnit: 200,
          }}
        />
      </group>

      {gallery.exterior === 'classic' &&
        [-4.25, -1.5, 1.5, 4.25].map((cx) => (
          <group key={cx} position={[cx, 0, 1.15]}>
            <mesh position-y={H / 2 + 0.1} castShadow>
              <cylinderGeometry args={[0.19, 0.23, H - 0.2, 12]} />
              <meshStandardMaterial color={TRIM_LIGHT} roughness={0.85} />
            </mesh>
            <mesh position-y={0.2}>
              <boxGeometry args={[0.6, 0.4, 0.6]} />
              <meshStandardMaterial color={TRIM_LIGHT} roughness={0.85} />
            </mesh>
            <mesh position-y={H - 0.08}>
              <boxGeometry args={[0.6, 0.18, 0.6]} />
              <meshStandardMaterial color={TRIM_LIGHT} roughness={0.85} />
            </mesh>
          </group>
        ))}
    </group>
  );
}

/** 아직 전시관이 없는 부지: 울타리를 두른 잔디와 안내판 */
export function VacantLot({ x, z, rotY }: { x: number; z: number; rotY: number }) {
  const posts = useMemo(() => {
    const out: number[] = [];
    for (let px = -W / 2 + 0.3; px <= W / 2 - 0.2; px += 0.75) out.push(px);
    return out;
  }, []);
  return (
    <group position={[x, 0, z]} rotation-y={rotY}>
      {posts.map((px) =>
        Math.abs(px) < 1.1 ? null : (
          <mesh key={px} position={[px, 0.45, FRONT - 0.2]} castShadow>
            <boxGeometry args={[0.14, 0.9, 0.08]} />
            <meshStandardMaterial color="#f3ece0" roughness={0.9} />
          </mesh>
        ),
      )}
      {[-1, 1].map((s) => (
        <mesh key={s} position={[s * (W / 4 + 0.55), 0.55, FRONT - 0.2]}>
          <boxGeometry args={[W / 2 - 1.1, 0.1, 0.05]} />
          <meshStandardMaterial color="#f3ece0" roughness={0.9} />
        </mesh>
      ))}
      {[-1.2, 1.2].map((px) => (
        <mesh key={px} position={[px, 0.9, FRONT - 1.4]} castShadow>
          <boxGeometry args={[0.14, 1.8, 0.14]} />
          <meshStandardMaterial color="#8a6a48" roughness={0.9} />
        </mesh>
      ))}
      <mesh position={[0, 1.75, FRONT - 1.36]} castShadow>
        <boxGeometry args={[3.5, 1.4, 0.1]} />
        <meshStandardMaterial color="#8a6a48" roughness={0.9} />
      </mesh>
      <TextPlane
        position={[0, 1.75, FRONT - 1.3]}
        size={[3.3, 1.2]}
        text={{ lines: ['입주 준비 중', '내 전시관을 만들 수 있는 자리'], color: '#4a5d3a', subColor: '#6b7a5e', bg: '#fbf8ee', radius: 10, fontSize: 52, subScale: 0.5 }}
      />
    </group>
  );
}
