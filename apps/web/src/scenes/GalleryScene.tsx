import { useEffect, useMemo, useState } from 'react';
import { api, sendEventOnUnload } from '../api/client';
import { useAuth } from '../api/auth';
import { fetchGallery } from '../data/galleries';
import { noteInterest } from '../data/interests';
import { takeStreetEntry } from '../data/streets';
import { facedArtwork, ViewDwellTracker, type ViewTarget } from '../game/artViewing';
import { visitDecision } from '../game/visitTracking';
import { playerPosition } from '../game/playerState';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { useFrame, useThree, type ThreeEvent } from '@react-three/fiber';
import { MeshReflectorMaterial } from '@react-three/drei';
import * as THREE from 'three';
import { fitImage, FRAME_SIZE_SPECS, frameRect, normalizeDecor, normalizeFurniture, ROOM_SIZE, VIDEO_ASPECT, wallFeaturesOf, wallSpot, type FramePlacement, type FrameSize, type WallId } from '@gallery-town/shared';
import type { Artwork, Gallery } from '../data/types';
import { aspectOf, rememberAspect } from '../game/artworkAspects';
import { applyDraft, galleryFrames, spotsFor, type DecorView, type FrameTarget } from '../game/decorate';
import { exitGallery } from '../game/galleryExit';
import { input } from '../game/input';
import { spawnFor } from '../game/nav';
import { BENCH_SIZE, BENCHES, buildGalleryLayout, EXIT_DOOR, frameSpot, furnitureColliders, PLANTS, ROOM, VIEW_RADIUS, viewPoint, WALL_NAMES, WINDOW } from '../game/layouts/galleryLayout';
import { hashString } from '../game/rng';
import { useGame, useQuality } from '../store';
import { Instanced, type InstanceItem } from '../three/Instanced';
import { DecorCamera } from '../three/DecorCamera';
import { FurnitureLayer } from '../three/FurnitureLayer';
import { galleryVisitorCount } from '../game/npc/population';
import { NpcCrowd } from '../three/NpcCrowd';
import { RemotePlayers } from '../three/RemotePlayers';
import { usePresenceRoom } from '../net/presence';
import { SceneReady } from '../three/SceneReady';
import { Player, walkToClick, type Interactable } from '../three/Player';
import { glowTexture, patternTexture, playBadgeTexture, windowViewTexture } from '../three/proceduralTextures';
import { TextPlane } from '../three/TextPlane';
import { useFrameTexture, type ImageTexture } from '../three/useImageTexture';
import { useSurface } from '../three/useSurface';
import { applyDecor, FRAME_STYLE_SETTINGS, GALLERY_THEMES, type GalleryTheme } from './galleryThemes';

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
/** 꾸미기 모드에서 고른 작품, 옮길 수 있는 자리, 놓을 수 없는 자리를 나타내는 색 */
const PICKED = '#ffb020';
const TARGET = '#7fe0c3';
const BLOCKED = '#ff5a4f';
/** 꾸미기 모드에서 액자의 상태: 그대로 / 고른 작품 / 자리를 바꿀 수 있는 작품 / 끌고 있는데 놓을 수 없는 자리 */
type FrameState = 'idle' | 'picked' | 'target' | 'blocked';
const STATE_COLOR: Record<Exclude<FrameState, 'idle'>, string> = { picked: PICKED, target: TARGET, blocked: BLOCKED };
const pickCursor = {
  onPointerOver: () => {
    document.body.style.cursor = 'pointer';
  },
  onPointerOut: () => {
    document.body.style.cursor = '';
  },
};

/** 전시관 ID → 예약해 둔 이탈 알림 (타이머). 장면이 정리된 바로 뒤에 같은 전시관이 다시 뜨면 취소한다 */
const pendingExits = new Map<string, number>();

