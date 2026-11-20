import { useEffect, useMemo, useRef } from 'react';
import type * as THREE from 'three';
import { approachSeeThrough, seeThroughTarget } from '../game/cameraOcclusion';
import { CHAR } from '../game/characterDims';
import { NPC_LABEL_DISTANCE, NPC_VIEWING_LABEL_DISTANCE, npcCount } from '../game/npc/population';
import { NpcSim, type NpcStage } from '../game/npc/npcSim';
import { playerPosition } from '../game/playerState';
import { remotePoints } from '../net/presence';
import { useQuality } from '../store';
import { CharacterCrowd } from './CharacterCrowd';
import { makeTextTexture } from './textTexture';

interface Props {
  /** 장면의 배치 (game/layouts). 바뀌면 NPC 는 서 있던 곳에서 새 배치에 맞춰 움직인다 */
  stage: NpcStage;
  /** 품질 '높음' 기준 인원. 품질이 낮으면 줄어든다 */
  count: number;
  seed: number;
}

const NPC_MARK = { npc: true };

/**
 * NPC 머리 위에는 이름표를 그리지 않는다 (D-119) — 이름표는 실제 사람(내 캐릭터, 나중의 다른 접속자)의 것이다.
 * 개발 모드에서 주소에 `?npcLabels` 를 붙여 열면 식별용 이름표("이름 · NPC")를 띄운다. 배포 빌드에서는 이 값이 항상 false 라 코드째 빠진다.
 * NPC 인지는 언제나 객체의 `actor: 'npc'` 로 구분한다 (콘솔의 `__npc.npcs`).
 */
const DEBUG_LABELS = import.meta.env.DEV && typeof window !== 'undefined' && new URLSearchParams(window.location.search).has('npcLabels');

/** 앉았을 때 이름표가 내려오는 높이 (골반이 올라가는 만큼은 더한다) */
const labelHeight = (sit: number, seatY: number) => CHAR.labelY + (seatY + 0.075 - CHAR.hipY) * sit;

/**
 * NPC 관람객 무리: 시뮬레이션(NpcSim)을 돌리고 캐릭터를 그린다 (이름표는 개발용 식별 표시로만, 위의 DEBUG_LABELS).
 * 지금 보고 있는 장면의 NPC 만 브라우저에서 돌린다. 장면을 떠나면 시뮬레이션과 이름표 텍스처를 버린다.
 */
export function NpcCrowd({ stage, count, seed }: Props) {
  const quality = useQuality();
  const shown = npcCount(count, quality.npcScale);
  // 인원·시드가 같으면 시뮬레이션을 유지한다. 배치만 바뀐 경우(액자를 옮겨 저장)에는 NPC 가 제자리에서 이어서 움직인다.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const sim = useMemo(() => new NpcSim(stage, shown, seed), [shown, seed]);
  useEffect(() => sim.setStage(stage), [sim, stage]);
  // 개발 모드에서만: 콘솔·자동 검증에서 NPC 의 상태를 볼 수 있게 한다 (__npc.npcs)
  useEffect(() => {
    if (!import.meta.env.DEV) return;
    const w = window as unknown as { __npc?: NpcSim };
    w.__npc = sim;
    return () => {
      if (w.__npc === sim) delete w.__npc;
    };
  }, [sim]);
  const labels = useRef<(THREE.Sprite | null)[]>([]);
  /** 이름 → 이름표 텍스처. 전시관에서는 관람객이 바뀌므로 이름이 나올 때 만든다 */
  const textures = useRef(new Map<string, THREE.CanvasTexture>()).current;
  const shownName = useRef<string[]>([]);
  useEffect(
    () => () => {
      textures.forEach((t) => t.dispose());
      textures.clear();
      shownName.current = [];
    },
    [sim, textures],
  );
  // 이 거리보다 먼 NPC 는 드문드문 갱신한다 (팔다리 애니메이션을 생략하는 거리와 같다).
  const detailDistance = quality.characterDetailDistance;
  const labelDistance = Math.min(detailDistance, NPC_LABEL_DISTANCE[stage.kind]);
  const indoor = stage.kind === 'gallery';

  const labelTexture = (name: string) => {
    let t = textures.get(name);
    if (!t) {
      t = makeTextTexture({
        // 개발용 식별 표시: 항상 NPC 임을 함께 적는다.
        lines: [`${name} · NPC`],
        width: 256,
        height: 64,
        fontSize: 30,
        color: '#ffffff',
        bg: 'rgba(24,30,40,0.6)',
        radius: 32,
      });
      textures.set(name, t);
    }
    return t;
  };

  const update = (dt: number, camera: THREE.Camera) => {
    // 카메라 뒤에 있거나 먼 NPC 는 드문드문 갱신하고 서로 비키는 계산도 하지 않는다.
    const e = camera.matrixWorld.elements;
    const fx = -e[8];
    const fz = -e[10];
    for (const npc of sim.npcs) {
      const dx = npc.x - camera.position.x;
      const dz = npc.z - camera.position.z;
      const behind = dx * fx + dz * fz < -3;
      npc.far = behind || Math.hypot(npc.x - playerPosition.x, npc.z - playerPosition.z) > detailDistance;
      // 내 캐릭터를 가리고 서 있으면 옅게 (그리는 값만 — 시뮬레이션의 fade 는 건드리지 않는다)
      npc.seeThrough = behind ? 1 : approachSeeThrough(npc.seeThrough, seeThroughTarget(npc.x, npc.z, camera.position.x, camera.position.z, playerPosition.x, playerPosition.z), dt);
    }
    // 같은 전시관에 있는 다른 실제 사용자도 내 캐릭터처럼 비켜 걷는다 (전시관 밖에서는 빈 목록이다)
    sim.update(dt, playerPosition, remotePoints);
    if (!DEBUG_LABELS) return;
    sim.npcs.forEach((npc, i) => {
      const label = labels.current[i];
      if (!label) return;
      // 작품을 보고 있는 관람객의 이름표는 바로 곁에서만 보인다 (뒤에서 보면 이름표가 작품 위에 뜬다)
      const range = indoor && npc.state === 'LOOK_AT_ART' ? NPC_VIEWING_LABEL_DISTANCE : labelDistance;
      const near = !npc.hidden && npc.fade > 0.6 && Math.hypot(npc.x - playerPosition.x, npc.z - playerPosition.z) < range;
      // 멀리 있거나 카메라에 바짝 붙은 이름표는 숨긴다.
      label.visible = near && Math.hypot(npc.x - camera.position.x, npc.z - camera.position.z) > 3;
      if (!label.visible) return;
      if (shownName.current[i] !== npc.name) {
        shownName.current[i] = npc.name;
        const material = label.material as THREE.SpriteMaterial;
        material.map = labelTexture(npc.name);
        material.needsUpdate = true;
      }
      label.position.set(npc.x, labelHeight(npc.sit, npc.seatY), npc.z);
    });
  };

  return (
    <>
      {/* 점검 도구(dev/textAudit)가 NPC 를 내 캐릭터와 구분하는 표시 */}
      <group userData={NPC_MARK}>
        <CharacterCrowd characters={sim.npcs} onBeforeUpdate={update} castShadows={quality.npcShadows} />
      </group>
      {DEBUG_LABELS &&
        sim.npcs.map((npc, i) => (
          <sprite
            key={npc.id}
            ref={(s) => {
              labels.current[i] = s;
            }}
            visible={false}
            scale={[1.1, 0.275, 1]}
          >
            <spriteMaterial transparent depthWrite={false} toneMapped={false} />
          </sprite>
        ))}
    </>
  );
}
