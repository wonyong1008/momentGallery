// 캐릭터 모델. 외부 에셋 없이 코드로 만든다 (디자인 기준: docs/design-references/gallery-town-avatar-reference.png).
//
// 관절 단위로 나눈 조각(머리·머리카락·몸통·팔·허벅지·정강이+신발)마다 지오메트리 하나로 합쳐 두고,
// 각 조각을 InstancedMesh 로 그린다. 한 조각 안에 색이 여러 가지 섞여 있으므로(예: 정강이 = 바지 + 밑단 + 신발 + 흰 밑창)
// 정점마다 "어느 색을 쓸지"를 적어 둔다:
//   color  — 곱해지는 색조. 고정색 부위는 그 색 자체
//   aMix.x — 0: 고정색(color 그대로), 1: 인스턴스 색 A, 2: 인스턴스 색 B
//   aMix.y — 흰색 쪽으로 밝히는 정도 (접어 올린 바지 밑단 등)
// 인스턴스 색 A/B 는 캐릭터마다 다르게 넣는다 (CharacterCrowd).
import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { CHAR } from '../game/characterDims';

type Tint = readonly [number, number, number];
const WHITE: Tint = [1, 1, 1];
const FIXED = 0;
const A = 1;
const B = 2;

function lin(hex: string): Tint {
  const c = new THREE.Color(hex);
  return [c.r, c.g, c.b];
}

const EYE = lin('#2a1c19');
const SHINE = lin('#ffffff');
const MOUTH = lin('#9a3f3a');
const CORD = lin('#fff3df');
const RUBBER = lin('#f6f2ea');
const LASH = lin('#1d1413');

/** 정점 색 정보를 채운다. slot 과 tint 의 뜻은 파일 머리말 참고. */
function paint(g: THREE.BufferGeometry, slot: number, tint: Tint = WHITE, lighten = 0): THREE.BufferGeometry {
  const n = g.getAttribute('position').count;
  const color = new Float32Array(n * 3);
  const mix = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) {
    color.set(tint, i * 3);
    mix[i * 2] = slot;
    mix[i * 2 + 1] = lighten;
  }
  g.setAttribute('color', new THREE.BufferAttribute(color, 3));
  g.setAttribute('aMix', new THREE.BufferAttribute(mix, 2));
  g.deleteAttribute('uv');
  return g;
}

/** 정점을 직접 옮긴 뒤에 부른다: 이음매를 붙이고 법선을 다시 계산해 매끈하게 만든다. */
function smooth(g: THREE.BufferGeometry): THREE.BufferGeometry {
  g.deleteAttribute('uv');
  g.deleteAttribute('normal');
  const merged = mergeVertices(g, 1e-4);
  merged.computeVertexNormals();
  g.dispose();
  return merged;
}

function ellipsoid(rx: number, ry: number, rz: number, ws = 10, hs = 8): THREE.BufferGeometry {
  return new THREE.SphereGeometry(1, ws, hs).scale(rx, ry, rz);
}

function merge(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const out = mergeGeometries(parts);
  if (!out) throw new Error('캐릭터 지오메트리를 합치지 못했습니다');
  parts.forEach((p) => p.dispose());
  return out;
}

// ── 머리 표면 위의 자리 계산 ─────────────────────────────
// a: 정면(+Z)에서 오른쪽(+X)으로 돈 각도, e: 수평에서 위로 올라간 각도
const HC = CHAR.headCenter;
const RX = CHAR.headRx;
const RY = CHAR.headRy;
const RZ = CHAR.headRz;

function headPoint(a: number, e: number, scale = 1): THREE.Vector3 {
  return new THREE.Vector3(RX * Math.sin(a) * Math.cos(e) * scale, HC + RY * Math.sin(e) * scale, RZ * Math.cos(a) * Math.cos(e) * scale);
}