/** 꾸미기 모드에서 바닥을 누르면 고른 작품을 놓는다 (화면을 끌다가 뗀 것은 누른 것으로 보지 않는다). */
function dropSelection(e: ThreeEvent<MouseEvent>): void {
  if (e.delta > 6) return;
  const game = useGame.getState();
  // 새 가구를 놓는 중이면 그 자리로 미리 보기를 옮긴다 (터치에서는 누른 곳으로 옮기고 "놓기"로 확정한다)
  if (game.decor?.placing) {
    game.moveFurnitureGhost(e.point.x, e.point.z);
    return;
  }
  game.selectDecorArtwork(null);
  game.selectFurniture(null);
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
  const drag = decor?.drag ?? null;
  const swapping = decor?.swapping ?? false;
  const pendingSize = decor?.pendingSize ?? null;
  const features = decor?.features;
  /** 화면에 그리는 모습: 꾸미는 중이면 draft 를 입힌 것 */
  const shown = useMemo(() => (draft ? applyDraft(gallery, draft) : gallery), [gallery, draft]);
  const { frameStyle, wallColor, floorStyle } = normalizeDecor(shown.layout);
  const theme = useMemo(
    () => applyDecor(GALLERY_THEMES[gallery.interiorTheme] ?? GALLERY_THEMES.white, { frameStyle, wallColor, floorStyle }),
    [gallery.interiorTheme, frameStyle, wallColor, floorStyle],
  );
  const quality = useQuality();
  /** 작품 ID → 액자 배치. 끌어서 옮기는 중인 액자는 포인터가 가리키는 임시 자리에 그린다 */
  const frames = useMemo(() => {
    const base = draft ? (shown.layout.frames ?? {}) : galleryFrames(gallery);
    return drag && base[drag.artworkId] ? { ...base, [drag.artworkId]: drag.placement } : base;
  }, [gallery, draft, shown, drag]);
  // 충돌체와 NPC 의 감상 자리는 저장된 배치를 따른다 (꾸미는 동안 관람객이 자리를 옮길 때마다 튀지 않게).
  // 저장하면 gallery 가 바뀌어 감상 자리가 새 배치로 다시 계산된다.
  const layout = useMemo(() => buildGalleryLayout(gallery.artworks, galleryFrames(gallery), wallFeaturesOf(gallery.interiorTheme), normalizeFurniture(gallery.layout.furniture)), [gallery]);
  // 가구: 꾸미는 중이면 draft 의 것. 끌고 있는 가구는 빼고 미리 보기로 그린다
  const placing = decor?.placing ?? null;
  const furnitureDrag = decor?.furnitureDrag ?? null;
  const furnitureSelected = decor?.furnitureSelected ?? null;
  const allFurniture = useMemo(() => (draft ? draft.furniture : normalizeFurniture(gallery.layout.furniture)), [draft, gallery]);
  const furniture = useMemo(() => (furnitureDrag ? allFurniture.filter((f) => f.id !== furnitureDrag.item.id) : allFurniture), [allFurniture, furnitureDrag]);
  const ghost = placing ? { item: placing.item, ok: !placing.issue } : furnitureDrag ? { item: furnitureDrag.item, ok: !furnitureDrag.issue } : null;
  // 둘러보기 카메라가 들어가지 않는 키 큰 가구 (꾸미는 중인 배치 기준)
  const tallColliders = useMemo(() => furnitureColliders(allFurniture).filter((c) => !c.low), [allFurniture]);
  // 들어온 것을 알린다 (실제 방문 수, D-101): 주인의 방문과 같은 사람의 30분 안 재방문은 서버가 거른다.
  // 장면이 뜨는 순간이 아니라 "서버의 전시관인지·로그인했는지"가 정해진 뒤에 판단한다 (D-135) —
  // 주소로 바로 열거나 새로 고친 큐레이터 전시관은 번들 예시로 먼저 그려지기 때문이다. 어느 길로 들어와도 기준이 같다.
  // 나갈 때(다른 장면으로 가기, 탭 닫기·새로 고침)는 이탈을 알린다 — 체류 시간은 서버가 입장 기록에서 잰다 (D-108).
  const source = useGame((s) => s.gallerySource);
  const authReady = useAuth((s) => s.ready);
  const isOwner = useAuth((s) => s.user?.ownerKey === gallery.ownerKey);
  const visit = visitDecision({ source, authReady, userId: isOwner ? gallery.ownerKey : null, ownerId: gallery.ownerKey });
  useEffect(() => {
    if (visit === 'wait') return;
    if (visit === 'owner') {
      // 내 전시관: 숨긴 작품과 관리자 조치 안내까지 담긴 주인용 응답으로 바꿔 둔다 (거리·광장에서 받은 것은 공개용이다)
      void fetchGallery(gallery.id);
      return;
    }
    // 방금 나간다고 예약해 둔 같은 전시관이면(개발 모드의 StrictMode 가 effect 를 한 번 더 돌린 것) 나간 것이 아니다 — 예약만 취소한다.
    // 이것이 없으면 개발 모드에서 들어오자마자 체류 0초의 이탈이 남는다
    const pending = pendingExits.get(gallery.id);
    if (pending !== undefined) {
      window.clearTimeout(pending);
      pendingExits.delete(gallery.id);
    } else {
      // 거리의 문으로 들어왔으면 그 방문 구성의 ID 를 붙인다 (추천 유형별 입장 수 — 유형은 서버가 자기 기록에서 정한다, D-172)
      const visitId = takeStreetEntry(gallery.id);
      void api.event({ type: 'gallery_enter', galleryId: gallery.id, ...(visitId ? { visitId } : {}) }).catch(() => {});
    }
    let left = false;
    const leave = () => {
      if (left) return;
      left = true;
      sendEventOnUnload({ type: 'gallery_exit', galleryId: gallery.id });
    };
    // 탭을 닫거나 새로 고칠 때는 바로 보낸다 (문서가 사라진다)
    window.addEventListener('pagehide', leave);
    return () => {
      window.removeEventListener('pagehide', leave);
      // 다른 장면으로 갈 때: 바로 뒤에 같은 전시관으로 다시 들어오지 않으면 이탈이다
      pendingExits.set(
        gallery.id,
        window.setTimeout(() => {
          pendingExits.delete(gallery.id);
          leave();
        }, 0),
      );
    };
  }, [gallery.id, visit]);
  // 실시간: 이 전시관의 Room 에 들어가 있는다 (D-141). 들어가도 되는지는 서버가 다시 확인한다. 방문 통계와는 별개다
  usePresenceRoom(useMemo(() => ({ kind: 'gallery' as const, galleryId: gallery.id }), [gallery.id]));
  // 관심 주제는 이 브라우저에만 기억한다 (내 전시관은 빼고). 서버 연결과 무관하다
  useEffect(() => {
    if (authReady && !isOwner) noteInterest(gallery.category);
  }, [gallery.id, gallery.category, authReady, isOwner]);
  // 꾸미는 사이 전시관이 바뀌면(작품을 올리고 내림, 테마 변경) draft 를 새 작품 목록과 벽 구조에 맞춘다.
  useEffect(() => {
    useGame.getState().syncDecor(gallery);
  }, [gallery]);
  // 시작 위치는 입장할 때 한 번만 정한다 (작품을 올려 전시관 데이터가 바뀌어도 캐릭터가 문 앞으로 돌아가지 않게).
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const spawn = useMemo(() => spawnFor(path, layout.defaultSpawn), [path]);
  const openLightbox = useGame((s) => s.openLightbox);
  // 액자 위에 커서를 둔 채 장면이 바뀌어도 커서 모양이 남지 않게 한다.
  useEffect(
    () => () => {
      document.body.style.cursor = '';
      input.dragLock = false;
    },
    [],
  );

  const interactables = useMemo<Interactable[]>(() => {
    const saved = galleryFrames(gallery);
    return [
      { id: 'exit', label: '전시관 나가기', x: EXIT_DOOR.x, z: EXIT_DOOR.z, radius: 1.9, action: () => exitGallery(gallery) },
      ...gallery.artworks.flatMap((a) => {
        const placement = saved[a.id];
        if (!placement) return [];
        const v = viewPoint(frameSpot(placement), placement.size);
        // 영상 작품은 감상 패널(공식 플레이어)을 연다. 재생은 그 안에서 사용자가 시작한다 — 가까이 갔다고 재생하지 않는다
        const label = a.kind === 'youtube' ? `「${a.title || '영상'}」 영상 보기` : `「${a.title || '작품'}」 크게 보기`;
        return [{ id: `art:${a.id}`, label, x: v.x, z: v.z, radius: VIEW_RADIUS[placement.size], action: () => openLightbox(gallery, a) }];
      }),
    ];
  }, [gallery, openLightbox]);
  const placements = useMemo(() => shown.artworks.map((a) => frames[a.id]).filter((p): p is FramePlacement => Boolean(p)), [shown, frames]);
  // 꾸미기: 고른 작품을 걸 수 있는 자리들 ("여기에 걸기"). 끄는 중이거나 자리 바꾸기 중에는 숨긴다.
  const spots = useMemo(
    () => (draft && features && selected && !drag && !swapping ? spotsFor(draft, selected, features, { size: pendingSize ?? undefined, aspect: aspectOf(selected) }) : []),
    [draft, features, selected, drag, swapping, pendingSize],
  );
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

      <Structure theme={theme} placements={placements} hideCeiling={hideCeiling} />
      <Lighting theme={theme} placements={placements} realLights={quality.shadowMapSize > 0} hideCeiling={hideCeiling} />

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
          text={{ lines: [gallery.title, gallery.isOperator ? `큐레이터 전시 · ${gallery.ownerName}` : `만든 이 · ${gallery.ownerName}`], color: theme.plaque.text, subColor: theme.plaque.text, bg: theme.plaque.bg, radius: 12, fontSize: 56, subScale: 0.42, padX: 28, wrap: 2 }}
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
      <FurnitureLayer
        items={furniture}
        selectedId={furnitureDrag ? null : furnitureSelected}
        ghost={ghost}
        onPick={view && !placing ? (id) => useGame.getState().pickFurniture(id) : undefined}
        // 끌어서 옮길 수 있는 것은 고른 가구와 놓으려는 가구뿐이다 (다른 곳을 끌면 화면이 움직인다)
        onPress={view ? (id, e) => id === useGame.getState().decor?.furnitureSelected && beginFurnitureDrag(e, id) : undefined}
        onGhostPress={view ? (e) => beginFurnitureDrag(e, placing ? 'ghost' : (furnitureDrag?.item.id ?? '')) : undefined}
      />

      {shown.artworks.map((a) => {
        const placement = frames[a.id];
        if (!placement) return null;
        const dragging = drag?.artworkId === a.id;
        const state: FrameState = dragging && drag.issue ? 'blocked' : selected === a.id ? 'picked' : swapping && selected !== null ? 'target' : 'idle';
        return (
          <ArtFrame
            key={a.id}
            artwork={a}
            placement={placement}
            theme={theme}
            view={view}
            state={state}
            // 관람 모드에서는 크게 보기, 꾸미기 모드에서는 고르기·자리 바꾸기
            onOpen={view ? () => useGame.getState().pickDecorArtwork(a.id) : () => openLightbox(gallery, a)}
          />
        );
      })}
      {view &&
        spots.map((spot) => (
          <SpotMarker
            key={`${spot.wallId}:${spot.position.x}:${spot.position.y}:${spot.size}`}
            spot={spot}
            top={view === 'top'}
            onPick={() => useGame.getState().pickDecorSpot({ wallId: spot.wallId, x: spot.position.x, y: spot.position.y })}
          />
        ))}

      {!view && <ArtViewTracker gallery={gallery} />}
      {/* 꾸미는 동안에는 관람객을 숨긴다: 저장 전 가구를 지나가거나 위에서 보기의 카드·가구와 겹쳐 보이지 않게 한다 */}
      {!view && <NpcCrowd stage={layout} count={galleryVisitorCount(gallery.artworks.length)} seed={hashString(gallery.id) % 1000} />}
      {/* 같은 전시관에 들어와 있는 다른 실제 사용자. 꾸미는 동안에는 NPC 처럼 숨긴다 (내 연결은 그대로 둔다) */}
      {!view && <RemotePlayers />}
      <SceneReady sceneKey={path} />
      <Player spawn={spawn} colliders={layout.colliders} bounds={layout.bounds} interactables={interactables} indoorCeiling={H - 0.45} paused={view !== null} hideWhilePaused={view === 'free'} />
      {view && <DecorCamera view={view} room={ROOM} bounds={layout.bounds} colliders={tallColliders} />}
      {view && <FrameDragger view={view} />}
      {view && <FurnitureDragger />}
    </>
  );
}

