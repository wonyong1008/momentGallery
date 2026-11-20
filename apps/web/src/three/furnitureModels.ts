// 가구·소품 모델 (코드로 만든 로우폴리). 치수는 packages/shared 의 FURNITURE_SPECS 와 맞춘다 — 점유 영역 밖으로 나가지 않는다.
// 종류마다 지오메트리를 세 갈래로 합친다:
// - base: 색이 정해진 부분 (나무 다리, 금속, 잎, 받침). 정점 색으로 칠한다
// - tint: 고른 색(variant)이 입혀지는 부분 (소파 천, 벤치·탁자 나무, 화분, 조각). 정점 색은 명암만, 색은 인스턴스 색으로 곱한다
// - glow: 스스로 빛나는 부분 (스탠드 조명의 갓). 조명을 받지 않는 재질 + 인스턴스 색
// 같은 종류는 장면에서 InstancedMesh 하나씩(갈래마다)으로 그리므로 가구 수가 늘어도 드로우콜은 종류 수만큼만 는다.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { FurnitureType } from '@gallery-town/shared';

export interface FurnitureGeometry {
  base: THREE.BufferGeometry | null;
  tint: THREE.BufferGeometry | null;
  glow: THREE.BufferGeometry | null;
}

/** 정점 색을 입힌 비색인 지오메트리 (합치기 전 모양을 맞춘다) */
function paint(g: THREE.BufferGeometry, hex: string | number): THREE.BufferGeometry {
  const flat = g.index ? g.toNonIndexed() : g;
  if (flat !== g) g.dispose();
  const c = typeof hex === 'number' ? new THREE.Color(hex, hex, hex) : new THREE.Color(hex);
  const n = flat.getAttribute('position').count;
  const colors = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) colors.set([c.r, c.g, c.b], i * 3);
  flat.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  if (!flat.getAttribute('uv')) flat.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(n * 2), 2));
  return flat;
}

function merge(parts: THREE.BufferGeometry[]): THREE.BufferGeometry | null {
  if (parts.length === 0) return null;
  const merged = mergeGeometries(parts);
  parts.forEach((g) => g.dispose());
  merged.computeBoundingSphere();
  return merged;
}

const rbox = (w: number, h: number, d: number, r: number) => new RoundedBoxGeometry(w, h, d, 2, Math.min(r, w / 2 - 0.001, h / 2 - 0.001, d / 2 - 0.001));
const lathe = (points: [number, number][], segments = 16) =>
  new THREE.LatheGeometry(
    points.map(([r, y]) => new THREE.Vector2(r, y)),
    segments,
  );
const blob = (r: number, detail = 1) => new THREE.IcosahedronGeometry(r, detail);

const WOOD_DARK = '#7a5038';
const BRASS = '#c9a35a';
const METAL = '#3d3a3a';
const CREAM = '#f4efe6';
const STONE = '#efe9df';
const SOIL = '#5a4334';
const GREENS = ['#4f9a55', '#5fae5c', '#458f52', '#6dba63', '#3f8a4c'];

/** 넓은 잎 하나: 줄기 끝에서 바깥 아래로 처진 납작한 타원 (방 모서리의 화분과 같은 잎) */
function leaf(angle: number, lean: number, height: number, size: number, base: number, color: string): THREE.BufferGeometry[] {
  const stem = new THREE.CylinderGeometry(0.012, 0.018, height - base, 5)
    .translate(0, (height - base) / 2, 0)
    .rotateZ(-lean * 0.55)
    .translate(0, base, 0)
    .rotateY(angle);
  const tipX = Math.sin(lean * 0.55) * (height - base);
  const tipY = base + Math.cos(lean * 0.55) * (height - base);
  const blade = new THREE.SphereGeometry(1, 8, 6)
    .scale(size * 0.5, 0.025, size * 0.34)
    .translate(size * 0.42, 0, 0)
    .rotateZ(-lean * 0.9)
    .translate(tipX, tipY, 0)
    .rotateY(angle);
  return [paint(stem, '#3f7d48'), paint(blade, color)];
}