/** 머리 표면의 한 점에 붙는 좌표계: X = 오른쪽 접선, Y = 위쪽 접선, Z = 바깥쪽 법선. twist 는 법선 둘레로 돌린 각도. */
function headFrame(a: number, e: number, scale = 1, twist = 0): THREE.Matrix4 {
  const n = new THREE.Vector3((Math.sin(a) * Math.cos(e)) / RX, Math.sin(e) / RY, (Math.cos(a) * Math.cos(e)) / RZ).normalize();
  const right = new THREE.Vector3(0, 1, 0).cross(n).normalize();
  const up = new THREE.Vector3().crossVectors(n, right);
  const m = new THREE.Matrix4().makeBasis(right, up, n).setPosition(headPoint(a, e, scale));
  return twist ? m.multiply(new THREE.Matrix4().makeRotationZ(twist)) : m;
}

// ── 머리(얼굴) ───────────────────────────────────────────
const EYE_A = 0.37;
const EYE_E = -0.1;

function buildHead(): THREE.BufferGeometry {
  // 볼 쪽을 살짝 넓힌 둥근 얼굴. 인스턴스 색 A = 피부, B = 머리카락(눈썹)
  const skull = new THREE.SphereGeometry(1, 24, 15);
  const p = skull.getAttribute('position');
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i);
    const y = p.getY(i);
    const z = p.getZ(i);
    const cheek = 1 + 0.05 * THREE.MathUtils.smoothstep(-y, -0.1, 0.55) * (1 - THREE.MathUtils.smoothstep(-y, 0.55, 1));
    p.setXYZ(i, x * RX * cheek, HC + y * RY, z * RZ);
  }
  const head = paint(smooth(skull), A);
  // 볼의 홍조: 가까운 정점일수록 분홍빛을 띤다 (정점 색이 보간되어 부드럽게 번진다)
  const hp = head.getAttribute('position');
  const hc = head.getAttribute('color');
  const blush = [headPoint(0.66, -0.36), headPoint(-0.66, -0.36)];
  const v = new THREE.Vector3();
  for (let i = 0; i < hp.count; i++) {
    v.fromBufferAttribute(hp, i);
    const d = Math.min(v.distanceTo(blush[0]), v.distanceTo(blush[1]));
    const t = (1 - THREE.MathUtils.smoothstep(d, 0.03, 0.115)) * 0.6;
    hc.setXYZ(i, 1, 1 - 0.3 * t, 1 - 0.3 * t);
  }

  const parts = [head];
  for (const side of [-1, 1]) {
    const frame = headFrame(side * EYE_A, EYE_E, 0.987);
    parts.push(paint(ellipsoid(0.043, 0.06, 0.017, 10, 6).applyMatrix4(frame), FIXED, EYE));
    // 눈빛: 두 눈 모두 같은 쪽 위에 찍어 한 방향에서 빛이 오는 것처럼 보이게 한다
    parts.push(paint(ellipsoid(0.014, 0.016, 0.008, 6, 4).translate(-0.013, 0.024, 0.014).applyMatrix4(frame), FIXED, SHINE));
    parts.push(paint(ellipsoid(0.007, 0.007, 0.005, 5, 3).translate(0.015, -0.022, 0.015).applyMatrix4(frame), FIXED, SHINE));
    // 귀
    parts.push(paint(ellipsoid(0.026, 0.058, 0.044, 6, 5).translate(side * (RX - 0.004), HC - 0.05, -0.01), A, [1, 0.94, 0.92]));
    // 눈썹: 머리카락 색을 어둡게
    parts.push(
      paint(new THREE.CapsuleGeometry(0.0075, 0.045, 1, 4).rotateZ(Math.PI / 2 + side * 0.16).applyMatrix4(headFrame(side * (EYE_A + 0.01), EYE_E + 0.27, 1.0)), B, [0.6, 0.6, 0.6]),
    );
  }
  // 살짝 벌린 웃는 입
  parts.push(paint(new THREE.SphereGeometry(1, 10, 4, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2).scale(0.04, 0.036, 0.014).applyMatrix4(headFrame(0, -0.47, 0.992)), FIXED, MOUTH));
  return merge(parts);
}

