import { useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { Canvas } from '@react-three/fiber';
import type * as THREE from 'three';
import type { AvatarCustomization } from '@gallery-town/shared';
import { gaitAmount, gaitPhaseRate } from '../game/gait';
import { CharacterCrowd, type CharacterState } from '../three/CharacterCrowd';
import { PLAYER_SKIN } from '../three/Player';

const WALK_PREVIEW_SPEED = 2.4;
/** 손을 떼고 이만큼 지나면 다시 천천히 돈다 (초) */
const AUTO_TURN_DELAY = 2.5;

interface Spin {
  yaw: number;
  /** 마지막으로 손으로 돌린 뒤 흐른 시간 */
  idle: number;
  dragging: boolean;
  lastX: number;
}

function Figure({ avatar, walking, spin }: { avatar: AvatarCustomization; walking: boolean; spin: Spin }) {
  const me = useRef<CharacterState>({ x: 0, z: 0, yaw: 0.45, phase: 0, stride: 0, gait: 0, bodyType: 'male', hairStyle: 'short', shirt: '', pants: '', skin: PLAYER_SKIN, hair: '', shoes: '' }).current;
  me.bodyType = avatar.bodyType;
  me.hairStyle = avatar.hairStyle;
  me.shirt = avatar.topColor;
  me.pants = avatar.pantsColor;
  me.hair = avatar.hairColor;
  me.shoes = avatar.shoesColor;
  const characters = useMemo(() => [me], [me]);

  const step = (dt: number, camera: THREE.Camera) => {
    if (!spin.dragging) {
      spin.idle += dt;
      if (spin.idle > AUTO_TURN_DELAY) spin.yaw += dt * 0.5;
    }
    me.yaw = spin.yaw;
    me.stride += ((walking ? 1 : 0) - me.stride) * Math.min(1, dt * 8);
    if (walking) me.phase += dt * gaitPhaseRate(WALK_PREVIEW_SPEED);
    me.gait = gaitAmount(WALK_PREVIEW_SPEED);
    camera.lookAt(0, 0.78, 0);
  };

  return <CharacterCrowd characters={characters} onBeforeUpdate={step} alwaysDetailed />;
}

/** 캐릭터 꾸미기 화면의 3D 미리보기. 게임 안의 캐릭터와 같은 모델을 그리고, 끌어서 돌려 볼 수 있다. */
export function AvatarPreview({ avatar }: { avatar: AvatarCustomization }) {
  const [walking, setWalking] = useState(false);
  const spin = useRef<Spin>({ yaw: 0.45, idle: 0, dragging: false, lastX: 0 }).current;

  const onDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    spin.dragging = true;
    spin.lastX = e.clientX;
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!spin.dragging) return;
    spin.yaw += (e.clientX - spin.lastX) * 0.012;
    spin.lastX = e.clientX;
    spin.idle = 0;
  };
  const onUp = () => {
    spin.dragging = false;
  };
  const turnTo = (yaw: number) => {
    spin.yaw = yaw;
    spin.idle = -30;
  };

  return (
    <div className="avatar-preview">
      <div className="avatar-stage" onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp} role="img" aria-label="캐릭터 미리보기. 끌어서 돌려 볼 수 있습니다.">
        <Canvas dpr={[1, 2]} camera={{ fov: 26, near: 0.1, far: 30, position: [0, 1.25, 4.6] }} gl={{ antialias: true, alpha: true }}>
          <hemisphereLight args={['#ffffff', '#c9b9a6', 1.7]} />
          <directionalLight position={[-2.5, 4, 3.5]} intensity={2.3} color="#fff3dc" />
          <mesh rotation-x={-Math.PI / 2} position-y={0.005}>
            <circleGeometry args={[0.46, 28]} />
            <meshBasicMaterial color="#000000" transparent opacity={0.16} depthWrite={false} />
          </mesh>
          <Figure avatar={avatar} walking={walking} spin={spin} />
        </Canvas>
      </div>
      <div className="avatar-views">
        <button type="button" onClick={() => turnTo(0)}>
          앞
        </button>
        <button type="button" onClick={() => turnTo(Math.PI / 2)}>
          옆
        </button>
        <button type="button" onClick={() => turnTo(Math.PI)}>
          뒤
        </button>
        <button type="button" aria-pressed={walking} className={walking ? 'selected' : undefined} onClick={() => setWalking((w) => !w)}>
          걷기
        </button>
      </div>
    </div>
  );
}
