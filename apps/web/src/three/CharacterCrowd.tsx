import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import type { AvatarBodyType, AvatarHairStyle } from '@gallery-town/shared';
import { CHAR, LEG_LENGTH } from '../game/characterDims';
import { swingAngle } from '../game/gait';
import { playerPosition } from '../game/playerState';
import { useQuality } from '../store';
import { AVATAR_PARTS_3D, avatarGeometries, avatarMaterial, type AvatarPart3D } from './avatarGeometry';

/** 그려질 캐릭터 한 명의 상태. 배열을 매 프레임 읽으므로 값을 직접 바꾸면 된다. */
export interface CharacterState {
  x: number;
  z: number;
  yaw: number;
  /** 걷기 위상(라디안)과 세기(0 = 서 있음, 1 = 걷는 중) */
  phase: number;
  stride: number;
  /** 걸음의 크기 0(천천히 걷기) ~ 1(달리기). 생략하면 0 */
  gait?: number;
  bodyType: AvatarBodyType;
  hairStyle: AvatarHairStyle;
  shirt: string;
  pants: string;
  skin: string;
  hair: string;
  shoes: string;
  hidden?: boolean;
  /** 고개를 돌린 각도(라디안): 좌우(+ 는 왼쪽), 위아래(+ 는 위). 생략하면 0 */
  headYaw?: number;
  headPitch?: number;
  /** 앉은 정도 0(서 있음) ~ 1(앉음)과 앉는 면의 높이(m) */
  sit?: number;
  seatY?: number;
  /** 나타난 정도 0(안 보임) ~ 1(다 보임). 문을 드나드는 NPC 가 옅어질 때 쓴다. 생략하면 1 */
  fade?: number;
  /** 카메라와 내 캐릭터 사이에 서 있어 옅게 그리는 정도 (game/cameraOcclusion.ts). fade 에 곱한다. 생략하면 1 */
  seeThrough?: number;
}

interface Props {
  characters: readonly CharacterState[];
  /** 그리기 직전에 호출된다. 여기서 위치를 갱신하면 같은 프레임에 반영된다. */
  onBeforeUpdate?: (dt: number, camera: THREE.Camera) => void;
  /** 미리보기처럼 캐릭터가 항상 가까이 있는 화면에서는 true: 거리와 관계없이 팔다리를 움직인다 */
  alwaysDetailed?: boolean;
  /** false 면 그림자 맵에 그리지 않고 발밑에 둥근 그림자만 둔다 */
  castShadows?: boolean;
}

/** 조각마다 캐릭터 한 명당 인스턴스 수 */
const PER: Record<AvatarPart3D, number> = { head: 1, lash: 1, hairShort: 1, hairLong: 1, torso: 1, arm: 2, thigh: 2, shin: 2 };
/** 조각마다 인스턴스 색 A, B 에 넣을 값 */
const COLORS: Record<AvatarPart3D, readonly [keyof Look | null, keyof Look | null]> = {
  head: ['skin', 'hair'],
  lash: [null, null],
  // 머리카락은 쓰는 캐릭터만 앞에서부터 채워 그리므로 색도 그때 따로 쓴다
  hairShort: [null, null],
  hairLong: [null, null],
  torso: ['shirt', 'pants'],
  arm: ['shirt', 'skin'],
  thigh: ['pants', null],
  shin: ['pants', 'shoes'],
};
type Look = Pick<CharacterState, 'shirt' | 'pants' | 'skin' | 'hair' | 'shoes'>;

/** 체형별 배율: 어깨 폭, 팔다리 굵기 */
const BUILD: Record<AvatarBodyType, { shoulder: number; chest: number; limb: number }> = {
  male: { shoulder: 1, chest: 1, limb: 1 },
  female: { shoulder: 0.92, chest: 0.94, limb: 0.9 },
};

