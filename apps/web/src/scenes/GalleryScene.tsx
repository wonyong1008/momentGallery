import { useEffect, useMemo, useState } from 'react';
import type { ThreeEvent } from '@react-three/fiber';
import { MeshReflectorMaterial } from '@react-three/drei';
import * as THREE from 'three';
import type { Artwork, Gallery } from '../data/types';
import { exitGallery } from '../game/galleryExit';
import { spawnFor } from '../game/nav';
import { BENCH, buildGalleryLayout, EXIT_DOOR, FRAME, FRAME_SLOTS, PLANTS, ROOM, viewPoint, type FrameSlot } from '../game/layouts/galleryLayout';
import { hashString } from '../game/rng';
import { useGame, useQuality } from '../store';
import { Instanced, type InstanceItem } from '../three/Instanced';
import { NpcCrowd } from '../three/NpcCrowd';
import { Player, walkToClick, type Interactable } from '../three/Player';
import { glowTexture, patternTexture } from '../three/proceduralTextures';
import { TextPlane } from '../three/TextPlane';
import { useImageTexture } from '../three/useImageTexture';
import { useSurface } from '../three/useSurface';
import { GALLERY_THEMES, type GalleryTheme } from './galleryThemes';

const NPC_COUNT = 3;
const W = ROOM.halfW * 2;
const D = ROOM.halfD * 2;
const H = ROOM.height;
const METAL = { roughness: 0.45, metalness: 0.7 } as const;
/** 옆벽에서 액자 사이에 기둥·패널이 서는 자리(z)와 안쪽 벽의 자리(x) */
const BAY_Z = [-3, 3];
const BAY_BACK_X = 0;
const PENDANT_Z = [-6, 0, 6];

