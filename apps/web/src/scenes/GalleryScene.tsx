import { useEffect, useMemo, useState } from 'react';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { ThreeEvent } from '@react-three/fiber';
import { MeshReflectorMaterial } from '@react-three/drei';
import * as THREE from 'three';
import { normalizeDecor } from '@gallery-town/shared';
import type { Artwork, Gallery } from '../data/types';
import { applyDraft, syncDraft, type DecorView } from '../game/decorate';
import { exitGallery } from '../game/galleryExit';
import { spawnFor } from '../game/nav';
import { BENCH_SIZE, BENCHES, buildGalleryLayout, EXIT_DOOR, FRAME, FRAME_SLOTS, PLANTS, ROOM, SLOT_NAMES, viewPoint, WINDOW, type FrameSlot } from '../game/layouts/galleryLayout';
import { hashString } from '../game/rng';
import { useGame, useQuality } from '../store';
import { Instanced, type InstanceItem } from '../three/Instanced';
import { DecorCamera } from '../three/DecorCamera';
import { NpcCrowd } from '../three/NpcCrowd';
import { Player, walkToClick, type Interactable } from '../three/Player';
import { glowTexture, patternTexture, windowViewTexture } from '../three/proceduralTextures';
import { TextPlane } from '../three/TextPlane';
import { useImageTexture, type ImageTexture } from '../three/useImageTexture';
import { useSurface } from '../three/useSurface';
import { applyDecor, GALLERY_THEMES, type GalleryTheme } from './galleryThemes';

const NPC_COUNT = 3;
const W = ROOM.halfW * 2;
const D = ROOM.halfD * 2;
const H = ROOM.height;
const METAL = { roughness: 0.45, metalness: 0.7 } as const;
/** 옆벽에서 액자 사이에 기둥·패널이 서는 자리(z)와 안쪽 벽의 자리(x) */
const BAY_Z = [-3, 3];
const BAY_BACK_X = 0;
const PENDANT_Z = [-6, 0, 6];
/**
 * 천장등은 방 한가운데 줄에 매달려 있어, 낮게 달면 문 위의 전시관 이름표(같은 줄)를 가린다.
 * 등의 윗면을 천장 보의 아랫면(천장에서 0.47m) 높이에 맞춰 짧게 단다.
 */
const PENDANT_TOP = 0.47;
/** 꾸미기 모드에서 고른 작품과 옮길 수 있는 자리를 나타내는 색 */
const PICKED = '#ffb020';
const TARGET = '#7fe0c3';
const pickCursor = {
  onPointerOver: () => {
    document.body.style.cursor = 'pointer';
  },
  onPointerOut: () => {
    document.body.style.cursor = '';
  },
};

/** 꾸미기 모드에서 바닥을 누르면 고른 작품을 놓는다 (화면을 끌다가 뗀 것은 누른 것으로 보지 않는다). */
function dropSelection(e: ThreeEvent<MouseEvent>): void {
  if (e.delta > 6) return;
  useGame.getState().selectDecorArtwork(null);
}

/**
 * 전시관 내부. 저장된 모습(gallery)을 그리고, 주인이 꾸미기 모드에 들어가면 저장 전 임시 상태(store 의 decor.draft)를 입혀 미리 보여 준다.
 * 꾸미기 모드에서는 캐릭터가 멈추고 카메라가 위에서 보기·둘러보기로 바뀌며, 액자와 빈 자리를 눌러 작품을 옮긴다.
 */