/** 바닥. 품질 '높음'에서는 은은하게 반사된다. */
/**
 * 작품 유효 조회를 잰다 (D-108): 내 캐릭터가 작품 앞 감상 거리 안에서 카메라로 그 작품을 3초 이상 계속 보면 한 번 알린다.
 * 서버가 다시 입장 기록·공개 상태·중복을 확인한다. 주인·예시 데이터일 때는 재지 않는다. NPC 는 들어가지 않는다.
 */
function ArtViewTracker({ gallery }: { gallery: Gallery }) {
  const tracker = useMemo(() => new ViewDwellTracker(), []);
  const targets = useMemo<ViewTarget[]>(() => {
    const frames = galleryFrames(gallery);
    return gallery.artworks.filter((a) => !a.status || a.status === 'active').flatMap((a) => (frames[a.id] ? [{ id: a.id, placement: frames[a.id]! }] : []));
  }, [gallery]);
  const acc = useMemo(() => ({ t: 0 }), []);
  const forward = useMemo(() => new THREE.Vector3(), []);
  useFrame((state, dt) => {
    // 네 번에 한 번꼴(0.25초)만 계산한다
    acc.t += dt;
    if (acc.t < 0.25) return;
    const step = acc.t;
    acc.t = 0;
    if (useGame.getState().gallerySource !== 'server' || useAuth.getState().user?.ownerKey === gallery.ownerKey) return;
    state.camera.getWorldDirection(forward);
    const faced = facedArtwork(targets, { player: { x: playerPosition.x, z: playerPosition.z }, camera: state.camera.position, forward });
    const done = tracker.update(faced, step);
    if (done) void api.event({ type: 'artwork_view', galleryId: gallery.id, artworkId: done }).catch(() => {});
  });
  return null;
}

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

