// 야외 장면 공용 요소: 하늘·조명·설산·구름, 나무, 화단, 가로등, 벤치, 꽃
import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { playerPosition } from '../game/playerState';
import { makeRng } from '../game/rng';
import { useQuality } from '../store';
import { Instanced, type InstanceItem } from './Instanced';
import { glowTexture, patternTexture } from './proceduralTextures';

/** 맑은 낮의 선명한 하늘 (디자인 참고: docs/design-references/outdoor-plaza.jpeg) */
const SKY = {
  top: '#2f7fdc',
  mid: '#74b6f2',
  horizon: '#dff1ff',
  haze: '#d6eafb',
  sun: '#fff3dc',
};
/** 해가 있는 방향 (플레이어 기준 상대 위치) */
const SUN_OFFSET = new THREE.Vector3(-34, 40, 30);

export function OutdoorEnvironment() {
  return (
    <>
      <SkyDome />
      <fog attach="fog" args={[SKY.haze, 80, 760]} />
      <hemisphereLight args={['#cfe6ff', '#b0a184', 1.35]} />
      <SunLight />
      <Mountains />
      <Clouds />
    </>
  );
}

/** 그림자를 드리우는 햇빛. 그림자 영역이 항상 플레이어 주변을 덮도록 따라다닌다. */
function SunLight() {
  const light = useRef<THREE.DirectionalLight>(null);
  const target = useMemo(() => new THREE.Object3D(), []);
  const size = useQuality().shadowMapSize;
  useFrame(() => {
    if (!light.current) return;
    target.position.copy(playerPosition);
    light.current.position.copy(playerPosition).add(SUN_OFFSET);
  });
  return (
    <>
      <primitive object={target} />
      <directionalLight
        // 그림자 맵 크기가 바뀌면 조명을 새로 만든다 (이미 만들어진 맵은 크기가 바뀌지 않는다).
        key={size}
        ref={light}
        target={target}
        color={SKY.sun}
        intensity={2.7}
        castShadow={size > 0}
        shadow-mapSize={[size || 512, size || 512]}
        shadow-camera-left={-46}
        shadow-camera-right={46}
        shadow-camera-top={46}
        shadow-camera-bottom={-46}
        shadow-camera-near={1}
        shadow-camera-far={170}
        shadow-bias={-0.0004}
        shadow-normalBias={0.05}
        shadow-radius={3}
      />
    </>
  );
}

const skyVertex = /* glsl */ `
  varying vec3 vDir;
  void main() {
    vDir = normalize(position);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;
const skyFragment = /* glsl */ `
  uniform vec3 uTop;
  uniform vec3 uMid;
  uniform vec3 uHorizon;
  uniform vec3 uSun;
  uniform vec3 uSunDir;
  varying vec3 vDir;
  void main() {
    vec3 dir = normalize(vDir);
    float h = max(dir.y, 0.0);
    vec3 color = mix(uHorizon, uMid, smoothstep(0.0, 0.2, h));
    color = mix(color, uTop, smoothstep(0.15, 0.7, h));
    float s = max(dot(dir, uSunDir), 0.0);
    color += uSun * (pow(s, 900.0) * 1.2 + pow(s, 12.0) * 0.16);
    gl_FragColor = vec4(color, 1.0);
    #include <colorspace_fragment>
  }
