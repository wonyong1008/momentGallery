// 야외 장면 공용 요소: 하늘·조명·먼 산·구름, 나무, 가로등, 벤치, 꽃
import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { playerPosition } from '../game/playerState';
import { quality } from '../game/quality';
import { makeRng } from '../game/rng';
import { Instanced, type InstanceItem } from './Instanced';
import { glowTexture } from './proceduralTextures';

/** 늦은 오후의 따뜻한 빛 */
const SKY = {
  top: '#4f86cf',
  mid: '#a9cbe8',
  horizon: '#ffdcae',
  haze: '#f4dcc0',
  sun: '#fff1d8',
};
/** 해가 있는 방향 (플레이어 기준 상대 위치) */
const SUN_OFFSET = new THREE.Vector3(-34, 36, 30);

export function OutdoorEnvironment() {
  return (
    <>
      <SkyDome />
      <fog attach="fog" args={[SKY.haze, 55, 430]} />
      <hemisphereLight args={['#d6e6ff', '#9a8a68', 1.25]} />
      <SunLight />
      <Hills radius={235} minHeight={16} maxHeight={46} color="#7c9a84" seed={3} />
      <Hills radius={345} minHeight={34} maxHeight={84} color="#93a9bd" seed={8} />
      <Clouds />
    </>
  );
}

/** 그림자를 드리우는 햇빛. 그림자 영역이 항상 플레이어 주변을 덮도록 따라다닌다. */
function SunLight() {
  const light = useRef<THREE.DirectionalLight>(null);
  const target = useMemo(() => new THREE.Object3D(), []);
  useFrame(() => {
    if (!light.current) return;
    target.position.copy(playerPosition);
    light.current.position.copy(playerPosition).add(SUN_OFFSET);
  });
  return (
    <>
      <primitive object={target} />
      <directionalLight
        ref={light}
        target={target}
        color={SKY.sun}
        intensity={2.6}
        castShadow={quality.shadows}
        shadow-mapSize={[2048, 2048]}
        shadow-camera-left={-46}
        shadow-camera-right={46}
        shadow-camera-top={46}
        shadow-camera-bottom={-46}
        shadow-camera-near={1}
        shadow-camera-far={160}
        shadow-bias={-0.0004}
        shadow-normalBias={0.05}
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
    vec3 color = mix(uHorizon, uMid, smoothstep(0.0, 0.22, h));
    color = mix(color, uTop, smoothstep(0.18, 0.75, h));
    float s = max(dot(dir, uSunDir), 0.0);
    color += uSun * (pow(s, 900.0) * 1.2 + pow(s, 10.0) * 0.22);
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
      <sphereGeometry args={[900, 32, 16]} />
      <shaderMaterial vertexShader={skyVertex} fragmentShader={skyFragment} uniforms={uniforms} side={THREE.BackSide} depthWrite={false} fog={false} />
    </mesh>
  );
}

