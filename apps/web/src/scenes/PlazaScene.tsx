import { useEffect, useMemo } from 'react';
import { getGallery, loadGalleriesFromApi, plazaGallery, plazaSettled } from '../data/galleries';
import { enterGallery, goTo, spawnFor } from '../game/nav';
import { useEnvironment, useGame } from '../store';
import { buildPlazaLayout, FOUNTAIN_RADIUS, PLAZA_RADIUS } from '../game/layouts/plazaLayout';
import { CATEGORIES } from '../data/categories';
import { makeRng } from '../game/rng';
import { INFO_SIGN } from '../game/signboard';
import { Fountain } from '../three/Fountain';
import { Gate } from '../three/Gate';
import { GalleryBuilding } from '../three/GalleryBuilding';
import { Instanced, type InstanceItem } from '../three/Instanced';
import { NPC_BASE_COUNT } from '../game/npc/population';
import { NpcCrowd } from '../three/NpcCrowd';
import { RemotePlayers } from '../three/RemotePlayers';
import { usePresenceRoom } from '../net/presence';
import { SceneReady } from '../three/SceneReady';
import { Player, walkToClick, type Interactable } from '../three/Player';
import { patternTexture } from '../three/proceduralTextures';
import { Benches, FlowerBeds, Lamps, OutdoorEnvironment, Planters, styleTrees, Trees, type FlowerSpot, type TreeItem } from '../three/Scenery';
import { SignBoard } from '../three/SignBoard';

/** 따뜻한 분홍빛 돌바닥과 크림색 산책로, 장밋빛 테두리 (참고: gallery-town-environment-reference.png) */
const STONE = '#ecd3c0';
const PATH = '#f8ecd9';
const ACCENT = '#dba898';
const CURB = '#cdb9a6';

const PLAZA_ROOM = { kind: 'plaza' } as const;

/** 광장을 떠난 시각. 다시 들어오면 대표 전시관을 새로 고른다 (D-170) — 개발 모드의 effect 두 번 실행(곧바로 다시 붙음)은 새 입장으로 보지 않는다 */
let leftPlazaAt: number | null = null;