export function GalleryScene({ gallery }: { gallery: Gallery }) {
  const path = `/gallery/${gallery.id}`;
  const decor = useGame((s) => (s.decor?.galleryId === gallery.id ? s.decor : null));
  const draft = decor?.draft;
  const view: DecorView | null = decor?.view ?? null;
  const selected = decor?.selected ?? null;
  const pickSlot = useGame((s) => s.pickDecorSlot);
  /** 화면에 그리는 모습: 꾸미는 중이면 draft 를 입힌 것 */
  const shown = useMemo(() => (draft ? applyDraft(gallery, draft) : gallery), [gallery, draft]);
  const { frameStyle, wallColor, floorStyle } = normalizeDecor(shown.layout);
  const theme = useMemo(
    () => applyDecor(GALLERY_THEMES[gallery.interiorTheme] ?? GALLERY_THEMES.white, { frameStyle, wallColor, floorStyle }),
    [gallery.interiorTheme, frameStyle, wallColor, floorStyle],
  );
  const quality = useQuality();
  // 충돌체와 NPC 경로는 저장된 배치를 따른다 (꾸미는 동안 관람객이 자리를 옮길 때마다 튀지 않게).
  const layout = useMemo(() => buildGalleryLayout(gallery.artworks), [gallery]);
  // 꾸미는 사이 작품을 올리거나 내렸으면 draft 를 새 작품 목록에 맞춘다.
  useEffect(() => {
    const current = useGame.getState().decor;
    if (current?.galleryId === gallery.id) useGame.getState().setDecorDraft(syncDraft(current.draft, gallery));
  }, [gallery]);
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
  const slots = useMemo(() => shown.artworks.map((a) => FRAME_SLOTS[a.slot]).filter((s): s is FrameSlot => Boolean(s)), [shown]);
  const emptySlots = useMemo(() => {
    if (!view) return [];
    const used = new Set(shown.artworks.map((a) => a.slot));
    return FRAME_SLOTS.map((_, i) => i).filter((i) => !used.has(i));
  }, [view, shown]);
  // 위에서 볼 때는 천장에 달린 것(보·레일·조명 기구)이 방을 가리므로 숨긴다. 조명 자체는 그대로 켜 둔다.
  const hideCeiling = view === 'top';

  return (
    <>
      <color attach="background" args={[theme.background]} />
      {/* 간접광: 위에서는 조명 색, 아래에서는 바닥에 반사된 색이 올라온다 */}
      <hemisphereLight args={[theme.lightColor, theme.floor.color, theme.ambient]} />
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

      <Floor theme={theme} onClick={view ? dropSelection : walkToClick} />
      <mesh rotation-x={Math.PI / 2} position-y={H}>
        <planeGeometry args={[W, D]} />
        <meshStandardMaterial key={theme.ceilingPlanks ? 'planks' : 'plain'} color={theme.ceiling} map={theme.ceilingPlanks ? patternTexture('planks', 5, 7) : null} roughness={1} />
      </mesh>
      <Wall theme={theme} position={[0, H / 2, -ROOM.halfD]} rotY={0} width={W} />
      <Wall theme={theme} position={[0, H / 2, ROOM.halfD]} rotY={Math.PI} width={W} />
      <Wall theme={theme} position={[-ROOM.halfW, H / 2, 0]} rotY={Math.PI / 2} width={D} />
      <Wall theme={theme} position={[ROOM.halfW, H / 2, 0]} rotY={-Math.PI / 2} width={D} />

      <Structure theme={theme} hideCeiling={hideCeiling} />
      <Lighting theme={theme} slots={slots} realLights={quality.shadowMapSize > 0} hideCeiling={hideCeiling} />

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
          position={[0, 3.98, 0.03]}
          size={[6, 1]}
          text={{ lines: [gallery.title, `만든 이 · ${gallery.ownerName}`], color: theme.plaque.text, subColor: theme.plaque.text, bg: theme.plaque.bg, radius: 12, fontSize: 56, subScale: 0.42, padX: 28, wrap: 2 }}
        />
      </group>

      {/* 가운데 원목 벤치 */}
      {BENCHES.map((b) => (
        <group key={b.z} position={[b.x, 0, b.z]}>
          <mesh position-y={0.43} castShadow receiveShadow>
            <boxGeometry args={[BENCH_SIZE.hw * 2, 0.14, BENCH_SIZE.hd * 2]} />
            <meshStandardMaterial color={theme.bench} map={patternTexture('planks', 0.6, 1)} roughness={0.6} />
          </mesh>
          {[-1, 1].map((s) => (
            <mesh key={s} position={[s * (BENCH_SIZE.hw - 0.22), 0.18, 0]} castShadow>
              <boxGeometry args={[0.14, 0.36, BENCH_SIZE.hd * 2 - 0.12]} />
              <meshStandardMaterial color={theme.bench} roughness={0.7} />
            </mesh>
          ))}
        </group>
      ))}

      <PottedPlants />
      {theme.window && <ArchWindow theme={theme} />}

      {shown.artworks.map((a) => {
        const slot = FRAME_SLOTS[a.slot];
        if (!slot) return null;
        return (
          <ArtFrame
            key={a.id}
            artwork={a}
            slot={slot}
            slotIndex={a.slot}
            theme={theme}
            view={view}
            picked={selected === a.id}
            target={selected !== null && selected !== a.id}
            // 관람 모드에서는 크게 보기, 꾸미기 모드에서는 고르기·자리 바꾸기
            onOpen={view ? () => pickSlot(a.slot) : () => openLightbox(gallery, a)}
          />
        );
      })}
      {emptySlots.map((i) => (
        <EmptySlot key={i} slot={FRAME_SLOTS[i]} slotIndex={i} top={view === 'top'} target={selected !== null} onPick={() => pickSlot(i)} />
      ))}

      <NpcCrowd waypoints={layout.waypoints} count={NPC_COUNT} seed={hashString(gallery.id) % 1000} />
      <Player spawn={spawn} colliders={layout.colliders} bounds={layout.bounds} interactables={interactables} indoorCeiling={H - 0.45} paused={view !== null} hideWhilePaused={view === 'free'} />
      {view && <DecorCamera view={view} room={ROOM} bounds={layout.bounds} />}
    </>
  );
}