/** 여성형 얼굴에 더하는 속눈썹. 눈 위쪽 윤곽을 따라 그리고 바깥쪽 끝을 올린다. */
function buildLashes(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  for (const side of [-1, 1]) {
    const frame = headFrame(side * EYE_A, EYE_E, 0.99);
    const arc = new THREE.TorusGeometry(0.046, 0.0065, 4, 8, 2.5).rotateZ((Math.PI - 2.5) / 2).scale(1, 1.32, 1).translate(0, 0.002, 0.014);
    parts.push(paint(arc.applyMatrix4(frame), FIXED, LASH));
    for (const [dx, dy, rot] of [
      [0.046, 0.022, -1.05],
      [0.036, 0.042, -0.6],
    ]) {
      const tip = new THREE.ConeGeometry(0.007, 0.034, 4).translate(0, 0.017, 0).rotateZ(rot * side).translate(side * dx, dy, 0.012);
      parts.push(paint(tip.applyMatrix4(frame), FIXED, LASH));
    }
  }
  return merge(parts);
}

// ── 머리카락 ─────────────────────────────────────────────
// 매끈한 껍질이 머리 전체의 덩어리를 만들고, 가장자리(앞머리·옆머리·목덜미)에만 끝이 뾰족한 가닥을 얹는다.
/** 두피를 덮는 껍질. 얼굴이 보이는 부분과 목덜미 아래는 머리 안쪽으로 밀어 넣어 가린다. */
function hairShell(napeE: number): THREE.BufferGeometry {
  const g = new THREE.SphereGeometry(1, 26, 15);
  const p = g.getAttribute('position');
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i);
    const y = p.getY(i);
    const z = p.getZ(i);
    const a = Math.atan2(x, z);
    const e = Math.asin(THREE.MathUtils.clamp(y, -1, 1));
    const inFace = e < -0.5 ? Math.abs(a) < 1.2 : (a / 1.2) ** 2 + ((e + 0.5) / 0.97) ** 2 < 1;
    const hidden = inFace || e < napeE;
    // 정수리와 뒤통수 쪽에 볼륨을 더 준다
    const s = hidden ? 0.9 : 1.07 + 0.06 * Math.max(0, y) ** 1.2 + 0.04 * Math.max(0, -z);
    p.setXYZ(i, x * RX * s, HC + y * RY * s, z * RZ * s);
  }
  return paint(smooth(g), A);
}

interface LockOptions {
  /** 뿌리 위치 */
  a: number;
  e: number;
  len: number;
  width: number;
  thick?: number;
  /** 아래 방향에서 옆으로 튼 각도 */
  twist?: number;
  /** 머리 둥근 면을 따라 감기는 정도 (1 = 딱 붙음, 0 = 곧게, 음수 = 바깥으로 뻗침) */
  hug?: number;
  /** 끝으로 갈수록 옆으로 휘는 정도 */
  curl?: number;
  tint?: Tint;
  /** 뿌리를 두피에서 띄우는 배율 */
  lift?: number;
}

/** 머리카락 한 가닥: 납작하고 뿌리가 둥글며 끝이 뾰족하다. */
function lock(o: LockOptions): THREE.BufferGeometry {
  const g = new THREE.SphereGeometry(1, 7, 5);
  const p = g.getAttribute('position');
  const R = 0.38;
  for (let i = 0; i < p.count; i++) {
    // s: 뿌리(0)에서 끝(1). 가장 굵은 곳이 뿌리 쪽 1/3 지점에 오도록 늘인다.
    const s = THREE.MathUtils.clamp((1 - p.getY(i)) / 2, 0, 1);
    const along = o.len * s ** 1.6;
    // 끝을 한 번 더 좁혀 뾰족하게 만든다
    const taper = 1 - 0.5 * s * s;
    const x = p.getX(i) * (o.width / 2) * taper + (o.curl ?? 0) * along * along;
    const z = p.getZ(i) * ((o.thick ?? 0.07) / 2) * taper - ((o.hug ?? 1) * along * along) / (2 * R);
    p.setXYZ(i, x, -along, z);
  }
  return paint(smooth(g).applyMatrix4(headFrame(o.a, o.e, o.lift ?? 1.07, o.twist ?? 0)), A, o.tint ?? WHITE);
}

