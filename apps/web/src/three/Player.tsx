import { useEffect, useMemo, useRef } from 'react';
import type { ThreeEvent } from '@react-three/fiber';
import * as THREE from 'three';
import { CHAR } from '../game/characterDims';
import { cameraClearance, resolveMovement, type Bounds, type Collider } from '../game/collision';
import { gaitAmount, gaitPhaseRate } from '../game/gait';
import { getMoveAxes, input } from '../game/input';
import type { Spawn } from '../game/layouts/common';
import { playerMotion, playerPlaced, playerPosition, playerWarp } from '../game/playerState';
import { useGame, type Prompt } from '../store';
import { CharacterCrowd, type CharacterState } from './CharacterCrowd';

export { playerPosition };

export interface Interactable extends Prompt {
  x: number;
  z: number;
  radius: number;
}

/** 플레이어 캐릭터의 피부색 (지금은 고르지 않는다) */
export const PLAYER_SKIN = '#ffdcc0';
const WALK_SPEED = 4.6;
const RUN_SPEED = 7.5;
const MIN_CAMERA_DISTANCE = 1.3;
/** 실내에서는 방이 좁으므로 카메라를 더 가까이 둔다. */
const INDOOR_CAMERA_DISTANCE = 4.6;
/** 카메라가 이보다 가까워지면 캐릭터가 화면을 가리므로 숨긴다 (1인칭처럼 보인다). */
const HIDE_PLAYER_DISTANCE = 1.7;
/** 카메라 자동 따라가기: 걷는 동안 캐릭터가 향하는 쪽으로 시점이 돌아가는 빠르기 */
const FOLLOW_RATE = 1.4;
const FOLLOW_MAX_SPEED = 1.5;
/** 캐릭터가 카메라 쪽으로 걸어올 때(뒤로 걷기)는 시점을 돌리지 않는다. 이 각도(라디안)까지만 따라간다. */
const FOLLOW_MAX_ANGLE = 2.3;

interface Props {
  spawn: Spawn;
  colliders: readonly Collider[];
  bounds: Bounds;
  interactables: readonly Interactable[];
  /**
   * 실내 전용: 카메라가 벽(이동 경계)과 천장을 뚫지 않게 한다.
   * 야외에서는 카메라가 이동 경계 밖으로 나가도 되므로 건물 같은 장애물만 피한다.
   */
  indoorCeiling?: number;
  /**
   * 꾸미기 모드: 캐릭터는 그 자리에 서 있고 이동·상호작용·카메라를 멈춘다 (카메라는 three/DecorCamera 가 맡는다).
   * 끝나면 서 있던 자리에서 그대로 이어서 움직인다.
   */
  paused?: boolean;
  /** 멈춘 동안 캐릭터를 그리지 않는다 (꾸미기의 둘러보기: 카메라가 캐릭터 자리에서 출발하므로 화면을 가린다) */
  hideWhilePaused?: boolean;
}

const OPEN_SKY: Bounds = { type: 'rect', minX: -1e6, maxX: 1e6, minZ: -1e6, maxZ: 1e6 };
const target = new THREE.Vector3();
const desired = new THREE.Vector3();

/** 바닥 메시의 onClick 에 연결하면 클릭·탭한 곳으로 걸어간다. */
export function walkToClick(e: ThreeEvent<MouseEvent>): void {
  // 시점을 돌리려고 드래그한 경우는 무시한다.
  if (e.delta > 6 || input.locked) return;
  input.moveTarget = { x: e.point.x, z: e.point.z };
}

