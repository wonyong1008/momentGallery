import { useEffect, useMemo, useRef, useState } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { getCategory } from '../data/categories';
import type { Gallery } from '../data/types';
import { BUILDING } from '../game/layouts/common';
import { playerPosition } from '../game/playerState';
import { useEnvironment, useQuality } from '../store';
import { Instanced } from './Instanced';
import { awningTexture, glowTexture, patternTexture } from './proceduralTextures';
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
const TRIM_LIGHT = '#fbf5ea';
const TIMBER = '#6a4c3a';
/** 네 모서리의 기둥 */
const POSTS = [-1, 1].flatMap((sx) => [-1, 1].map((sz) => ({ x: sx * (W / 2), z: sz * (D / 2), y: H / 2 })));
/** 정면 창 두 개의 가운데(x)와 크기 */
const WINDOW_X = 2.95;
const WINDOW_Y = 1.85;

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
      <mesh position-y={0.22} receiveShadow>
        <boxGeometry args={[W + 0.3, 0.44, D + 0.3]} />
        <meshStandardMaterial color="#d9c9b6" map={patternTexture('tiles', 6, 0.5)} roughness={1} />
      </mesh>
      <Instanced items={POSTS} castShadow>
        <boxGeometry args={[0.36, H, 0.36]} />
        {/* 오두막은 짙은 목재 기둥, 나머지는 흰 모서리 장식 */}
        <meshStandardMaterial color={gallery.exterior === 'cottage' ? TIMBER : TRIM_LIGHT} roughness={0.9} />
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
        {/* 처마 밑 흰 띠 */}
        <mesh position-y={H + 0.02}>
          <boxGeometry args={[W + 0.7, 0.16, D + 0.9]} />
          <meshStandardMaterial color={TRIM_LIGHT} roughness={0.9} />
        </mesh>
        <mesh position={[2.6, H + 1.7, -1]} castShadow>
          <boxGeometry args={[0.8, 1.8, 0.8]} />
          <meshStandardMaterial color="#c98f78" map={patternTexture('brick', 1, 2)} roughness={1} />
        </mesh>
        <mesh position={[2.6, H + 2.65, -1]}>
          <boxGeometry args={[1, 0.14, 1]} />
          <meshStandardMaterial color={TRIM_LIGHT} roughness={1} />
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
          <meshStandardMaterial color={shade(wall, 0.92)} map={patternTexture('speckle', 2, 1)} roughness={0.95} />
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
  // classic: 처마 돌림띠와 정면 박공, 박공 한가운데 둥근 창
  return (
    <>
      <mesh position={[0, H + 0.17, 0.5]} castShadow>
        <boxGeometry args={[W + 0.8, 0.34, D + 1.8]} />
        <meshStandardMaterial color={TRIM_LIGHT} roughness={0.9} />
      </mesh>
      <group position={[0, H + 0.34, 0.5]}>
        <Gable w={W + 0.8} h={1.5} d={D + 1.8} color={roof} shingles />
      </group>
      <mesh position={[0, H + 0.86, 0.5 + (D + 1.8) / 2 + 0.02]}>
        <circleGeometry args={[0.36, 20]} />
        <meshBasicMaterial color={WARM_LIGHT} toneMapped={false} />
      </mesh>
      <mesh position={[0, H + 0.86, 0.5 + (D + 1.8) / 2 + 0.03]}>
        <torusGeometry args={[0.38, 0.06, 6, 20]} />
        <meshStandardMaterial color={TRIM_LIGHT} roughness={0.9} />
      </mesh>
    </>
  );
}

// ── 정면 세부 ────────────────────────────────────────
// 같은 재질을 쓰는 조각은 지오메트리 하나로 합쳐 둔다. 모양이 건물 양식에만 달려 있으므로
// 한 번 만들어 모든 건물이 함께 쓴다 (건물 하나당 드로우콜이 30여 개 → 10개 남짓).
type Style = Gallery['exterior'];