const HAIR_DARK: Tint = [0.88, 0.88, 0.88];
const HAIR_LIGHT: Tint = [1.12, 1.1, 1.08];

/** 정수리에서 삐죽 솟은 머리 */
function tufts(): THREE.BufferGeometry[] {
  return [
    lock({ a: 0.5, e: 1.28, len: 0.17, width: 0.1, thick: 0.07, twist: 2.6, hug: -2.2, curl: 1.2, tint: HAIR_LIGHT, lift: 1.1 }),
    lock({ a: -0.4, e: 1.32, len: 0.11, width: 0.08, thick: 0.06, twist: -2.2, hug: -1.8, curl: -1, lift: 1.1 }),
  ];
}

/** 앞머리: [뿌리 각도, 길이, 옆으로 쓸린 정도]. 눈썹 위에서 끝난다. */
function bangs(rows: readonly (readonly [number, number, number])[]): THREE.BufferGeometry[] {
  return rows.map(([a, len, twist], i) => lock({ a, e: 0.8 - Math.abs(a) * 0.2, len, width: 0.25, thick: 0.07, twist, hug: 0.96, tint: i % 2 ? HAIR_LIGHT : WHITE, lift: 1.085 }));
}

function buildShortHair(): THREE.BufferGeometry {
  const parts = [
    hairShell(-0.64),
    ...tufts(),
    ...bangs([
      [-0.86, 0.2, 0.42],
      [-0.46, 0.23, 0.36],
      [-0.06, 0.21, 0.4],
      [0.36, 0.24, 0.5],
      [0.8, 0.19, -0.35],
    ]),
  ];
  // 옆머리: 귀 앞으로 내려온다
  for (const side of [-1, 1]) {
    parts.push(lock({ a: side * 1.22, e: 0.5, len: 0.32, width: 0.2, thick: 0.075, twist: side * 0.1, hug: 0.92, tint: HAIR_DARK }));
    // 귀 위에서 바깥으로 뻗친 가닥
    parts.push(lock({ a: side * 1.5, e: 0.3, len: 0.3, width: 0.24, thick: 0.09, twist: -side * 0.22, hug: 0.42, tint: HAIR_LIGHT }));
  }
  // 목덜미: 끝이 살짝 바깥으로 뻗쳐 삐죽한 윤곽을 만든다
  const nape = [-2.75, -2.25, -1.78, 1.78, 2.25, 2.75, Math.PI];
  nape.forEach((a, i) => parts.push(lock({ a, e: 0.02, len: 0.29, width: 0.32, thick: 0.085, twist: (i % 2 ? 0.2 : -0.2) + Math.sign(Math.sin(a)) * 0.1, hug: 0.56, tint: i % 2 ? HAIR_DARK : WHITE })));
  return merge(parts);
}

/**
 * 뒤와 옆을 덮어 어깨 아래로 내려오는 긴 머리채. 옆은 어깨에 닿는 길이, 뒤는 등까지 내려온다.
 * 속이 찬 덩어리로 만든다: 앞쪽 절반은 귀 뒤의 평평한 면으로 눌러, 정면에서 보면 목 뒤로 머리채가 보인다.
 */
