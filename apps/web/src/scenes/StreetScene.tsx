import { useMemo } from 'react';
import type { Category } from '../data/types';
import { enterGallery, goTo, spawnFor } from '../game/nav';
import { plazaLayout } from '../game/layouts/plazaLayout';
import { buildStreetLayout, STREET } from '../game/layouts/streetLayout';
import { hashString, makeRng } from '../game/rng';
import { Gate } from '../three/Gate';
import { GalleryBuilding, VacantLot } from '../three/GalleryBuilding';
import type { InstanceItem } from '../three/Instanced';
import { NpcCrowd } from '../three/NpcCrowd';
import { useGame } from '../store';
import { Player, walkToClick, type Interactable } from '../three/Player';
import { patternTexture } from '../three/proceduralTextures';
import { Flowers, Lamps, OutdoorEnvironment, styleTrees, Trees } from '../three/Scenery';
import { TextPlane } from '../three/TextPlane';

const NPC_COUNT = 6;

export function StreetScene({ category }: { category: Category }) {
  const path = `/street/${category.id}`;
  // 전시관 목록이 바뀌면(새 전시관이 생기거나 공개 여부가 바뀌면) 부지를 다시 채운다.
  const dataVersion = useGame((s) => s.dataVersion);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const layout = useMemo(() => buildStreetLayout(category.id), [category.id, dataVersion]);
  // 시작 위치는 장면에 들어올 때 한 번만 정한다 (목록이 갱신되어도 캐릭터가 제자리로 돌아가지 않게).
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const spawn = useMemo(() => spawnFor(path, layout.defaultSpawn), [path]);
  const length = STREET.maxZ - STREET.minZ;
  const midZ = (STREET.maxZ + STREET.minZ) / 2;

  const interactables = useMemo<Interactable[]>(() => {
    const plazaGate = plazaLayout.gates.find((g) => g.category.id === category.id);
    return [
      {
        id: 'exit:plaza',
        label: '메인 광장으로 돌아가기',
        x: layout.exitGate.x,
        z: layout.exitGate.z + 1,
        radius: 3,
        action: () => goTo('/', plazaGate?.spawn),
      },
      ...layout.lots
        .filter((l) => l.gallery)
        .map((l) => ({
          id: `door:${l.gallery!.id}`,
          label: `「${l.gallery!.title}」 입장`,
          x: l.door.x,
          z: l.door.z,
          radius: 3,
          action: () => enterGallery(l.gallery!.id, { path, spawn: l.spawn }),
        })),
    ];
  }, [layout, category.id, path]);

  const { trees, lamps, beds } = useMemo(() => {
    const seed = hashString(category.id);
    const rng = makeRng(seed);
    const t: InstanceItem[] = [];
    const l: InstanceItem[] = [];
    const b: { x: number; z: number; r: number }[] = [];
    for (const z of [5, 19, 33, 47]) {
      for (const side of [-1, 1]) {
        l.push({ x: side * (STREET.halfWidth + 0.9), z });
        b.push({ x: side * (STREET.halfWidth + 1.8), z: z + 1.6, r: 1.1 }, { x: side * (STREET.halfWidth + 1.6), z: z - 1.7, r: 0.9 });
        t.push({ x: side * (11.5 + rng() * 2), z: z + rng() * 2 - 1, scale: 1.1 + rng() * 0.7, rotY: rng() * 6 });
      }
    }
    for (let i = 0; i < 34; i++) {
      const side = i % 2 ? 1 : -1;
      t.push({ x: side * (20 + rng() * 22), z: STREET.minZ - 14 + rng() * (length + 34), scale: 1 + rng() * 0.9, rotY: rng() * 6 });
    }
    for (let i = 0; i < 8; i++) t.push({ x: -14 + i * 4 + rng() * 2, z: STREET.maxZ + 5 + rng() * 8, scale: 1.1 + rng() * 0.8 });
    return { trees: styleTrees(t, seed, 0.3), lamps: l, beds: b };
  }, [category.id, length]);

  return (
    <>
      <OutdoorEnvironment />

      <mesh rotation-x={-Math.PI / 2} position={[0, -0.05, midZ]} receiveShadow onClick={walkToClick}>
        <circleGeometry args={[430, 48]} />
        <meshStandardMaterial color="#86c46a" map={patternTexture('grass', 150)} roughness={1} />
      </mesh>
      <mesh rotation-x={-Math.PI / 2} position={[0, 0, midZ]} receiveShadow onClick={walkToClick}>
        <planeGeometry args={[STREET.halfWidth * 2 + 1, length + 6]} />
        <meshStandardMaterial color="#c9b8a6" map={patternTexture('cobble', 5, 21)} roughness={0.95} />
      </mesh>
      <mesh rotation-x={-Math.PI / 2} position={[0, 0.01, midZ]} receiveShadow>
        <planeGeometry args={[5, length + 6]} />
        <meshStandardMaterial color="#eadfcb" map={patternTexture('tiles', 3.5, 44)} roughness={0.9} />
      </mesh>
      {/* 길 가장자리 경계석 */}
      {[-1, 1].map((s) => (
        <mesh key={s} position={[s * (STREET.halfWidth + 0.6), 0.07, midZ]} receiveShadow>
          <boxGeometry args={[0.3, 0.14, length + 6]} />
          <meshStandardMaterial color="#a89f90" roughness={1} />
        </mesh>
      ))}

      <Gate x={layout.exitGate.x} z={layout.exitGate.z} rotY={0} label="메인 광장" sub="돌아가는 길" color="#2f6f8f" />

      {/* 거리 끝: 울타리와 거리 이름 */}
      <mesh position={[0, 0.55, STREET.maxZ + 0.5]} castShadow>
        <boxGeometry args={[STREET.halfWidth * 2 + 1, 1.1, 0.4]} />
        <meshStandardMaterial color="#a89f90" map={patternTexture('tiles', 8, 0.6)} roughness={1} />
      </mesh>
      <mesh position={[0, 2.6, STREET.maxZ + 0.6]} castShadow>
        <boxGeometry args={[7.3, 1.8, 0.16]} />
        <meshStandardMaterial color="#3b2f28" roughness={0.8} />
      </mesh>
      <TextPlane
        position={[0, 2.6, STREET.maxZ + 0.5]}
        rotation-y={Math.PI}
        size={[7, 1.55]}
        text={{ lines: [category.streetName, '새 전시관이 계속 들어서는 중입니다'], color: '#ffffff', subColor: '#ffffffdd', bg: category.color, radius: 14, fontSize: 80, subScale: 0.42 }}
      />

      {layout.lots.map((lot) =>
        lot.gallery ? (
          <GalleryBuilding key={lot.index} gallery={lot.gallery} x={lot.x} z={lot.z} rotY={lot.rotY} />
        ) : (
          <VacantLot key={lot.index} x={lot.x} z={lot.z} rotY={lot.rotY} />
        ),
      )}

      <Trees items={trees} />
      <Flowers spots={beds} seed={hashString(category.id) + 3} />
      <Lamps items={lamps} />

      <NpcCrowd waypoints={layout.waypoints} count={NPC_COUNT} seed={hashString(category.id) % 1000} />
      <Player spawn={spawn} colliders={layout.colliders} bounds={layout.bounds} interactables={interactables} />
    </>
  );
}