const at = (g: THREE.BufferGeometry, x: number, y: number, z: number) => g.translate(x, y, z);
const box = (w: number, h: number, d: number, x: number, y: number, z: number) => at(new THREE.BoxGeometry(w, h, d), x, y, z);

function tinted(g: THREE.BufferGeometry, hex: string): THREE.BufferGeometry {
  const c = new THREE.Color(hex);
  const n = g.getAttribute('position').count;
  const colors = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) colors.set([c.r, c.g, c.b], i * 3);
  g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return g;
}

/** 둥근 덩어리. 면이 적어도 법선을 둥글게 주어 매끈해 보인다 */
function roundBlob(radius: number, detail: number): THREE.BufferGeometry {
  const g = new THREE.IcosahedronGeometry(radius, detail);
  const p = g.getAttribute('position');
  const normals = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) normals.set([p.getX(i) / radius, p.getY(i) / radius, p.getZ(i) / radius], i * 3);
  g.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  return g;
}

function merge(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const out = mergeGeometries(parts.map((p) => (p.index ? p.toNonIndexed() : p)));
  if (!out) throw new Error('건물 지오메트리를 합치지 못했습니다');
  return out;
}

const DOOR_TOP = 2.36;
const ARCH_R = 0.85;

function buildFacade(style: Style) {
  // 흰 장식: 문틀과 아치, 창틀·창살·창턱, 간판 받침
  const trim = [
    box(0.26, DOOR_TOP, 0.3, -0.98, DOOR_TOP / 2, 0.04),
    box(0.26, DOOR_TOP, 0.3, 0.98, DOOR_TOP / 2, 0.04),
    at(new THREE.TorusGeometry(ARCH_R + 0.13, 0.13, 6, 16, Math.PI), 0, DOOR_TOP, 0.06),
    // 오른쪽 창: 틀과 십자 창살
    box(2.46, 0.14, 0.18, WINDOW_X, WINDOW_Y + 0.92, 0.06),
    box(2.46, 0.14, 0.18, WINDOW_X, WINDOW_Y - 0.92, 0.06),
    box(0.14, 1.98, 0.18, WINDOW_X - 1.16, WINDOW_Y, 0.06),
    box(0.14, 1.98, 0.18, WINDOW_X + 1.16, WINDOW_Y, 0.06),
    box(0.07, 1.7, 0.06, WINDOW_X, WINDOW_Y, 0.15),
    box(2.2, 0.07, 0.06, WINDOW_X, WINDOW_Y + 0.25, 0.15),
    // 왼쪽 진열창 틀
    box(2.46, 0.14, 0.18, -WINDOW_X, WINDOW_Y + 0.92, 0.06),
    box(2.46, 0.14, 0.18, -WINDOW_X, WINDOW_Y - 0.92, 0.06),
    box(0.14, 1.98, 0.18, -WINDOW_X - 1.16, WINDOW_Y, 0.06),
    box(0.14, 1.98, 0.18, -WINDOW_X + 1.16, WINDOW_Y, 0.06),
    // 간판 테두리
    box(6.9, 1.2, 0.1, 0, 4.0, 0.04),
  ];
  if (style === 'classic') {
    for (const cx of [-4.25, -1.5, 1.5, 4.25]) {
      trim.push(at(new THREE.CylinderGeometry(0.19, 0.23, H - 0.2, 12), cx, H / 2 + 0.1, 1.15));
      trim.push(box(0.6, 0.4, 0.6, cx, 0.2, 1.15));
      trim.push(box(0.6, 0.18, 0.6, cx, H - 0.08, 1.15));
    }
  }

  // 짙은 나무: 문짝, 입간판 판, 차양 받침대
  const wood = [box(1.7, DOOR_TOP, 0.1, 0, DOOR_TOP / 2, 0.17), at(new THREE.BoxGeometry(0.92, 1.24, 0.06).rotateX(-0.14).rotateY(-0.35), 1.95, 0.62, 1.25)];

  // 불빛: 문 위 반달창, 문에 난 창, 오른쪽 창, 벽등
  const half = new THREE.CircleGeometry(ARCH_R, 16, 0, Math.PI);
  const light = [at(half, 0, DOOR_TOP, 0.12), at(new THREE.PlaneGeometry(0.9, 0.8), 0, 1.72, 0.225), at(new THREE.PlaneGeometry(2.2, 1.7), WINDOW_X, WINDOW_Y, 0.11)];
  for (const lx of [-1.5, 1.5]) light.push(box(0.2, 0.32, 0.2, lx, 2.72, 0.24));

  // 줄무늬 차양 (양쪽 창 위): 비스듬한 천과 앞으로 늘어진 자락
  const awning: THREE.BufferGeometry[] = [];
  for (const side of [-1, 1]) {
    awning.push(at(new THREE.PlaneGeometry(2.8, 1.0).rotateX(-Math.PI / 2 + 0.38), side * WINDOW_X, 3.0, 0.5));
    awning.push(at(new THREE.PlaneGeometry(2.8, 0.26), side * WINDOW_X, 2.69, 0.965));
  }

  // 색이 제각각인 소품: 화분과 둥근 나무, 창가 꽃상자와 꽃, 벽등 받침, 문손잡이
  const blobs = (cx: number, cy: number, cz: number, count: number, spread: number, size: number, colors: string[], seedStep: number, detail = 0) => {
    const out: THREE.BufferGeometry[] = [];
    for (let i = 0; i < count; i++) {
      const t = count === 1 ? 0 : i / (count - 1) - 0.5;
      const wobble = Math.sin((i + 1) * seedStep) * 0.5;
      out.push(tinted(at(roundBlob(size * (0.85 + 0.3 * Math.abs(wobble)), detail), cx + t * spread, cy + wobble * size * 0.5, cz + wobble * 0.05), colors[i % colors.length]));
    }
    return out;
  };
  const petals = ['#ff8fb1', '#fff6e8', '#ffc94d', '#c58bff', '#ff9f6b'];
  const props: THREE.BufferGeometry[] = [tinted(at(new THREE.SphereGeometry(0.06, 8, 6), 0.62, 1.15, 0.25), '#e0b85a')];
  for (const side of [-1, 1]) {
    // 창가 꽃상자
    props.push(tinted(box(2.3, 0.22, 0.3, side * WINDOW_X, 0.78, 0.22), '#8a5a3c'));
    props.push(...blobs(side * WINDOW_X, 0.93, 0.24, 6, 2.0, 0.14, ['#5ea35a', '#6fb35f'], 1.7));
    props.push(...blobs(side * WINDOW_X, 1.02, 0.3, 6, 1.8, 0.085, petals, 2.3 + side));
    // 문 양옆 큰 화분
    props.push(tinted(at(new THREE.CylinderGeometry(0.36, 0.28, 0.6, 12), side * 4.05, 0.3, 0.6), '#c98f78'));
    props.push(tinted(at(new THREE.IcosahedronGeometry(0.5, 1), side * 4.05, 1.0, 0.6), '#5ea35a'));
    props.push(tinted(at(new THREE.IcosahedronGeometry(0.34, 1), side * 4.05, 1.48, 0.6), '#6fb35f'));
    // 벽등 받침과 갓
    props.push(tinted(box(0.08, 0.08, 0.2, side * 1.5, 2.92, 0.14), '#2b2f38'));
    props.push(tinted(at(new THREE.ConeGeometry(0.2, 0.14, 4).rotateY(Math.PI / 4), side * 1.5, 2.95, 0.24), '#2b2f38'));
  }
  // 입간판 다리, 간판을 비추는 등
  props.push(tinted(box(0.06, 1.2, 0.5, 1.95, 0.56, 1.05), '#3b2f28'));
  for (const lx of [-2.4, 2.4]) props.push(tinted(at(new THREE.CylinderGeometry(0.07, 0.11, 0.26, 8).rotateX(0.6), lx, 4.72, 0.3), '#2b2f38'));

  const strip = (parts: THREE.BufferGeometry[]) => {
    const g = merge(parts);
    parts.forEach((p) => p.dispose());
    return g;
  };
  return { trim: strip(trim), wood: strip(wood), light: strip(light), awning: strip(awning), props: strip(props) };
}