export function GalleryScene({ gallery }: { gallery: Gallery }) {
  const path = `/gallery/${gallery.id}`;
  const theme = GALLERY_THEMES[gallery.interiorTheme] ?? GALLERY_THEMES.white;
  const quality = useQuality();
  const layout = useMemo(() => buildGalleryLayout(gallery.artworks), [gallery]);
  // 시작 위치는 입장할 때 한 번만 정한다 (작품을 올려 전시관 데이터가 바뀌어도 캐릭터가 문 앞으로 돌아가지 않게).
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const spawn = useMemo(() => spawnFor(path, layout.defaultSpawn), [path]);
  const openLightbox = useGame((s) => s.openLightbox);
  // 액자 위에 커서를 둔 채 장면이 바뀌어도 커서 모양이 남지 않게 한다.
  useEffect(
    () => () => {
      document.body.style.cursor = '';
    },
    [],
  );

  const interactables = useMemo<Interactable[]>(
    () => [
      { id: 'exit', label: '전시관 나가기', x: EXIT_DOOR.x, z: EXIT_DOOR.z, radius: 1.9, action: () => exitGallery(gallery) },
      ...gallery.artworks.map((a) => {
        const v = viewPoint(FRAME_SLOTS[a.slot] ?? FRAME_SLOTS[0]);
        return { id: `art:${a.id}`, label: `「${a.title || '작품'}」 크게 보기`, x: v.x, z: v.z, radius: 2.5, action: () => openLightbox(gallery, a) };
      }),
    ],
    [gallery, openLightbox],
  );
  const slots = useMemo(() => gallery.artworks.map((a) => FRAME_SLOTS[a.slot]).filter((s): s is FrameSlot => Boolean(s)), [gallery]);

  return (
    <>
      <color attach="background" args={[theme.background]} />
      <hemisphereLight args={['#ffffff', '#b9b2a6', theme.ambient]} />
      <directionalLight
        key={quality.shadowMapSize}
        position={[5, 14, 7]}
        intensity={theme.sun}
        color={theme.lightColor}
        castShadow={quality.shadowMapSize > 0}
        shadow-mapSize={[1024, 1024]}
        shadow-camera-left={-13}
        shadow-camera-right={13}
        shadow-camera-top={13}
        shadow-camera-bottom={-13}
        shadow-camera-near={1}
        shadow-camera-far={40}
        shadow-bias={-0.0005}
        shadow-normalBias={0.04}
        shadow-radius={4}
      />

      <Floor theme={theme} />
      <mesh rotation-x={Math.PI / 2} position-y={H}>
        <planeGeometry args={[W, D]} />
        <meshStandardMaterial color={theme.ceiling} roughness={1} />
      </mesh>
      <Wall theme={theme} position={[0, H / 2, -ROOM.halfD]} rotY={0} width={W} />
      <Wall theme={theme} position={[0, H / 2, ROOM.halfD]} rotY={Math.PI} width={W} />
      <Wall theme={theme} position={[-ROOM.halfW, H / 2, 0]} rotY={Math.PI / 2} width={D} />
      <Wall theme={theme} position={[ROOM.halfW, H / 2, 0]} rotY={-Math.PI / 2} width={D} />

      <Structure theme={theme} />
      <Lighting theme={theme} slots={slots} realLights={quality.shadowMapSize > 0} />

      {/* 출구 문과 전시관 이름 */}
      <group position={[0, 0, ROOM.halfD - 0.02]} rotation-y={Math.PI}>
        <mesh position={[0, 1.45, 0.05]}>
          <boxGeometry args={[2.2, 2.9, 0.12]} />
          <meshStandardMaterial color={theme.trim} roughness={0.8} />
        </mesh>
        <mesh position={[0, 1.36, 0.1]}>
          <boxGeometry args={[1.72, 2.66, 0.08]} />
          <meshStandardMaterial color="#70492f" map={patternTexture('planks', 1, 1)} roughness={0.7} />
        </mesh>
        <mesh position={[-0.62, 1.25, 0.17]}>
          <sphereGeometry args={[0.06, 10, 8]} />
          <meshStandardMaterial color="#d8b25a" roughness={0.3} metalness={0.8} />
        </mesh>
        <TextPlane position={[0, 3.2, 0.03]} size={[1.5, 0.4]} text={{ lines: ['나가는 문'], color: '#ffffff', bg: '#2f9a62', radius: 8, fontSize: 34 }} />
        <TextPlane
          position={[0, 4.12, 0.03]}
          size={[6, 1]}
          text={{ lines: [gallery.title, `만든 이 · ${gallery.ownerName}`], color: theme.plaque.text, subColor: theme.plaque.text, bg: theme.plaque.bg, radius: 12, fontSize: 56, subScale: 0.42 }}
        />
      </group>

      {/* 가운데 벤치 */}
      <group position={[BENCH.x, 0, BENCH.z]}>
        <mesh position-y={0.44} castShadow receiveShadow>
          <boxGeometry args={[BENCH.hw * 2, 0.16, BENCH.hd * 2]} />
          <meshStandardMaterial color={theme.bench} roughness={0.6} />
        </mesh>
        {[-1, 1].map((s) => (
          <mesh key={s} position={[s * (BENCH.hw - 0.25), 0.18, 0]} castShadow>
            <boxGeometry args={[0.1, 0.36, BENCH.hd * 2 - 0.2]} />
            <meshStandardMaterial color="#232326" {...METAL} />
          </mesh>
        ))}
      </group>

      {/* 모서리 화분 */}
      {PLANTS.map((p) => (
        <group key={`${p.x}`} position={[p.x, 0, p.z]}>
          <mesh position-y={0.35} castShadow>
            <cylinderGeometry args={[0.36, 0.27, 0.7, 14]} />
            <meshStandardMaterial color="#e8e2d6" roughness={0.8} />
          </mesh>
          {[
            [0, 1.25, 0, 0.5],
            [0.25, 0.95, 0.12, 0.34],
            [-0.22, 1.0, -0.1, 0.36],
            [0.05, 1.7, 0.05, 0.3],
          ].map(([bx, by, bz, br], i) => (
            <mesh key={i} position={[bx, by, bz]} castShadow>
              <icosahedronGeometry args={[br, 0]} />
              <meshStandardMaterial color={i % 2 ? '#5c9a55' : '#4c8b56'} roughness={1} flatShading />
            </mesh>
          ))}
        </group>
      ))}

      {gallery.artworks.map((a) => {
        const slot = FRAME_SLOTS[a.slot];
        return slot ? <ArtFrame key={a.id} artwork={a} slot={slot} theme={theme} onOpen={() => openLightbox(gallery, a)} /> : null;
      })}

      <NpcCrowd waypoints={layout.waypoints} count={NPC_COUNT} seed={hashString(gallery.id) % 1000} />
      <Player spawn={spawn} colliders={layout.colliders} bounds={layout.bounds} interactables={interactables} indoorCeiling={H - 0.45} />
    </>
  );
}

