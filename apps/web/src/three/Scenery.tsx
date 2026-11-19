// 야외 장면 공용 요소: 하늘·조명·설산·구름, 나무, 화단, 가로등, 벤치, 꽃, 흩날리는 꽃잎
// 색과 밝기는 game/environment.ts 의 시간대·계절 설정에서 가져온다 (useEnvironment).
import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { SeasonSettings } from '../game/environment';
import { playerPosition } from '../game/playerState';
import { makeRng } from '../game/rng';
import { useEnvironment, useQuality } from '../store';
import { Instanced, type InstanceItem } from './Instanced';
import { bannerTexture, glowTexture, patternTexture } from './proceduralTextures';

export function OutdoorEnvironment() {
  const { time, season } = useEnvironment();
  return (
    <>
      <SkyDome />
      <fog attach="fog" args={[time.fog.color, time.fog.near, time.fog.far]} />
      <hemisphereLight args={[time.ambient.sky, time.ambient.ground, time.ambient.intensity]} />
      <SunLight />
      <Mountains palette={season.mountain} />
      <Clouds />
      <Drift />
    </>
  );
}

/** 그림자를 드리우는 햇빛. 그림자 영역이 항상 플레이어 주변을 덮도록 따라다닌다. */
function SunLight() {
  const light = useRef<THREE.DirectionalLight>(null);
  const target = useMemo(() => new THREE.Object3D(), []);
  const size = useQuality().shadowMapSize;
  const { sun } = useEnvironment().time;
  const offset = useMemo(() => new THREE.Vector3(...sun.offset), [sun]);
  useFrame(() => {
    if (!light.current) return;
    target.position.copy(playerPosition);
    light.current.position.copy(playerPosition).add(offset);
  });
  return (
    <>
      <primitive object={target} />
      <directionalLight
        // 그림자 맵 크기가 바뀌면 조명을 새로 만든다 (이미 만들어진 맵은 크기가 바뀌지 않는다).
        key={size}
        ref={light}
        target={target}
        color={sun.color}
        intensity={sun.intensity}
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
        shadow-radius={4}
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
  const { time } = useEnvironment();
  const uniforms = useMemo(
    () => ({
      uTop: { value: new THREE.Color(time.sky.top) },
      uMid: { value: new THREE.Color(time.sky.mid) },
      uHorizon: { value: new THREE.Color(time.sky.horizon) },
      uSun: { value: new THREE.Color(time.sun.color) },
      uSunDir: { value: new THREE.Vector3(...time.sun.offset).normalize() },
    }),
    [time],
  );
  useFrame(({ camera }) => mesh.current?.position.copy(camera.position));
  return (
    <mesh ref={mesh} renderOrder={-10} frustumCulled={false}>
      <sphereGeometry args={[1400, 32, 16]} />
      <shaderMaterial key={time.label} vertexShader={skyVertex} fragmentShader={skyFragment} uniforms={uniforms} side={THREE.BackSide} depthWrite={false} fog={false} />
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
function Mountains({ palette }: { palette: SeasonSettings['mountain'] }) {
  const geometry = useMemo(() => {
    const rng = makeRng(17);
    const parts: THREE.BufferGeometry[] = [];
    const rock = palette.rock.map((c) => new THREE.Color(c));
    const snow = palette.snow.map((c) => new THREE.Color(c));
    const green = palette.hill.map((c) => new THREE.Color(c));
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
      const dist = 440 + rng() * 200;
      const h = 110 + rng() * 100;
      const cone = new THREE.ConeGeometry(h * (0.75 + rng() * 0.45), h, 7, 3);
      jitter(cone, h * 0.2, h * 0.4);
      const snowLine = h * (-0.12 + rng() * 0.16);
      parts.push(
        paint(cone, (_x, y) => (y > snowLine + (rng() - 0.5) * h * 0.12 ? snow[Math.floor(rng() * snow.length)] : rock[Math.floor(rng() * rock.length)])).translate(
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
      parts.push(paint(mound, () => green[Math.floor(rng() * green.length)]).translate(Math.sin(a) * dist, -rad * 0.12, Math.cos(a) * dist));
    }
    const merged = mergeGeometries(parts)!;
    parts.forEach((g) => g.dispose());
    return merged;
  }, [palette]);
  useEffect(() => () => geometry.dispose(), [geometry]);
  return (
    <mesh geometry={geometry} frustumCulled={false}>
      <meshLambertMaterial vertexColors flatShading />
    </mesh>
  );
}

/** 뭉게구름: 둥근 덩어리 여러 개를 모아 만든다. */
function Clouds() {
  const { cloud } = useEnvironment().time;
  const items = useMemo(() => {
    const rng = makeRng(42);
    const out: InstanceItem[] = [];
    for (let i = 0; i < 12; i++) {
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
      <icosahedronGeometry args={[1, 1]} />
      <meshStandardMaterial color={cloud.color} emissive={cloud.glow} emissiveIntensity={cloud.glowIntensity} roughness={1} fog={false} />
    </Instanced>
  );
}

// ── 나무 ─────────────────────────────────────────────
export interface TreeItem extends InstanceItem {
  kind?: 'round' | 'pine' | 'blossom';
  /** 멀리 있는 배경 나무: 잎 덩어리를 단순하게 그린다 */
  far?: boolean;
}

type Tint = [number, number, number];

/** 시드 기반으로 나무 종류와 잎 색을 정한다. blossom 은 꽃나무가 섞이는 비율(0~1). */
export function styleTrees(items: TreeItem[], seed: number, season: SeasonSettings, blossom = 0.22): TreeItem[] {
  const rng = makeRng(seed);
  return items.map((t) => {
    const roll = rng();
    if (roll < blossom * season.blossomScale) return { ...t, kind: 'blossom', color: season.blossom[Math.floor(rng() * season.blossom.length)] };
    const kind = rng() < 0.36 ? 'pine' : 'round';
    const palette = kind === 'pine' ? season.pine : season.foliage;
    return { ...t, kind, color: palette[Math.floor(rng() * palette.length)] };
  });
}

/**
 * 잎 덩어리 하나. 위쪽을 밝게, 아래쪽을 어둡게 칠해 한 그루 안에서도 입체감이 나게 한다.
 * detail 0 은 면이 20개뿐이지만 법선을 둥글게 주어 멀리서는 매끈한 덩어리로 보인다.
 */
function blob(radius: number, x: number, y: number, z: number, tint: Tint, detail: number, squash = 0.86): THREE.BufferGeometry {
  const g = new THREE.IcosahedronGeometry(1, detail);
  const p = g.getAttribute('position');
  const normals = new Float32Array(p.count * 3);
  const colors = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) {
    const len = Math.hypot(p.getX(i), p.getY(i), p.getZ(i)) || 1;
    normals.set([p.getX(i) / len, p.getY(i) / len, p.getZ(i) / len], i * 3);
    const shade = 0.78 + 0.34 * ((p.getY(i) / len + 1) / 2);
    colors.set([tint[0] * shade, tint[1] * shade, tint[2] * shade], i * 3);
  }
  g.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  g.deleteAttribute('uv');
  return g.scale(radius, radius * squash, radius).translate(x, y, z);
}

const WHITE: Tint = [1, 1, 1];
const DEEP: Tint = [0.88, 0.9, 0.9];
const BRIGHT: Tint = [1.1, 1.08, 1.06];

function roundCanopy(detail: number): THREE.BufferGeometry {
  return mergeGeometries([
    blob(1.55, 0, 3.45, 0, WHITE, detail),
    blob(1.15, 1.1, 2.95, 0.3, DEEP, detail),
    blob(1.1, -1.05, 3.05, -0.4, WHITE, detail),
    blob(1.0, 0.15, 4.45, 0.2, BRIGHT, detail),
    blob(0.9, -0.3, 3.0, 1.05, DEEP, detail),
  ])!;
}

/** 꽃나무: 옆으로 넓게 퍼진 우산 모양 */
function blossomCanopy(detail: number): THREE.BufferGeometry {
  const pale: Tint = [1.14, 1.16, 1.14];
  return mergeGeometries([
    blob(1.5, 0, 3.7, 0, WHITE, detail, 0.8),
    blob(1.2, 1.45, 3.3, 0.2, DEEP, detail, 0.78),
    blob(1.2, -1.4, 3.35, -0.3, WHITE, detail, 0.78),
    blob(1.1, 0.2, 3.3, 1.4, pale, detail, 0.78),
    blob(1.1, -0.1, 3.4, -1.4, DEEP, detail, 0.78),
    blob(1.0, 0.5, 4.5, -0.1, pale, detail, 0.8),
    blob(0.8, -0.8, 4.3, 0.6, BRIGHT, detail, 0.8),
  ])!;
}

function pineCanopy(): THREE.BufferGeometry {
  const cone = (r: number, h: number, y: number, tint: Tint) => {
    const g = new THREE.ConeGeometry(r, h, 8).translate(0, y, 0);
    const count = g.getAttribute('position').count;
    const colors = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) colors.set(tint, i * 3);
    g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    g.deleteAttribute('uv');
    return g;
  };
  return mergeGeometries([cone(1.5, 2.2, 2.4, [0.86, 0.9, 0.9]), cone(1.2, 2, 3.5, WHITE), cone(0.85, 1.8, 4.6, [1.1, 1.1, 1.04])])!;
}

function trunkGeometry(): THREE.BufferGeometry {
  return mergeGeometries([
    new THREE.CylinderGeometry(0.17, 0.34, 2.6, 7).translate(0, 1.3, 0),
    new THREE.CylinderGeometry(0.08, 0.15, 1.5, 5).rotateZ(0.75).translate(-0.6, 2.6, 0),
    new THREE.CylinderGeometry(0.08, 0.15, 1.4, 5).rotateZ(-0.65).translate(0.55, 2.7, 0.1),
    new THREE.CylinderGeometry(0.07, 0.12, 1.1, 5).rotateX(0.7).translate(0, 2.7, 0.45),
  ])!;
}

const TRUNK = '#7b5a45';
const TRUNK_BLOSSOM = '#5d4038';

export function Trees({ items }: { items: readonly TreeItem[] }) {
  const density = useQuality().decorDensity;
  const groups = useMemo(() => {
    const shown = density >= 1 ? items : items.filter((t, i) => !t.far || (i * 0.6180339) % 1 < density);
    const of = (kind: TreeItem['kind'], far: boolean) => shown.filter((t) => (t.kind ?? 'round') === kind && Boolean(t.far) === far);
    return {
      trunks: shown.map((t) => ({ ...t, color: t.kind === 'blossom' ? TRUNK_BLOSSOM : TRUNK })),
      round: of('round', false),
      roundFar: of('round', true),
      blossom: of('blossom', false),
      blossomFar: of('blossom', true),
      pine: shown.filter((t) => t.kind === 'pine'),
    };
  }, [items, density]);
  const geo = useMemo(
    () => ({
      trunk: trunkGeometry(),
      round: roundCanopy(1),
      roundFar: roundCanopy(0),
      blossom: blossomCanopy(1),
      blossomFar: blossomCanopy(0),
      pine: pineCanopy(),
    }),
    [],
  );
  useEffect(() => () => Object.values(geo).forEach((g) => g.dispose()), [geo]);
  const leaves = (list: readonly TreeItem[], geometry: THREE.BufferGeometry, flat = false) => (
    <Instanced items={list} castShadow>
      <primitive object={geometry} attach="geometry" />
      <meshStandardMaterial roughness={1} vertexColors flatShading={flat} />
    </Instanced>
  );
  return (
    <>
      <Instanced items={groups.trunks} castShadow>
        <primitive object={geo.trunk} attach="geometry" />
        <meshStandardMaterial roughness={1} flatShading />
      </Instanced>
      {leaves(groups.round, geo.round)}
      {leaves(groups.roundFar, geo.roundFar)}
      {leaves(groups.blossom, geo.blossom)}
      {leaves(groups.blossomFar, geo.blossomFar)}
      {leaves(groups.pine, geo.pine, true)}
    </>
  );
}

// ── 돌 화단 ──────────────────────────────────────────
/** 낮은 돌담을 두른 둥근 화단. 나무와 꽃은 따로 심는다 (Trees, FlowerBeds). */
export function Planters({ items }: { items: readonly InstanceItem[] }) {
  const { season } = useEnvironment();
  const wall = useMemo(() => {
    // 위가 둥글게 말린 돌 테두리
    const profile = [
      [1.3, 0],
      [1.66, 0],
      [1.68, 0.1],
      [1.6, 0.16],
      [1.6, 0.44],
      [1.66, 0.5],
      [1.64, 0.6],
      [1.5, 0.64],
      [1.36, 0.6],
      [1.3, 0.5],
    ].map(([r, y]) => new THREE.Vector2(r, y));
    return new THREE.LatheGeometry(profile, 20);
  }, []);
  useEffect(() => () => wall.dispose(), [wall]);
  return (
    <>
      <Instanced items={items} castShadow receiveShadow>
        <primitive object={wall} attach="geometry" />
        <meshStandardMaterial color="#e3d5c3" map={patternTexture('speckle', 6, 1)} roughness={0.95} />
      </Instanced>
      <Instanced items={items} receiveShadow>
        <cylinderGeometry args={[1.4, 1.4, 0.56, 20]} />
        <meshStandardMaterial color={season.grass} roughness={1} />
      </Instanced>
    </>
  );
}

// ── 가로등 ───────────────────────────────────────────
/** 검은 주철 가로등. banner 를 켜면 기둥에 Gallery Town 깃발을 건다. */
export function Lamps({ items, banner }: { items: readonly InstanceItem[]; banner?: boolean }) {
  const { lampGlow } = useEnvironment().time;
  const geo = useMemo(() => {
    const pole = new THREE.LatheGeometry(
      [
        [0.3, 0],
        [0.3, 0.1],
        [0.2, 0.2],
        [0.15, 0.5],
        [0.1, 0.62],
        [0.075, 0.72],
        [0.065, 3.1],
        [0.11, 3.18],
        [0.07, 3.26],
        [0.2, 3.34],
        [0.001, 3.36],
      ].map(([r, y]) => new THREE.Vector2(r, y)),
      10,
    );
    pole.deleteAttribute('uv');
    const add = (g: THREE.BufferGeometry) => {
      const flat = g.index ? g.toNonIndexed() : g;
      flat.deleteAttribute('uv');
      return flat;
    };
    const parts = [
      add(pole),
      // 등갓과 꼭지
      add(new THREE.ConeGeometry(0.34, 0.24, 6).translate(0, 4.0, 0)),
      add(new THREE.SphereGeometry(0.06, 6, 5).translate(0, 4.16, 0)),
      // 깃발을 거는 가로대
      add(new THREE.CylinderGeometry(0.03, 0.03, 0.9, 6).rotateZ(Math.PI / 2).translate(0.45, 3.02, 0)),
    ];
    // 유리를 감싸는 살
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2 + Math.PI / 6;
      parts.push(add(new THREE.CylinderGeometry(0.014, 0.014, 0.52, 4).rotateZ(0.1).rotateY(-a).translate(Math.cos(a) * 0.2, 3.62, Math.sin(a) * 0.2)));
    }
    const banners = [new THREE.PlaneGeometry(0.72, 1.5).translate(0.5, 2.24, 0.012), new THREE.PlaneGeometry(0.72, 1.5).rotateY(Math.PI).translate(0.5, 2.24, -0.012)];
    return {
      pole: mergeGeometries(parts)!,
      lantern: new THREE.CylinderGeometry(0.23, 0.16, 0.5, 6).translate(0, 3.62, 0),
      banner: mergeGeometries(banners)!,
    };
  }, []);
  useEffect(() => () => Object.values(geo).forEach((g) => g.dispose()), [geo]);
  const glowItems = useMemo(() => items.map((l) => ({ x: l.x, z: l.z, y: 3.62 })), [items]);
  const glowGeo = useMemo(() => new THREE.PlaneGeometry(1, 1), []);
  useEffect(() => () => glowGeo.dispose(), [glowGeo]);
  const glowMesh = useRef<THREE.InstancedMesh>(null);
  const tmp = useMemo(() => ({ m: new THREE.Matrix4(), p: new THREE.Vector3(), s: new THREE.Vector3(2.6, 2.6, 2.6) }), []);
  // 빛 번짐은 항상 카메라를 향한다 (가로등마다 스프라이트를 따로 두지 않고 한 번에 그린다).
  useFrame(({ camera }) => {
    const mesh = glowMesh.current;
    if (!mesh) return;
    glowItems.forEach((g, i) => {
      tmp.m.compose(tmp.p.set(g.x, g.y, g.z), camera.quaternion, tmp.s);
      mesh.setMatrixAt(i, tmp.m);
    });
    mesh.instanceMatrix.needsUpdate = true;
  });
  return (
    <>
      <Instanced items={items} castShadow>
        <primitive object={geo.pole} attach="geometry" />
        <meshStandardMaterial color="#2b2f38" roughness={0.55} metalness={0.45} />
      </Instanced>
      <Instanced items={items}>
        <primitive object={geo.lantern} attach="geometry" />
        <meshBasicMaterial color="#ffe9b5" toneMapped={false} />
      </Instanced>
      {banner && (
        <Instanced items={items}>
          <primitive object={geo.banner} attach="geometry" />
          <meshStandardMaterial map={bannerTexture()} roughness={0.9} />
        </Instanced>
      )}
      {glowItems.length > 0 && (
        <instancedMesh key={glowItems.length} ref={glowMesh} args={[glowGeo, undefined, glowItems.length]} frustumCulled={false}>
          <meshBasicMaterial map={glowTexture()} color="#ffd98a" transparent opacity={0.25 + 0.55 * lampGlow} depthWrite={false} blending={THREE.AdditiveBlending} />
        </instancedMesh>
      )}
    </>
  );
}

// ── 벤치 ─────────────────────────────────────────────
export function Benches({ items }: { items: readonly InstanceItem[] }) {
  const geo = useMemo(() => {
    const slats: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 4; i++) slats.push(new THREE.BoxGeometry(2.2, 0.05, 0.13).translate(0, 0.5, -0.24 + i * 0.16));
    for (let i = 0; i < 3; i++) slats.push(new THREE.BoxGeometry(2.2, 0.13, 0.045).translate(0, 0.72 + i * 0.17, -0.36).rotateX(-0.14));
    const frame: THREE.BufferGeometry[] = [];
    for (const x of [-0.95, 0.95]) {
      frame.push(new THREE.BoxGeometry(0.07, 0.5, 0.07).translate(x, 0.25, 0.22));
      frame.push(new THREE.BoxGeometry(0.07, 1.1, 0.07).translate(x, 0.56, -0.3).rotateX(-0.14));
      frame.push(new THREE.BoxGeometry(0.07, 0.06, 0.62).translate(x, 0.46, -0.04));
      // 둥글게 말린 팔걸이
      frame.push(new THREE.TorusGeometry(0.16, 0.03, 5, 10, Math.PI).rotateY(Math.PI / 2).translate(x, 0.62, 0.04).toNonIndexed());
    }
    return { wood: mergeGeometries(slats)!, frame: mergeGeometries(frame.map((g) => (g.index ? g.toNonIndexed() : g)))! };
  }, []);
  useEffect(() => () => Object.values(geo).forEach((g) => g.dispose()), [geo]);
  return (
    <>
      <Instanced items={items} castShadow receiveShadow>
        <primitive object={geo.wood} attach="geometry" />
        <meshStandardMaterial color="#b9783f" map={patternTexture('planks', 0.5, 1)} roughness={0.75} />
      </Instanced>
      <Instanced items={items} castShadow>
        <primitive object={geo.frame} attach="geometry" />
        <meshStandardMaterial color="#2b2f38" roughness={0.55} metalness={0.45} />
      </Instanced>
    </>
  );
}

// ── 꽃밭 ─────────────────────────────────────────────
export interface FlowerSpot {
  x: number;
  z: number;
  r: number;
  y?: number;
  /** 한가운데 비워 둘 반지름 (나무·가로등이 서 있는 자리) */
  hole?: number;
}

/** 주어진 자리마다 둥근 잎 덩어리와 그 위에 핀 꽃송이들을 심는다 (수국처럼 한 포기가 한 가지 색). */
export function FlowerBeds({ spots, seed }: { spots: readonly FlowerSpot[]; seed: number }) {
  const density = useQuality().decorDensity;
  const { season } = useEnvironment();
  const { mounds, blooms } = useMemo(() => {
    const rng = makeRng(seed);
    const m: InstanceItem[] = [];
    const b: InstanceItem[] = [];
    const color = new THREE.Color();
    for (const s of spots) {
      const count = Math.max(2, Math.round(s.r * s.r * 4.2 * density));
      for (let i = 0; i < count; i++) {
        const a = (i / count) * Math.PI * 2 + rng() * 0.7;
        const hole = s.hole ?? 0;
        const d = hole + (s.r - hole) * (0.35 + 0.6 * Math.sqrt(rng()));
        const x = s.x + Math.sin(a) * d;
        const z = s.z + Math.cos(a) * d;
        const y0 = s.y ?? 0;
        const size = 0.3 + rng() * 0.16;
        m.push({ x, z, y: y0 + size * 0.34, scale: [size, size * 0.72, size], rotY: rng() * 6, color: season.foliage[Math.floor(rng() * season.foliage.length)] });
        if (season.flowers.length === 0) continue;
        const base = season.flowers[Math.floor(rng() * season.flowers.length)];
        const n = 5 + Math.floor(rng() * 4);
        for (let k = 0; k < n; k++) {
          // 덩어리 윗면에 고르게 흩어 놓는다
          const ba = rng() * Math.PI * 2;
          const be = 0.25 + rng() * 1.2;
          const br = size * 0.95;
          color.set(base).offsetHSL((rng() - 0.5) * 0.03, 0, (rng() - 0.5) * 0.1);
          b.push({
            x: x + Math.sin(ba) * Math.cos(be) * br,
            z: z + Math.cos(ba) * Math.cos(be) * br,
            y: y0 + size * 0.34 + Math.sin(be) * br * 0.72,
            scale: 0.075 + rng() * 0.05,
            color: `#${color.getHexString()}`,
          });
        }
      }
    }
    return { mounds: m, blooms: b };
  }, [spots, seed, density, season]);
  const geo = useMemo(() => ({ mound: blob(1, 0, 0, 0, WHITE, 1, 1), bloom: blob(1, 0, 0, 0, [1.06, 1.06, 1.06], 0, 1) }), []);
  useEffect(() => () => Object.values(geo).forEach((g) => g.dispose()), [geo]);
  return (
    <>
      <Instanced items={mounds} receiveShadow>
        <primitive object={geo.mound} attach="geometry" />
        <meshStandardMaterial roughness={1} vertexColors />
      </Instanced>
      <Instanced items={blooms}>
        <primitive object={geo.bloom} attach="geometry" />
        <meshStandardMaterial roughness={0.8} vertexColors />
      </Instanced>
    </>
  );
}

// ── 흩날리는 꽃잎·낙엽·눈 ─────────────────────────────
const DRIFT_RANGE = 26;
const DRIFT_HEIGHT = 11;

/** 플레이어 주변에서 천천히 떨어지는 작은 조각들. 계절 설정에 없거나 품질이 낮으면 그리지 않는다. */
function Drift() {
  const { season } = useEnvironment();
  const quality = useQuality();
  const drift = season.drift;
  const count = drift && quality.shadowMapSize > 0 ? Math.round(drift.count * quality.decorDensity) : 0;
  const mesh = useRef<THREE.InstancedMesh>(null);
  const flakes = useMemo(() => {
    const rng = makeRng(77);
    return Array.from({ length: count }, () => ({ x: rng() * DRIFT_RANGE, y: rng() * DRIFT_HEIGHT, z: rng() * DRIFT_RANGE, phase: rng() * 6.28, speed: 0.7 + rng() * 0.6, size: 0.07 + rng() * 0.06 }));
  }, [count]);
  useEffect(() => {
    if (!mesh.current || !drift) return;
    const c = new THREE.Color();
    flakes.forEach((_, i) => mesh.current!.setColorAt(i, c.set(drift.color[i % drift.color.length])));
    if (mesh.current.instanceColor) mesh.current.instanceColor.needsUpdate = true;
  }, [flakes, drift]);
  const tmp = useMemo(() => ({ m: new THREE.Matrix4(), p: new THREE.Vector3(), q: new THREE.Quaternion(), e: new THREE.Euler(), s: new THREE.Vector3() }), []);
  useFrame(({ clock }) => {
    if (!mesh.current || !drift) return;
    const t = clock.elapsedTime;
    const wrap = (v: number, range: number) => ((v % range) + range) % range;
    flakes.forEach((f, i) => {
      // 플레이어를 중심으로 한 상자 안에서 되풀이된다
      const x = playerPosition.x + wrap(f.x + Math.sin(t * 0.4 + f.phase) * 1.2 + t * 0.35 - playerPosition.x, DRIFT_RANGE) - DRIFT_RANGE / 2;
      const z = playerPosition.z + wrap(f.z + Math.cos(t * 0.33 + f.phase) * 1.2 - playerPosition.z, DRIFT_RANGE) - DRIFT_RANGE / 2;
      const y = DRIFT_HEIGHT - wrap(f.y + t * drift.fall * f.speed, DRIFT_HEIGHT);
      tmp.m.compose(tmp.p.set(x, y, z), tmp.q.setFromEuler(tmp.e.set(t * f.speed + f.phase, f.phase, t * 0.7 * f.speed)), tmp.s.setScalar(f.size));
      mesh.current!.setMatrixAt(i, tmp.m);
    });
    mesh.current.instanceMatrix.needsUpdate = true;
  });
  if (count === 0) return null;
  return (
    <instancedMesh key={count} ref={mesh} args={[undefined, undefined, count]} frustumCulled={false}>
      <circleGeometry args={[1, 5]} />
      <meshBasicMaterial side={THREE.DoubleSide} toneMapped={false} />
    </instancedMesh>
  );
}