/** 그림자를 드리우는 조각. 팔·허벅지처럼 몸통 그림자에 묻히는 조각은 뺀다 */
const SHADOW_PARTS: ReadonlySet<AvatarPart3D> = new Set(['head', 'hairShort', 'hairLong', 'torso', 'shin']);
/** 캐릭터마다 있을 수도 없을 수도 있는 조각: 해당하는 캐릭터 수만큼만 그린다 */
const OPTIONAL_PARTS = ['hairShort', 'hairLong', 'lash'] as const;

/** 앉은 자세: 골반을 앉는 면에서 띄우는 높이, 허벅지를 앞으로 눕히는 각도, 무릎을 접는 각도 */
const SEAT_LIFT = 0.075;
const SIT_THIGH = 1.42;
const SIT_KNEE = 1.3;

/** 화면 밖 캐릭터를 건너뛸 때 쓰는 여유 반지름(m). 그림자가 화면 안으로 드리울 수 있어 넉넉히 둔다 */
const CULL_RADIUS = 3.2;

const root = new THREE.Matrix4();
const torso = new THREE.Matrix4();
const joint = new THREE.Matrix4();
const local = new THREE.Matrix4();
const out = new THREE.Matrix4();
const pos = new THREE.Vector3();
const scl = new THREE.Vector3();
const quat = new THREE.Quaternion();
const euler = new THREE.Euler();
const color = new THREE.Color();
const frustum = new THREE.Frustum();
const viewProjection = new THREE.Matrix4();
const sphere = new THREE.Sphere();
const ZERO = new THREE.Matrix4().makeScale(0, 0, 0);
/** 캐릭터마다 반드시 있는 조각 (숨길 때 크기를 0 으로 만든다) */
const FIXED_PARTS = ['head', 'torso', 'arm', 'thigh', 'shin'] as const;

/** parent 아래에 (위치, 회전, 배율)로 놓인 자식의 행렬을 target 에 쓴다. */
function child(target: THREE.Matrix4, parent: THREE.Matrix4, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1): THREE.Matrix4 {
  local.compose(pos.set(x, y, z), quat.setFromEuler(euler.set(rx, ry, rz, 'YXZ')), scl.set(sx, sy, sz));
  return target.multiplyMatrices(parent, local);
}

/**
 * 캐릭터 무리를 그린다. 관절 단위 조각마다 InstancedMesh 하나를 쓰므로 몇 명이든 드로우콜 수가 같다.
 * 플레이어(1명)와 NPC 군중이 같은 컴포넌트·같은 모델·같은 애니메이션을 쓴다.
 * 색, 체형, 헤어스타일은 인스턴스별 값이라 한 캐릭터를 바꿔도 다른 캐릭터에 영향이 없다.
 */
