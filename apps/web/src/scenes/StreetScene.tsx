import { useEffect, useMemo } from 'react';
import { noteInterest } from '../data/interests';
import { loadStreet, reportStreetView, streetPlan } from '../data/streets';
import type { Category } from '../data/types';
import { enterGallery, goTo, spawnFor } from '../game/nav';
import { plazaLayout } from '../game/layouts/plazaLayout';
import { buildStreetLayout, STREET } from '../game/layouts/streetLayout';
import { hashString, makeRng } from '../game/rng';
import { Gate } from '../three/Gate';
import { GalleryBuilding, VacantLot } from '../three/GalleryBuilding';
import type { InstanceItem } from '../three/Instanced';
import { NPC_BASE_COUNT } from '../game/npc/population';
import { NpcCrowd } from '../three/NpcCrowd';
import { RemotePlayers } from '../three/RemotePlayers';
import { usePresenceRoom } from '../net/presence';
import { useEnvironment, useGame } from '../store';
import { Player, walkToClick, type Interactable } from '../three/Player';
import { patternTexture } from '../three/proceduralTextures';
import { Benches, FlowerBeds, Lamps, OutdoorEnvironment, styleTrees, Trees, type FlowerSpot, type TreeItem } from '../three/Scenery';
import { TextPlane } from '../three/TextPlane';

export function StreetScene({ category }: { category: Category }) {
  const path = `/street/${category.id}`;
  // 전시관 목록이 바뀌면(새 전시관이 생기거나 공개 여부가 바뀌면) 부지를 다시 채운다.
  const dataVersion = useGame((s) => s.dataVersion);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const layout = useMemo(() => buildStreetLayout(category.id), [category.id, dataVersion]);
  // 실시간: 지금 보고 있는 **거리 배정**의 Room 에 들어가 있는다 (D-139). 같은 Room 의 사람은 같은 건물을 본다 —
  // 6시간 기간이 바뀌어도 거리에 있는 동안에는 보던 배정(과 그 Room)에 남고, 새로 들어오는 사람은 새 배정의 Room 으로 간다.
  // 예시 배정(서버에 닿지 않음)에는 Room 이 없다.
  const assignmentId = layout.assignmentId;
  usePresenceRoom(useMemo(() => (assignmentId.startsWith('example:') ? null : { kind: 'street' as const, assignmentId }), [assignmentId]));
  // 들어올 때 서버의 지금 배정을 받는다 (받아 둔 것이 유효하면 그대로). 거리에 있는 동안에는 건물이 바뀌지 않는다.
  useEffect(() => {
    noteInterest(category.id);
    void loadStreet(category.id);
  }, [category.id]);
  // 서버가 정한 배정의 건물을 실제로 보게 되면 한 번 알린다 (노출 수). 같은 배정을 다시 봐도 서버가 한 번만 센다.
  useEffect(() => {
    reportStreetView(streetPlan(category.id));
  }, [category.id, layout.assignmentId]);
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

  const { season } = useEnvironment();
  const { trees, lamps, beds } = useMemo(() => {
    const seed = hashString(category.id);
    const rng = makeRng(seed);
    const t: TreeItem[] = [];
    const l: InstanceItem[] = [];
    const b: FlowerSpot[] = [];
    for (const z of [5, 19, 33, 47, 61]) {
      for (const side of [-1, 1]) {
        l.push({ x: side * (STREET.halfWidth + 0.9), z });
        b.push({ x: side * (STREET.halfWidth + 1.8), z: z + 1.6, r: 1.1 }, { x: side * (STREET.halfWidth + 1.6), z: z - 1.7, r: 0.9 });
        t.push({ x: side * (11.5 + rng() * 2), z: z + rng() * 2 - 1, scale: 1.1 + rng() * 0.7, rotY: rng() * 6 });
      }
    }
    for (let i = 0; i < 40; i++) {
      const side = i % 2 ? 1 : -1;
      t.push({ x: side * (20 + rng() * 22), z: STREET.minZ - 14 + rng() * (length + 34), scale: 1 + rng() * 0.9, rotY: rng() * 6, far: true });
    }
    for (let i = 0; i < 8; i++) t.push({ x: -14 + i * 4 + rng() * 2, z: STREET.maxZ + 5 + rng() * 8, scale: 1.1 + rng() * 0.8, far: true });
    // 빈 부지가 휑하지 않도록 꽃밭과 나무 한 그루를 둔다
    for (const lot of layout.lots) {
      if (lot.gallery) continue;
      b.push({ x: lot.x - lot.side * 1.2, z: lot.z - 2.6, r: 1.5 }, { x: lot.x + lot.side * 0.6, z: lot.z + 2.8, r: 1.3 });
      t.push({ x: lot.x + lot.side * 2.2, z: lot.z - 0.6, scale: 1.05 + rng() * 0.3, rotY: rng() * 6 });
    }
    return { trees: styleTrees(t, seed, season, 0.4), lamps: l, beds: b };
  }, [category.id, length, season, layout]);

  return (
    <>
      <OutdoorEnvironment />

      <mesh rotation-x={-Math.PI / 2} position={[0, -0.05, midZ]} receiveShadow onClick={walkToClick}>
        <circleGeometry args={[430, 48]} />
        <meshStandardMaterial color={season.grass} map={patternTexture('grass', 150)} roughness={1} />
      </mesh>
      <mesh rotation-x={-Math.PI / 2} position={[0, 0, midZ]} receiveShadow onClick={walkToClick}>
        <planeGeometry args={[STREET.halfWidth * 2 + 1, length + 6]} />
        <meshStandardMaterial color="#ecd3c0" map={patternTexture('cobble', 5, 21)} roughness={0.95} />
      </mesh>
      <mesh rotation-x={-Math.PI / 2} position={[0, 0.01, midZ]} receiveShadow>
        <planeGeometry args={[5, length + 6]} />
        <meshStandardMaterial color="#f8ecd9" map={patternTexture('tiles', 3.5, 44)} roughness={0.9} />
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
      <FlowerBeds spots={beds} seed={hashString(category.id) + 3} />
      <Lamps items={lamps} />
      <Benches items={layout.benches} />

      <NpcCrowd stage={layout} count={NPC_BASE_COUNT.street} seed={hashString(category.id) % 1000} />
      {/* 같은 Room 에 들어와 있는 다른 실제 사용자 (D-141). NPC 와 달리 서버가 알려 준 사람이고 이름표가 있다 */}
      <RemotePlayers />
      <Player spawn={spawn} colliders={layout.colliders} bounds={layout.bounds} interactables={interactables} />
    </>
  );
}