/**
 * 액자가 걸린 자리의 벽 장식(기둥·목재 패널·벽등)은 세우지 않는다 — 큰 작품이나 옮긴 액자와 겹치지 않게 장식이 자리를 비킨다.
 * half = 장식이 벽에서 차지하는 반폭 (m)
 */
function freeBays(placements: readonly FramePlacement[], half: number): typeof BAYS {
  const rects = placements.map((p) => ({ wall: p.wallId, rect: frameRect(p) }));
  return BAYS.filter((bay) => !rects.some(({ wall, rect }) => wall === bay.wall && rect.u0 - 0.15 < bay.along + half && rect.u1 + 0.15 > bay.along - half));
}

/** 천장 보, 벽 기둥, 목재 패널, 걸레받이·몰딩·허리 패널. 반복되는 부재는 InstancedMesh 로 그린다. */
function Structure({ theme, placements, hideCeiling }: { theme: GalleryTheme; placements: readonly FramePlacement[]; hideCeiling: boolean }) {
  // 안쪽 벽 가운데에 창이 있는 테마는 그 자리에 기둥·패널을 세우지 않는다
  const bays = useMemo(() => freeBays(placements, theme.slats ? 1.05 : 0.25).filter((b) => !theme.window || b.wall !== 'back'), [theme.window, theme.slats, placements]);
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

/** 작품 하나를 비추는 스포트라이트의 수와 벽을 따라 벌리는 간격(그림 폭에 대한 비율), 빛 웅덩이의 크기 */
const SPOTS: Record<FrameSize, { offsets: number[]; pool: number }> = {
  small: { offsets: [0], pool: 2.6 },
  medium: { offsets: [0], pool: 4.2 },
  large: { offsets: [-0.25, 0.25], pool: 3.8 },
  // 메인 작품: 세 개의 등이 폭 전체를 고르게 비춘다
  hero: { offsets: [-0.33, 0, 0.33], pool: 4.2 },
};

/** 레일 조명(레일·스포트라이트), 바닥의 빛 웅덩이, 천장 조명, 벽등 */
function Lighting({ theme, placements, realLights, hideCeiling }: { theme: GalleryTheme; placements: readonly FramePlacement[]; realLights: boolean; hideCeiling: boolean }) {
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
    const seen = new Set<string>();
    for (const placement of placements) {
      const spot = SPOTS[placement.size];
      const { w } = fitImage(placement);
      for (const offset of spot.offsets) {
        const s = wallSpot(placement.wallId, placement.position.x + offset * w);
        // 위아래로 나란히 건 작은 액자들은 등 하나를 함께 쓴다
        const key = `${placement.wallId}:${Math.round(s.x * 2)}:${Math.round(s.z * 2)}`;
        if (seen.has(key)) continue;
        seen.add(key);
        h.push({ x: s.x + s.nx * RAIL_OUT, y: RAIL_Y - 0.03, z: s.z + s.nz * RAIL_OUT, rotY: s.rotY });
        p.push({ x: s.x + s.nx * 1.5, y: 0.012, z: s.z + s.nz * 1.5, scale: spot.pool });
      }
    }
    return { rails: r, stems: st, heads: h, pools: p };
  }, [placements]);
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
  const sconces = useMemo<InstanceItem[]>(() => (theme.sconces ? freeBays(placements, 0.6).map((bay) => ({ ...onWall(bay.wall, bay.along, 0.1), y: 2.7 })) : []), [theme.sconces, placements]);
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
  placement: FramePlacement;
  theme: GalleryTheme;
  /** 꾸미기 모드의 카메라. 관람 모드면 null */
  view: DecorView | null;
  state: FrameState;
  onOpen: () => void;
}

/** 크기에 따라 달라지는 것: 작품 벽 조명의 번짐, 명패의 글자 크기와 해상도 */
const FRAME_LOOK: Record<FrameSize, { wash: number; washOpacity: number; plaqueFont: number; plaquePx: number; plaquePad: number }> = {
  small: { wash: 0.5, washOpacity: 0.9, plaqueFont: 26, plaquePx: 260, plaquePad: 12 },
  // 보통 크기의 명패 글자 높이는 약 0.17m 로 감상 자리(2.4m 앞)에서 읽힌다
  medium: { wash: 1, washOpacity: 1, plaqueFont: 34, plaquePx: 200, plaquePad: 18 },
  large: { wash: 1.1, washOpacity: 1.05, plaqueFont: 38, plaquePx: 200, plaquePad: 20 },
  // 메인 작품은 벽 조명을 넓고 조금 더 밝게 둔다
  hero: { wash: 1.25, washOpacity: 1.2, plaqueFont: 42, plaquePx: 200, plaquePad: 22 },
};

/** 액자 텍스처의 긴 변 최대 크기(px). 그림 폭 1m 가 화면에서 차지하는 픽셀 수에 맞춘 값이다 */
const TEXTURE_SIZE: Record<FrameSize, number> = { small: 512, medium: 1024, large: 1024, hero: 2048 };

