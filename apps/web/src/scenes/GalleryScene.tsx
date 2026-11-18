import { useEffect, useMemo, useState } from 'react';
import type { ThreeEvent } from '@react-three/fiber';
import { MeshReflectorMaterial } from '@react-three/drei';
import * as THREE from 'three';
import type { Artwork, Gallery, InteriorTheme } from '../data/types';
import { exitGallery } from '../game/galleryExit';
import { spawnFor } from '../game/nav';
import { BENCH, buildGalleryLayout, EXIT_DOOR, FRAME, FRAME_SLOTS, PLANTS, ROOM, viewPoint, type FrameSlot } from '../game/layouts/galleryLayout';
import { quality } from '../game/quality';
import { hashString } from '../game/rng';
import { useGame } from '../store';
import { NpcCrowd } from '../three/NpcCrowd';
import { Player, walkToClick, type Interactable } from '../three/Player';
import { glowTexture, patternTexture, type PatternKind } from '../three/proceduralTextures';
import { TextPlane } from '../three/TextPlane';
import { useImageTexture } from '../three/useImageTexture';

interface Theme {
  background: string;
  wall: string;
  floor: string;
  floorPattern: PatternKind;
  floorRepeat: [number, number];
  ceiling: string;
  trim: string;
  frame: string;
  mat: string;
  plaqueBg: string;
  plaqueText: string;
  bench: string;
  /** 주변광 세기와 작품 위 벽 조명 세기 */
  ambient: number;
  wash: number;
  washColor: string;
}

/** 무료 템플릿 3종 */
export const THEMES: Record<InteriorTheme, Theme> = {
  white: {
    background: '#cfcabf', wall: '#e4dfd5', floor: '#c9c2b6', floorPattern: 'speckle', floorRepeat: [5, 7], ceiling: '#f4f1ea', trim: '#f7f4ee',
    frame: '#26221f', mat: '#fbfaf6', plaqueBg: '#fbfaf6', plaqueText: '#33302c', bench: '#5c4a3c', ambient: 1.25, wash: 0.5, washColor: '#fff3d6',
  },
  wood: {
    background: '#5c4330', wall: '#e2cfb0', floor: '#b07a4b', floorPattern: 'planks', floorRepeat: [5, 7], ceiling: '#efe2cb', trim: '#7b5231',
    frame: '#4f3320', mat: '#fbf5e8', plaqueBg: '#fff8ea', plaqueText: '#4a3423', bench: '#6b4426', ambient: 1.1, wash: 0.55, washColor: '#ffe9bd',
  },
  dark: {
    background: '#0e0f13', wall: '#3a3d4a', floor: '#2b2d36', floorPattern: 'tiles', floorRepeat: [4, 6], ceiling: '#1b1c22', trim: '#50556a',
    frame: '#c9a45c', mat: '#15161a', plaqueBg: '#1f2027', plaqueText: '#f1e7cf', bench: '#50556a', ambient: 0.75, wash: 0.85, washColor: '#ffdca0',
  },
};

const NPC_COUNT = 3;
const W = ROOM.halfW * 2;
const D = ROOM.halfD * 2;
const H = ROOM.height;