/** 바닥. 품질 '높음'에서는 은은하게 반사된다. */
function Floor({ theme }: { theme: GalleryTheme }) {
  const { map, isPhoto } = useSurface(theme.floor.surface, W, D);
  const color = isPhoto ? (theme.floor.photoColor ?? '#ffffff') : theme.floor.color;
  // 사진 재질이 어두울 때 같은 무늬를 발광으로 한 번 더 더해 밝힌다.
  const glow = isPhoto ? (theme.floor.glow ?? 0) : 0;
  const reflect = useQuality().reflections && theme.floor.mirror > 0;
  return (
    <mesh rotation-x={-Math.PI / 2} receiveShadow onClick={walkToClick}>
      <planeGeometry args={[W, D]} />
      {reflect ? (
        <MeshReflectorMaterial
          key={map.uuid}
          color={color}
          map={map}
          emissive="#ffffff"
          emissiveMap={map}
          emissiveIntensity={glow}
          resolution={1024}
          blur={[360, 140]}
          mixBlur={1}
          mixStrength={theme.floor.mirror}
          mirror={0.5}
          roughness={0.9}
          depthScale={1}
          minDepthThreshold={0.5}
          maxDepthThreshold={1.3}
        />
      ) : (
        <meshStandardMaterial key={map.uuid} color={color} map={map} emissive="#ffffff" emissiveMap={map} emissiveIntensity={glow} roughness={theme.floor.roughness} />
      )}
    </mesh>
  );
}

function Wall({ theme, position, rotY, width }: { theme: GalleryTheme; position: [number, number, number]; rotY: number; width: number }) {
  const { map, isPhoto } = useSurface(theme.wall.surface, width, H);
  const color = isPhoto ? (theme.wall.photoColor ?? '#ffffff') : theme.wall.color;
  return (
    <mesh position={position} rotation-y={rotY} receiveShadow>
      <planeGeometry args={[width, H]} />
      <meshStandardMaterial color={color} map={map} roughness={0.95} />
    </mesh>
  );
}

/** 벽 안쪽 면을 따라 놓이는 자리. along = 벽을 따라간 위치, out = 벽에서 떨어진 거리 */
function onWall(wall: 'left' | 'right' | 'back', along: number, out: number): { x: number; z: number; rotY: number } {
  if (wall === 'back') return { x: along, z: -ROOM.halfD + out, rotY: 0 };
  if (wall === 'left') return { x: -ROOM.halfW + out, z: along, rotY: Math.PI / 2 };
  return { x: ROOM.halfW - out, z: along, rotY: -Math.PI / 2 };
}

const BAYS: { wall: 'left' | 'right' | 'back'; along: number }[] = [
  ...BAY_Z.flatMap((z) => [
    { wall: 'left' as const, along: z },
    { wall: 'right' as const, along: z },
  ]),
  { wall: 'back', along: BAY_BACK_X },
];

