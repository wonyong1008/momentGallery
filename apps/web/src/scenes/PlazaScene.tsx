import { useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { getGallery } from '../data/galleries';
import { enterGallery, goTo, spawnFor } from '../game/nav';
import { useGame } from '../store';
import { FOUNTAIN_RADIUS, PLAZA_RADIUS, plazaLayout } from '../game/layouts/plazaLayout';
import { makeRng } from '../game/rng';
import { Gate } from '../three/Gate';
import { GalleryBuilding } from '../three/GalleryBuilding';
import { Instanced, type InstanceItem } from '../three/Instanced';
import { NpcCrowd } from '../three/NpcCrowd';
import { Player, walkToClick, type Interactable } from '../three/Player';
import { patternTexture } from '../three/proceduralTextures';
import { Benches, Flowers, FOLIAGE_BLOSSOM, Lamps, OutdoorEnvironment, Planters, styleTrees, Trees, type TreeItem } from '../three/Scenery';
import { TextPlane } from '../three/TextPlane';

const NPC_COUNT = 12;
const STONE = '#c9b8a6';
const PATH = '#eadfcb';

export function PlazaScene() {
  const base = plazaLayout;
  // 건물 위치는 고정이고, 건물에 걸리는 전시관 정보(제목·대표 이미지)는 서버에서 받은 최신 것을 쓴다.
  const dataVersion = useGame((s) => s.dataVersion);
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

  const trees = useMemo(() => {
    const rng = makeRng(7);
    const out: InstanceItem[] = [];
    for (let i = 0; i < 70; i++) {
      const a = (i / 70) * Math.PI * 2 + rng() * 0.08;
      const r = PLAZA_RADIUS + 6 + rng() * 26;
      out.push({ x: Math.sin(a) * r, z: Math.cos(a) * r, rotY: rng() * 6, scale: 1 + rng() * 0.9 });
    }
    // 광장 안 돌 화단마다 한 그루씩: 벚나무와 초록 나무를 번갈아 심는다.
    const planted: TreeItem[] = layout.planters.map((p, i) => ({
      x: p.x,
      z: p.z,
      y: 0.5,
      rotY: i * 1.3,
      scale: 0.82 + (i % 3) * 0.06,
      kind: 'round',
      color: i % 2 === 0 ? FOLIAGE_BLOSSOM[i % FOLIAGE_BLOSSOM.length] : ['#6fab5c', '#5c9a55', '#83b665'][i % 3],
    }));
    return [...styleTrees(out, 21, 0.3), ...planted];
  }, [layout]);
  const planterFlowers = useMemo(() => layout.planters.map((p) => ({ x: p.x, z: p.z, r: 1.15, y: 0.62 })), [layout]);
  const beds = useMemo(() => layout.lamps.map((l) => ({ x: l.x, z: l.z, r: 0.95 })), [layout]);
  const bedItems = useMemo<InstanceItem[]>(() => beds.map((b) => ({ x: b.x, z: b.z, y: 0.09, scale: [b.r + 0.12, 1, b.r + 0.12] })), [beds]);

  return (
    <>
      <OutdoorEnvironment />

      {/* 바닥: 잔디 → 돌 광장 → 산책로 */}
      <mesh rotation-x={-Math.PI / 2} position-y={-0.05} receiveShadow onClick={walkToClick}>
        <circleGeometry args={[430, 48]} />
        <meshStandardMaterial color="#86c46a" map={patternTexture('grass', 150)} roughness={1} />
      </mesh>
      <mesh rotation-x={-Math.PI / 2} receiveShadow onClick={walkToClick}>
        <circleGeometry args={[PLAZA_RADIUS + 1.5, 72]} />
        <meshStandardMaterial color={STONE} map={patternTexture('cobble', 22)} roughness={0.95} />
      </mesh>
      <mesh rotation-x={-Math.PI / 2} position-y={0.04} receiveShadow>
        <ringGeometry args={[PLAZA_RADIUS + 1.5, PLAZA_RADIUS + 2.2, 72]} />
        <meshStandardMaterial color="#a89f90" roughness={1} />
      </mesh>
      <mesh rotation-x={-Math.PI / 2} position-y={0.012} receiveShadow>
        <ringGeometry args={[FOUNTAIN_RADIUS + 0.2, 9.5, 56]} />
        <meshStandardMaterial color={PATH} map={patternTexture('tiles', 14)} roughness={0.9} />
      </mesh>
      <mesh rotation-x={-Math.PI / 2} position-y={0.01} receiveShadow>
        <ringGeometry args={[15.6, 18.4, 72]} />
        <meshStandardMaterial color={PATH} map={patternTexture('tiles', 26)} roughness={0.9} />
      </mesh>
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

      <Fountain />

      {layout.gates.map((g) => (
        <Gate key={g.category.id} x={g.x} z={g.z} rotY={g.rotY} label={g.category.streetName} sub="전시 거리 입구" color={g.category.color} />
      ))}
      {layout.buildings.map((b) => (
        <GalleryBuilding key={b.gallery.id} gallery={b.gallery} x={b.x} z={b.z} rotY={b.rotY} />
      ))}

      {/* 안내 표지판 */}
      <group position={[layout.infoSign.x, 0, layout.infoSign.z]} rotation-y={layout.infoSign.rotY}>
        {[-1.2, 1.2].map((px) => (
          <mesh key={px} position={[px, 0.8, 0]} castShadow>
            <boxGeometry args={[0.14, 1.6, 0.14]} />
            <meshStandardMaterial color="#6b5a45" roughness={0.9} />
          </mesh>
        ))}
        <mesh position={[0, 1.75, 0]} castShadow>
          <boxGeometry args={[3.2, 1.8, 0.1]} />
          <meshStandardMaterial color="#6b5a45" roughness={0.9} />
        </mesh>
        <TextPlane
          position={[0, 1.75, 0.06]}
          size={[3, 1.6]}
          text={{
            lines: ['Gallery Town', '아치를 지나면 주제별 전시 거리', '건물 문 앞에서 E 키로 입장', '걸어 다니는 관람객은 NPC 입니다'],
            color: '#2f6f8f',
            subColor: '#4a4a4a',
            bg: '#fffdf6',
            radius: 12,
            fontSize: 58,
            subScale: 0.48,
          }}
        />
      </group>

      <Trees items={trees} />
      <Instanced items={bedItems} receiveShadow>
        <cylinderGeometry args={[1, 1.08, 0.18, 20]} />
        <meshStandardMaterial color="#8d7a66" roughness={1} />
      </Instanced>
      <Flowers spots={beds} seed={5} />
      <Planters items={layout.planters} />
      <Flowers spots={planterFlowers} seed={9} />
      <Lamps items={layout.lamps} />
      <Benches items={layout.benches} />

      <NpcCrowd waypoints={layout.waypoints} count={NPC_COUNT} seed={11} />
      <Player spawn={spawn} colliders={layout.colliders} bounds={layout.bounds} interactables={interactables} />
    </>
  );
}

function Fountain() {
  const ripples = useRef<(THREE.Mesh | null)[]>([]);
  useFrame(({ clock }) => {
    ripples.current.forEach((m, i) => {
      if (!m) return;
      const t = (clock.elapsedTime * 0.35 + i / 3) % 1;
      m.scale.setScalar(1.5 + t * 1.75);
      (m.material as THREE.MeshBasicMaterial).opacity = 0.5 * (1 - t);
    });
  });
  const stone = { color: '#cdc3b0', roughness: 0.9 } as const;
  return (
    <group>
      <mesh position-y={0.36} castShadow receiveShadow>
        <cylinderGeometry args={[FOUNTAIN_RADIUS, FOUNTAIN_RADIUS + 0.18, 0.72, 40]} />
        <meshStandardMaterial {...stone} map={patternTexture('tiles', 14, 0.6)} />
      </mesh>
      <mesh position-y={0.74} rotation-x={Math.PI / 2} castShadow>
        <torusGeometry args={[FOUNTAIN_RADIUS - 0.12, 0.17, 10, 48]} />
        <meshStandardMaterial {...stone} />
      </mesh>
      <mesh position-y={0.66} rotation-x={-Math.PI / 2}>
        <circleGeometry args={[FOUNTAIN_RADIUS - 0.2, 40]} />
        <meshStandardMaterial color="#58aed6" roughness={0.12} metalness={0.25} />
      </mesh>
      {[0, 1, 2].map((i) => (
        <mesh
          key={i}
          ref={(m) => {
            ripples.current[i] = m;
          }}
          position-y={0.675}
          rotation-x={-Math.PI / 2}
        >
          <ringGeometry args={[0.94, 1, 40]} />
          <meshBasicMaterial color="#ffffff" transparent opacity={0.4} depthWrite={false} />
        </mesh>
      ))}
      <mesh position-y={1.3} castShadow>
        <cylinderGeometry args={[0.36, 0.66, 1.3, 14]} />
        <meshStandardMaterial {...stone} />
      </mesh>
      <mesh position-y={2.15} castShadow>
        <cylinderGeometry args={[1.5, 0.42, 0.44, 24]} />
        <meshStandardMaterial {...stone} />
      </mesh>
      <mesh position-y={2.35} rotation-x={-Math.PI / 2}>
        <circleGeometry args={[1.36, 24]} />
        <meshStandardMaterial color="#58aed6" roughness={0.12} metalness={0.25} />
      </mesh>
      {/* 윗단에서 흘러내리는 물 */}
      <mesh position-y={1.5}>
        <cylinderGeometry args={[1.42, 1.5, 1.7, 24, 1, true]} />
        <meshBasicMaterial color="#cdeeff" transparent opacity={0.22} side={THREE.DoubleSide} depthWrite={false} />
      </mesh>
      <mesh position-y={2.72} castShadow>
        <sphereGeometry args={[0.36, 16, 12]} />
        <meshStandardMaterial {...stone} />
      </mesh>
    </group>
  );
}