function hairCurtain(): THREE.BufferGeometry {
  const NU = 22;
  const NV = 6;
  const FRONT_Z = -0.035;
  const positions: number[] = [];
  const index: number[] = [];
  for (let iu = 0; iu <= NU; iu++) {
    const a = (iu / NU) * Math.PI * 2;
    // 뒤통수 한가운데에 가까운 정도: 뒤 1 → 옆 0
    const back = 1 - THREE.MathUtils.smoothstep(Math.abs(Math.PI - a), 0.3, 1.75);
    const top = RY * 0.3;
    const bottom = -(0.35 + 0.21 * back + 0.018 * Math.sin(a * 5));
    for (let iv = 0; iv <= NV; iv++) {
      // 마지막 줄은 안쪽으로 접어 넣어 아래가 막혀 보이게 한다
      const fold = iv === NV;
      const v = fold ? 1 : iv / (NV - 1);
      const y = top + (bottom - top) * v;
      const round = y > 0 ? Math.sqrt(Math.max(0, 1 - (y / (RY * 1.12)) ** 2)) : 1;
      const r = (fold ? 0.5 : 1.11 - 0.27 * v * v) * round;
      positions.push(Math.sin(a) * RX * r, HC + y + (fold ? 0.015 : 0), Math.min(Math.cos(a) * RZ * r, FRONT_Z));
    }
  }
  const row = NV + 1;
  for (let iu = 0; iu < NU; iu++) {
    for (let iv = 0; iv < NV; iv++) {
      const p0 = iu * row + iv;
      const p1 = p0 + row;
      index.push(p0, p0 + 1, p1, p1, p0 + 1, p1 + 1);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  g.setIndex(index);
  return paint(smooth(g), A, [0.94, 0.94, 0.94]);
}

function buildLongHair(): THREE.BufferGeometry {
  const parts = [
    hairShell(-0.5),
    tufts()[0],
    // 가지런히 내려오고 가운데가 살짝 갈라지는 앞머리
    ...bangs([
      [-0.84, 0.22, 0.16],
      [-0.44, 0.25, 0.1],
      [-0.04, 0.22, -0.04],
      [0.38, 0.25, -0.1],
      [0.82, 0.22, -0.18],
    ]),
    hairCurtain(),
  ];
  // 얼굴 옆으로 흘러내리는 옆머리
  for (const side of [-1, 1]) {
    parts.push(lock({ a: side * 1.14, e: 0.52, len: 0.5, width: 0.22, thick: 0.09, twist: side * 0.02, hug: 0.8, tint: HAIR_LIGHT }));
  }
  return merge(parts);
}

// ── 몸통(후드티) ─────────────────────────────────────────
// 원점은 골반 중심. 인스턴스 색 A = 상의, B = 바지
const TORSO_DEPTH = 0.8;

function buildTorso(): THREE.BufferGeometry {
  const y0 = CHAR.hipY;
  // 밑단 밴드 → 불룩한 몸판 → 둥근 어깨 → 목
  const profile: [number, number][] = [
    [0.001, 0.368],
    [0.17, 0.362],
    [0.204, 0.375],
    [0.21, 0.408],
    [0.204, 0.43],
    [0.216, 0.47],
    [0.22, 0.56],
    [0.214, 0.66],
    [0.198, 0.74],
    [0.165, 0.795],
    [0.115, 0.83],
    [0.001, 0.845],
  ];
  const body = new THREE.LatheGeometry(
    profile.map(([r, y]) => new THREE.Vector2(r, y - y0)),
    16,
  ).scale(1, 1, TORSO_DEPTH);
  paint(body, A);
  // 밑단 밴드는 조금 어둡게
  const bp = body.getAttribute('position');
  const bc = body.getAttribute('color');
  for (let i = 0; i < bp.count; i++) if (bp.getY(i) < 0.43 - y0 + 0.002) bc.setXYZ(i, 0.9, 0.9, 0.9);

  // 목을 감싸는 후드: 뒤쪽이 두툼하다
  const hood = new THREE.TorusGeometry(0.125, 0.052, 6, 14).rotateX(Math.PI / 2);
  const hp = hood.getAttribute('position');
  for (let i = 0; i < hp.count; i++) {
    const x = hp.getX(i);
    const y = hp.getY(i);
    const z = hp.getZ(i);
    const backness = Math.max(0, -z / 0.125);
    hp.setXYZ(i, x * (1 + 0.12 * backness), y * (1 + 0.5 * backness) - 0.035 * Math.max(0, z / 0.125) + 0.012 * backness, z * (1 + 0.28 * backness));
  }
  const parts = [
    body,
    paint(smooth(hood).translate(0, 0.815 - y0, -0.02), A, [0.95, 0.95, 0.95]),
    // 등에 늘어진 후드 자락
    paint(ellipsoid(0.155, 0.1, 0.07, 8, 5).rotateX(0.35).translate(0, 0.765 - y0, -0.16), A, [0.95, 0.95, 0.95]),
    // 앞주머니
    paint(ellipsoid(0.115, 0.058, 0.03, 10, 5).translate(0, 0.51 - y0, 0.157), A, [0.88, 0.88, 0.88]),
    // 후드티 아래로 보이는 바지 윗부분
    paint(ellipsoid(0.188, 0.09, 0.148, 12, 6).translate(0, 0.4 - y0, 0), B),
  ];
  // 후드 끈
  for (const side of [-1, 1]) {
    parts.push(paint(new THREE.CapsuleGeometry(0.0095, 0.1, 1, 5).rotateZ(side * 0.1).rotateX(-0.1).translate(side * 0.052, 0.725 - y0, 0.166), FIXED, CORD));
    parts.push(paint(ellipsoid(0.015, 0.02, 0.015, 5, 3).translate(side * 0.058, 0.665 - y0, 0.171), FIXED, CORD));
  }
  return merge(parts);
}

// ── 팔 ───────────────────────────────────────────────────
// 원점은 어깨 관절, 아래(-Y)로 뻗는다. 인스턴스 색 A = 상의, B = 피부
function buildArm(): THREE.BufferGeometry {
  const sleeve = new THREE.CapsuleGeometry(0.076, 0.15, 3, 9).translate(0, -0.075, 0);
  // 소매 끝으로 갈수록 살짝 가늘게
  const p = sleeve.getAttribute('position');
  for (let i = 0; i < p.count; i++) {
    const k = 1 - 0.1 * THREE.MathUtils.clamp(-p.getY(i) / 0.2, 0, 1);
    p.setXYZ(i, p.getX(i) * k, p.getY(i), p.getZ(i) * k);
  }
  return merge([
    paint(sleeve, A),
    // 소매 끝단
    paint(new THREE.CylinderGeometry(0.074, 0.07, 0.045, 9, 1, true).translate(0, -0.2, 0), A, [0.9, 0.9, 0.9]),
    // 손(벙어리장갑 모양)과 엄지
    paint(ellipsoid(0.062, 0.066, 0.058, 8, 6).translate(0, -0.262, 0.004), B),
    paint(ellipsoid(0.024, 0.03, 0.024, 5, 4).translate(0, -0.25, 0.056), B),
  ]);
}

// ── 다리 ─────────────────────────────────────────────────
// 허벅지: 원점은 엉덩이 관절. 인스턴스 색 A = 바지
function buildThigh(): THREE.BufferGeometry {
  return paint(new THREE.CapsuleGeometry(0.092, CHAR.thighLen, 3, 9).translate(0, -CHAR.thighLen / 2, 0), A);
}

// 정강이와 신발: 원점은 무릎. 인스턴스 색 A = 바지, B = 신발
function buildShin(): THREE.BufferGeometry {
  const sole = -CHAR.shinLen;
  const shoeColor: Tint = WHITE;
  const upper = new THREE.SphereGeometry(1, 10, 6);
  const p = upper.getAttribute('position');
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i);
    const y = p.getY(i);
    const z = p.getZ(i);
    // 앞코는 넓고 둥글게, 뒤꿈치는 좁게
    const w = 0.082 * (1 + 0.1 * z);
    p.setXYZ(i, x * w, Math.max(y, -0.55) * 0.07, z * 0.135);
  }
  return merge([
    paint(new THREE.SphereGeometry(0.09, 9, 5), A),
    paint(new THREE.CylinderGeometry(0.09, 0.093, 0.15, 9, 1, true).translate(0, -0.075, 0), A),
    // 접어 올린 밑단: 바지 색을 밝힌다
    paint(new THREE.CylinderGeometry(0.102, 0.102, 0.055, 10).translate(0, -0.142, 0), A, WHITE, 0.3),
    // 발목을 감싸는 신발 목
    paint(new THREE.CylinderGeometry(0.076, 0.082, 0.06, 8, 1, true).translate(0, sole + 0.105, -0.005), B, shoeColor),
    // 신발 몸통
    paint(smooth(upper).translate(0, sole + 0.068, 0.045), B, shoeColor),
    // 흰 고무 앞코와 밑창, 끈 자리
    paint(ellipsoid(0.072, 0.045, 0.06, 8, 5).translate(0, sole + 0.052, 0.138), FIXED, RUBBER),
    paint(new THREE.CapsuleGeometry(0.089, 0.115, 2, 10).rotateX(Math.PI / 2).scale(1, 0.24, 1).translate(0, sole + 0.022, 0.045), FIXED, RUBBER),
    paint(ellipsoid(0.034, 0.014, 0.05, 6, 4).rotateX(0.32).translate(0, sole + 0.128, 0.07), FIXED, RUBBER),
  ]);
}