function sofa(): FurnitureGeometry {
  const tint = [
    // 받침, 앉는 쿠션 둘, 등받이와 등 쿠션, 팔걸이
    paint(rbox(1.62, 0.2, 0.8, 0.06).translate(0, 0.17, 0.02), 0.82),
    paint(rbox(0.68, 0.15, 0.64, 0.06).translate(-0.35, 0.33, 0.07), 1),
    paint(rbox(0.68, 0.15, 0.64, 0.06).translate(0.35, 0.33, 0.07), 1),
    paint(rbox(1.46, 0.46, 0.18, 0.07).rotateX(-0.1).translate(0, 0.54, -0.32), 0.86),
    paint(rbox(0.66, 0.34, 0.16, 0.07).rotateX(-0.16).translate(-0.35, 0.58, -0.2), 0.96),
    paint(rbox(0.66, 0.34, 0.16, 0.07).rotateX(-0.16).translate(0.35, 0.58, -0.2), 0.96),
    paint(rbox(0.18, 0.4, 0.82, 0.08).translate(-0.76, 0.42, 0.01), 0.9),
    paint(rbox(0.18, 0.4, 0.82, 0.08).translate(0.76, 0.42, 0.01), 0.9),
  ];
  const base = [
    // 나무 다리 넷과 쿠션 하나
    ...[-1, 1].flatMap((sx) => [-1, 1].map((sz) => paint(new THREE.CylinderGeometry(0.035, 0.024, 0.09, 8).translate(sx * 0.7, 0.045, sz * 0.32), WOOD_DARK))),
    paint(rbox(0.32, 0.28, 0.11, 0.05).rotateX(-0.25).rotateY(-0.35).translate(0.5, 0.53, -0.08), CREAM),
  ];
  return { base: merge(base), tint: merge(tint), glow: null };
}

function armchair(): FurnitureGeometry {
  const tint = [
    paint(rbox(0.86, 0.2, 0.8, 0.06).translate(0, 0.17, 0.02), 0.82),
    paint(rbox(0.6, 0.16, 0.64, 0.06).translate(0, 0.33, 0.07), 1),
    // 둥근 등받이: 가운데와 양옆으로 살짝 감싸는 두 판
    paint(rbox(0.66, 0.52, 0.18, 0.08).rotateX(-0.12).translate(0, 0.58, -0.32), 0.88),
    paint(rbox(0.3, 0.46, 0.16, 0.07).rotateY(0.5).rotateX(-0.1).translate(-0.3, 0.55, -0.24), 0.86),
    paint(rbox(0.3, 0.46, 0.16, 0.07).rotateY(-0.5).rotateX(-0.1).translate(0.3, 0.55, -0.24), 0.86),
    paint(rbox(0.15, 0.36, 0.78, 0.07).translate(-0.385, 0.42, 0.03), 0.92),
    paint(rbox(0.15, 0.36, 0.78, 0.07).translate(0.385, 0.42, 0.03), 0.92),
  ];
  // 바깥으로 살짝 벌어진 다리
  const base = [-1, 1].flatMap((sx) =>
    [-1, 1].map((sz) =>
      paint(
        new THREE.CylinderGeometry(0.032, 0.02, 0.12, 8)
          .rotateZ(sx * 0.18)
          .rotateX(-sz * 0.18)
          .translate(sx * 0.36, 0.06, sz * 0.32),
        WOOD_DARK,
      ),
    ),
  );
  return { base: merge(base), tint: merge(tint), glow: null };
}

function longBench(): FurnitureGeometry {
  const tint = [
    // 널 세 장
    ...[-0.16, 0, 0.16].map((z, i) => paint(rbox(1.8, 0.06, 0.145, 0.02).translate(0, 0.43, z), [1, 0.94, 0.98][i]!)),
    // 받침 다리 둘과 가로대
    ...[-0.7, 0.7].map((x) => paint(rbox(0.08, 0.36, 0.42, 0.025).translate(x, 0.2, 0), 0.8)),
    ...[-0.7, 0.7].map((x) => paint(rbox(0.12, 0.05, 0.46, 0.02).translate(x, 0.385, 0), 0.86)),
    paint(rbox(1.36, 0.05, 0.05, 0.015).translate(0, 0.12, 0), 0.78),
  ];
  const base = [-0.7, 0.7].flatMap((x) => [-0.17, 0.17].map((z) => paint(new THREE.CylinderGeometry(0.03, 0.03, 0.025, 8).translate(x, 0.0125, z), METAL)));
  return { base: merge(base), tint: merge(tint), glow: null };
}