function ArtFrame({ artwork, placement, theme, view, state, onOpen }: ArtFrameProps) {
  const slot = frameSpot(placement);
  // 멀리서는 작은 파일, 가까이 오면 큰 파일. 작은 액자는 낮은 해상도로 충분하고, 메인 작품은 가까이서 가장 선명한 파일을 쓴다.
  // 영상 작품: 벽에는 YouTube 썸네일과 재생 표시만 그린다. 플레이어(iframe)는 감상 패널을 열 때 하나만 만든다 (D-122)
  const video = artwork.kind === 'youtube' ? artwork.video : undefined;
  const image = useFrameTexture(artwork.imageUrl, { x: slot.x, y: placement.position.y, z: slot.z }, TEXTURE_SIZE[placement.size], placement.size === 'hero', video?.videoId);
  const [hover, setHover] = useState(false);
  // 사진 비율을 기억해 둔다: 꾸미기 모드가 벽에서 차지하는 자리를 사진 모양에 맞춰 잡는다. 영상은 썸네일을 받기 전에도 16:9 다
  const aspect = video ? VIDEO_ASPECT : image?.aspect;
  useEffect(() => {
    if (aspect) rememberAspect(artwork.id, aspect);
  }, [artwork.id, aspect]);
  const spec = FRAME_SIZE_SPECS[placement.size];
  const look = FRAME_LOOK[placement.size];
  // 이미지 비율을 유지하면서 그 크기의 그림 상자 안에 맞춘다 (늘이거나 자르지 않는다).
  // 16:9 영상도 같다: 상자보다 납작하면 폭에 맞추고 남는 위아래는 벽으로 둔다 (액자가 그림을 따라 줄어든다).
  const { w, h } = fitImage(placement, aspect);
  // 재생 표시의 지름: 그림의 짧은 변의 1/3 (작은 액자에서도 알아볼 수 있게 0.22m 이상)
  const badge = Math.max(0.22, Math.min(w, h) * 0.34);
  // 작품마다 고른 액자 스타일이 있으면 그것을, 없으면 전시관의 액자(테마 또는 꾸미기에서 고른 것)를 쓴다.
  const frame = placement.frameStyle ? FRAME_STYLE_SETTINGS[placement.frameStyle].frame : theme.frame;
  // 테두리 두께와 깊이는 액자 크기를 따라간다 (작은 액자는 가늘고 얕게, 큰 액자는 굵고 깊게).
  const b = (frame.border ?? 0.21) * spec.scale;
  const depth = 0.06 + 0.04 * spec.scale;
  const front = 0.01 + depth;
  const picked = state === 'picked' || state === 'blocked';
  // 고른 작품은 벽에서 조금 떠오른다.
  const lift = picked ? 0.14 : 0.02;

  const handleClick = (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation();
    // 시점을 돌리거나 액자를 끌어서 옮긴 경우는 클릭으로 보지 않는다.
    if (e.delta > 6) return;
    onOpen();
  };
  // 꾸미기: 고른 액자를 누른 채 끌면 벽을 따라(다른 벽으로도) 옮겨진다.
  const handleDown = view && picked ? (e: ThreeEvent<PointerEvent>) => beginFrameDrag(e, artwork.id) : undefined;

  return (
    <>
      <group position={[slot.x + slot.nx * lift, placement.position.y, slot.z + slot.nz * lift]} rotation-y={slot.rotY}>
        {/* 작품을 비추는 벽 조명 */}
        <mesh position={[0, 0.3 * look.wash, 0.005]}>
          <planeGeometry args={[w + 3.2 * look.wash, h + 3.8 * look.wash]} />
          <meshBasicMaterial map={glowTexture()} color={theme.lightColor} transparent opacity={Math.min(1, theme.wash * look.washOpacity)} depthWrite={false} blending={THREE.AdditiveBlending} />
        </mesh>
        {/* 꾸미기: 고른 작품, 자리를 바꿀 수 있는 작품, 놓을 수 없는 자리의 테두리 */}
        {state !== 'idle' && (
          <mesh position-z={0.04}>
            <planeGeometry args={[w + b * 2 + 0.22, h + b * 2 + 0.22]} />
            <meshBasicMaterial color={STATE_COLOR[state]} transparent opacity={state === 'target' ? 0.75 : 1} toneMapped={false} />
          </mesh>
        )}
        <mesh
          position-z={0.01 + depth / 2}
          castShadow
          onClick={handleClick}
          onPointerDown={handleDown}
          onPointerOver={() => {
            setHover(true);
            document.body.style.cursor = view && picked ? 'grab' : 'pointer';
          }}
          onPointerOut={() => {
            setHover(false);
            document.body.style.cursor = '';
          }}
        >
          <boxGeometry args={[w + b * 2, h + b * 2, depth]} />
          <meshStandardMaterial color={hover && !view ? '#f0c060' : frame.color} roughness={frame.metal ? 0.35 : 0.55} metalness={frame.metal ? 0.65 : 0.05} />
        </mesh>
        {/* 액자 안쪽 턱: 테두리에 깊이가 생긴다 */}
        <mesh position-z={front + 0.01 - 0.035}>
          <boxGeometry args={[w + b * 1.72, h + b * 1.72, 0.07]} />
          <meshStandardMaterial color={frame.color} roughness={0.7} metalness={frame.metal ? 0.4 : 0} />
        </mesh>
        {/* 넓은 흰 매트 */}
        <mesh position-z={front + 0.012}>
          <planeGeometry args={[w + b * 1.43, h + b * 1.43]} />
          <meshStandardMaterial color={frame.mat} roughness={1} />
        </mesh>
        <mesh position-z={front + 0.016}>
          <planeGeometry args={[w, h]} />
          {/* key 로 재질을 새로 만든다: 이미 만들어진 재질에 map 만 끼워 넣으면 셰이더가 다시 컴파일되지 않는다. */}
          <meshBasicMaterial key={image ? 'loaded' : 'empty'} map={image?.texture ?? null} color={image ? '#ffffff' : video ? '#20232b' : '#cfcac0'} toneMapped={false} />
        </mesh>
        {/* 영상 작품의 재생 표시. 그림 바로 앞의 판 하나 (텍스처는 모든 영상 액자가 함께 쓴다) */}
        {video && (
          <mesh position-z={front + 0.022}>
            <planeGeometry args={[badge, badge]} />
            <meshBasicMaterial map={playBadgeTexture()} transparent depthWrite={false} toneMapped={false} />
          </mesh>
        )}
        {/* 작품 명패: 액자 크기에 맞춘 판. 긴 제목은 두 줄로 나누고, 그래도 넘치면 글자를 줄인다 */}
        <TextPlane
          position={[0, -h / 2 - b - spec.plaque.gap - spec.plaque.h / 2, 0.085]}
          size={[spec.plaque.w, spec.plaque.h]}
          text={{ lines: [artwork.title || '제목 없음'], color: theme.plaque.text, bg: theme.plaque.bg, radius: 10, fontSize: look.plaqueFont, bold: false, padX: look.plaquePad, wrap: 2, pxPerUnit: look.plaquePx }}
        />
      </group>
      {view === 'top' && <FloorCard placement={placement} image={image} video={Boolean(video)} title={artwork.title || '제목 없음'} state={state} onPick={onOpen} onDown={handleDown} />}
    </>
  );
}