export const AVATAR_PARTS_3D = ['head', 'lash', 'hairShort', 'hairLong', 'torso', 'arm', 'thigh', 'shin'] as const;
export type AvatarPart3D = (typeof AVATAR_PARTS_3D)[number];

let cache: Record<AvatarPart3D, THREE.BufferGeometry> | null = null;

/** 조각별 원본 지오메트리. 한 번만 만들어 두고, 쓰는 쪽에서 복제해 인스턴스 색을 붙인다. */
export function avatarGeometries(): Record<AvatarPart3D, THREE.BufferGeometry> {
  cache ??= {
    head: buildHead(),
    lash: buildLashes(),
    hairShort: buildShortHair(),
    hairLong: buildLongHair(),
    torso: buildTorso(),
    arm: buildArm(),
    thigh: buildThigh(),
    shin: buildShin(),
  };
  return cache;
}

/** 캐릭터 한 명을 그리는 데 드는 삼각형 수 (머리카락은 한 가지만 센다) */
export function avatarTriangleCount(): number {
  const g = avatarGeometries();
  const tris = (part: AvatarPart3D) => (g[part].index?.count ?? 0) / 3;
  return tris('head') + tris('hairShort') + tris('torso') + 2 * (tris('arm') + tris('thigh') + tris('shin'));
}