function roundTable(): FurnitureGeometry {
  const tint = [paint(new THREE.CylinderGeometry(0.4, 0.4, 0.045, 28).translate(0, 0.7, 0), 1), paint(new THREE.CylinderGeometry(0.37, 0.39, 0.03, 28).translate(0, 0.665, 0), 0.82)];
  const base = [
    // 기둥과 받침
    paint(
      lathe([
        [0.001, 0],
        [0.2, 0],
        [0.21, 0.025],
        [0.07, 0.07],
        [0.035, 0.14],
        [0.03, 0.6],
        [0.06, 0.65],
        [0.001, 0.65],
      ]),
      WOOD_DARK,
    ),
    // 탁자 위의 꽃병과 꽃
    paint(
      lathe(
        [
          [0.001, 0],
          [0.05, 0],
          [0.065, 0.05],
          [0.05, 0.13],
          [0.03, 0.17],
          [0.035, 0.19],
          [0.001, 0.19],
        ],
        12,
      ).translate(0.08, 0.722, -0.05),
      CREAM,
    ),
    ...[
      [0.06, 0.95, -0.04, '#ef8fb4'],
      [0.11, 0.93, -0.07, '#f4d58d'],
      [0.07, 0.92, -0.1, '#f6b8cb'],
    ].map(([x, y, z, c]) => paint(blob(0.035, 0).translate(x as number, y as number, z as number), c as string)),
    ...[
      [0.06, -0.04],
      [0.11, -0.07],
      [0.07, -0.1],
    ].map(([x, z]) => paint(new THREE.CylinderGeometry(0.004, 0.004, 0.1, 4).translate(x!, 0.87, z!), '#3f7d48')),
  ];
  return { base: merge(base), tint: merge(tint), glow: null };
}

function plantLarge(): FurnitureGeometry {
  const tint = [
    paint(
      lathe([
        [0.001, 0],
        [0.2, 0],
        [0.25, 0.22],
        [0.3, 0.48],
        [0.32, 0.54],
        [0.28, 0.54],
        [0.26, 0.48],
        [0.001, 0.48],
      ]),
      1,
    ),
  ];
  const base = [paint(new THREE.CylinderGeometry(0.265, 0.265, 0.02, 16).translate(0, 0.5, 0), SOIL)];
  // 키 큰 잎: 아래쪽은 바깥으로, 위쪽은 곧게
  const leaves: [number, number, number, number][] = [
    [0.0, 0.42, 1.25, 0.46],
    [1.2, 0.5, 1.15, 0.44],
    [2.4, 0.4, 1.3, 0.48],
    [3.5, 0.52, 1.1, 0.42],
    [4.7, 0.45, 1.22, 0.46],
    [5.6, 0.36, 1.4, 0.44],
    [0.7, 0.22, 1.6, 0.42],
    [2.0, 0.18, 1.66, 0.4],
    [3.1, 0.25, 1.55, 0.42],
    [4.2, 0.2, 1.62, 0.4],
    [5.1, 0.28, 1.5, 0.42],
  ];
  leaves.forEach(([a, lean, h, size], i) => base.push(...leaf(a, lean, h, size, 0.5, GREENS[i % GREENS.length]!)));
  return { base: merge(base), tint: merge(tint), glow: null };
}

function plantSmall(): FurnitureGeometry {
  const tint = [
    paint(
      lathe([
        [0.001, 0],
        [0.13, 0],
        [0.17, 0.2],
        [0.19, 0.3],
        [0.2, 0.33],
        [0.17, 0.33],
        [0.16, 0.3],
        [0.001, 0.3],
      ]),
      1,
    ),
  ];
  // 둥글게 다듬은 덤불 (깎은 면이 보이는 로우폴리 구)
  const base = [paint(new THREE.CylinderGeometry(0.16, 0.16, 0.02, 14).translate(0, 0.31, 0), SOIL)];
  const puffs: [number, number, number, number][] = [
    [0, 0.5, 0, 0.19],
    [0.1, 0.46, 0.06, 0.14],
    [-0.1, 0.45, 0.05, 0.14],
    [0.02, 0.45, -0.11, 0.14],
    [-0.04, 0.62, -0.02, 0.13],
    [0.06, 0.6, 0.05, 0.11],
  ];
  puffs.forEach(([x, y, z, r], i) => base.push(paint(blob(r, 1).translate(x, y, z), GREENS[(i + 1) % GREENS.length]!)));
  return { base: merge(base), tint: merge(tint), glow: null };
}

/** 스탠드 조명의 갓이 걸린 높이 (빛 번짐 표현을 이 높이에 둔다) */
export const LAMP_SHADE_Y = 1.45;