export function CharacterCrowd({ characters, onBeforeUpdate, alwaysDetailed, castShadows = true }: Props) {
  const n = characters.length;
  const quality = useQuality();
  const shadows = quality.shadowMapSize > 0 && castShadows;
  // 이 거리보다 먼 캐릭터는 팔다리 애니메이션을 생략한다.
  const detailDistance = quality.characterDetailDistance;
  const meshes = useRef<Partial<Record<AvatarPart3D | 'shadow', THREE.InstancedMesh | null>>>({});
  /** 직전에 쓴 외형. 바뀐 캐릭터만 인스턴스 색을 다시 쓴다 */
  const lastLook = useRef<string[]>([]);
  /** 직전 프레임에 화면 밖이어서 숨겨 둔 캐릭터 */
  const culled = useRef<boolean[]>([]);
  /** 캐릭터별 머리카락 색 (선형 RGB) */
  const hairRgb = useRef(new Float32Array(0));
  /** 직전에 쓴 나타난 정도. 바뀐 캐릭터만 다시 쓴다 */
  const lastFade = useRef<number[]>([]);

  // 원본 지오메트리를 복제해 이 무리 전용 인스턴스 색 버퍼를 붙인다.
  const geo = useMemo(() => {
    const base = avatarGeometries();
    const made = {} as Record<AvatarPart3D, THREE.BufferGeometry>;
    for (const part of AVATAR_PARTS_3D) {
      const g = base[part].clone();
      const count = Math.max(1, n * PER[part]);
      for (const name of ['iColA', 'iColB']) {
        const attr = new THREE.InstancedBufferAttribute(new Float32Array(count * 3).fill(1), 3);
        attr.setUsage(THREE.DynamicDrawUsage);
        g.setAttribute(name, attr);
      }
      const fade = new THREE.InstancedBufferAttribute(new Float32Array(count).fill(1), 1);
      fade.setUsage(THREE.DynamicDrawUsage);
      g.setAttribute('iFade', fade);
      made[part] = g;
    }
    return made;
  }, [n]);
  const shadowGeo = useMemo(() => new THREE.CircleGeometry(0.4, 18).rotateX(-Math.PI / 2), []);
  useEffect(() => {
    lastLook.current = [];
    culled.current = [];
    lastFade.current = [];
    return () => Object.values(geo).forEach((g) => g.dispose());
  }, [geo]);
  useEffect(() => () => shadowGeo.dispose(), [shadowGeo]);

  useFrame(({ camera, clock }, rawDt) => {
    const time = clock.elapsedTime;
    onBeforeUpdate?.(Math.min(rawDt, 0.05), camera);
    const m = meshes.current as Record<AvatarPart3D, THREE.InstancedMesh | null | undefined> & { shadow?: THREE.InstancedMesh | null };
    for (const part of AVATAR_PARTS_3D) if (!m[part]) return;

    // 색: 외형이 바뀐 캐릭터만 다시 쓴다.
    let colorsChanged = false;
    for (let i = 0; i < n; i++) {
      const c = characters[i];
      const key = c.shirt + c.pants + c.skin + c.hair + c.shoes;
      if (lastLook.current[i] === key) continue;
      lastLook.current[i] = key;
      colorsChanged = true;
      if (hairRgb.current.length !== n * 3) hairRgb.current = new Float32Array(n * 3);
      color.set(c.hair).toArray(hairRgb.current, i * 3);
      for (const part of AVATAR_PARTS_3D) {
        const [ka, kb] = COLORS[part];
        const a = geo[part].getAttribute('iColA') as THREE.InstancedBufferAttribute;
        const b = geo[part].getAttribute('iColB') as THREE.InstancedBufferAttribute;
        for (let k = 0; k < PER[part]; k++) {
          const index = i * PER[part] + k;
          if (ka && c[ka]) a.setXYZ(index, color.set(c[ka]).r, color.g, color.b);
          if (kb && c[kb]) b.setXYZ(index, color.set(c[kb]).r, color.g, color.b);
        }
      }
    }
    if (colorsChanged) {
      for (const part of AVATAR_PARTS_3D) {
        (geo[part].getAttribute('iColA') as THREE.InstancedBufferAttribute).needsUpdate = true;
        (geo[part].getAttribute('iColB') as THREE.InstancedBufferAttribute).needsUpdate = true;
      }
    }

    camera.updateMatrixWorld();
    frustum.setFromProjectionMatrix(viewProjection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));

    // 머리카락·속눈썹은 해당하는 캐릭터만 앞에서부터 채운다 (안 쓰는 인스턴스를 그리지 않는다).
    const used = { hairShort: 0, hairLong: 0, lash: 0 };
    const hairColorShort = geo.hairShort.getAttribute('iColA') as THREE.InstancedBufferAttribute;
    const hairColorLong = geo.hairLong.getAttribute('iColA') as THREE.InstancedBufferAttribute;
    const rgb = hairRgb.current;
    const fadeOf = (part: AvatarPart3D) => geo[part].getAttribute('iFade') as THREE.InstancedBufferAttribute;
    const fadeShort = fadeOf('hairShort');
    const fadeLong = fadeOf('hairLong');
    const fadeLash = fadeOf('lash');
    let fadeChanged = false;

    for (let i = 0; i < n; i++) {
      const c = characters[i];
      // 숨긴 캐릭터와 화면 밖 캐릭터는 한 번만 지우고, 그 뒤로는 계산을 건너뛴다.
      const offscreen = !frustum.intersectsSphere(sphere.set(pos.set(c.x, 0.8, c.z), CULL_RADIUS));
      if (c.hidden || offscreen) {
        if (!culled.current[i]) {
          culled.current[i] = true;
          for (const part of FIXED_PARTS) for (let k = 0; k < PER[part]; k++) m[part]!.setMatrixAt(i * PER[part] + k, ZERO);
          m.shadow?.setMatrixAt(i, ZERO);
        }
        continue;
      }
      culled.current[i] = false;

      const near = alwaysDetailed || Math.hypot(c.x - playerPosition.x, c.z - playerPosition.z) < detailDistance;
      const build = BUILD[c.bodyType] ?? BUILD.male;
      // 앉은 자세는 거리와 관계없이 적용한다 (멀리서도 벤치에 앉아 있어야 한다)
      const sit = c.sit ?? 0;
      const stand = 1 - sit;
      const walk = near ? c.stride * stand : 0;
      const rest = near ? (1 - c.stride) * (1 - sit * 0.5) : 0;
      const gait = c.gait ?? 0;
      const amp = swingAngle(gait) * walk;
      const sinP = Math.sin(c.phase);
      const cosP = Math.cos(c.phase);
      // 다리가 벌어질 때 골반이 내려가야 디딘 발이 땅에 붙는다. 달릴 때는 조금 더 튄다.
      const drop = LEG_LENGTH * (1 - Math.cos(amp * sinP)) - gait * walk * 0.02 * Math.abs(cosP);
      // 골반 높이: 서 있을 때는 다리 길이, 앉으면 앉는 면 위 (허벅지 굵기만큼 띄운다)
      const hip = (CHAR.hipY - drop) * stand + ((c.seatY ?? 0.5) + SEAT_LIFT) * sit;
      // 서 있을 때: 숨 쉬듯 몸이 오르내리고 고개와 팔이 조금씩 움직인다. 캐릭터마다 박자를 어긋나게 한다.
      const breath = Math.sin(time * 2 + i * 1.7) * rest;
      const sway = Math.sin(time * 0.6 + i * 2.3) * rest;
      const lean = (0.06 + 0.14 * gait) * walk - 0.05 * sit;
      const headYaw = near ? (c.headYaw ?? 0) : 0;
      const headPitch = near ? (c.headPitch ?? 0) : 0;

      // 나타난 정도: 바뀐 캐릭터만 인스턴스 값을 다시 쓴다
      const fade = (c.fade ?? 1) * (c.seeThrough ?? 1);
      if (lastFade.current[i] !== fade) {
        lastFade.current[i] = fade;
        fadeChanged = true;
        for (const part of FIXED_PARTS) for (let k = 0; k < PER[part]; k++) fadeOf(part).setX(i * PER[part] + k, fade);
      }

      root.makeRotationY(c.yaw).setPosition(c.x, 0, c.z);
      const shadowScale = c.fade ?? 1;
      m.shadow?.setMatrixAt(i, out.makeScale(shadowScale, 1, shadowScale).setPosition(c.x, 0.03, c.z));

      // 몸통: 골반을 축으로 앞으로 숙이고, 걸음에 맞춰 어깨를 조금 튼다.
      const twist = 0.13 * sinP * walk;
      child(torso, root, sway * 0.004, hip, 0, lean, twist, -0.035 * sinP * walk + sway * 0.012, build.chest, 1 + breath * 0.014, 1 + breath * 0.02);
      m.torso!.setMatrixAt(i, torso);

      // 머리: 몸통 위에 얹되, 숙인 만큼 되돌려 정면을 보게 한다. 둘러보거나 작품을 올려다볼 때는 고개를 돌린다.
      child(
        out,
        torso,
        0,
        (CHAR.neckY - CHAR.hipY) / (1 + breath * 0.014) + breath * 0.004,
        0,
        -lean * 0.75 + breath * 0.012 - headPitch,
        -twist * 0.8 + sway * 0.07 + headYaw,
        sway * 0.03,
        1 / build.chest,
        1 / (1 + breath * 0.014),
        1 / (1 + breath * 0.02),
      );
      m.head!.setMatrixAt(i, out);
      if (c.hairStyle === 'long') {
        hairColorLong.setXYZ(used.hairLong, rgb[i * 3], rgb[i * 3 + 1], rgb[i * 3 + 2]);
        fadeLong.setX(used.hairLong, fade);
        m.hairLong!.setMatrixAt(used.hairLong++, out);
      } else {
        hairColorShort.setXYZ(used.hairShort, rgb[i * 3], rgb[i * 3 + 1], rgb[i * 3 + 2]);
        fadeShort.setX(used.hairShort, fade);
        m.hairShort!.setMatrixAt(used.hairShort++, out);
      }
      if (c.bodyType === 'female') {
        fadeLash.setX(used.lash, fade);
        m.lash!.setMatrixAt(used.lash++, out);
      }

      for (let k = 0; k < 2; k++) {
        const side = k === 0 ? -1 : 1;
        // 왼발과 오른발은 반 주기 어긋난다. 팔은 같은 쪽 다리와 반대로 흔든다.
        const s = side * sinP;
        const forward = side * cosP;
        // 팔: 서 있을 때는 몸에서 조금 벌리고, 걸을 때는 붙여서 앞뒤로 흔든다. 앉으면 무릎 위로 모은다.
        child(
          joint,
          torso,
          (side * CHAR.shoulderX * build.shoulder) / build.chest,
          CHAR.shoulderY - CHAR.hipY + breath * 0.004,
          0,
          amp * 0.95 * s + breath * 0.03 - lean * 0.5 - 0.62 * sit,
          0,
          side * (0.27 - 0.1 * walk - 0.13 * sit + breath * 0.02),
          build.limb / build.chest,
          1,
          build.limb,
        );
        m.arm!.setMatrixAt(i * 2 + k, joint);

        // 다리: 엉덩이에서 앞뒤로 흔들고, 앞으로 나올 때 무릎을 접는다. 앉으면 허벅지를 앞으로 눕히고 무릎에서 내린다.
        child(joint, root, side * CHAR.legGap, hip, 0, -amp * s * stand - SIT_THIGH * sit, 0, 0, build.limb, 1, build.limb);
        m.thigh!.setMatrixAt(i * 2 + k, joint);
        const knee = ((0.95 + 0.5 * gait) * walk * Math.max(0, forward) ** 1.3 + Math.max(0, -amp * s) * 0.25) * stand + SIT_KNEE * sit;
        child(out, joint, 0, -CHAR.thighLen, 0, knee, 0, 0);
        m.shin!.setMatrixAt(i * 2 + k, out);
      }
    }

    for (const part of OPTIONAL_PARTS) m[part]!.count = used[part];
    hairColorShort.needsUpdate = true;
    hairColorLong.needsUpdate = true;
    fadeShort.needsUpdate = true;
    fadeLong.needsUpdate = true;
    fadeLash.needsUpdate = true;
    if (fadeChanged) for (const part of FIXED_PARTS) fadeOf(part).needsUpdate = true;
    for (const part of AVATAR_PARTS_3D) m[part]!.instanceMatrix.needsUpdate = true;
    if (m.shadow) m.shadow.instanceMatrix.needsUpdate = true;
  });

  if (n === 0) return null;
  const material = avatarMaterial();
  return (
    <group>
      {AVATAR_PARTS_3D.map((part) => (
        <instancedMesh
          key={part}
          ref={(mesh) => {
            meshes.current[part] = mesh;
          }}
          args={[geo[part], material, n * PER[part]]}
          frustumCulled={false}
          castShadow={shadows && SHADOW_PARTS.has(part)}
        />
      ))}
      {/* 그림자 맵에 그리지 않는 경우에는 발밑에 둥근 그림자만 그린다 */}
      {!shadows && (
        <instancedMesh
          ref={(mesh) => {
            meshes.current.shadow = mesh;
          }}
          args={[shadowGeo, undefined, n]}
          frustumCulled={false}
        >
          <meshBasicMaterial color="#000" transparent opacity={0.22} depthWrite={false} />
        </instancedMesh>
      )}
    </group>
  );
}