`;

/** 그라데이션 하늘. 카메라를 따라다니므로 어디서든 끝이 보이지 않는다. */
function SkyDome() {
  const mesh = useRef<THREE.Mesh>(null);
  const uniforms = useMemo(
    () => ({
      uTop: { value: new THREE.Color(SKY.top) },
      uMid: { value: new THREE.Color(SKY.mid) },
      uHorizon: { value: new THREE.Color(SKY.horizon) },
      uSun: { value: new THREE.Color(SKY.sun) },
      uSunDir: { value: SUN_OFFSET.clone().normalize() },
    }),
    [],
  );
  useFrame(({ camera }) => mesh.current?.position.copy(camera.position));
  return (
    <mesh ref={mesh} renderOrder={-10} frustumCulled={false}>
      <sphereGeometry args={[1400, 32, 16]} />
      <shaderMaterial vertexShader={skyVertex} fragmentShader={skyFragment} uniforms={uniforms} side={THREE.BackSide} depthWrite={false} fog={false} />
    </mesh>
  );
}

function paint(geometry: THREE.BufferGeometry, pick: (x: number, y: number, z: number) => THREE.Color): THREE.BufferGeometry {
  const g = geometry.index ? geometry.toNonIndexed() : geometry;
  const posAttr = g.getAttribute('position');
  const colors = new Float32Array(posAttr.count * 3);
  // 삼각형 하나를 한 가지 색으로 칠해 면이 또렷한 로우폴리 느낌을 낸다.
  for (let i = 0; i < posAttr.count; i += 3) {
    const c = pick(
      (posAttr.getX(i) + posAttr.getX(i + 1) + posAttr.getX(i + 2)) / 3,
      (posAttr.getY(i) + posAttr.getY(i + 1) + posAttr.getY(i + 2)) / 3,
      (posAttr.getZ(i) + posAttr.getZ(i + 1) + posAttr.getZ(i + 2)) / 3,
    );
    for (let k = 0; k < 3; k++) colors.set([c.r, c.g, c.b], (i + k) * 3);
  }
  g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  g.deleteAttribute('uv');
  g.computeVertexNormals();
  return g;
}

/** 멀리 둘러선 각진 설산과 가까운 초록 언덕. 전부 합쳐 드로우콜 1번으로 그린다. */
function Mountains() {
  const geometry = useMemo(() => {
    const rng = makeRng(17);
    const parts: THREE.BufferGeometry[] = [];
    const rock = ['#9a94b3', '#8a84a3', '#aaa4c0', '#7c7797'].map((c) => new THREE.Color(c));
    const snow = ['#f6f8fc', '#e9eef6', '#ffffff'].map((c) => new THREE.Color(c));
    const green = ['#7fb36a', '#6fa85f', '#8cbf70'].map((c) => new THREE.Color(c));
    const jitter = (g: THREE.BufferGeometry, amount: number, keepApexAbove: number) => {
      const p = g.getAttribute('position');
      // 같은 위치의 꼭짓점은 같은 만큼 움직여야 면이 벌어지지 않는다.
      const moved = new Map<string, [number, number, number]>();
      for (let i = 0; i < p.count; i++) {
        const key = `${p.getX(i).toFixed(2)},${p.getY(i).toFixed(2)},${p.getZ(i).toFixed(2)}`;
        let d = moved.get(key);
        if (!d) {
          const k = p.getY(i) > keepApexAbove ? 0.25 : 1;
          d = [(rng() - 0.5) * amount * k, (rng() - 0.5) * amount * 0.6 * k, (rng() - 0.5) * amount * k];
          moved.set(key, d);
        }
        p.setXYZ(i, p.getX(i) + d[0], p.getY(i) + d[1], p.getZ(i) + d[2]);
      }
    };
    const count = 13;
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2 + (rng() - 0.5) * 0.25;
      const dist = 420 + rng() * 200;
      const h = 120 + rng() * 110;
      const cone = new THREE.ConeGeometry(h * (0.75 + rng() * 0.45), h, 7, 3);
      jitter(cone, h * 0.2, h * 0.4);
      const snowLine = h * (-0.12 + rng() * 0.16);
      parts.push(
        paint(cone, (_x, y) => (y > snowLine + (rng() - 0.5) * h * 0.12 ? snow[Math.floor(rng() * 3)] : rock[Math.floor(rng() * 4)])).translate(
          Math.sin(a) * dist,
          h / 2 - 14,
          Math.cos(a) * dist,
        ),
      );
    }
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2 + rng() * 0.3;
      const dist = 120 + rng() * 90;
      const rad = 30 + rng() * 34;
      const mound = new THREE.IcosahedronGeometry(rad, 1).scale(1, 0.34 + rng() * 0.2, 1);
      parts.push(paint(mound, () => green[Math.floor(rng() * 3)]).translate(Math.sin(a) * dist, -rad * 0.12, Math.cos(a) * dist));
    }
    const merged = mergeGeometries(parts)!;
    parts.forEach((g) => g.dispose());
    return merged;
  }, []);
  useEffect(() => () => geometry.dispose(), [geometry]);
  return (
    <mesh geometry={geometry} frustumCulled={false}>
      <meshLambertMaterial vertexColors flatShading />
    </mesh>
  );
}

/** 뭉게구름: 각진 덩어리 여러 개를 모아 만든다. */
function Clouds() {
  const items = useMemo(() => {
    const rng = makeRng(42);
    const out: InstanceItem[] = [];
    for (let i = 0; i < 11; i++) {
      const a = rng() * Math.PI * 2;
      const r = 230 + rng() * 300;
      const y = 150 + rng() * 120;
      const size = 16 + rng() * 16;
      const cx = Math.sin(a) * r;
      const cz = Math.cos(a) * r;
      const lumps = 4 + Math.floor(rng() * 3);
      for (let k = 0; k < lumps; k++) {
        const s = size * (0.55 + rng() * 0.6);
        out.push({ x: cx + (k - lumps / 2) * size * 0.8 + rng() * 6, y: y + rng() * size * 0.3, z: cz + (rng() - 0.5) * size, rotY: rng() * 6, scale: [s * 1.25, s * 0.72, s] });
      }
    }
    return out;
  }, []);
  return (
    <Instanced items={items}>
      <icosahedronGeometry args={[1, 0]} />
      <meshStandardMaterial color="#ffffff" emissive="#9fb6cf" emissiveIntensity={0.55} roughness={1} flatShading fog={false} />
    </Instanced>
  );
}

// ── 나무 ─────────────────────────────────────────────
export interface TreeItem extends InstanceItem {
  kind?: 'round' | 'pine';
}

const FOLIAGE_GREEN = ['#5c9a55', '#6fab5c', '#4c8b56', '#83b665'];
const FOLIAGE_AUTUMN = ['#e3a63c', '#d97a3a'];
/** 벚꽃 */
export const FOLIAGE_BLOSSOM = ['#f6a3c6', '#f48db8', '#f9bcd8', '#e9b4ee'];

/** 시드 기반으로 나무 종류와 잎 색을 정한다. blossom 은 벚나무가 섞이는 비율(0~1). */
export function styleTrees(items: InstanceItem[], seed: number, blossom = 0.22): TreeItem[] {
  const rng = makeRng(seed);
  return items.map((t) => {
    const roll = rng();
    if (roll < blossom) return { ...t, kind: 'round', color: FOLIAGE_BLOSSOM[Math.floor(rng() * FOLIAGE_BLOSSOM.length)] };
    const kind = rng() < 0.4 ? 'pine' : 'round';
    const palette = kind === 'round' && rng() < 0.12 ? FOLIAGE_AUTUMN : FOLIAGE_GREEN;
    return { ...t, kind, color: palette[Math.floor(rng() * palette.length)] };
  });
}

/** 잎 덩어리. tint 로 덩어리마다 밝기·색조를 조금씩 달리해 한 그루 안에서도 면이 구분되게 한다. */
function blob(radius: number, x: number, y: number, z: number, tint: [number, number, number]): THREE.BufferGeometry {
  const g = new THREE.IcosahedronGeometry(radius, 0).translate(x, y, z);
  const count = g.getAttribute('position').count;
  const colors = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) colors.set(tint, i * 3);
  g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return g;
}

export function Trees({ items }: { items: readonly TreeItem[] }) {
  const density = useQuality().decorDensity;
  const shown = useMemo(() => (density >= 1 ? items : items.filter((_, i) => (i * 0.6180339) % 1 < density)), [items, density]);
  const round = useMemo(() => shown.filter((t) => t.kind !== 'pine'), [shown]);
  const pine = useMemo(() => shown.filter((t) => t.kind === 'pine'), [shown]);
  const trunkItems = useMemo(() => shown.map((t) => ({ ...t, color: undefined })), [shown]);
  const geo = useMemo(() => {
    const white: [number, number, number] = [1, 1, 1];
    const cone = (r: number, h: number, y: number, tint: [number, number, number]) => {
      const g = new THREE.ConeGeometry(r, h, 7).translate(0, y, 0);
      const count = g.getAttribute('position').count;
      const colors = new Float32Array(count * 3);
      for (let i = 0; i < count; i++) colors.set(tint, i * 3);
      g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
      return g;
    };
    return {
      trunk: mergeGeometries([
        new THREE.CylinderGeometry(0.16, 0.32, 2.5, 6).translate(0, 1.25, 0),
        new THREE.CylinderGeometry(0.08, 0.14, 1.3, 5).rotateZ(0.7).translate(-0.5, 2.5, 0),
        new THREE.CylinderGeometry(0.08, 0.14, 1.2, 5).rotateZ(-0.6).translate(0.45, 2.6, 0.1),
      ])!,
      round: mergeGeometries([
        blob(1.45, 0, 3.4, 0, white),
        blob(1.1, 1.05, 2.9, 0.3, [0.9, 0.9, 0.98]),
        blob(1.05, -1.0, 3.0, -0.4, [1.06, 0.97, 1.0]),
        blob(0.95, 0.15, 4.4, 0.25, [1.08, 1.04, 1.06]),
        blob(0.8, -0.3, 3.1, 1.0, [0.86, 0.88, 0.95]),
      ])!,
      pine: mergeGeometries([cone(1.5, 2.2, 2.4, [0.88, 0.9, 0.9]), cone(1.2, 2, 3.5, white), cone(0.85, 1.8, 4.6, [1.08, 1.08, 1.02])])!,
    };
  }, []);
  useEffect(() => () => Object.values(geo).forEach((g) => g.dispose()), [geo]);
  return (
    <>
      <Instanced items={trunkItems} castShadow>
        <primitive object={geo.trunk} attach="geometry" />
        <meshStandardMaterial color="#6b4a3a" roughness={1} flatShading />
      </Instanced>
      <Instanced items={round} castShadow>
        <primitive object={geo.round} attach="geometry" />
        <meshStandardMaterial roughness={1} flatShading vertexColors />
      </Instanced>
      <Instanced items={pine} castShadow>
        <primitive object={geo.pine} attach="geometry" />
        <meshStandardMaterial roughness={1} flatShading vertexColors />
      </Instanced>
    </>
  );
}

// ── 돌 화단 ──────────────────────────────────────────
/** 낮은 돌담을 두른 화단. 나무와 꽃은 따로 심는다 (Trees, Flowers). */
export function Planters({ items }: { items: readonly InstanceItem[] }) {
  return (
    <>
      <Instanced items={items} castShadow receiveShadow>
        <cylinderGeometry args={[1.5, 1.62, 0.55, 8]} />
        <meshStandardMaterial color="#b9b2a8" map={patternTexture('tiles', 4, 0.5)} roughness={1} flatShading />
      </Instanced>
      <Instanced items={items} receiveShadow>
        <cylinderGeometry args={[1.32, 1.32, 0.62, 8]} />
        <meshStandardMaterial color="#6fa85f" roughness={1} flatShading />
      </Instanced>
    </>
  );
}

// ── 가로등 ───────────────────────────────────────────
export function Lamps({ items }: { items: readonly InstanceItem[] }) {
  const geo = useMemo(
    () => ({
      pole: mergeGeometries([
        new THREE.CylinderGeometry(0.06, 0.09, 3.3, 8).translate(0, 1.65, 0),
        new THREE.CylinderGeometry(0.2, 0.26, 0.3, 8).translate(0, 0.15, 0),
        new THREE.ConeGeometry(0.34, 0.26, 6).translate(0, 3.98, 0),
        new THREE.CylinderGeometry(0.22, 0.16, 0.08, 6).translate(0, 3.34, 0),
      ])!,
      lantern: new THREE.CylinderGeometry(0.24, 0.17, 0.5, 6).translate(0, 3.62, 0),
    }),
    [],
  );
  useEffect(() => () => Object.values(geo).forEach((g) => g.dispose()), [geo]);
  const map = glowTexture();
  return (
    <>
      <Instanced items={items} castShadow>
        <primitive object={geo.pole} attach="geometry" />
        <meshStandardMaterial color="#2f3640" roughness={0.6} metalness={0.4} />
      </Instanced>
      <Instanced items={items}>
        <primitive object={geo.lantern} attach="geometry" />
        <meshBasicMaterial color="#ffe6a8" toneMapped={false} />
      </Instanced>
      {items.map((l, i) => (
        <sprite key={i} position={[l.x, 3.62, l.z]} scale={[2.4, 2.4, 1]}>
          <spriteMaterial map={map} color="#ffd98a" transparent opacity={0.55} depthWrite={false} blending={THREE.AdditiveBlending} />
        </sprite>
      ))}
    </>
  );
}

// ── 벤치 ─────────────────────────────────────────────
export function Benches({ items }: { items: readonly InstanceItem[] }) {
  const geo = useMemo(() => {
    const slats: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 3; i++) slats.push(new THREE.BoxGeometry(2.2, 0.06, 0.17).translate(0, 0.5, -0.2 + i * 0.2));
    for (let i = 0; i < 2; i++) slats.push(new THREE.BoxGeometry(2.2, 0.16, 0.05).translate(0, 0.78 + i * 0.22, -0.36).rotateX(-0.12));
    const frame: THREE.BufferGeometry[] = [];
    for (const x of [-0.92, 0.92]) {
      frame.push(new THREE.BoxGeometry(0.08, 0.5, 0.6).translate(x, 0.25, -0.02));
      frame.push(new THREE.BoxGeometry(0.08, 0.6, 0.08).translate(x, 0.8, -0.34).rotateX(-0.12));
    }
    return { wood: mergeGeometries(slats)!, frame: mergeGeometries(frame)! };
  }, []);
  useEffect(() => () => Object.values(geo).forEach((g) => g.dispose()), [geo]);
  return (
    <>
      <Instanced items={items} castShadow receiveShadow>
        <primitive object={geo.wood} attach="geometry" />
        <meshStandardMaterial color="#a9763f" roughness={0.8} />
      </Instanced>
      <Instanced items={items} castShadow>
        <primitive object={geo.frame} attach="geometry" />
        <meshStandardMaterial color="#2f3640" roughness={0.6} metalness={0.4} />
      </Instanced>
    </>
  );
}

// ── 화단 ─────────────────────────────────────────────
const PETALS = ['#ff8fa3', '#ffd166', '#f4f1de', '#c77dff', '#ff9f6b', '#ffffff'];

/** 주어진 지점마다 작은 꽃 무더기를 만든다. */
export function Flowers({ spots, seed }: { spots: readonly { x: number; z: number; r: number; y?: number }[]; seed: number }) {
  const { leaves, petals } = useMemo(() => {
    const rng = makeRng(seed);
    const l: InstanceItem[] = [];
    const p: InstanceItem[] = [];
    for (const s of spots) {
      const count = Math.round(s.r * s.r * 9);
      for (let i = 0; i < count; i++) {
        const a = rng() * Math.PI * 2;
        const d = Math.sqrt(rng()) * s.r;
        const x = s.x + Math.sin(a) * d;
        const z = s.z + Math.cos(a) * d;
        const h = 0.18 + rng() * 0.22;
        const y0 = s.y ?? 0;
        l.push({ x, z, y: y0 + h * 0.5, scale: [0.2, h, 0.2], rotY: rng() * 3, color: FOLIAGE_GREEN[Math.floor(rng() * 4)] });
        if (rng() < 0.7) p.push({ x, z, y: y0 + h + 0.05, scale: 0.07 + rng() * 0.05, color: PETALS[Math.floor(rng() * PETALS.length)] });
      }
    }
    return { leaves: l, petals: p };
  }, [spots, seed]);
  return (
    <>
      <Instanced items={leaves}>
        <coneGeometry args={[0.5, 1, 5]} />
        <meshStandardMaterial roughness={1} flatShading />
      </Instanced>
      <Instanced items={petals}>
        <icosahedronGeometry args={[1, 0]} />
        <meshStandardMaterial roughness={0.7} flatShading />
      </Instanced>
    </>
  );
}