/** 멀리 둘러선 산등성이. 안개에 묻혀 겹겹이 보인다. */
function Hills({ radius, minHeight, maxHeight, color, seed }: { radius: number; minHeight: number; maxHeight: number; color: string; seed: number }) {
  const geometry = useMemo(() => {
    const rng = makeRng(seed);
    const waves = [1, 2, 3, 5, 8].map((f) => ({ f, phase: rng() * Math.PI * 2, amp: 1 / f }));
    const segments = 96;
    const positions: number[] = [];
    const point = (i: number) => {
      const a = (i / segments) * Math.PI * 2;
      let n = 0;
      for (const w of waves) n += Math.sin(a * w.f + w.phase) * w.amp;
      const h = minHeight + (maxHeight - minHeight) * Math.min(1, Math.max(0, n * 0.35 + 0.5));
      return { x: Math.sin(a) * radius, z: Math.cos(a) * radius, h };
    };
    for (let i = 0; i < segments; i++) {
      const p = point(i);
      const q = point(i + 1);
      positions.push(p.x, -6, p.z, q.x, -6, q.z, q.x, q.h, q.z, p.x, -6, p.z, q.x, q.h, q.z, p.x, p.h, p.z);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    return g;
  }, [radius, minHeight, maxHeight, seed]);
  useEffect(() => () => geometry.dispose(), [geometry]);
  return (
    <mesh geometry={geometry} frustumCulled={false}>
      <meshBasicMaterial color={color} side={THREE.DoubleSide} />
    </mesh>
  );
}

function Clouds() {
  const puffs = useMemo(() => {
    const rng = makeRng(42);
    const out: { x: number; y: number; z: number; w: number; h: number; o: number }[] = [];
    for (let i = 0; i < 9; i++) {
      const a = rng() * Math.PI * 2;
      const r = 260 + rng() * 240;
      const y = 110 + rng() * 110;
      for (let k = 0; k < 3; k++) {
        const w = 90 + rng() * 90;
        out.push({ x: Math.sin(a) * r + (k - 1) * w * 0.45, y: y + rng() * 14, z: Math.cos(a) * r + rng() * 30, w, h: w * (0.3 + rng() * 0.12), o: 0.55 + rng() * 0.3 });
      }
    }
    return out;
  }, []);
  const map = glowTexture();
  return (
    <>
      {puffs.map((p, i) => (
        <sprite key={i} position={[p.x, p.y, p.z]} scale={[p.w, p.h, 1]}>
          <spriteMaterial map={map} color="#fff6ea" transparent opacity={p.o} depthWrite={false} fog={false} />
        </sprite>
      ))}
    </>
  );
}

// ── 나무 ─────────────────────────────────────────────
export interface TreeItem extends InstanceItem {
  kind?: 'round' | 'pine';
}

const FOLIAGE_GREEN = ['#5c9a55', '#6fab5c', '#4c8b56', '#83b665'];
const FOLIAGE_AUTUMN = ['#e3a63c', '#d97a3a', '#c9573c'];

/** 시드 기반으로 나무 종류와 잎 색을 정한다 (가끔 단풍 든 나무가 섞인다). */
export function styleTrees(items: InstanceItem[], seed: number): TreeItem[] {
  const rng = makeRng(seed);
  return items.map((t) => {
    const kind = rng() < 0.38 ? 'pine' : 'round';
    const palette = kind === 'round' && rng() < 0.3 ? FOLIAGE_AUTUMN : FOLIAGE_GREEN;
    return { ...t, kind, color: palette[Math.floor(rng() * palette.length)] };
  });
}

function blob(radius: number, x: number, y: number, z: number): THREE.BufferGeometry {
  return new THREE.IcosahedronGeometry(radius, 1).translate(x, y, z);
}

export function Trees({ items }: { items: readonly TreeItem[] }) {
  const round = useMemo(() => items.filter((t) => t.kind !== 'pine'), [items]);
  const pine = useMemo(() => items.filter((t) => t.kind === 'pine'), [items]);
  const trunkItems = useMemo(() => items.map((t) => ({ ...t, color: undefined })), [items]);
  const geo = useMemo(
    () => ({
      trunk: new THREE.CylinderGeometry(0.16, 0.3, 2.4, 7).translate(0, 1.2, 0),
      round: mergeGeometries([blob(1.5, 0, 3.3, 0), blob(1.15, 0.9, 2.7, 0.3), blob(1.1, -0.8, 2.9, -0.4), blob(0.95, 0.1, 4.3, 0.2)])!,
      pine: mergeGeometries([
        new THREE.ConeGeometry(1.5, 2.2, 8).translate(0, 2.4, 0),
        new THREE.ConeGeometry(1.2, 2, 8).translate(0, 3.5, 0),
        new THREE.ConeGeometry(0.85, 1.8, 8).translate(0, 4.6, 0),
      ])!,
    }),
    [],
  );
  useEffect(() => () => Object.values(geo).forEach((g) => g.dispose()), [geo]);
  return (
    <>
      <Instanced items={trunkItems} castShadow>
        <primitive object={geo.trunk} attach="geometry" />
        <meshStandardMaterial color="#7b5b3f" roughness={1} />
      </Instanced>
      <Instanced items={round} castShadow>
        <primitive object={geo.round} attach="geometry" />
        <meshStandardMaterial roughness={1} flatShading />
      </Instanced>
      <Instanced items={pine} castShadow>
        <primitive object={geo.pine} attach="geometry" />
        <meshStandardMaterial roughness={1} flatShading />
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
export function Flowers({ spots, seed }: { spots: readonly { x: number; z: number; r: number }[]; seed: number }) {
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
        l.push({ x, z, y: h * 0.5, scale: [0.2, h, 0.2], rotY: rng() * 3, color: FOLIAGE_GREEN[Math.floor(rng() * 4)] });
        if (rng() < 0.7) p.push({ x, z, y: h + 0.05, scale: 0.07 + rng() * 0.05, color: PETALS[Math.floor(rng() * PETALS.length)] });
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