/** 바닥. 품질 '높음'에서는 은은하게 반사된다. */
function Floor({ theme, onClick }: { theme: GalleryTheme; onClick: (e: ThreeEvent<MouseEvent>) => void }) {
  const { map, isPhoto } = useSurface(theme.floor.surface, W, D);
  const color = isPhoto ? (theme.floor.photoColor ?? '#ffffff') : theme.floor.color;
  // 사진 재질이 어두울 때 같은 무늬를 발광으로 한 번 더 더해 밝힌다.
  const glow = isPhoto ? (theme.floor.glow ?? 0) : 0;
  const reflect = useQuality().reflections && theme.floor.mirror > 0;
  return (
    <mesh rotation-x={-Math.PI / 2} receiveShadow onClick={onClick}>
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
function Structure({ theme, hideCeiling }: { theme: GalleryTheme; hideCeiling: boolean }) {
  // 안쪽 벽 가운데에 창이 있는 테마는 그 자리에 기둥·패널을 세우지 않는다
  const bays = useMemo(() => (theme.window ? BAYS.filter((b) => b.wall !== 'back') : BAYS), [theme.window]);
  const beams = useMemo<InstanceItem[]>(() => {
    const out: InstanceItem[] = [];
    for (let z = -8.75; z <= 8.75; z += 2.5) out.push({ x: 0, y: H - 0.13, z, scale: [W, 0.22, 0.16] });
    for (const x of [-3.5, 0, 3.5]) out.push({ x, y: H - 0.3, z: 0, scale: [0.22, 0.34, D] });
    return out;
  }, []);
  const columns = useMemo<InstanceItem[]>(() => {
    const out: InstanceItem[] = [];
    for (const bay of bays) {
      // 패널이 있으면 양옆에 가는 기둥 두 개, 없으면 가운데 굵은 벽기둥 하나
      for (const offset of theme.slats ? [-0.92, 0.92] : [0]) {
        const p = onWall(bay.wall, bay.along + offset, 0.1);
        out.push({ ...p, y: H / 2, scale: [theme.slats ? 0.2 : 0.42, H, 0.2] });
      }
    }
    return out;
  }, [theme.slats, bays]);
  const slats = useMemo<InstanceItem[]>(() => {
    const out: InstanceItem[] = [];
    for (const bay of bays) {
      for (let i = 0; i < 12; i++) {
        const p = onWall(bay.wall, bay.along - 0.72 + i * 0.131, 0.07);
        out.push({ ...p, y: (H - 0.4) / 2 + 0.05, scale: [0.075, H - 0.4, 0.06] });
      }
    }
    return out;
  }, [bays]);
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
    // 안쪽 벽: 창이 있으면 창 양옆만
    if (theme.window) {
      const gap = WINDOW.width / 2 + 0.16;
      const len = ROOM.halfW - gap;
      for (const s of [-1, 1]) {
        out.push({ x: s * (gap + len / 2), y: 0.5, z: -ROOM.halfD + 0.03, scale: [len, 1, 0.06] });
        out.push({ x: s * (gap + len / 2), y: 1.02, z: -ROOM.halfD + 0.045, scale: [len, 0.07, 0.09] });
      }
    } else {
      out.push({ x: 0, y: 0.5, z: -ROOM.halfD + 0.03, scale: [W, 1, 0.06] });
      out.push({ x: 0, y: 1.02, z: -ROOM.halfD + 0.045, scale: [W, 0.07, 0.09] });
    }
    // 문이 있는 벽은 문 양옆만
    for (const s of [-1, 1]) {
      out.push({ x: s * 4.05, y: 0.5, z: ROOM.halfD - 0.03, scale: [5.9, 1, 0.06] });
      out.push({ x: s * 4.05, y: 1.02, z: ROOM.halfD - 0.045, scale: [5.9, 0.07, 0.09] });
    }
    return out;
  }, [theme.window]);

  return (
    <>
      <Instanced items={trims}>
        <boxGeometry />
        <meshStandardMaterial color={theme.trim} roughness={0.8} />
      </Instanced>
      {theme.beams && !hideCeiling && (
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
          {bays.map((bay, i) => {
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

/** 스포트라이트가 작품 쪽으로 기운 각도 */
const SPOT_TILT = 0.62;
/** 레일이 벽에서 떨어진 거리와 높이 */
const RAIL_OUT = 1.7;
const RAIL_Y = H - 0.36;

/** 레일 조명(레일·스포트라이트), 바닥의 빛 웅덩이, 천장 조명, 벽등 */
function Lighting({ theme, slots, realLights, hideCeiling }: { theme: GalleryTheme; slots: FrameSlot[]; realLights: boolean; hideCeiling: boolean }) {
  const { rails, stems, heads, pools } = useMemo(() => {
    const r: InstanceItem[] = [];
    const st: InstanceItem[] = [];
    const h: InstanceItem[] = [];
    const p: InstanceItem[] = [];
    // 방을 한 바퀴 도는 네모난 레일
    const rx = ROOM.halfW - RAIL_OUT;
    const rz = ROOM.halfD - RAIL_OUT;
    for (const s of [-1, 1]) {
      r.push({ x: s * rx, y: RAIL_Y, z: 0, scale: [0.07, 0.05, rz * 2 + 0.07] });
      r.push({ x: 0, y: RAIL_Y, z: s * rz, scale: [rx * 2 + 0.07, 0.05, 0.07] });
      // 천장에 매다는 짧은 봉
      for (const z of [-rz, -rz / 3, rz / 3, rz]) st.push({ x: s * rx, y: (H + RAIL_Y) / 2, z, scale: [1, H - RAIL_Y, 1] });
      for (const x of [-rx / 3, rx / 3]) st.push({ x, y: (H + RAIL_Y) / 2, z: s * rz, scale: [1, H - RAIL_Y, 1] });
    }
    for (const s of slots) {
      h.push({ x: s.x + s.nx * RAIL_OUT, y: RAIL_Y - 0.03, z: s.z + s.nz * RAIL_OUT, rotY: s.rotY });
      p.push({ x: s.x + s.nx * 1.5, y: 0.012, z: s.z + s.nz * 1.5, scale: 4.2 });
    }
    return { rails: r, stems: st, heads: h, pools: p };
  }, [slots]);
  const geo = useMemo(() => {
    // 레일에 매달려 작품 쪽으로 기운 원통형 등
    const body = mergeGeometries([
      new THREE.CylinderGeometry(0.018, 0.018, 0.1, 6).translate(0, -0.05, 0),
      new THREE.CylinderGeometry(0.075, 0.095, 0.26, 12).translate(0, -0.13, 0).rotateX(SPOT_TILT).translate(0, -0.1, 0),
    ])!;
    const lens = new THREE.CircleGeometry(0.085, 12).rotateX(Math.PI / 2).translate(0, -0.262, 0).rotateX(SPOT_TILT).translate(0, -0.1, 0);
    return { body, lens };
  }, []);
  useEffect(() => () => Object.values(geo).forEach((g) => g.dispose()), [geo]);
  const sconces = useMemo<InstanceItem[]>(() => (theme.sconces ? BAYS.map((bay) => ({ ...onWall(bay.wall, bay.along, 0.1), y: 2.7 })) : []), [theme.sconces]);
  const stripes = patternTexture('stripes', 1, 2);
  const glow = glowTexture();

  return (
    <>
      {/* 천장에 달린 기구는 한 묶음으로 두어 위에서 볼 때 한꺼번에 숨긴다 (실제 조명은 묶음 밖에 있어 계속 켜져 있다) */}
      <group visible={!hideCeiling}>
        <Instanced items={rails}>
          <boxGeometry />
          <meshStandardMaterial color={theme.track} roughness={0.5} metalness={0.4} />
        </Instanced>
        <Instanced items={stems}>
          <cylinderGeometry args={[0.012, 0.012, 1, 5]} />
          <meshStandardMaterial color={theme.track} roughness={0.5} metalness={0.4} />
        </Instanced>
        <Instanced items={heads}>
          <primitive object={geo.body} attach="geometry" />
          <meshStandardMaterial color={theme.track} roughness={0.45} metalness={0.5} />
        </Instanced>
        <Instanced items={heads}>
          <primitive object={geo.lens} attach="geometry" />
          <meshBasicMaterial color={theme.lightColor} toneMapped={false} />
        </Instanced>
      </group>
      {/* 바닥에 떨어지는 빛 웅덩이 */}
      <Instanced items={pools}>
        {/* 납작한 원판: 윗면에 빛 텍스처가 원형으로 입혀진다 */}
        <cylinderGeometry args={[0.5, 0.5, 0.002, 28]} />
        <meshBasicMaterial map={glow} color={theme.lightColor} transparent opacity={theme.pool} depthWrite={false} blending={THREE.AdditiveBlending} />
      </Instanced>

      {/* 벽등: 받침과 불 켜진 갓, 벽에 번지는 빛 */}
      {sconces.length > 0 && (
        <>
          <Instanced items={sconces}>
            <boxGeometry args={[0.16, 0.34, 0.1]} />
            <meshStandardMaterial color="#c9a45c" roughness={0.4} metalness={0.7} />
          </Instanced>
          <Instanced items={sconces.map((sc) => ({ ...sc, x: sc.x + Math.sin(sc.rotY ?? 0) * 0.14, z: sc.z + Math.cos(sc.rotY ?? 0) * 0.14, y: 2.86 }))}>
            <cylinderGeometry args={[0.1, 0.14, 0.26, 10]} />
            <meshBasicMaterial color={theme.lightColor} toneMapped={false} />
          </Instanced>
          {sconces.map((sc, i) => (
            <mesh key={i} position={[sc.x + Math.sin(sc.rotY ?? 0) * 0.02, 2.95, sc.z + Math.cos(sc.rotY ?? 0) * 0.02]} rotation-y={sc.rotY}>
              <planeGeometry args={[2.2, 2.6]} />
              <meshBasicMaterial map={glow} color={theme.lightColor} transparent opacity={0.55} depthWrite={false} blending={THREE.AdditiveBlending} />
            </mesh>
          ))}
        </>
      )}

      {/* 실제 조명 (보통 이상 품질): 천장등이 있으면 그 아래에서 바닥과 벽에 빛이 번지고, 없는 테마도 천장 쪽에 은은하게 둔다 */}
      {realLights &&
        theme.pendant !== 'panel' &&
        PENDANT_Z.map((z) =>
          theme.pendant === 'none' ? (
            <pointLight key={z} position={[0, H - 0.9, z]} color={theme.lightColor} intensity={22} distance={14} decay={2} />
          ) : (
            <pointLight key={z} position={[0, H - 1.5, z]} color={theme.lightColor} intensity={26} distance={13} decay={2} />
          ),
        )}
      {theme.pendant !== 'none' &&
        !hideCeiling &&
        PENDANT_Z.map((z) =>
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
              <mesh position-y={H - (theme.pendant === 'chandelier' ? 0.75 : PENDANT_TOP) / 2}>
                <cylinderGeometry args={[0.012, 0.012, theme.pendant === 'chandelier' ? 0.75 : PENDANT_TOP, 5]} />
                <meshStandardMaterial color="#1b1b1d" {...METAL} />
              </mesh>
              {theme.pendant === 'chandelier' ? (
                <>
                  {/* 금빛 고리에 전구 여섯 개 */}
                  <mesh position-y={H - 0.75} rotation-x={Math.PI / 2}>
                    <torusGeometry args={[0.5, 0.03, 6, 24]} />
                    <meshStandardMaterial color="#c9a45c" roughness={0.35} metalness={0.8} />
                  </mesh>
                  {[0, 1, 2, 3, 4, 5].map((i) => (
                    <mesh key={i} position={[Math.sin((i / 6) * Math.PI * 2) * 0.5, H - 0.65, Math.cos((i / 6) * Math.PI * 2) * 0.5]}>
                      <sphereGeometry args={[0.085, 10, 8]} />
                      <meshBasicMaterial color={theme.lightColor} toneMapped={false} />
                    </mesh>
                  ))}
                </>
              ) : theme.pendant === 'sphere' || theme.pendant === 'globe' ? (
                <mesh position-y={H - PENDANT_TOP - 0.3}>
                  <sphereGeometry args={[0.3, 20, 14]} />
                  {/* sphere 는 엮은 갓(줄무늬), globe 는 젖빛 유리구 */}
                  <meshBasicMaterial key={theme.pendant} color={theme.lightColor} map={theme.pendant === 'sphere' ? stripes : null} toneMapped={false} />
                </mesh>
              ) : (
                <>
                  <mesh position-y={H - PENDANT_TOP - 0.2}>
                    <cylinderGeometry args={[0.2, 0.26, 0.4, 14]} />
                    <meshStandardMaterial color="#1b1b1d" {...METAL} />
                  </mesh>
                  <mesh position-y={H - PENDANT_TOP - 0.41} rotation-x={Math.PI / 2}>
                    <circleGeometry args={[0.24, 14]} />
                    <meshBasicMaterial color={theme.lightColor} toneMapped={false} />
                  </mesh>
                </>
              )}
              <sprite position-y={theme.pendant === 'chandelier' ? H - 0.7 : H - PENDANT_TOP - 0.3} scale={theme.pendant === 'chandelier' ? [3.4, 3.4, 1] : [2.6, 2.6, 1]}>
                <spriteMaterial map={glow} color={theme.lightColor} transparent opacity={0.45} depthWrite={false} blending={THREE.AdditiveBlending} />
              </sprite>
            </group>
          ),
        )}
    </>
  );
}

// ── 화분 ─────────────────────────────────────────────
/** 잎이 넓은 큰 화분. 화분·줄기·잎을 한 지오메트리로 합쳐 네 모서리에 놓는다. */
function PottedPlants() {
  const geometry = useMemo(() => {
    const tint = (g: THREE.BufferGeometry, hex: string) => {
      const flat = g.index ? g.toNonIndexed() : g;
      const c = new THREE.Color(hex);
      const n = flat.getAttribute('position').count;
      const colors = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) colors.set([c.r, c.g, c.b], i * 3);
      flat.setAttribute('color', new THREE.BufferAttribute(colors, 3));
      return flat;
    };
    const pot = new THREE.LatheGeometry(
      [
        [0.001, 0],
        [0.24, 0],
        [0.3, 0.3],
        [0.36, 0.62],
        [0.38, 0.7],
        [0.33, 0.7],
        [0.3, 0.62],
        [0.001, 0.62],
      ].map(([r, y]) => new THREE.Vector2(r, y)),
      16,
    );
    const parts = [tint(pot, '#f1e8d8'), tint(new THREE.CylinderGeometry(0.3, 0.3, 0.02, 14).translate(0, 0.63, 0), '#5a4334')];
    const greens = ['#4f9a55', '#5fae5c', '#458f52', '#6dba63'];
    // 줄기마다 끝에 넓은 잎 하나: 바깥으로 휘어 뻗는다
    const leaves: [number, number, number, number][] = [
      [0.0, 0.25, 1.75, 0.5],
      [1.1, 0.5, 1.5, 0.46],
      [2.2, 0.42, 1.62, 0.5],
      [3.3, 0.55, 1.35, 0.44],
      [4.3, 0.4, 1.55, 0.48],
      [5.3, 0.6, 1.25, 0.42],
      [0.6, 0.72, 1.0, 0.38],
      [3.8, 0.75, 0.95, 0.36],
    ];
    leaves.forEach(([angle, lean, height, size], i) => {
      const stem = new THREE.CylinderGeometry(0.012, 0.018, height - 0.62, 5).translate(0, (height - 0.62) / 2, 0).rotateZ(-lean * 0.55).translate(0, 0.62, 0).rotateY(angle);
      parts.push(tint(stem, '#3f7d48'));
      // 잎: 납작한 타원. 줄기 끝에서 바깥 아래로 처진다
      const tipX = Math.sin(lean * 0.55) * (height - 0.62);
      const tipY = 0.62 + Math.cos(lean * 0.55) * (height - 0.62);
      const leaf = new THREE.SphereGeometry(1, 8, 6).scale(size * 0.5, 0.025, size * 0.34).translate(size * 0.42, 0, 0).rotateZ(-lean * 0.9).translate(tipX, tipY, 0).rotateY(angle);
      parts.push(tint(leaf, greens[i % greens.length]));
    });
    const merged = mergeGeometries(parts)!;
    parts.forEach((g) => g.dispose());
    return merged;
  }, []);
  useEffect(() => () => geometry.dispose(), [geometry]);
  const items = useMemo<InstanceItem[]>(() => PLANTS.map((p, i) => ({ x: p.x, z: p.z, rotY: i * 1.9, scale: i < 2 ? 1 : 0.86 })), []);
  return (
    <Instanced items={items} castShadow receiveShadow>
      <primitive object={geometry} attach="geometry" />
      <meshStandardMaterial vertexColors roughness={0.85} />
    </Instanced>
  );
}

// ── 아치 창 ──────────────────────────────────────────
/** 안쪽 벽 가운데의 아치 창. 바깥 풍경은 코드로 그린 그림이고, 창 앞 바닥에 빛이 떨어진다. */
function ArchWindow({ theme }: { theme: GalleryTheme }) {
  const hw = WINDOW.width / 2;
  const rectH = WINDOW.springY - WINDOW.sill;
  const geo = useMemo(() => {
    const bar = (w: number, h: number, x: number, y: number) => new THREE.BoxGeometry(w, h, 0.1).translate(x, y, 0);
    const frame = mergeGeometries(
      [
        bar(0.14, rectH, -hw, WINDOW.sill + rectH / 2),
        bar(0.14, rectH, hw, WINDOW.sill + rectH / 2),
        bar(0.08, rectH, 0, WINDOW.sill + rectH / 2),
        bar(WINDOW.width + 0.14, 0.1, 0, WINDOW.springY),
        bar(WINDOW.width, 0.07, 0, WINDOW.sill + rectH * 0.5),
        // 창턱
        new THREE.BoxGeometry(WINDOW.width + 0.5, 0.1, 0.26).translate(0, WINDOW.sill - 0.05, 0.08),
        new THREE.TorusGeometry(hw, 0.07, 6, 20, Math.PI).translate(0, WINDOW.springY, 0),
        // 아치 안의 부챗살
        ...[Math.PI / 4, Math.PI / 2, (Math.PI * 3) / 4].map((a) =>
          new THREE.BoxGeometry(hw, 0.06, 0.08)
            .translate(hw / 2, 0, 0)
            .rotateZ(a)
            .translate(0, WINDOW.springY, 0),
        ),
      ].map((g) => g.toNonIndexed()),
    )!;
    // 유리: 네모 부분과 반달 부분. 풍경 그림이 한 장으로 이어지도록 UV 를 높이에 맞춘다.
    const total = rectH + hw;
    const rect = new THREE.PlaneGeometry(WINDOW.width, rectH).translate(0, WINDOW.sill + rectH / 2, 0);
    const arch = new THREE.CircleGeometry(hw, 20, 0, Math.PI).translate(0, WINDOW.springY, 0);
    for (const g of [rect, arch]) {
      const p = g.getAttribute('position');
      const uv = g.getAttribute('uv');
      for (let i = 0; i < p.count; i++) uv.setXY(i, (p.getX(i) + hw) / WINDOW.width, (p.getY(i) - WINDOW.sill) / total);
    }
    const glass = mergeGeometries([rect.toNonIndexed(), arch.toNonIndexed()])!;
    return { frame, glass };
  }, [hw, rectH]);
  useEffect(() => () => Object.values(geo).forEach((g) => g.dispose()), [geo]);
  const glow = glowTexture();
  return (
    <group position={[WINDOW.x, 0, -ROOM.halfD + 0.02]}>
      <mesh geometry={geo.glass} position-z={0.01}>
        <meshBasicMaterial map={windowViewTexture()} toneMapped={false} />
      </mesh>
      <mesh geometry={geo.frame} position-z={0.06} castShadow>
        <meshStandardMaterial color={theme.wainscot ?? theme.trim} roughness={0.7} />
      </mesh>
      {/* 창으로 들어온 빛: 벽과 바닥에 번진다 */}
      <mesh position={[0, 2.3, 0.03]}>
        <planeGeometry args={[4.6, 5.4]} />
        <meshBasicMaterial map={glow} color="#fff4d6" transparent opacity={0.4} depthWrite={false} blending={THREE.AdditiveBlending} />
      </mesh>
      <mesh rotation-x={-Math.PI / 2} position={[0, 0.014, 2.3]}>
        <planeGeometry args={[3.4, 5.2]} />
        <meshBasicMaterial map={glow} color="#fff0c8" transparent opacity={0.34} depthWrite={false} blending={THREE.AdditiveBlending} />
      </mesh>
    </group>
  );
}

interface ArtFrameProps {
  artwork: Artwork;
  slot: FrameSlot;
  slotIndex: number;
  theme: GalleryTheme;
  /** 꾸미기 모드의 카메라. 관람 모드면 null */
  view: DecorView | null;
  /** 꾸미기: 옮기려고 고른 작품 */
  picked: boolean;
  /** 꾸미기: 다른 작품을 고른 상태라 누르면 그 작품과 자리가 바뀐다 */
  target: boolean;
  onOpen: () => void;
}

function ArtFrame({ artwork, slot, slotIndex, theme, view, picked, target, onOpen }: ArtFrameProps) {
  const image = useImageTexture(artwork.imageUrl);
  const [hover, setHover] = useState(false);
  // 이미지 비율을 유지하면서 슬롯 최대 크기 안에 맞춘다.
  const aspect = image?.aspect ?? FRAME.maxW / FRAME.maxH;
  const w = Math.min(FRAME.maxW, FRAME.maxH * aspect);
  const h = w / aspect;
  const border = (theme.frame.border ?? 0.21) * 2;
  // 고른 작품은 벽에서 조금 떠오른다.
  const lift = picked ? 0.14 : 0.02;

  const handleClick = (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation();
    // 시점을 돌리려고 드래그한 경우는 클릭으로 보지 않는다.
    if (e.delta > 6) return;
    onOpen();
  };

  return (
    <>
      <group position={[slot.x + slot.nx * lift, FRAME.centerY, slot.z + slot.nz * lift]} rotation-y={slot.rotY}>
        {/* 작품을 비추는 벽 조명 */}
        <mesh position={[0, 0.3, 0.005]}>
          <planeGeometry args={[w + 3.2, h + 3.8]} />
          <meshBasicMaterial map={glowTexture()} color={theme.lightColor} transparent opacity={theme.wash} depthWrite={false} blending={THREE.AdditiveBlending} />
        </mesh>
        {/* 꾸미기: 고른 작품과 바꿀 수 있는 작품의 테두리 */}
        {(picked || target) && (
          <mesh position-z={0.04}>
            <planeGeometry args={[w + border + 0.22, h + border + 0.22]} />
            <meshBasicMaterial color={picked ? PICKED : TARGET} transparent opacity={picked ? 1 : 0.75} toneMapped={false} />
          </mesh>
        )}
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
          <boxGeometry args={[w + border, h + border, 0.1]} />
          <meshStandardMaterial color={hover ? '#f0c060' : theme.frame.color} roughness={theme.frame.metal ? 0.35 : 0.55} metalness={theme.frame.metal ? 0.65 : 0.05} />
        </mesh>
        {/* 액자 안쪽 턱: 테두리에 깊이가 생긴다 */}
        <mesh position-z={0.085}>
          <boxGeometry args={[w + 0.36, h + 0.36, 0.07]} />
          <meshStandardMaterial color={theme.frame.color} roughness={0.7} metalness={theme.frame.metal ? 0.4 : 0} />
        </mesh>
        {/* 넓은 흰 매트 */}
        <mesh position-z={0.122}>
          <planeGeometry args={[w + 0.3, h + 0.3]} />
          <meshStandardMaterial color={theme.frame.mat} roughness={1} />
        </mesh>
        <mesh position-z={0.126}>
          <planeGeometry args={[w, h]} />
          {/* key 로 재질을 새로 만든다: 이미 만들어진 재질에 map 만 끼워 넣으면 셰이더가 다시 컴파일되지 않는다. */}
          <meshBasicMaterial key={image ? 'loaded' : 'empty'} map={image?.texture ?? null} color={image ? '#ffffff' : '#cfcac0'} toneMapped={false} />
        </mesh>
        {/* 작품 명패: 긴 제목은 두 줄로 나누고, 그래도 넘치면 글자를 줄인다 */}
        <TextPlane
          position={[0, -h / 2 - 0.36 - border / 2, 0.085]}
          size={PLAQUE.size}
          text={{ lines: [artwork.title || '제목 없음'], color: theme.plaque.text, bg: theme.plaque.bg, radius: 10, fontSize: PLAQUE.fontSize, bold: false, padX: 18, wrap: 2, pxPerUnit: PLAQUE.pxPerUnit }}
        />
      </group>
      {view === 'top' && <SlotCard slot={slot} slotIndex={slotIndex} image={image} title={artwork.title || '제목 없음'} state={picked ? 'picked' : target ? 'target' : 'idle'} onPick={onOpen} />}
    </>
  );
}

/** 작품 명패의 크기(m)와 글자. 글자 높이는 약 0.17m 로 감상 자리(2.4m 앞)에서 읽힌다 */
const PLAQUE = { size: [1.9, 0.36] as [number, number], fontSize: 34, pxPerUnit: 200 };

// ── 꾸미기 모드의 자리 표시 ─────────────────────────────
/** 자리 카드: 벽에서 떨어진 거리, 카드와 그림의 크기(m) */
const CARD = { out: 1.45, w: 2.4, h: 2.24, picW: 2.2, picH: 1.56, labelH: 0.36 };

/**
 * 위에서 보기용 자리 카드. 벽에 걸린 액자는 위에서 보면 비스듬해 잘 보이지 않으므로,
 * 그 자리 앞 바닥에 작품과 자리 번호를 눕혀 보여 준다. 그림의 위쪽이 화면의 위쪽(방의 안쪽)을 향한다.
 */
function SlotCard({ slot, slotIndex, image, title, state, onPick }: { slot: FrameSlot; slotIndex: number; image: ImageTexture | null; title: string | null; state: 'idle' | 'picked' | 'target'; onPick: () => void }) {
  const aspect = image?.aspect ?? CARD.picW / CARD.picH;
  const w = Math.min(CARD.picW, CARD.picH * aspect);
  const h = w / aspect;
  const picY = (CARD.h - CARD.picH) / 2 - 0.1;
  const labelY = -CARD.h / 2 + CARD.labelH / 2 + 0.1;
  const empty = title === null;
  const click = (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation();
    if (e.delta > 6) return;
    onPick();
  };
  return (
    <group position={[slot.x + slot.nx * CARD.out, 0.03, slot.z + slot.nz * CARD.out]} rotation-x={-Math.PI / 2}>
      <mesh onClick={click} {...pickCursor}>
        <planeGeometry args={[CARD.w, CARD.h]} />
        <meshBasicMaterial color={state === 'picked' ? PICKED : state === 'target' ? TARGET : empty ? '#3a4350' : '#fffdf8'} transparent opacity={empty && state === 'idle' ? 0.55 : 0.96} toneMapped={false} />
      </mesh>
      {empty ? (
        <TextPlane position={[0, picY, 0.01]} size={[CARD.picW, CARD.picH]} text={{ lines: ['＋'], color: '#ffffff', bg: 'rgba(20,26,34,0.5)', border: 'rgba(255,255,255,0.85)', radius: 18, fontSize: 84, bold: false }} />
      ) : (
        <mesh position={[0, picY, 0.01]}>
          <planeGeometry args={[w, h]} />
          <meshBasicMaterial key={image ? 'loaded' : 'empty'} map={image?.texture ?? null} color={image ? '#ffffff' : '#cfcac0'} toneMapped={false} />
        </mesh>
      )}
      <TextPlane
        position={[0, labelY, 0.01]}
        size={[CARD.picW, CARD.labelH]}
        text={{ lines: [`${slotIndex + 1} · ${title ?? '빈 자리'}`], color: '#1f2630', bg: 'rgba(255,255,255,0.92)', radius: 12, fontSize: 30 }}
      />
    </group>
  );
}

/** 꾸미기 모드에서만 보이는 빈 자리: 벽에는 점선 느낌의 빈 액자, 위에서 볼 때는 바닥 카드 */
function EmptySlot({ slot, slotIndex, top, target, onPick }: { slot: FrameSlot; slotIndex: number; top: boolean; target: boolean; onPick: () => void }) {
  const click = (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation();
    if (e.delta > 6) return;
    onPick();
  };
  return (
    <>
      <TextPlane
        position={[slot.x + slot.nx * 0.03, FRAME.centerY, slot.z + slot.nz * 0.03]}
        rotation-y={slot.rotY}
        size={[1.9, 1.42]}
        onClick={click}
        {...pickCursor}
        text={{
          lines: [target ? '여기에 걸기' : '빈 자리', `${slotIndex + 1} · ${SLOT_NAMES[slotIndex]}`],
          color: '#ffffff',
          subColor: '#ffffff',
          bg: target ? 'rgba(46,150,120,0.6)' : 'rgba(20,26,34,0.4)',
          border: target ? TARGET : 'rgba(255,255,255,0.8)',
          radius: 16,
          fontSize: 44,
          subScale: 0.5,
        }}
      />
      {top && <SlotCard slot={slot} slotIndex={slotIndex} image={null} title={null} state={target ? 'target' : 'idle'} onPick={onPick} />}
    </>
  );
}