/** 천장 보, 벽 기둥, 목재 패널, 걸레받이·몰딩·허리 패널. 반복되는 부재는 InstancedMesh 로 그린다. */
function Structure({ theme }: { theme: GalleryTheme }) {
  const beams = useMemo<InstanceItem[]>(() => {
    const out: InstanceItem[] = [];
    for (let z = -8.75; z <= 8.75; z += 2.5) out.push({ x: 0, y: H - 0.13, z, scale: [W, 0.22, 0.16] });
    for (const x of [-3.5, 0, 3.5]) out.push({ x, y: H - 0.3, z: 0, scale: [0.22, 0.34, D] });
    return out;
  }, []);
  const columns = useMemo<InstanceItem[]>(() => {
    const out: InstanceItem[] = [];
    for (const bay of BAYS) {
      // 패널이 있으면 양옆에 가는 기둥 두 개, 없으면 가운데 굵은 벽기둥 하나
      for (const offset of theme.slats ? [-0.92, 0.92] : [0]) {
        const p = onWall(bay.wall, bay.along + offset, 0.1);
        out.push({ ...p, y: H / 2, scale: [theme.slats ? 0.2 : 0.42, H, 0.2] });
      }
    }
    return out;
  }, [theme.slats]);
  const slats = useMemo<InstanceItem[]>(() => {
    const out: InstanceItem[] = [];
    for (const bay of BAYS) {
      for (let i = 0; i < 12; i++) {
        const p = onWall(bay.wall, bay.along - 0.72 + i * 0.131, 0.07);
        out.push({ ...p, y: (H - 0.4) / 2 + 0.05, scale: [0.075, H - 0.4, 0.06] });
      }
    }
    return out;
  }, []);
  const trims = useMemo<InstanceItem[]>(() => {
    const out: InstanceItem[] = [];
    for (const [y, h] of [
      [0.13, 0.26],
      [H - 0.09, 0.18],
    ]) {
      for (const s of [-1, 1]) {
        out.push({ x: s * (ROOM.halfW - 0.04), y, z: 0, scale: [0.08, h, D] });
        out.push({ x: 0, y, z: s * (ROOM.halfD - 0.04), scale: [W, h, 0.08] });
      }
    }
    return out;
  }, []);
  const wainscot = useMemo<InstanceItem[]>(() => {
    const out: InstanceItem[] = [];
    for (const s of [-1, 1]) {
      out.push({ x: s * (ROOM.halfW - 0.03), y: 0.5, z: 0, scale: [0.06, 1, D] });
      out.push({ x: s * (ROOM.halfW - 0.045), y: 1.02, z: 0, scale: [0.09, 0.07, D] });
    }
    out.push({ x: 0, y: 0.5, z: -ROOM.halfD + 0.03, scale: [W, 1, 0.06] });
    out.push({ x: 0, y: 1.02, z: -ROOM.halfD + 0.045, scale: [W, 0.07, 0.09] });
    // 문이 있는 벽은 문 양옆만
    for (const s of [-1, 1]) {
      out.push({ x: s * 4.05, y: 0.5, z: ROOM.halfD - 0.03, scale: [5.9, 1, 0.06] });
      out.push({ x: s * 4.05, y: 1.02, z: ROOM.halfD - 0.045, scale: [5.9, 0.07, 0.09] });
    }
    return out;
  }, []);

  return (
    <>
      <Instanced items={trims}>
        <boxGeometry />
        <meshStandardMaterial color={theme.trim} roughness={0.8} />
      </Instanced>
      {theme.beams && (
        <Instanced items={beams} castShadow={false}>
          <boxGeometry />
          <meshStandardMaterial color={theme.beams.color} roughness={theme.beams.metal ? 0.5 : 0.8} metalness={theme.beams.metal ? 0.6 : 0} map={theme.beams.metal ? null : patternTexture('planks', 1, 1)} />
        </Instanced>
      )}
      {theme.columns && (
        <Instanced items={columns}>
          <boxGeometry />
          <meshStandardMaterial color={theme.columns} roughness={0.6} metalness={0.3} />
        </Instanced>
      )}
      {theme.slats && (
        <>
          <Instanced items={slats}>
            <boxGeometry />
            <meshStandardMaterial color={theme.slats} roughness={0.7} emissive={theme.slats} emissiveIntensity={0.22} />
          </Instanced>
          {/* 패널을 위에서 비추는 따뜻한 빛 */}
          {BAYS.map((bay, i) => {
            const p = onWall(bay.wall, bay.along, 0.12);
            return (
              <mesh key={i} position={[p.x, H * 0.62, p.z]} rotation-y={p.rotY}>
                <planeGeometry args={[2.6, H * 1.1]} />
                <meshBasicMaterial map={glowTexture()} color={theme.lightColor} transparent opacity={theme.wash * 0.75} depthWrite={false} blending={THREE.AdditiveBlending} />
              </mesh>
            );
          })}
        </>
      )}
      {theme.wainscot && (
        <Instanced items={wainscot}>
          <boxGeometry />
          <meshStandardMaterial color={theme.wainscot} roughness={0.7} />
        </Instanced>
      )}
    </>
  );
}