const facadeCache = new Map<Style, ReturnType<typeof buildFacade>>();
function facadeGeometry(style: Style) {
  let g = facadeCache.get(style);
  if (!g) {
    g = buildFacade(style);
    facadeCache.set(style, g);
  }
  return g;
}

function Facade({ gallery, accent }: { gallery: Gallery; accent: string }) {
  // 외벽의 대표 이미지는 작게 보이므로 텍스처도 작게 올린다.
  const cover = useImageTexture(gallery.coverImageUrl, 512);
  const category = getCategory(gallery.category);
  const geo = facadeGeometry(gallery.exterior);
  const { lampGlow } = useEnvironment().time;
  return (
    <group position-z={FRONT}>
      <mesh geometry={geo.trim} castShadow>
        <meshStandardMaterial color={TRIM_LIGHT} roughness={0.9} />
      </mesh>
      <mesh geometry={geo.wood} castShadow>
        <meshStandardMaterial color="#8a5a3c" map={patternTexture('planks', 1, 1)} roughness={0.7} />
      </mesh>
      <mesh geometry={geo.light}>
        <meshBasicMaterial color={WARM_LIGHT} toneMapped={false} />
      </mesh>
      <mesh geometry={geo.awning} castShadow>
        <meshStandardMaterial map={awningTexture(accent)} roughness={0.9} side={THREE.DoubleSide} />
      </mesh>
      <mesh geometry={geo.props}>
        <meshStandardMaterial vertexColors roughness={0.9} />
      </mesh>
      {/* 문 앞 디딤돌 */}
      <mesh position={[0, 0.06, 0.75]} receiveShadow>
        <boxGeometry args={[2.8, 0.12, 1.2]} />
        <meshStandardMaterial color="#e3d5c3" map={patternTexture('tiles', 2, 1)} roughness={1} />
      </mesh>

      {/* 제목 간판 */}
      <TextPlane position={[0, 4.0, 0.1]} size={[6.6, 0.92]} text={{ lines: [gallery.title], color: '#3a2f2a', bg: '#fff8e8', radius: 10, fontSize: 62, border: accent }} />

      {/* 왼쪽: 대표 작품 진열창 */}
      <mesh position={[-WINDOW_X, WINDOW_Y, 0.11]}>
        <planeGeometry args={[2.2, 1.7]} />
        {/* key 로 재질을 새로 만든다 (map 유무가 바뀌면 셰이더를 다시 컴파일해야 한다). */}
        <meshBasicMaterial key={cover ? 'loaded' : 'empty'} map={cover?.texture ?? null} color={cover ? '#ffffff' : '#e6dfd2'} toneMapped={false} />
      </mesh>

      {/* 벽등의 빛 번짐 */}
      {[-1.5, 1.5].map((lx) => (
        <mesh key={lx} position={[lx, 2.72, 0.36]}>
          <planeGeometry args={[1.5, 1.5]} />
          <meshBasicMaterial map={glowTexture()} color="#ffcf7a" transparent opacity={0.25 + 0.45 * lampGlow} depthWrite={false} blending={THREE.AdditiveBlending} />
        </mesh>
      ))}

      {/* 입간판: 주제와 작품 수 */}
      <group position={[1.95, 0, 1.25]} rotation-y={-0.35}>
        <TextPlane
          position={[0, 0.63, 0.045]}
          rotation-x={-0.14}
          size={[0.8, 1.1]}
          text={{
            lines: [category?.name ?? '', `작품 ${gallery.artworks.length}점`, gallery.isOperator ? '운영자 전시관' : gallery.ownerName],
            color: accent,
            subColor: '#4a4038',
            bg: '#fff8e8',
            radius: 8,
            fontSize: 24,
            subScale: 0.72,
            pxPerUnit: 200,
          }}
        />
      </group>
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
