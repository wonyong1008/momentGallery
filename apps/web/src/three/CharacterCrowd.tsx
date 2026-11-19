import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { CHAR } from '../game/characterDims';
import { playerPosition } from '../game/playerState';
import { useQuality } from '../store';

/** 그려질 캐릭터 한 명의 상태. 배열을 매 프레임 읽으므로 값을 직접 바꾸면 된다. */
export interface CharacterState {
  x: number;
  z: number;
  yaw: number;
  /** 걷기 위상(라디안)과 세기(0~1) */
  phase: number;
  stride: number;
  shirt: string;
  pants: string;
  skin: string;
  hair: string;
  shoes: string;
  hidden?: boolean;
}

interface Props {
  characters: readonly CharacterState[];
  /** 그리기 직전에 호출된다. 여기서 위치를 갱신하면 같은 프레임에 반영된다. */
  onBeforeUpdate?: (dt: number, camera: THREE.Camera) => void;
}

const PARTS = ['body', 'head', 'hair', 'leg', 'foot', 'arm', 'hand', 'eye', 'shadow'] as const;
type Part = (typeof PARTS)[number];
/** 캐릭터 한 명당 인스턴스 수 */
const PER: Record<Part, number> = { body: 1, head: 1, hair: 1, leg: 2, foot: 2, arm: 2, hand: 2, eye: 2, shadow: 1 };

const base = new THREE.Matrix4();
const pivot = new THREE.Matrix4();
const local = new THREE.Matrix4();
const out = new THREE.Matrix4();
const pos = new THREE.Vector3();
const scl = new THREE.Vector3();
const quat = new THREE.Quaternion();
const euler = new THREE.Euler();
const color = new THREE.Color();
const ZERO = new THREE.Matrix4().makeScale(0, 0, 0);

function place(mesh: THREE.InstancedMesh, index: number, parent: THREE.Matrix4, x: number, y: number, z: number, rx = 0, rz = 0, sx = 1, sy = 1, sz = 1) {
  local.compose(pos.set(x, y, z), quat.setFromEuler(euler.set(rx, 0, rz)), scl.set(sx, sy, sz));
  mesh.setMatrixAt(index, out.multiplyMatrices(parent, local));
}

/**
 * 캐릭터 무리를 그린다. 신체 부위별 InstancedMesh 를 쓰므로 몇 명이든 드로우콜 수가 같다.
 * 플레이어(1명)와 NPC 군중이 같은 컴포넌트를 써서 생김새가 일치한다.
 */