// ── 꾸미기 모드의 자리 표시 ─────────────────────────────
/** 바닥 카드의 크기(m): 액자 크기를 따라간다 */
const CARD: Record<FrameSize, { w: number; h: number }> = {
  small: { w: 1.15, h: 1.1 },
  medium: { w: 2.2, h: 2.06 },
  large: { w: 2.6, h: 2.4 },
  hero: { w: 3.4, h: 3 },
};

/** 바닥 카드의 가운데가 벽에서 떨어진 거리. 위아래 두 줄로 건 작은 액자는 윗줄을 벽 가까이, 아랫줄을 그 앞에 놓아 겹치지 않게 한다 */
function cardOut(placement: FramePlacement): number {
  const near = 0.3 + CARD[placement.size].h / 2;
  if (placement.size !== 'small') return near;
  return placement.position.y >= 2.7 ? near : placement.position.y <= 1.75 ? near + 1.2 : near + 0.6;
}

/**
 * 위에서 보기용 바닥 카드. 벽에 걸린 액자는 위에서 보면 비스듬해 잘 보이지 않으므로,
 * 그 자리 앞 바닥에 작품을 눕혀 보여 준다. 그림의 위쪽이 화면의 위쪽(방의 안쪽)을 향한다.
 */
function FloorCard({
  placement,
  image,
  video,
  title,
  state,
  onPick,
  onDown,
}: {
  placement: FramePlacement;
  image: ImageTexture | null;
  /** 영상 작품이면 카드에도 재생 표시를 얹는다 (사진과 구분되게) */
  video: boolean;
  title: string;
  state: FrameState;
  onPick: () => void;
  onDown?: (e: ThreeEvent<PointerEvent>) => void;
}) {
  const slot = frameSpot(placement);
  const card = CARD[placement.size];
  const k = card.w / CARD.medium.w;
  const picW = card.w - 0.2 * k;
  const labelH = 0.36 * k;
  const picH = card.h - labelH - 0.3 * k;
  const aspect = video ? VIDEO_ASPECT : (image?.aspect ?? picW / picH);
  const w = Math.min(picW, picH * aspect);
  const h = w / aspect;
  const picY = (card.h - picH) / 2 - 0.1 * k;
  const labelY = -card.h / 2 + labelH / 2 + 0.1 * k;
  const out = cardOut(placement);
  const click = (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation();
    if (e.delta > 6) return;
    onPick();
  };
  return (
    <group position={[slot.x + slot.nx * out, 0.03, slot.z + slot.nz * out]} rotation-x={-Math.PI / 2}>
      <mesh onClick={click} onPointerDown={onDown} {...pickCursor}>
        <planeGeometry args={[card.w, card.h]} />
        <meshBasicMaterial color={state !== 'idle' ? STATE_COLOR[state] : '#fffdf8'} transparent opacity={0.96} toneMapped={false} />
      </mesh>
      <mesh position={[0, picY, 0.01]}>
        <planeGeometry args={[w, h]} />
        <meshBasicMaterial key={image ? 'loaded' : 'empty'} map={image?.texture ?? null} color={image ? '#ffffff' : '#cfcac0'} toneMapped={false} />
      </mesh>
      {video && (
        <mesh position={[0, picY, 0.02]}>
          <planeGeometry args={[Math.min(w, h) * 0.4, Math.min(w, h) * 0.4]} />
          <meshBasicMaterial map={playBadgeTexture()} transparent depthWrite={false} toneMapped={false} />
        </mesh>
      )}
      <TextPlane position={[0, labelY, 0.01]} size={[picW, labelH]} text={{ lines: [title], color: '#1f2630', bg: 'rgba(255,255,255,0.92)', radius: 12, fontSize: 30, pxPerUnit: 128 / k }} />
    </group>
  );
}

/**
 * 꾸미기 모드에서 고른 작품을 걸 수 있는 자리. 누르면 그 자리로 옮긴다.
 * 둘러보기에서는 벽에 그 크기의 빈 액자로, 위에서 보기에서는 그 앞 바닥의 카드로 보인다.
 * 자리가 많을 수 있어(작은 액자는 20곳 넘게) 자리마다 판 하나만 그리고 텍스처도 작게 만든다.
 */