function floorLamp(): FurnitureGeometry {
  const base = [
    paint(
      lathe([
        [0.001, 0],
        [0.2, 0],
        [0.21, 0.02],
        [0.17, 0.05],
        [0.04, 0.06],
        [0.001, 0.06],
      ]),
      METAL,
    ),
    paint(new THREE.CylinderGeometry(0.016, 0.018, 1.28, 8).translate(0, 0.7, 0), BRASS),
    paint(new THREE.CylinderGeometry(0.03, 0.03, 0.05, 10).translate(0, 1.33, 0), BRASS),
    // 갓 위아래 테
    paint(new THREE.TorusGeometry(0.21, 0.008, 4, 24).rotateX(Math.PI / 2).translate(0, 1.3, 0), BRASS),
    paint(new THREE.TorusGeometry(0.13, 0.008, 4, 20).rotateX(Math.PI / 2).translate(0, 1.6, 0), BRASS),
  ];
  // 갓: 바깥과 안쪽 면 모두 보이게 두 겹, 안쪽 아래에 전구
  const shadeOuter = new THREE.CylinderGeometry(0.13, 0.21, 0.3, 24, 1, true).translate(0, LAMP_SHADE_Y, 0);
  const shadeInner = new THREE.CylinderGeometry(0.125, 0.205, 0.3, 24, 1, true).translate(0, LAMP_SHADE_Y, 0);
  shadeInner.scale(-1, 1, 1); // 안쪽 면이 보이도록 뒤집는다
  const glow = [paint(shadeOuter, 0.92), paint(shadeInner, 1), paint(blob(0.05, 1).translate(0, 1.38, 0), 1)];
  return { base: merge(base), tint: null, glow: merge(glow) };
}

function sculpture(): FurnitureGeometry {
  const base = [
    // 석재 진열대: 받침, 몸통, 윗판
    paint(rbox(0.62, 0.06, 0.62, 0.015).translate(0, 0.03, 0), '#e2dbcf'),
    paint(rbox(0.5, 0.86, 0.5, 0.02).translate(0, 0.49, 0), STONE),
    paint(rbox(0.6, 0.05, 0.6, 0.015).translate(0, 0.945, 0), '#e2dbcf'),
  ];
  // 추상 조각: 둥근 받침 위에 공, 세운 고리, 작은 공
  const tint = [
    paint(new THREE.CylinderGeometry(0.11, 0.13, 0.05, 16).translate(0, 0.995, 0), 0.82),
    paint(blob(0.13, 1).translate(0, 1.15, 0), 1),
    paint(new THREE.TorusGeometry(0.12, 0.042, 10, 22).rotateY(0.5).translate(0.01, 1.36, 0), 0.94),
    paint(blob(0.06, 1).translate(0.02, 1.53, 0), 1),
  ];
  return { base: merge(base), tint: merge(tint), glow: null };
}

const BUILDERS: Record<FurnitureType, () => FurnitureGeometry> = {
  sofa,
  armchair,
  longBench,
  roundTable,
  plantLarge,
  plantSmall,
  floorLamp,
  sculpture,
};

// 같은 종류의 지오메트리는 장면 안에서 하나만 만들어 함께 쓴다 (InstancedMesh, 미리 보기). 쓰는 곳이 없어지면 dispose 한다.
const cache = new Map<FurnitureType, { geometry: FurnitureGeometry; users: number }>();

export function acquireFurnitureGeometry(type: FurnitureType): FurnitureGeometry {
  let entry = cache.get(type);
  if (!entry) {
    entry = { geometry: BUILDERS[type](), users: 0 };
    cache.set(type, entry);
  }
  entry.users++;
  return entry.geometry;
}

export function releaseFurnitureGeometry(type: FurnitureType): void {
  const entry = cache.get(type);
  if (!entry) return;
  entry.users--;
  if (entry.users > 0) return;
  for (const g of [entry.geometry.base, entry.geometry.tint, entry.geometry.glow]) g?.dispose();
  cache.delete(type);
}

/** 모델의 삼각형 수 (성능 기록용) */
export function furnitureTriangles(type: FurnitureType): number {
  const g = BUILDERS[type]();
  let n = 0;
  for (const part of [g.base, g.tint, g.glow]) {
    if (!part) continue;
    n += part.getAttribute('position').count / 3;
    part.dispose();
  }
  return n;
}
