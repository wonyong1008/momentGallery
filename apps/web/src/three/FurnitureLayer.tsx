// 전시관의 가구·소품을 그린다. 종류마다 InstancedMesh(색이 정해진 부분·고른 색이 입혀지는 부분·빛나는 갓)로 그려
// 가구 수와 관계없이 드로우콜은 놓인 종류 수만큼이다. 재질은 모든 종류가 함께 쓴다.
// 꾸미기 모드에서는 놓으려는 가구의 미리 보기(둘 수 있으면 초록, 없으면 빨강)와 고른 가구의 바닥 표시를 함께 그린다.
import { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import type { ThreeEvent } from '@react-three/fiber';
import * as THREE from 'three';
import { FURNITURE_SPECS, furnitureColor, rotationRad, type FurniturePlacement, type FurnitureType } from '@gallery-town/shared';
import { useQuality } from '../store';
import { acquireFurnitureGeometry, LAMP_SHADE_Y, releaseFurnitureGeometry, type FurnitureGeometry } from './furnitureModels';
import { glowTexture } from './proceduralTextures';

export const FURNITURE_OK = '#5fd19b';
export const FURNITURE_BLOCKED = '#ff5a4f';
export const FURNITURE_PICKED = '#ffb020';

interface Materials {
  base: THREE.MeshStandardMaterial;
  tint: THREE.MeshStandardMaterial;
  glow: THREE.MeshBasicMaterial;
}

interface Props {
  /** 그릴 가구 (끌거나 놓으려는 가구는 빼고 준다) */
  items: readonly FurniturePlacement[];
  /** 고른 가구 (바닥에 표시) */
  selectedId?: string | null;
  /** 미리 보기: 놓으려는 가구 또는 끌고 있는 가구. ok 면 초록, 아니면 빨강 */
  ghost?: { item: FurniturePlacement; ok: boolean } | null;
  /** 꾸미기 모드: 가구를 눌렀을 때와 누르기 시작할 때 */
  onPick?: (id: string) => void;
  onPress?: (id: string, e: ThreeEvent<PointerEvent>) => void;
  /** 미리 보기를 누르기 시작할 때 (끌어서 옮기기) */
  onGhostPress?: (e: ThreeEvent<PointerEvent>) => void;
}

export function FurnitureLayer({ items, selectedId, ghost, onPick, onPress, onGhostPress }: Props) {
  const quality = useQuality();
  const materials = useMemo<Materials>(
    () => ({
      base: new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.78,
      }),
      tint: new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.82,
      }),
      // 갓은 조명을 받지 않고 스스로 밝다 (실시간 광원을 만들지 않는다)
      glow: new THREE.MeshBasicMaterial({ vertexColors: true }),
    }),
    [],
  );
  useEffect(() => () => Object.values(materials).forEach((m) => m.dispose()), [materials]);

  const groups = useMemo(() => {
    const map = new Map<FurnitureType, FurniturePlacement[]>();
    for (const item of items) {
      const list = map.get(item.type);
      if (list) list.push(item);
      else map.set(item.type, [item]);
    }
    return [...map.entries()];
  }, [items]);
  const lamps = useMemo(() => [...items, ...(ghost ? [ghost.item] : [])].filter((i) => i.type === 'floorLamp'), [items, ghost]);
  const selected = selectedId ? items.find((i) => i.id === selectedId) : undefined;
  const shadows = quality.shadowMapSize > 0;

  return (
    <>
      {groups.map(([type, list]) => (
        <FurnitureKind key={type} type={type} items={list} materials={materials} shadows={shadows} onPick={onPick} onPress={onPress} />
      ))}
      {selected && <Footprint item={selected} color={FURNITURE_PICKED} />}
      {ghost && <Ghost item={ghost.item} ok={ghost.ok} onPress={onGhostPress} />}
      {shadows && lamps.length > 0 && <LampGlow lamps={lamps} pools={quality.shadowMapSize >= 2048} />}
    </>
  );
}

const dummy = new THREE.Object3D();
const color = new THREE.Color();
const WHITE = new THREE.Color('#ffffff');