function SpotMarker({ spot, top, onPick }: { spot: FramePlacement; top: boolean; onPick: () => void }) {
  const slot = frameSpot(spot);
  const click = (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation();
    if (e.delta > 6) return;
    onPick();
  };
  const look = { color: '#ffffff', subColor: '#ffffff', bg: 'rgba(46,150,120,0.55)', border: TARGET, radius: 16 };
  if (top) {
    const card = CARD[spot.size];
    const out = cardOut(spot);
    return (
      <TextPlane
        position={[slot.x + slot.nx * out, 0.025, slot.z + slot.nz * out]}
        rotation-x={-Math.PI / 2}
        size={[card.w, card.h]}
        onClick={click}
        {...pickCursor}
        text={{ ...look, lines: ['＋'], fontSize: 64, bold: false, pxPerUnit: 128 / card.w }}
      />
    );
  }
  const { w, h } = fitImage(spot);
  const small = spot.size === 'small';
  return (
    <TextPlane
      position={[slot.x + slot.nx * 0.03, spot.position.y, slot.z + slot.nz * 0.03]}
      rotation-y={slot.rotY}
      size={[w, h]}
      onClick={click}
      {...pickCursor}
      text={{ ...look, lines: small ? ['＋'] : ['＋ 여기에 걸기', WALL_NAMES[spot.wallId]], fontSize: small ? 60 : 44, subScale: 0.5, bold: !small, pxPerUnit: small ? 128 : Math.min(128, 300 / w) }}
    />
  );
}

// ── 꾸미기: 끌어서 옮기기 ───────────────────────────────
/** 지금 누르고 있는 액자 (game/input.ts). 액자나 바닥 카드를 누르면 시작하고, 조금 움직인 뒤부터 옮기기로 본다 */
const pointerDrag = input.frameDrag;
/** 끄는 동안 위치를 맞추는 간격(m)과, 그 크기의 기본 높이에 달라붙는 거리 */
const DRAG_GRID = 0.25;
const ROW_MAGNET = 0.22;

function beginFrameDrag(e: ThreeEvent<PointerEvent>, artworkId: string): void {
  e.stopPropagation();
  Object.assign(pointerDrag, { artworkId, pointerId: e.pointerId, startX: e.nativeEvent.clientX, startY: e.nativeEvent.clientY, active: false, grab: null });
  // 액자를 끄는 동안에는 화면(시점·위에서 보기)이 따라 움직이지 않게 한다.
  input.dragLock = true;
}

/** 위에서 보기: 바닥의 한 점에서 가장 가까운 벽. 지금 벽에 조금 더 머무르게 해 경계에서 떨리지 않게 한다 */
function nearestWall(x: number, z: number, current: WallId | null): WallId {
  const dist: Record<WallId, number> = { back: z + ROOM.halfD, front: ROOM.halfD - z, left: x + ROOM.halfW, right: ROOM.halfW - x };
  let best: WallId = 'back';
  let bestD = Infinity;
  for (const id of Object.keys(dist) as WallId[]) {
    const d = dist[id] - (id === current ? 0.8 : 0);
    if (d < bestD) {
      best = id;
      bestD = d;
    }
  }
  return best;
}

/**
 * 고른 액자를 끌어서 옮긴다. 포인터가 가리키는 벽의 한 점(둘러보기) 또는 가장 가까운 벽(위에서 보기)으로
 * 임시 자리를 계산해 미리 보여 주고, 놓으면 걸 수 있는 자리일 때만 옮긴다.
 */
function FrameDragger({ view }: { view: DecorView }) {
  const camera = useThree((s) => s.camera);
  const gl = useThree((s) => s.gl);
  useEffect(() => {
    const ray = new THREE.Raycaster();
    const ndc = new THREE.Vector2();
    const hit = new THREE.Vector3();
    const floor = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);

    /** 화면의 한 점이 가리키는 벽 위의 자리 */
    const targetOf = (clientX: number, clientY: number, currentWall: WallId): FrameTarget | null => {
      const rect = gl.domElement.getBoundingClientRect();
      ndc.set(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
      ray.setFromCamera(ndc, camera);
      const { origin, direction } = ray.ray;
      if (view === 'top') {
        if (!ray.ray.intersectPlane(floor, hit)) return null;
        const wallId = nearestWall(hit.x, hit.z, currentWall);
        return { wallId, x: wallId === 'back' || wallId === 'front' ? hit.x : hit.z };
      }
      // 둘러보기: 광선이 방 안에서 처음 만나는 벽
      let best: (FrameTarget & { t: number }) | null = null;
      const walls: [WallId, 'x' | 'z', number][] = [
        ['back', 'z', -ROOM.halfD],
        ['front', 'z', ROOM.halfD],
        ['left', 'x', -ROOM.halfW],
        ['right', 'x', ROOM.halfW],
      ];
      for (const [wallId, axis, at] of walls) {
        const d = direction[axis];
        if (Math.abs(d) < 1e-6) continue;
        const t = (at - origin[axis]) / d;
        if (t <= 0 || (best && t >= best.t)) continue;
        hit.copy(direction).multiplyScalar(t).add(origin);
        if (Math.abs(hit.x) > ROOM.halfW + 0.01 || Math.abs(hit.z) > ROOM.halfD + 0.01) continue;
        best = { t, wallId, x: axis === 'z' ? hit.x : hit.z, y: hit.y };
      }
      return best;
    };

    const onMove = (e: PointerEvent) => {
      const id = pointerDrag.artworkId;
      if (id === null || e.pointerId !== pointerDrag.pointerId) return;
      if (!pointerDrag.active && Math.hypot(e.clientX - pointerDrag.startX, e.clientY - pointerDrag.startY) < 6) return;
      const game = useGame.getState();
      const shownAt = game.decor?.drag?.artworkId === id ? game.decor.drag.placement : game.decor?.draft.frames[id];
      if (!shownAt) return;
      const target = targetOf(e.clientX, e.clientY, shownAt.wallId);
      if (!target) return;
      if (!pointerDrag.active) {
        pointerDrag.active = true;
        document.body.style.cursor = 'grabbing';
        // 처음 누른 점이 액자 가운데에서 얼마나 벗어나 있었는지 (누른 곳 기준 — 첫 움직임이 멀리 튀어도 어긋나지 않게)
        const held = targetOf(pointerDrag.startX, pointerDrag.startY, shownAt.wallId);
        pointerDrag.grab = held && held.wallId === shownAt.wallId ? { du: held.x - shownAt.position.x, dv: held.y === undefined ? 0 : held.y - shownAt.position.y } : { du: 0, dv: 0 };
      }
      const grab = pointerDrag.grab ?? { du: 0, dv: 0 };
      const x = Math.round((target.x - grab.du) / DRAG_GRID) * DRAG_GRID;
      let y: number | undefined;
      if (target.y !== undefined) {
        y = target.y - grab.dv;
        const size = (game.decor?.selected === id && game.decor.pendingSize) || shownAt.size;
        const row = FRAME_SIZE_SPECS[size].rows.reduce((a, r) => (Math.abs(r - y!) < Math.abs(a - y!) ? r : a));
        if (Math.abs(row - y) < ROW_MAGNET) y = row;
      }
      game.dragDecorTo(id, { wallId: target.wallId, x, y });
    };
    /** 끌기를 끝낸다. commit 이면 걸 수 있는 자리일 때 옮기고, 아니면 원래 자리로 */
    const release = (commit: boolean) => {
      if (pointerDrag.active) {
        useGame.getState().endDecorDrag(commit);
        document.body.style.cursor = '';
      }
      pointerDrag.artworkId = null;
      pointerDrag.active = false;
      input.dragLock = false;
    };
    const onUp = (e: PointerEvent) => {
      if (pointerDrag.artworkId !== null && e.pointerId === pointerDrag.pointerId) release(e.type === 'pointerup');
    };
    // 창이 가려지거나 포인터를 놓친 경우에도 화면이 잠긴 채로 남지 않게 한다
    const cancel = () => release(false);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    window.addEventListener('blur', cancel);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      window.removeEventListener('blur', cancel);
      release(false);
    };
  }, [camera, gl, view]);
  return null;
}