export function Player({ spawn, colliders, bounds, interactables, indoorCeiling, paused = false, hideWhilePaused = false }: Props) {
  const avatar = useGame((s) => s.avatar);
  const marker = useRef<THREE.Mesh>(null);
  const me = useRef<CharacterState>({ x: spawn.x, z: spawn.z, yaw: spawn.yaw, phase: 0, stride: 0, gait: 0, bodyType: 'male', hairStyle: 'short', shirt: '', pants: '', skin: PLAYER_SKIN, hair: '', shoes: '' }).current;
  // 값만 바꾼다: 모델을 다시 만들지 않고 이 캐릭터의 인스턴스 값(색·체형·헤어스타일)만 갱신된다.
  me.bodyType = avatar.bodyType;
  me.hairStyle = avatar.hairStyle;
  me.shirt = avatar.topColor;
  me.pants = avatar.pantsColor;
  me.hair = avatar.hairColor;
  me.shoes = avatar.shoesColor;
  const characters = useMemo(() => [me], [me]);
  const camColliders = useMemo(() => colliders.filter((c) => !c.low), [colliders]);
  const camBounds = indoorCeiling !== undefined ? bounds : OPEN_SKY;
  const state = useRef({ clear: 0.5, frame: 0, stuck: 0 }).current;

  // 장면에 들어올 때: 지정된 위치에 서고 카메라를 캐릭터 뒤에 둔다.
  useEffect(() => {
    me.x = spawn.x;
    me.z = spawn.z;
    me.yaw = spawn.yaw;
    state.clear = 0.5;
    input.camYaw = spawn.yaw;
    input.moveTarget = null;
    playerPosition.set(spawn.x, 0, spawn.z);
    playerMotion.yaw = spawn.yaw;
    playerMotion.mode = 0;
    playerWarp.to = null;
    playerPlaced.ready = true;
    return () => {
      playerPlaced.ready = false;
      input.moveTarget = null;
      useGame.getState().setPrompt(null);
    };
  }, [spawn, me, state]);

  // 꾸미기를 끝내고 돌아올 때: 카메라가 벽 너머에서 날아오지 않게 가까이에서 다시 물러나게 한다.
  // 꾸미는 동안 캐릭터가 서 있던 자리에 가구를 놓았으면 가구 밖으로 비켜 세운다.
  useEffect(() => {
    if (paused) return;
    state.clear = 0.5;
    input.moveTarget = null;
    const p = resolveMovement(me.x, me.z, CHAR.radius, colliders, bounds);
    me.x = p.x;
    me.z = p.z;
    playerPosition.set(p.x, 0, p.z);
  }, [paused, state, me, colliders, bounds]);

  const step = (dt: number, camera: THREE.Camera) => {
    // 서버가 정해 준 입장 자리로 옮긴다 (서려던 자리에 다른 사람이 있었다). 내 장면의 장애물 밖인지 한 번 더 본다
    if (playerWarp.to) {
      const p = resolveMovement(playerWarp.to.x, playerWarp.to.z, CHAR.radius, colliders, bounds);
      playerWarp.to = null;
      me.x = p.x;
      me.z = p.z;
      input.moveTarget = null;
      playerPosition.set(p.x, 0, p.z);
    }
    if (paused) {
      // 서 있는 자세로 가라앉히고, 카메라가 캐릭터에 바짝 붙으면 숨긴다.
      me.stride += (0 - me.stride) * Math.min(1, dt * 10);
      me.hidden = hideWhilePaused || Math.hypot(camera.position.x - me.x, camera.position.y - CHAR.eyeY, camera.position.z - me.z) <= HIDE_PLAYER_DISTANCE;
      if (marker.current) marker.current.visible = false;
      if (useGame.getState().prompt) useGame.getState().setPrompt(null);
      playerMotion.mode = 0;
      return;
    }
    const axes = getMoveAxes();
    const sin = Math.sin(input.camYaw);
    const cos = Math.cos(input.camYaw);
    // 카메라 기준 앞(sin, cos) / 오른쪽(-cos, sin)
    let mx = sin * axes.y - cos * axes.x;
    let mz = cos * axes.y + sin * axes.x;
    let amount = Math.hypot(mx, mz);

    if (amount > 0.05 || input.locked) {
      input.moveTarget = null;
    } else if (input.moveTarget) {
      // 클릭한 곳으로 걸어가기
      const dx = input.moveTarget.x - me.x;
      const dz = input.moveTarget.z - me.z;
      const d = Math.hypot(dx, dz);
      if (d < 0.25 || state.stuck > 0.4) input.moveTarget = null;
      else {
        mx = dx / d;
        mz = dz / d;
        amount = 1;
      }
    }

    const speed = axes.run ? RUN_SPEED : WALK_SPEED;
    if (amount > 0.05) {
      const p = resolveMovement(me.x + mx * speed * dt, me.z + mz * speed * dt, CHAR.radius, colliders, bounds);
      const moved = Math.hypot(p.x - me.x, p.z - me.z);
      // 벽에 막혀 거의 못 움직이면 목적지를 포기한다.
      state.stuck = moved < speed * dt * 0.2 ? state.stuck + dt : 0;
      me.x = p.x;
      me.z = p.z;
      const want = Math.atan2(mx, mz);
      me.yaw += Math.atan2(Math.sin(want - me.yaw), Math.cos(want - me.yaw)) * Math.min(1, dt * 12);
      // 걸음 수와 크기를 실제 이동 속도에 맞춘다.
      me.phase += dt * gaitPhaseRate(speed * amount);
      me.gait = (me.gait ?? 0) + (gaitAmount(speed * amount) - (me.gait ?? 0)) * Math.min(1, dt * 6);
      // 카메라 자동 따라가기: 마우스로 시점을 돌리는 중이 아니면 캐릭터 뒤로 서서히 돌아간다.
      // 이동이 카메라 기준이므로 좌우 키를 누르고 있으면 자연스럽게 원을 그리며 방향을 튼다.
      if (!input.dragging) {
        const diff = Math.atan2(Math.sin(me.yaw - input.camYaw), Math.cos(me.yaw - input.camYaw));
        if (Math.abs(diff) < FOLLOW_MAX_ANGLE) {
          const max = FOLLOW_MAX_SPEED * dt;
          input.camYaw += Math.max(-max, Math.min(max, diff * FOLLOW_RATE * dt));
        }
      }
    } else {
      state.stuck = 0;
    }
    me.stride += ((amount > 0.05 ? Math.min(1, amount) : 0) - me.stride) * Math.min(1, dt * 10);
    playerPosition.set(me.x, 0, me.z);
    // 다른 사람에게 보낼 내 모습 (net/presence 가 정해진 간격으로 읽는다)
    playerMotion.yaw = me.yaw;
    playerMotion.mode = amount > 0.05 ? (axes.run ? 2 : 1) : 0;

    if (marker.current) {
      marker.current.visible = input.moveTarget !== null;
      if (input.moveTarget) marker.current.position.set(input.moveTarget.x, 0.05, input.moveTarget.z);
    }

    // 가까운 상호작용 대상 찾기 (6프레임마다)
    if (state.frame++ % 6 === 0) {
      let best: Interactable | null = null;
      let bestD = Infinity;
      for (const it of interactables) {
        const d = Math.hypot(it.x - me.x, it.z - me.z);
        if (d < it.radius && d < bestD) {
          best = it;
          bestD = d;
        }
      }
      // 스토어의 현재 값과 비교한다. (로컬에 기억한 값과 비교하면, 이전 장면이 늦게 정리되면서
      // 안내를 지웠을 때 다시 띄우지 못한다.)
      const game = useGame.getState();
      if ((best?.id ?? '') !== (game.prompt?.id ?? '')) {
        game.setPrompt(best ? { id: best.id, label: best.label, tag: best.tag, action: best.action } : null);
      }
    }

    // 3인칭 카메라: 캐릭터 뒤에서 따라가되 벽·건물에 가리면 당겨 온다.
    const dist = indoorCeiling !== undefined ? Math.min(input.camDist, INDOOR_CAMERA_DISTANCE) : input.camDist;
    const cp = Math.cos(input.camPitch);
    const sp = Math.sin(input.camPitch);
    target.set(me.x, CHAR.eyeY, me.z);
    desired.set(me.x - sin * dist * cp, CHAR.eyeY + dist * sp, me.z - cos * dist * cp);
    let clear = cameraClearance(target.x, target.z, desired.x, desired.z, camColliders, camBounds);
    if (indoorCeiling !== undefined && desired.y > indoorCeiling) {
      clear = Math.min(clear, (indoorCeiling - target.y) / (desired.y - target.y));
    }
    clear = Math.max(clear, MIN_CAMERA_DISTANCE / dist);
    // 가릴 때는 즉시 당기고, 풀릴 때는 천천히 물러난다.
    state.clear = clear < state.clear ? clear : state.clear + (clear - state.clear) * Math.min(1, dt * 4);
    camera.position.lerpVectors(target, desired, state.clear);
    camera.lookAt(target);
    me.hidden = state.clear * dist <= HIDE_PLAYER_DISTANCE;
  };

  return (
    <>
      <CharacterCrowd characters={characters} onBeforeUpdate={step} />
      {/* 클릭 이동 목적지 표시 */}
      <mesh ref={marker} rotation-x={-Math.PI / 2} visible={false}>
        <ringGeometry args={[0.28, 0.4, 28]} />
        <meshBasicMaterial color="#ffffff" transparent opacity={0.85} depthWrite={false} />
      </mesh>
    </>
  );
}