/** 한 종류의 가구들: 갈래(base·tint·glow)마다 InstancedMesh 하나 */
function FurnitureKind({
  type,
  items,
  materials,
  shadows,
  onPick,
  onPress,
}: {
  type: FurnitureType;
  items: readonly FurniturePlacement[];
  materials: Materials;
  shadows: boolean;
} & Pick<Props, 'onPick' | 'onPress'>) {
  const geometry = useFurnitureGeometry(type);
  const parts = (['base', 'tint', 'glow'] as const).filter((k) => geometry[k]);
  return (
    <>
      {parts.map((part) => (
        <KindPart
          key={`${part}:${items.length}`}
          geometry={geometry[part]!}
          material={materials[part]}
          items={items}
          tinted={part !== 'base'}
          shadows={shadows && part !== 'glow'}
          onPick={onPick}
          onPress={onPress}
        />
      ))}
    </>
  );
}

function KindPart({
  geometry,
  material,
  items,
  tinted,
  shadows,
  onPick,
  onPress,
}: {
  geometry: THREE.BufferGeometry;
  material: THREE.Material;
  items: readonly FurniturePlacement[];
  tinted: boolean;
  shadows: boolean;
} & Pick<Props, 'onPick' | 'onPress'>) {
  const ref = useRef<THREE.InstancedMesh>(null);
  useLayoutEffect(() => {
    const mesh = ref.current;
    if (!mesh) return;
    items.forEach((item, i) => {
      dummy.position.set(item.x, 0, item.z);
      dummy.rotation.set(0, rotationRad(item.rotation), 0);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
      mesh.setColorAt(i, tinted ? color.set(furnitureColor(item)) : WHITE);
    });
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingSphere();
  }, [items, tinted]);
  const idOf = (e: ThreeEvent<PointerEvent | MouseEvent>) => (e.instanceId !== undefined ? items[e.instanceId]?.id : undefined);
  return (
    <instancedMesh
      ref={ref}
      args={[geometry, material, items.length]}
      castShadow={shadows}
      receiveShadow={shadows}
      onClick={
        onPick
          ? (e) => {
              const id = idOf(e);
              if (!id) return;
              e.stopPropagation();
              onPick(id);
            }
          : undefined
      }
      onPointerDown={
        onPress
          ? (e) => {
              const id = idOf(e);
              if (id) onPress(id, e);
            }
          : undefined
      }
      onPointerOver={onPick ? () => (document.body.style.cursor = 'pointer') : undefined}
      onPointerOut={onPick ? () => (document.body.style.cursor = '') : undefined}
    />
  );
}

function useFurnitureGeometry(type: FurnitureType): FurnitureGeometry {
  const geometry = useMemo(() => acquireFurnitureGeometry(type), [type]);
  useEffect(() => () => releaseFurnitureGeometry(type), [type, geometry]);
  return geometry;
}

/** 가구가 차지하는 바닥 사각형의 테두리 */
function Footprint({ item, color: hex, fill = 0.18 }: { item: FurniturePlacement; color: string; fill?: number }) {
  const spec = FURNITURE_SPECS[item.type];
  const geometry = useMemo(() => {
    const w = spec.w + 0.12;
    const d = spec.d + 0.12;
    const shape = new THREE.Shape();
    shape
      .moveTo(-w / 2, -d / 2)
      .lineTo(w / 2, -d / 2)
      .lineTo(w / 2, d / 2)
      .lineTo(-w / 2, d / 2)
      .closePath();
    const hole = new THREE.Path();
    const t = 0.05;
    hole
      .moveTo(-w / 2 + t, -d / 2 + t)
      .lineTo(-w / 2 + t, d / 2 - t)
      .lineTo(w / 2 - t, d / 2 - t)
      .lineTo(w / 2 - t, -d / 2 + t)
      .closePath();
    shape.holes.push(hole);
    return new THREE.ShapeGeometry(shape);
  }, [spec.w, spec.d]);
  useEffect(() => () => geometry.dispose(), [geometry]);
  return (
    <group position={[item.x, 0.012, item.z]} rotation-y={rotationRad(item.rotation)}>
      <mesh geometry={geometry} rotation-x={-Math.PI / 2}>
        <meshBasicMaterial color={hex} transparent opacity={0.95} depthWrite={false} />
      </mesh>
      <mesh rotation-x={-Math.PI / 2} position-y={-0.002}>
        <planeGeometry args={[spec.w + 0.12, spec.d + 0.12]} />
        <meshBasicMaterial color={hex} transparent opacity={fill} depthWrite={false} />
      </mesh>
    </group>
  );
}

