import { useEffect, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import type * as THREE from 'three';
import { cameraClearance, type Bounds, type Collider } from '../game/collision';
import { topViewCamera, topViewPan, type DecorView } from '../game/decorate';
import { getMoveAxes, input } from '../game/input';
import { playerPosition } from '../game/playerState';

interface Props {
  view: DecorView;
  /** 방의 반폭·반깊이·높이 */
  room: { halfW: number; halfD: number; height: number };
  bounds: Bounds;
  /** 카메라가 들어가지 않는 물체 (둘러보기). 낮은 것은 빼고 준다 */
  colliders?: readonly Collider[];
}

/** 둘러보기: 카메라가 도는 중심의 높이, 중심이 움직이는 빠르기, 벽에서 띄우는 거리 */
const PIVOT_Y = 1.7;
const PIVOT_SPEED = 5;
const PIVOT_MARGIN = 0.8;
const FREE_DIST_MAX = 7;
const FREE_DIST_MIN = 1.2;
/** 위에서 보기: 키보드·조이스틱으로 화면을 옮기는 빠르기 (m/s) */
const TOP_PAN_SPEED = 9;

/**
 * 꾸미기 모드의 카메라. 캐릭터를 따라가지 않는다.
 * - top: 천장 위에서 방 전체를 내려다본다. 끌어서 화면을 옮기고 휠·두 손가락으로 확대한다.
 * - free: 방 안의 한 점을 중심으로 돈다. 끌어서 돌리고, 휠·두 손가락으로 거리를 바꾸고, 이동 키·조이스틱으로 중심을 옮긴다.
 */
export function DecorCamera({ view, room, bounds, colliders = [] }: Props) {
  const top = useRef({ x: 0, z: 0 }).current;
  const pivot = useRef({ x: 0, z: 0, ready: false }).current;

  // 끌기·확대가 무엇을 움직일지 알려 준다. 모드를 끝내면 관람 모드의 값으로 되돌린다.
  useEffect(() => {
    input.lookMode = view === 'top' ? 'pan' : 'orbit';
    input.panDX = 0;
    input.panDY = 0;
    input.moveTarget = null;
    if (view === 'free') {
      // 캐릭터가 서 있던 곳에서 시작한다. 조금 내려다보는 각도로 바꿔 벽의 작품이 잘 보이게 한다.
      if (!pivot.ready) {
        pivot.x = playerPosition.x;
        pivot.z = playerPosition.z;
        pivot.ready = true;
      }
      input.camPitch = Math.max(input.camPitch, 0.3);
    }
    return () => {
      input.lookMode = 'orbit';
    };
  }, [view, pivot]);

  // 위에서 보기는 카메라의 '위'를 방의 안쪽(-Z)으로 둔다. 꾸미기를 끝내면 되돌린다 (관람 모드의 카메라는 이 값을 건드리지 않는다).
  const sceneCamera = useThree((s) => s.camera);
  useEffect(
    () => () => {
      sceneCamera.up.set(0, 1, 0);
      input.topZoom = 1;
    },
    [sceneCamera],
  );

  useFrame(({ camera, size }, delta) => {
    const dt = Math.min(delta, 0.05);
    const cam = camera as THREE.PerspectiveCamera;
    const axes = getMoveAxes();

    if (view === 'top') {
      const fit = { ...room, fov: cam.fov, aspect: size.width / size.height, insets: input.insets, zoom: input.topZoom };
      // 끈 만큼 화면을 옮긴다 (지금 높이 기준으로 픽셀을 미터로 바꾼다).
      if (input.panDX !== 0 || input.panDY !== 0) {
        const pan = topViewPan(input.panDX, input.panDY, topViewCamera({ ...fit, panX: 0, panZ: 0 }).y, cam.fov, size.height);
        top.x += pan.x;
        top.z += pan.z;
        input.panDX = 0;
        input.panDY = 0;
      }
      top.x += axes.x * TOP_PAN_SPEED * dt;
      top.z -= axes.y * TOP_PAN_SPEED * dt;
      // 가장 멀리서 볼 때는 방이 가운데 고정이고, 확대한 만큼만 옮길 수 있다.
      const reach = 1 - 1 / input.topZoom;
      top.x = Math.max(-room.halfW * reach, Math.min(room.halfW * reach, top.x));
      top.z = Math.max(-room.halfD * reach, Math.min(room.halfD * reach, top.z));
      const p = topViewCamera({ ...fit, panX: top.x, panZ: top.z });
      cam.up.set(0, 0, -1);
      cam.position.set(p.x, p.y, p.z);
      cam.lookAt(p.x, 0, p.z);
      input.decorFocus.x = top.x;
      input.decorFocus.z = top.z;
      return;
    }

    // 둘러보기: 이동 입력은 카메라 기준 (앞 = 카메라가 보는 쪽)
    const sin = Math.sin(input.camYaw);
    const cos = Math.cos(input.camYaw);
    const speed = PIVOT_SPEED * (axes.run ? 1.8 : 1) * dt;
    pivot.x += (sin * axes.y - cos * axes.x) * speed;
    pivot.z += (cos * axes.y + sin * axes.x) * speed;
    if (bounds.type === 'rect') {
      pivot.x = Math.max(bounds.minX + PIVOT_MARGIN, Math.min(bounds.maxX - PIVOT_MARGIN, pivot.x));
      pivot.z = Math.max(bounds.minZ + PIVOT_MARGIN, Math.min(bounds.maxZ - PIVOT_MARGIN, pivot.z));
    }
    const dist = Math.min(input.camDist, FREE_DIST_MAX);
    const cp = Math.cos(input.camPitch);
    const sp = Math.sin(input.camPitch);
    const dx = pivot.x - sin * dist * cp;
    const dz = pivot.z - cos * dist * cp;
    const dy = PIVOT_Y + dist * sp;
    // 벽과 천장을 뚫지 않는 데까지만 물러난다.
    // 키 큰 가구(큰 화분·스탠드 조명·조각) 안으로도 들어가지 않는다
    let clear = cameraClearance(pivot.x, pivot.z, dx, dz, colliders, bounds);
    const ceiling = room.height - 0.45;
    if (dy > ceiling) clear = Math.min(clear, (ceiling - PIVOT_Y) / (dy - PIVOT_Y));
    clear = Math.max(clear, FREE_DIST_MIN / dist);
    cam.up.set(0, 1, 0);
    cam.position.set(pivot.x + (dx - pivot.x) * clear, PIVOT_Y + (dy - PIVOT_Y) * clear, pivot.z + (dz - pivot.z) * clear);
    cam.lookAt(pivot.x, PIVOT_Y, pivot.z);
    input.decorFocus.x = pivot.x;
    input.decorFocus.z = pivot.z;
  });

  return null;
}