let material: THREE.MeshStandardMaterial | null = null;

/** 모든 조각이 함께 쓰는 재질. 정점의 aMix 에 따라 인스턴스 색 A/B 를 골라 입힌다. */
export function avatarMaterial(): THREE.MeshStandardMaterial {
  if (material) return material;
  material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.78, metalness: 0 });
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec2 aMix;\nattribute vec3 iColA;\nattribute vec3 iColB;\nattribute float iFade;\nvarying float vFade;')
      .replace(
        '#include <color_vertex>',
        '#include <color_vertex>\n\tvec3 gtSlot = aMix.x < 0.5 ? vec3( 1.0 ) : ( aMix.x < 1.5 ? iColA : iColB );\n\tvColor.rgb = mix( vColor.rgb * gtSlot, vec3( 1.0 ), aMix.y );\n\tvFade = iFade;',
      );
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vFade;')
      // 나타나고 사라지는 캐릭터(문을 드나드는 NPC): 반투명으로 그리지 않고 화면의 점을 솎아 낸다. 정렬이 필요 없고 불투명 재질 하나로 끝난다
      .replace('#include <clipping_planes_fragment>', '#include <clipping_planes_fragment>\n\tif ( vFade < 0.995 && fract( 52.9829189 * fract( dot( gl_FragCoord.xy, vec2( 0.06711056, 0.00583715 ) ) ) ) > vFade ) discard;')
      // 그늘진 쪽이 탁해지지 않도록 제 색을 조금 더해 준다 (장난감 같은 부드러운 느낌)
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n\ttotalEmissiveRadiance += diffuseColor.rgb * 0.14;');
  };
  material.customProgramCacheKey = () => 'gallery-town-avatar-2';
  return material;
}