/** 작품마다 달린 스포트라이트와 바닥의 빛 웅덩이, 천장 조명 */
function Lighting({ theme, slots, realLights }: { theme: GalleryTheme; slots: FrameSlot[]; realLights: boolean }) {
  const { rods, heads, pools } = useMemo(() => {
    const r: InstanceItem[] = [];
    const h: InstanceItem[] = [];
    const p: InstanceItem[] = [];
    for (const s of slots) {
      const x = s.x + s.nx * 1.7;
      const z = s.z + s.nz * 1.7;
      r.push({ x, y: H - 0.45, z, scale: [1, 0.9, 1] });
      h.push({ x: x - s.nx * 0.06, y: H - 1.0, z: z - s.nz * 0.06, rotY: s.rotY });
      p.push({ x: s.x + s.nx * 1.5, y: 0.012, z: s.z + s.nz * 1.5, scale: 4.2 });
    }
    return { rods: r, heads: h, pools: p };
  }, [slots]);
  const stripes = patternTexture('stripes', 1, 2);
  const glow = glowTexture();

  return (
    <>
      <Instanced items={rods}>
        <cylinderGeometry args={[0.012, 0.012, 1, 5]} />
        <meshStandardMaterial color="#1b1b1d" {...METAL} />
      </Instanced>
      <Instanced items={heads}>
        <cylinderGeometry args={[0.085, 0.1, 0.26, 10]} />
        <meshStandardMaterial color="#1b1b1d" {...METAL} emissive={theme.lightColor} emissiveIntensity={0.25} />
      </Instanced>
      {/* 바닥에 떨어지는 빛 웅덩이 */}
      <Instanced items={pools}>
        {/* 납작한 원판: 윗면에 빛 텍스처가 원형으로 입혀진다 */}
        <cylinderGeometry args={[0.5, 0.5, 0.002, 28]} />
        <meshBasicMaterial map={glow} color={theme.lightColor} transparent opacity={theme.pool} depthWrite={false} blending={THREE.AdditiveBlending} />
      </Instanced>

      {PENDANT_Z.map((z) =>
        theme.pendant === 'panel' ? (
          <group key={z} position={[0, H - 0.03, z]}>
            <mesh rotation-x={Math.PI / 2}>
              <planeGeometry args={[4.6, 1.1]} />
              <meshBasicMaterial color="#fffaf0" toneMapped={false} />
            </mesh>
            <mesh position-y={-0.01}>
              <boxGeometry args={[4.9, 0.06, 1.4]} />
              <meshStandardMaterial color={theme.trim} roughness={0.8} />
            </mesh>
          </group>
        ) : (
          <group key={z} position={[0, 0, z]}>
            <mesh position-y={H - 0.5}>
              <cylinderGeometry args={[0.012, 0.012, 1, 5]} />
              <meshStandardMaterial color="#1b1b1d" {...METAL} />
            </mesh>
            {theme.pendant === 'sphere' || theme.pendant === 'globe' ? (
              <mesh position-y={H - 1.35}>
                <sphereGeometry args={[0.3, 20, 14]} />
                {/* sphere 는 엮은 갓(줄무늬), globe 는 젖빛 유리구 */}
                <meshBasicMaterial key={theme.pendant} color={theme.lightColor} map={theme.pendant === 'sphere' ? stripes : null} toneMapped={false} />
              </mesh>
            ) : (
              <>
                <mesh position-y={H - 1.15}>
                  <cylinderGeometry args={[0.2, 0.26, 0.4, 14]} />
                  <meshStandardMaterial color="#1b1b1d" {...METAL} />
                </mesh>
                <mesh position-y={H - 1.36} rotation-x={Math.PI / 2}>
                  <circleGeometry args={[0.24, 14]} />
                  <meshBasicMaterial color={theme.lightColor} toneMapped={false} />
                </mesh>
              </>
            )}
            <sprite position-y={H - 1.35} scale={[2.6, 2.6, 1]}>
              <spriteMaterial map={glow} color={theme.lightColor} transparent opacity={0.45} depthWrite={false} blending={THREE.AdditiveBlending} />
            </sprite>
            {/* 보통 이상 품질에서는 실제 조명도 켜서 바닥과 벽에 빛이 번지게 한다 */}
            {realLights && <pointLight position-y={H - 1.5} color={theme.lightColor} intensity={26} distance={13} decay={2} />}
          </group>
        ),
      )}
    </>
  );
}