export function GalleryScene({ gallery }: { gallery: Gallery }) {
  const path = `/gallery/${gallery.id}`;
  const theme = THEMES[gallery.interiorTheme];
  const layout = useMemo(() => buildGalleryLayout(gallery.artworks), [gallery]);
  const spawn = useMemo(() => spawnFor(path, layout.defaultSpawn), [path, layout]);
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
        const v = viewPoint(FRAME_SLOTS[a.slot]);
        return { id: `art:${a.id}`, label: `「${a.title}」 크게 보기`, x: v.x, z: v.z, radius: 2.5, action: () => openLightbox(gallery, a) };
      }),
    ],
    [gallery, openLightbox],
  );

  const floorMap = patternTexture(theme.floorPattern, ...theme.floorRepeat);
  const wallMap = patternTexture('speckle', 5, 2);

  return (
    <>
      <color attach="background" args={[theme.background]} />
      <hemisphereLight args={['#ffffff', '#b9b2a6', theme.ambient]} />
      <directionalLight
        position={[5, 14, 7]}
        intensity={1.5 * theme.ambient}
        color="#fff4e0"
        castShadow={quality.shadows}
        shadow-mapSize={[1024, 1024]}
        shadow-camera-left={-13}
        shadow-camera-right={13}
        shadow-camera-top={13}
        shadow-camera-bottom={-13}
        shadow-camera-near={1}
        shadow-camera-far={40}
        shadow-bias={-0.0005}
        shadow-normalBias={0.04}
      />

      {/* 바닥: 데스크톱에서는 은은하게 반사된다 */}
      <mesh rotation-x={-Math.PI / 2} receiveShadow onClick={walkToClick}>
        <planeGeometry args={[W, D]} />
        {quality.reflections ? (
          <MeshReflectorMaterial
            color={theme.floor}
            map={floorMap}
            resolution={1024}
            blur={[320, 120]}
            mixBlur={1}
            mixStrength={gallery.interiorTheme === 'dark' ? 1.4 : 0.55}
            mirror={0.5}
            roughness={0.85}
            depthScale={1}
            minDepthThreshold={0.5}
            maxDepthThreshold={1.3}
          />
        ) : (
          <meshStandardMaterial color={theme.floor} map={floorMap} roughness={0.6} />
        )}
      </mesh>
      {/* 천장 */}
      <mesh rotation-x={Math.PI / 2} position-y={H}>
        <planeGeometry args={[W, D]} />
        <meshStandardMaterial color={theme.ceiling} roughness={1} />
      </mesh>
      {/* 벽 4면 */}
      {[
        { p: [0, H / 2, -ROOM.halfD], r: 0, w: W },
        { p: [0, H / 2, ROOM.halfD], r: Math.PI, w: W },
        { p: [-ROOM.halfW, H / 2, 0], r: Math.PI / 2, w: D },
        { p: [ROOM.halfW, H / 2, 0], r: -Math.PI / 2, w: D },
      ].map((wall, i) => (
        <mesh key={i} position={wall.p as [number, number, number]} rotation-y={wall.r} receiveShadow>
          <planeGeometry args={[wall.w, H]} />
          <meshStandardMaterial color={theme.wall} map={wallMap} roughness={0.95} />
        </mesh>
      ))}
      {/* 걸레받이와 천장 몰딩 */}
      {[0.13, H - 0.09].map((y) => (
        <group key={y} position-y={y}>
          {[-1, 1].map((s) => (
            <mesh key={`x${s}`} position={[s * (ROOM.halfW - 0.04), 0, 0]}>
              <boxGeometry args={[0.08, y < 1 ? 0.26 : 0.18, D]} />
              <meshStandardMaterial color={theme.trim} roughness={0.8} />
            </mesh>
          ))}
          {[-1, 1].map((s) => (
            <mesh key={`z${s}`} position={[0, 0, s * (ROOM.halfD - 0.04)]}>
              <boxGeometry args={[W, y < 1 ? 0.26 : 0.18, 0.08]} />
              <meshStandardMaterial color={theme.trim} roughness={0.8} />
            </mesh>
          ))}
        </group>
      ))}
      {/* 천장 조명 패널과 조명 레일 */}
      {[-6, 0, 6].map((z) => (
        <group key={z} position={[0, H - 0.03, z]}>
          <mesh rotation-x={Math.PI / 2}>
            <planeGeometry args={[4.6, 1.1]} />
            <meshBasicMaterial color={gallery.interiorTheme === 'dark' ? '#ffe2ad' : '#fffaf0'} toneMapped={false} />
          </mesh>
          <mesh position-y={-0.01}>
            <boxGeometry args={[4.9, 0.06, 1.4]} />
            <meshStandardMaterial color={theme.trim} roughness={0.8} />
          </mesh>
        </group>
      ))}
      {[-1, 1].map((s) => (
        <mesh key={s} position={[s * (ROOM.halfW - 1.9), H - 0.06, 0]}>
          <boxGeometry args={[0.08, 0.06, D - 1]} />
          <meshStandardMaterial color="#2a2a2e" roughness={0.5} metalness={0.6} />
        </mesh>
      ))}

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
          position={[0, 4.15, 0.03]}
          size={[6, 1]}
          text={{ lines: [gallery.title, `만든 이 · ${gallery.ownerName}`], color: theme.plaqueText, subColor: theme.plaqueText, fontSize: 60, subScale: 0.42 }}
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
            <meshStandardMaterial color="#2a2a2e" roughness={0.5} metalness={0.6} />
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
              <icosahedronGeometry args={[br, 1]} />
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
      <Player spawn={spawn} colliders={layout.colliders} bounds={layout.bounds} interactables={interactables} indoorCeiling={H - 0.35} />
    </>
  );
}

function ArtFrame({ artwork, slot, theme, onOpen }: { artwork: Artwork; slot: FrameSlot; theme: Theme; onOpen: () => void }) {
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
      <mesh position={[0, 0.25, 0.005]}>
        <planeGeometry args={[w + 3.4, h + 3.6]} />
        <meshBasicMaterial map={glowTexture()} color={theme.washColor} transparent opacity={theme.wash} depthWrite={false} blending={THREE.AdditiveBlending} />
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
        <boxGeometry args={[w + 0.34, h + 0.34, 0.1]} />
        <meshStandardMaterial color={hover ? '#e2b04a' : theme.frame} roughness={0.5} metalness={theme.frame === '#c9a45c' ? 0.6 : 0.1} />
      </mesh>
      <mesh position-z={0.115}>
        <planeGeometry args={[w + 0.2, h + 0.2]} />
        <meshStandardMaterial color={theme.mat} roughness={1} />
      </mesh>
      <mesh position-z={0.12}>
        <planeGeometry args={[w, h]} />
        {/* key 로 재질을 새로 만든다: 이미 만들어진 재질에 map 만 끼워 넣으면 셰이더가 다시 컴파일되지 않는다. */}
        <meshBasicMaterial key={image ? 'loaded' : 'empty'} map={image?.texture ?? null} color={image ? '#ffffff' : '#cfcac0'} toneMapped={false} />
      </mesh>
      {/* 액자 위 조명 */}
      <mesh position={[0, h / 2 + 0.42, 0.22]}>
        <boxGeometry args={[Math.min(1.3, w * 0.6), 0.06, 0.1]} />
        <meshStandardMaterial color="#d8b25a" roughness={0.3} metalness={0.8} />
      </mesh>
      <mesh position={[0, h / 2 + 0.36, 0.11]}>
        <boxGeometry args={[0.05, 0.05, 0.22]} />
        <meshStandardMaterial color="#d8b25a" roughness={0.3} metalness={0.8} />
      </mesh>
      <TextPlane
        position={[0, -h / 2 - 0.5, 0.02]}
        size={[1.5, 0.3]}
        text={{ lines: [artwork.title], color: theme.plaqueText, bg: theme.plaqueBg, radius: 6, fontSize: 22, bold: false }}
      />
    </group>
  );
}
