import { DISCOVERY_REASON_NAMES } from '@gallery-town/shared';
import { useEffect, useMemo } from 'react';
import { noteInterest } from '../data/interests';
import { enterStreet, leaveStreetForGallery, reportStreetView, streetPlan } from '../data/streets';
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
import { SceneReady } from '../three/SceneReady';
import { TextPlane } from '../three/TextPlane';

export function StreetScene({ category }: { category: Category }) {
  const path = `/street/${category.id}`;
  // 전시관 목록이 바뀌면(새 전시관이 생기거나 공개 여부가 바뀌면) 부지를 다시 채운다.
  const dataVersion = useGame((s) => s.dataVersion);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const layout = useMemo(() => buildStreetLayout(category.id), [category.id, dataVersion]);
  // 실시간: 이 거리의 Room(구성과 무관한 `<주제>:<기간>`, D-170)에 들어가 있는다. 건물은 사람마다 달라도 같은 거리의 사람끼리 만난다.
  // 거리에 있는 동안에는 보던 Room 에 남는다 (기간이 바뀌어도, D-139). 예시 구성(서버에 닿지 않음)에는 Room 이 없다.
  const room = layout.room;
  usePresenceRoom(useMemo(() => (room ? { kind: 'street' as const, assignmentId: room } : null), [room]));
  // 들어올 때 이 사람의 새 구성을 받는다 (전시관에서 바로 돌아온 것이면 이어 쓴다). 거리에 있는 동안에는 바뀌지 않는다.
  useEffect(() => {
    noteInterest(category.id);
    void enterStreet(category.id);
  }, [category.id]);
  // 받은 구성의 건물을 실제로 보게 되면 한 번 알린다 (노출 수 — 서버가 준 구성의 전시관만, 한 방문에 한 번)
  useEffect(() => {
    reportStreetView(streetPlan(category.id));
  }, [category.id, layout.visitId]);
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
          // 서버가 이 방문에서 고른 이유 (예시 구성이면 큐레이터) — 화면 크기와 관계없이 읽히도록 안내 버튼에도 둔다
          tag: l.reason ? DISCOVERY_REASON_NAMES[l.reason] : undefined,
          x: l.door.x,
          z: l.door.z,
          radius: 3,
          action: () => {
            // 30분 안에 돌아오면 같은 구성 (방금 본 거리가 사라지지 않게)
            leaveStreetForGallery(category.id, l.gallery!.id);
            enterGallery(l.gallery!.id, { path, spawn: l.spawn });
          },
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
          <GalleryBuilding key={lot.index} gallery={lot.gallery} x={lot.x} z={lot.z} rotY={lot.rotY} reason={lot.reason} />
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
      {/* 건물 구성(서버가 뽑아 준 것 또는 예시)이 온 뒤에 준비된 것으로 본다 (D-179) */}
      <SceneReady sceneKey={path} ready={streetPlan(category.id) !== null} />
      <Player spawn={spawn} colliders={layout.colliders} bounds={layout.bounds} interactables={interactables} />
    </>
  );
}