// ── 꾸미기: 가구 끌어서 옮기기 ──────────────────────────────
const furnitureDragState = input.furnitureDrag;
/** 끄는 동안 위치를 맞추는 간격 (m) */
const FURNITURE_GRID = 0.1;

/** 고른 가구(또는 놓으려는 가구 = 'ghost')를 누르기 시작한다. 조금 움직인 뒤부터 옮기기로 본다 */
function beginFurnitureDrag(e: ThreeEvent<PointerEvent>, id: string): void {
  if (!id) return;
  e.stopPropagation();
  Object.assign(furnitureDragState, { id, pointerId: e.pointerId, startX: e.nativeEvent.clientX, startY: e.nativeEvent.clientY, active: false, grab: null });
  // 가구를 끄는 동안에는 화면(시점·위에서 보기)이 따라 움직이지 않게 한다.
  input.dragLock = true;
}

/**
 * 가구를 끌어서 옮긴다. 포인터가 가리키는 바닥의 점으로 임시 자리를 계산해 초록·빨강으로 미리 보여 주고,
 * 놓으면 둘 수 있는 자리일 때만 옮긴다 (새로 놓는 가구는 놓기 버튼을 눌러야 확정된다).
 */
function FurnitureDragger() {
  const camera = useThree((s) => s.camera);
  const gl = useThree((s) => s.gl);
  useEffect(() => {
    const ray = new THREE.Raycaster();
    const ndc = new THREE.Vector2();
    const hit = new THREE.Vector3();
    const floor = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    const floorAt = (clientX: number, clientY: number): { x: number; z: number } | null => {
      const rect = gl.domElement.getBoundingClientRect();
      ndc.set(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
      ray.setFromCamera(ndc, camera);
      if (!ray.ray.intersectPlane(floor, hit)) return null;
      return { x: Math.max(-ROOM_SIZE.halfW, Math.min(ROOM_SIZE.halfW, hit.x)), z: Math.max(-ROOM_SIZE.halfD, Math.min(ROOM_SIZE.halfD, hit.z)) };
    };
    const currentItem = () => {
      const decor = useGame.getState().decor;
      if (!decor) return null;
      if (furnitureDragState.id === 'ghost') return decor.placing?.item ?? null;
      return decor.furnitureDrag?.item ?? decor.draft.furniture.find((f) => f.id === furnitureDragState.id) ?? null;
    };
    const onMove = (e: PointerEvent) => {
      if (furnitureDragState.id === null || e.pointerId !== furnitureDragState.pointerId) return;
      if (!furnitureDragState.active && Math.hypot(e.clientX - furnitureDragState.startX, e.clientY - furnitureDragState.startY) < 6) return;
      const item = currentItem();
      const at = floorAt(e.clientX, e.clientY);
      if (!item || !at) return;
      if (!furnitureDragState.active) {
        furnitureDragState.active = true;
        document.body.style.cursor = 'grabbing';
        // 처음 누른 바닥 위치와 가구 가운데의 차이: 잡은 곳이 포인터를 따라가게 한다
        const held = floorAt(furnitureDragState.startX, furnitureDragState.startY);
        furnitureDragState.grab = held ? { dx: held.x - item.x, dz: held.z - item.z } : { dx: 0, dz: 0 };
      }
      const grab = furnitureDragState.grab ?? { dx: 0, dz: 0 };
      const x = Math.round((at.x - grab.dx) / FURNITURE_GRID) * FURNITURE_GRID;
      const z = Math.round((at.z - grab.dz) / FURNITURE_GRID) * FURNITURE_GRID;
      useGame.getState().dragFurnitureTo(x, z);
    };
    const release = (commit: boolean) => {
      if (furnitureDragState.active && furnitureDragState.id !== 'ghost') useGame.getState().endFurnitureDrag(commit);
      if (furnitureDragState.active) document.body.style.cursor = '';
      furnitureDragState.id = null;
      furnitureDragState.active = false;
      input.dragLock = false;
    };
    const onUp = (e: PointerEvent) => {
      if (furnitureDragState.id !== null && e.pointerId === furnitureDragState.pointerId) release(e.type === 'pointerup');
    };
    const cancel = () => release(false);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    window.addEventListener('blur', cancel);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      window.removeEventListener('blur', cancel);
      release(false);
    };
  }, [camera, gl]);
  return null;
}
