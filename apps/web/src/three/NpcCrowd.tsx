import { useEffect, useMemo, useRef } from 'react';
import type * as THREE from 'three';
import { CHAR } from '../game/characterDims';
import type { Waypoint } from '../game/layouts/common';
import { NpcSim } from '../game/npc/npcSim';
import { playerPosition } from '../game/playerState';
import { useQuality } from '../store';
import { CharacterCrowd } from './CharacterCrowd';
import { makeTextTexture } from './textTexture';

interface Props {
  waypoints: readonly Waypoint[];
  count: number;
  seed: number;
}


/** NPC 관람객 무리: 시뮬레이션(NpcSim)을 돌리고 캐릭터와 이름표를 그린다. */
export function NpcCrowd({ waypoints, count, seed }: Props) {
  const quality = useQuality();
  // 품질이 낮으면 NPC 수를 줄인다 (최소 2명).
  const shown = Math.max(Math.min(count, 2), Math.round(count * quality.npcScale));
  const sim = useMemo(() => new NpcSim(waypoints, shown, seed), [waypoints, shown, seed]);
  const labels = useRef<(THREE.Sprite | null)[]>([]);
  // 이 거리보다 먼 NPC 는 이름표를 생략한다 (팔다리 애니메이션도 같은 기준).
  const detailDistance = quality.characterDetailDistance;

  const labelTextures = useMemo(
    () =>
      sim.npcs.map((npc) =>
        makeTextTexture({
          // 실제 접속자와 혼동되지 않도록 항상 NPC 임을 표시한다.
          lines: [`${npc.name} · NPC`],
          width: 256,
          height: 64,
          fontSize: 30,
          color: '#ffffff',
          bg: 'rgba(24,30,40,0.6)',
          radius: 32,
        }),
      ),
    [sim],
  );
  useEffect(() => () => labelTextures.forEach((t) => t.dispose()), [labelTextures]);

  const update = (dt: number, camera: THREE.Camera) => {
    sim.update(dt);
    sim.npcs.forEach((npc, i) => {
      const label = labels.current[i];
      if (!label) return;
      const near = Math.hypot(npc.x - playerPosition.x, npc.z - playerPosition.z) < detailDistance;
      // 멀리 있거나 카메라에 바짝 붙은 이름표는 숨긴다.
      label.visible = near && Math.hypot(npc.x - camera.position.x, npc.z - camera.position.z) > 3;
      label.position.set(npc.x, CHAR.labelY, npc.z);
    });
  };

  return (
    <>
      <CharacterCrowd characters={sim.npcs} onBeforeUpdate={update} castShadows={quality.npcShadows} />
      {sim.npcs.map((npc, i) => (
        <sprite
          key={npc.id}
          ref={(s) => {
            labels.current[i] = s;
          }}
          scale={[1.1, 0.275, 1]}
        >
          <spriteMaterial map={labelTextures[i]} transparent depthWrite={false} toneMapped={false} />
        </sprite>
      ))}
    </>
  );
}