/** 놓으려는(또는 끌고 있는) 가구의 미리 보기: 반투명한 색 모델과 바닥 테두리 */
function Ghost({ item, ok, onPress }: { item: FurniturePlacement; ok: boolean; onPress?: (e: ThreeEvent<PointerEvent>) => void }) {
  const geometry = useFurnitureGeometry(item.type);
  const hex = ok ? FURNITURE_OK : FURNITURE_BLOCKED;
  const real = useMemo(
    () =>
      new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.8,
        transparent: true,
        opacity: 0.82,
      }),
    [],
  );
  const tinted = useMemo(
    () =>
      new THREE.MeshStandardMaterial({
        roughness: 0.8,
        transparent: true,
        opacity: 0.82,
      }),
    [],
  );
  const glow = useMemo(() => new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.9 }), []);
  useEffect(() => () => [real, tinted, glow].forEach((m) => m.dispose()), [real, tinted, glow]);
  // 둘 수 있으면 실제 색 그대로, 없으면 붉게 물들인다
  real.color.set(ok ? '#ffffff' : '#ff8a80');
  tinted.color.set(ok ? furnitureColor(item) : '#ff6a5f');
  glow.color.set(ok ? furnitureColor(item) : '#ff8a80');
  return (
    <>
      <group
        position={[item.x, 0, item.z]}
        rotation-y={rotationRad(item.rotation)}
        onPointerDown={onPress}
        onPointerOver={onPress ? () => (document.body.style.cursor = 'grab') : undefined}
        onPointerOut={onPress ? () => (document.body.style.cursor = '') : undefined}
      >
        {geometry.base && <mesh geometry={geometry.base} material={real} />}
        {geometry.tint && <mesh geometry={geometry.tint} material={tinted} />}
        {geometry.glow && <mesh geometry={geometry.glow} material={glow} />}
        {/* 정면(앉는 쪽) 표시 */}
        <mesh position={[0, 0.014, FURNITURE_SPECS[item.type].d / 2 + 0.16]} rotation-x={-Math.PI / 2}>
          <circleGeometry args={[0.09, 3]} />
          <meshBasicMaterial color={hex} transparent opacity={0.95} depthWrite={false} />
        </mesh>
      </group>
      <Footprint item={item} color={hex} fill={0.28} />
    </>
  );
}

/**
 * 스탠드 조명의 빛 번짐: 갓 둘레의 은은한 빛(스프라이트)과, 품질 '높음'에서는 바닥에 떨어지는 빛 웅덩이.
 * 실시간 광원이 아니라 더하기 혼합으로 얹는 그림이라 작품의 색과 스포트라이트를 바꾸지 않는다.
 */
function LampGlow({ lamps, pools }: { lamps: readonly FurniturePlacement[]; pools: boolean }) {
  const map = glowTexture();
  return (
    <>
      {lamps.map((lamp) => (
        <group key={lamp.id} position={[lamp.x, 0, lamp.z]}>
          <sprite position-y={LAMP_SHADE_Y} scale={[0.95, 0.95, 1]}>
            <spriteMaterial map={map} color={furnitureColor(lamp)} transparent opacity={0.55} depthWrite={false} blending={THREE.AdditiveBlending} />
          </sprite>
          {pools && (
            <mesh rotation-x={-Math.PI / 2} position-y={0.008}>
              <planeGeometry args={[1.9, 1.9]} />
              <meshBasicMaterial map={map} color={furnitureColor(lamp)} transparent opacity={0.22} depthWrite={false} blending={THREE.AdditiveBlending} />
            </mesh>
          )}
        </group>
      ))}
    </>
  );
}