export function PlazaScene() {
  // 실시간: 광장의 Room 에 들어가 있는다 — 광장에 있는 실제 사람끼리 서로 보인다 (D-141)
  usePresenceRoom(PLAZA_ROOM);
  // 다시 들어온 광장이면 대표 전시관을 새로 고른다 (처음 들어올 때는 앱이 이미 받아 두었다). 광장에 있는 동안에는 바뀌지 않는다
  useEffect(() => {
    if (leftPlazaAt !== null && Date.now() - leftPlazaAt > 1000) void loadGalleriesFromApi();
    return () => {
      leftPlazaAt = Date.now();
    };
  }, []);
  // 건물 자리는 고정이고, 그 자리에 서는 대표 전시관은 서버가 정한다 (주제마다 지금 거리 배정의 첫 부지).
  // 대표 전시관이나 건물 양식이 바뀔 때만 배치(충돌체·NPC 자리)를 다시 만들고, 제목·대표 이미지는 받은 최신 것을 쓴다.
  const dataVersion = useGame((s) => s.dataVersion);
  // 대표 전시관이 정해진 뒤에야(서버의 답 또는 예시) 광장이 준비된 것이다 — 첫 로딩이 이것을 기다린다 (D-179)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const settled = useMemo(() => plazaSettled(), [dataVersion]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const plazaKey = useMemo(() => CATEGORIES.map((c) => `${plazaGallery(c.id)?.id}:${plazaGallery(c.id)?.exterior}`).join('|'), [dataVersion]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const base = useMemo(() => buildPlazaLayout(), [plazaKey]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const layout = useMemo(() => ({ ...base, buildings: base.buildings.map((b) => ({ ...b, gallery: getGallery(b.gallery.id) ?? b.gallery })) }), [base, dataVersion]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const spawn = useMemo(() => spawnFor('/', base.defaultSpawn), []);

  const interactables = useMemo<Interactable[]>(
    () => [
      ...layout.gates.map((g) => ({
        id: `gate:${g.category.id}`,
        label: `${g.category.streetName}로 가기`,
        x: g.spawn.x + (g.x - g.spawn.x) * 0.6,
        z: g.spawn.z + (g.z - g.spawn.z) * 0.6,
        radius: 3.4,
        action: () => goTo(`/street/${g.category.id}`),
      })),
      ...layout.buildings.map((b) => ({
        id: `door:${b.gallery.id}`,
        label: `「${b.gallery.title}」 입장`,
        x: b.door.x,
        z: b.door.z,
        radius: 3,
        action: () => enterGallery(b.gallery.id, { path: '/', spawn: b.spawn }),
      })),
    ],
    [layout],
  );

  const { season } = useEnvironment();
  const trees = useMemo(() => {
    const rng = makeRng(7);
    const out: TreeItem[] = [];
    for (let i = 0; i < 70; i++) {
      const a = (i / 70) * Math.PI * 2 + rng() * 0.08;
      const r = PLAZA_RADIUS + 6 + rng() * 26;
      // 광장 가장자리에서 먼 나무는 단순한 모양으로 그린다
      out.push({ x: Math.sin(a) * r, z: Math.cos(a) * r, rotY: rng() * 6, scale: 1 + rng() * 0.9, far: r > PLAZA_RADIUS + 15 });
    }
    // 광장 안 돌 화단마다 한 그루씩: 벚나무 둘에 초록 나무 하나꼴로 심는다.
    const planted: TreeItem[] = layout.planters.map((p, i) => {
      const blossom = i % 3 !== 2 && season.blossomScale > 0;
      return {
        x: p.x,
        z: p.z,
        y: 0.5,
        rotY: i * 1.3,
        scale: 0.86 + (i % 3) * 0.06,
        kind: blossom ? 'blossom' : 'round',
        color: blossom ? season.blossom[i % season.blossom.length] : season.foliage[i % season.foliage.length],
      };
    });
    return [...styleTrees(out, 21, season, 0.42), ...planted];
  }, [layout, season]);
  const flowerSpots = useMemo<FlowerSpot[]>(
    () => [...layout.lamps.map((l) => ({ x: l.x, z: l.z, r: 0.98, y: 0.14, hole: 0.32 })), ...layout.planters.map((p) => ({ x: p.x, z: p.z, r: 1.22, y: 0.56, hole: 0.5 }))],
    [layout],
  );
  const bedItems = useMemo<InstanceItem[]>(() => layout.lamps.map((b) => ({ x: b.x, z: b.z })), [layout]);

  return (
    <>
      <OutdoorEnvironment />

      {/* 바닥: 잔디 → 돌 광장 → 산책로와 테두리 띠 */}
      <mesh rotation-x={-Math.PI / 2} position-y={-0.05} receiveShadow onClick={walkToClick}>
        <circleGeometry args={[430, 48]} />
        <meshStandardMaterial color={season.grass} map={patternTexture('grass', 150)} roughness={1} />
      </mesh>
      <mesh rotation-x={-Math.PI / 2} receiveShadow onClick={walkToClick}>
        <circleGeometry args={[PLAZA_RADIUS + 1.5, 72]} />
        <meshStandardMaterial color={STONE} map={patternTexture('cobble', 22)} roughness={0.95} />
      </mesh>
      <mesh rotation-x={-Math.PI / 2} position-y={0.04} receiveShadow>
        <ringGeometry args={[PLAZA_RADIUS + 1.5, PLAZA_RADIUS + 2.2, 72]} />
        <meshStandardMaterial color={CURB} roughness={1} />
      </mesh>
      <mesh rotation-x={-Math.PI / 2} position-y={0.012} receiveShadow>
        <ringGeometry args={[FOUNTAIN_RADIUS + 0.2, 9.5, 56]} />
        <meshStandardMaterial color={PATH} map={patternTexture('tiles', 14)} roughness={0.9} />
      </mesh>
      <mesh rotation-x={-Math.PI / 2} position-y={0.01} receiveShadow>
        <ringGeometry args={[15.6, 18.4, 72]} />
        <meshStandardMaterial color={PATH} map={patternTexture('tiles', 26)} roughness={0.9} />
      </mesh>
      {/* 장밋빛 테두리 띠: 분수 둘레, 안쪽 산책로 끝, 바깥 산책로 양쪽 */}
      {[
        [FOUNTAIN_RADIUS + 0.2, FOUNTAIN_RADIUS + 0.9],
        [9.5, 9.95],
        [15.15, 15.6],
        [18.4, 18.85],
      ].map(([inner, outer]) => (
        <mesh key={inner} rotation-x={-Math.PI / 2} position-y={0.016} receiveShadow>
          <ringGeometry args={[inner, outer, 72]} />
          <meshStandardMaterial color={ACCENT} map={patternTexture('cobble', Math.round(outer * 4), 1)} roughness={0.95} />
        </mesh>
      ))}
      {layout.gates.map((g) => (
        <mesh key={g.category.id} rotation-order="YXZ" rotation={[-Math.PI / 2, g.rotY, 0]} position={[g.x * 0.66, 0.008, g.z * 0.66]} receiveShadow>
          <planeGeometry args={[4.4, 19]} />
          <meshStandardMaterial color={PATH} map={patternTexture('tiles', 3, 13)} roughness={0.9} />
        </mesh>
      ))}
      {layout.buildings.map((b) => (
        <mesh key={b.gallery.id} rotation-order="YXZ" rotation={[-Math.PI / 2, b.rotY, 0]} position={[b.door.x * 0.86, 0.006, b.door.z * 0.86]} receiveShadow>
          <planeGeometry args={[2.6, 7]} />
          <meshStandardMaterial color={PATH} map={patternTexture('tiles', 2, 5)} roughness={0.9} />
        </mesh>
      ))}

      <Fountain radius={FOUNTAIN_RADIUS} />

      {layout.gates.map((g) => (
        <Gate key={g.category.id} x={g.x} z={g.z} rotY={g.rotY} label={g.category.streetName} sub="전시 거리 입구" color={g.category.color} />
      ))}
      {layout.buildings.map((b) => (
        <GalleryBuilding key={b.gallery.id} gallery={b.gallery} x={b.x} z={b.z} rotY={b.rotY} />
      ))}

      {/* 안내 표지판: 지지대는 판 양옆에 서고(글자를 가리지 않는다) 앞뒤 양면에 같은 글자를 붙인다 */}
      <group position={[layout.infoSign.x, 0, layout.infoSign.z]} rotation-y={layout.infoSign.rotY}>
        <SignBoard
          spec={INFO_SIGN}
          doubleSided
          text={{
            lines: ['아뜰 ATEL', '아뜰에 오신 걸 환영합니다!', '전시 골목을 거닐며', '새로운 작품을 발견해 보세요.'],
            color: '#49335e',
            subColor: '#4a4a4a',
            bg: '#fffdf6',
            radius: 14,
            fontSize: 72,
            subScale: 0.54,
            padX: 24,
            padY: 18,
            pxPerUnit: 160,
          }}
        />
      </group>

      <Trees items={trees} />
      {/* 가로등 둘레의 낮은 꽃밭 */}
      <Instanced items={bedItems} receiveShadow>
        <cylinderGeometry args={[1.08, 1.16, 0.2, 24]} />
        <meshStandardMaterial color="#e3d5c3" roughness={0.95} />
      </Instanced>
      <Instanced items={bedItems}>
        <cylinderGeometry args={[0.98, 0.98, 0.24, 24]} />
        <meshStandardMaterial color="#7d5d47" roughness={1} />
      </Instanced>
      <Planters items={layout.planters} />
      <FlowerBeds spots={flowerSpots} seed={5} />
      <Lamps items={layout.lamps} banner />
      <Benches items={layout.benches} />

      {/* 건물의 자리는 바뀌지 않으므로 NPC 는 고정된 배치(base)를 쓴다 */}
      <NpcCrowd stage={base} count={NPC_BASE_COUNT.plaza} seed={11} />
      {/* 같은 Room 에 들어와 있는 다른 실제 사용자 (D-141). NPC 와 달리 서버가 알려 준 사람이고 이름표가 있다 */}
      <RemotePlayers />
      <SceneReady sceneKey="plaza" ready={settled} />
      <Player spawn={spawn} colliders={layout.colliders} bounds={layout.bounds} interactables={interactables} />
    </>
  );
}