function ArtFrame({ artwork, slot, theme, onOpen }: { artwork: Artwork; slot: FrameSlot; theme: GalleryTheme; onOpen: () => void }) {
  const image = useImageTexture(artwork.imageUrl);
  const [hover, setHover] = useState(false);
  // 이미지 비율을 유지하면서 슬롯 최대 크기 안에 맞춘다.
  const aspect = image?.aspect ?? FRAME.maxW / FRAME.maxH;
  const w = Math.min(FRAME.maxW, FRAME.maxH * aspect);
  const h = w / aspect;

  const handleClick = (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation();
    // 시점을 돌리려고 드래그한 경우는 클릭으로 보지 않는다.
    if (e.delta > 6) return;
    onOpen();
  };

  return (
    <group position={[slot.x + slot.nx * 0.02, FRAME.centerY, slot.z + slot.nz * 0.02]} rotation-y={slot.rotY}>
      {/* 작품을 비추는 벽 조명 */}
      <mesh position={[0, 0.3, 0.005]}>
        <planeGeometry args={[w + 3.2, h + 3.8]} />
        <meshBasicMaterial map={glowTexture()} color={theme.lightColor} transparent opacity={theme.wash} depthWrite={false} blending={THREE.AdditiveBlending} />
      </mesh>
      <mesh
        position-z={0.06}
        castShadow
        onClick={handleClick}
        onPointerOver={() => {
          setHover(true);
          document.body.style.cursor = 'pointer';
        }}
        onPointerOut={() => {
          setHover(false);
          document.body.style.cursor = '';
        }}
      >
        <boxGeometry args={[w + 0.42, h + 0.42, 0.1]} />
        <meshStandardMaterial color={hover ? '#e2b04a' : theme.frame.color} roughness={0.5} metalness={theme.frame.metal ? 0.6 : 0.1} />
      </mesh>
      {/* 넓은 흰 매트 */}
      <mesh position-z={0.115}>
        <planeGeometry args={[w + 0.3, h + 0.3]} />
        <meshStandardMaterial color={theme.frame.mat} roughness={1} />
      </mesh>
      <mesh position-z={0.12}>
        <planeGeometry args={[w, h]} />
        {/* key 로 재질을 새로 만든다: 이미 만들어진 재질에 map 만 끼워 넣으면 셰이더가 다시 컴파일되지 않는다. */}
        <meshBasicMaterial key={image ? 'loaded' : 'empty'} map={image?.texture ?? null} color={image ? '#ffffff' : '#cfcac0'} toneMapped={false} />
      </mesh>
      <TextPlane
        position={[0, -h / 2 - 0.52, 0.085]}
        size={[1.5, 0.3]}
        text={{ lines: [artwork.title || '제목 없음'], color: theme.plaque.text, bg: theme.plaque.bg, radius: 6, fontSize: 22, bold: false }}
      />
    </group>
  );
}