export function CharacterCrowd({ characters, onBeforeUpdate }: Props) {
  const n = characters.length;
  const quality = useQuality();
  const shadows = quality.shadowMapSize > 0;
  // 이 거리보다 먼 캐릭터는 팔다리 애니메이션을 생략한다.
  const detailDistance = quality.characterDetailDistance;
  const meshes = useRef<Partial<Record<Part, THREE.InstancedMesh | null>>>({});
  const colorKey = useRef('');

  const geo = useMemo(
    () => ({
      body: new THREE.CapsuleGeometry(CHAR.bodyR, CHAR.bodyLen, 6, 14),
      head: new THREE.SphereGeometry(CHAR.headR, 20, 16),
      hair: new THREE.SphereGeometry(CHAR.headR * 1.06, 20, 10, 0, Math.PI * 2, 0, Math.PI * 0.56),
      leg: new THREE.CapsuleGeometry(CHAR.legR, CHAR.legLen - CHAR.legR * 2, 4, 8).translate(0, -CHAR.legLen / 2, 0),
      foot: new THREE.SphereGeometry(0.1, 10, 8),
      arm: new THREE.CapsuleGeometry(CHAR.armR, CHAR.armLen - CHAR.armR * 2, 4, 8).translate(0, -CHAR.armLen / 2, 0),
      hand: new THREE.SphereGeometry(0.068, 8, 6),
      eye: new THREE.SphereGeometry(0.034, 8, 6),
      shadow: new THREE.CircleGeometry(0.42, 16).rotateX(-Math.PI / 2),
    }),
    [],
  );
  useEffect(() => () => Object.values(geo).forEach((g) => g.dispose()), [geo]);

  useFrame(({ camera, clock }, rawDt) => {
    const time = clock.elapsedTime;
    onBeforeUpdate?.(Math.min(rawDt, 0.05), camera);
    const r = meshes.current;
    if (!r.body || !r.head || !r.hair || !r.leg || !r.foot || !r.arm || !r.hand || !r.eye) return;
    const m = { body: r.body, head: r.head, hair: r.hair, leg: r.leg, foot: r.foot, arm: r.arm, hand: r.hand, eye: r.eye, shadow: r.shadow ?? null };

    // 색이 바뀐 경우에만 인스턴스 색을 다시 쓴다.
    let key = '';
    for (const c of characters) key += c.shirt + c.pants + c.skin + c.hair + c.shoes;
    if (key !== colorKey.current) {
      colorKey.current = key;
      characters.forEach((c, i) => {
        m.body.setColorAt(i, color.set(c.shirt));
        m.head.setColorAt(i, color.set(c.skin));
        m.hair.setColorAt(i, color.set(c.hair));
        for (const k of [0, 1]) {
          m.leg.setColorAt(i * 2 + k, color.set(c.pants));
          m.arm.setColorAt(i * 2 + k, color.set(c.shirt));
          m.hand.setColorAt(i * 2 + k, color.set(c.skin));
          m.foot.setColorAt(i * 2 + k, color.set(c.shoes));
        }
      });
      for (const part of ['body', 'head', 'hair', 'leg', 'arm', 'hand', 'foot'] as const) {
        const ic = m[part].instanceColor;
        if (ic) ic.needsUpdate = true;
      }
    }

    characters.forEach((c, i) => {
      if (c.hidden) {
        for (const part of PARTS) for (let k = 0; k < PER[part]; k++) m[part]?.setMatrixAt(i * PER[part] + k, ZERO);
        return;
      }
      const near = Math.hypot(c.x - playerPosition.x, c.z - playerPosition.z) < detailDistance;
      const swing = near ? Math.sin(c.phase) * 0.8 * c.stride : 0;
      const bob = near ? Math.abs(Math.cos(c.phase)) * 0.04 * c.stride : 0;
      // 서 있을 때: 숨 쉬듯 몸이 살짝 오르내리고 팔이 흔들린다. 캐릭터마다 박자를 어긋나게 한다.
      const rest = near ? 1 - c.stride : 0;
      const breath = Math.sin(time * 2.1 + i * 1.7) * rest;
      const lean = 0.1 * c.stride;
      base.makeRotationY(c.yaw).setPosition(c.x, 0, c.z);

      m.shadow?.setMatrixAt(i, out.makeTranslation(c.x, 0.03, c.z));
      place(m.body, i, base, 0, CHAR.bodyY + bob, 0, lean, 0, 1, 1 + breath * 0.018, 0.88);
      const headY = CHAR.headY + bob + breath * 0.008;
      place(m.head, i, base, 0, headY, lean * 0.25, 0, 0, 1, 0.96, 0.98);
      place(m.hair, i, base, 0, headY + 0.012, lean * 0.25 - 0.012, -0.32);
      for (const k of [0, 1]) {
        const side = k === 0 ? -1 : 1;
        place(m.eye, i * 2 + k, base, side * 0.105, headY - 0.02, lean * 0.25 + CHAR.headR * 0.91, 0, 0, 1, 1.35, 0.5);
        // 엉덩이·어깨 관절을 축으로 팔다리를 흔든다.
        local.compose(pos.set(side * CHAR.legGap, CHAR.hipY + bob, 0), quat.setFromEuler(euler.set(-side * swing, 0, 0)), scl.set(1, 1, 1));
        pivot.multiplyMatrices(base, local);
        place(m.leg, i * 2 + k, pivot, 0, 0, 0);
        place(m.foot, i * 2 + k, pivot, 0, -CHAR.legLen + 0.045, 0.045, 0, 0, 1, 0.62, 1.5);
        local.compose(
          pos.set(side * CHAR.armX, CHAR.shoulderY + bob + breath * 0.008, lean * 0.2),
          quat.setFromEuler(euler.set(side * swing * 0.9 + breath * 0.05, 0, side * (0.2 + breath * 0.03))),
          scl.set(1, 1, 1),
        );
        pivot.multiplyMatrices(base, local);
        place(m.arm, i * 2 + k, pivot, 0, 0, 0);
        place(m.hand, i * 2 + k, pivot, 0, -CHAR.armLen, 0);
      }
    });
    for (const part of PARTS) {
      const mesh = m[part];
      if (mesh) mesh.instanceMatrix.needsUpdate = true;
    }
  });

  if (n === 0) return null;
  const setRef = (part: Part) => (mesh: THREE.InstancedMesh | null) => {
    meshes.current[part] = mesh;
  };
  const cloth = { roughness: 0.85 } as const;
  return (
    <group>
      <instancedMesh ref={setRef('body')} args={[geo.body, undefined, n]} frustumCulled={false} castShadow={shadows}>
        <meshStandardMaterial {...cloth} />
      </instancedMesh>
      <instancedMesh ref={setRef('head')} args={[geo.head, undefined, n]} frustumCulled={false} castShadow={shadows}>
        <meshStandardMaterial roughness={0.7} />
      </instancedMesh>
      <instancedMesh ref={setRef('hair')} args={[geo.hair, undefined, n]} frustumCulled={false}>
        <meshStandardMaterial roughness={0.9} />
      </instancedMesh>
      <instancedMesh ref={setRef('leg')} args={[geo.leg, undefined, n * 2]} frustumCulled={false} castShadow={shadows}>
        <meshStandardMaterial {...cloth} />
      </instancedMesh>
      <instancedMesh ref={setRef('foot')} args={[geo.foot, undefined, n * 2]} frustumCulled={false}>
        <meshStandardMaterial roughness={0.6} />
      </instancedMesh>
      <instancedMesh ref={setRef('arm')} args={[geo.arm, undefined, n * 2]} frustumCulled={false} castShadow={shadows}>
        <meshStandardMaterial {...cloth} />
      </instancedMesh>
      <instancedMesh ref={setRef('hand')} args={[geo.hand, undefined, n * 2]} frustumCulled={false}>
        <meshStandardMaterial roughness={0.7} />
      </instancedMesh>
      <instancedMesh ref={setRef('eye')} args={[geo.eye, undefined, n * 2]} frustumCulled={false}>
        <meshStandardMaterial color="#2a2320" roughness={0.3} />
      </instancedMesh>
      {/* 그림자 맵을 끈 기기에서는 발밑에 둥근 그림자만 그린다 */}
      {!shadows && (
        <instancedMesh ref={setRef('shadow')} args={[geo.shadow, undefined, n]} frustumCulled={false}>
          <meshBasicMaterial color="#000" transparent opacity={0.22} depthWrite={false} />
        </instancedMesh>
      )}
    </group>
  );
}
