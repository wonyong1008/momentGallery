import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { REALTIME_RULES, followPose, type PresencePlayer } from '@gallery-town/shared';
import { approachSeeThrough, seeThroughTarget } from '../game/cameraOcclusion';
import { CHAR } from '../game/characterDims';
import { gaitAmount, gaitPhaseRate } from '../game/gait';
import { forgetRemote, presenceStats, remotePlayers, remotePoints, serverNow, usePresence, type RemotePlayer } from '../net/presence';
import { useQuality } from '../store';
import { playerPosition } from '../game/playerState';
import { CharacterCrowd, type CharacterState } from './CharacterCrowd';
import { PLAYER_SKIN } from './Player';
import { makeTextTexture } from './textTexture';

/** 이름표가 보이는 거리 (m): 카메라에 바짝 붙었거나 멀리 있으면 숨긴다 */
const LABEL_NEAR = 1.6;
const LABEL_FAR = 22;
/** 이름표 텍스처의 1px 이 차지하는 길이 (m) */
const LABEL_M_PER_PX = 1 / 230;
const LABEL_FONT = 28;

/** 다른 사람 한 명의 그리기 상태 (걸음 위상처럼 프레임 사이에 이어지는 값). 목록이 다시 만들어져도 유지한다 */
const states = new WeakMap<RemotePlayer, CharacterState>();
function stateOf(r: RemotePlayer): CharacterState {
  let s = states.get(r);
  if (!s) {
    const a = r.info.avatar;
    s = { x: r.info.x, z: r.info.z, yaw: r.info.yaw, phase: 0, stride: 0, gait: 0, bodyType: a.bodyType, hairStyle: a.hairStyle, shirt: a.topColor, pants: a.pantsColor, skin: PLAYER_SKIN, hair: a.hairColor, shoes: a.shoesColor, fade: r.fade };
    states.set(r, s);
  }
  return s;
}

/** 글자 폭의 어림값 (px): 한글·한자는 글자 크기만큼, 그 밖은 0.6배 */
const textWidth = (text: string, px: number) => [...text].reduce((w, ch) => w + (ch.codePointAt(0)! > 0x2e80 ? 1 : 0.6) * px, 0);

interface Label {
  key: string;
  texture: THREE.CanvasTexture;
  w: number;
  h: number;
}

/**
 * 이름표: 실제 사람에게만 붙는다 (NPC 에는 없다, D-119). 회원은 별명(공개 ID 가 있으면 아랫줄에 @아이디),
 * 손님은 서버가 정한 "손님 ####" 을 밝은 바탕에 — 회원의 이름표와 색이 달라, 별명을 "손님 …" 으로 지은 회원과도 헷갈리지 않는다.
 */
function makeLabel(p: PresencePlayer): Label {
  const guest = p.kind === 'guest';
  const lines = p.handle ? [p.name, `@${p.handle}`] : [p.name];
  const width = Math.round(Math.max(120, Math.min(440, Math.max(textWidth(p.name, LABEL_FONT), p.handle ? textWidth(`@${p.handle}`, LABEL_FONT * 0.72) : 0) + 48)));
  const height = lines.length > 1 ? 88 : 56;
  const texture = makeTextTexture({
    lines,
    width,
    height,
    fontSize: LABEL_FONT,
    subScale: 0.72,
    color: guest ? '#39424f' : '#ffffff',
    subColor: guest ? '#5b6573' : '#cfe3ff',
    bg: guest ? 'rgba(255,255,255,0.86)' : 'rgba(24,30,40,0.74)',
    radius: 26,
    padX: 18,
  });
  return { key: `${p.id}|${p.kind}|${p.name}|${p.handle ?? ''}`, texture, w: width * LABEL_M_PER_PX, h: height * LABEL_M_PER_PX };
}

/**
 * 같은 전시관에 들어와 있는 다른 실제 사용자들 (D-129~D-136). 서버가 알려 준 사람만 그린다 — NPC 는 three/NpcCrowd 가 따로 그린다.
 * 캐릭터는 내 캐릭터·NPC 와 같은 모델(CharacterCrowd)이라 몇 명이든 드로우콜이 늘지 않고, 이름표만 한 사람에 하나씩 든다.
 * 움직임은 조금 과거(0.2초)의 두 위치 사이를 이어 그린다. 사람이 들어오고 나갈 때만 React 가 다시 그리고, 걷는 동안에는 이 루프만 돈다.
 */
export function RemotePlayers() {
  const version = usePresence((s) => s.version);
  const quality = useQuality();
  // eslint-disable-next-line react-hooks/exhaustive-deps -- version: 들어오고 나간 사람이 있을 때만 목록을 다시 읽는다
  const list = useMemo(() => [...remotePlayers.values()], [version]);
  const characters = useMemo(() => list.map(stateOf), [list]);

  // 이름표 텍스처: 사람마다 하나. 나간 사람의 것은 버린다
  const cache = useRef(new Map<string, Label>()).current;
  const labels = useMemo(() => {
    const next = new Map<string, Label>();
    const out = list.map((r) => {
      const key = `${r.info.id}|${r.info.kind}|${r.info.name}|${r.info.handle ?? ''}`;
      const label = cache.get(key) ?? makeLabel(r.info);
      next.set(key, label);
      return label;
    });
    for (const [key, label] of cache) if (!next.has(key)) label.texture.dispose();
    cache.clear();
    next.forEach((label, key) => cache.set(key, label));
    return out;
  }, [list, cache]);
  useEffect(
    () => () => {
      cache.forEach((label) => label.texture.dispose());
      cache.clear();
      remotePoints.length = 0;
      presenceStats.shown = 0;
    },
    [cache],
  );
  // 아무도 없으면 그리기 루프가 돌지 않으므로 측정값을 여기서 비운다
  useEffect(() => {
    if (list.length === 0) presenceStats.shown = 0;
  }, [list]);
  const sprites = useRef<(THREE.Sprite | null)[]>([]);
  // 이름표는 캐릭터의 팔다리를 그리는 거리 안에서만 (품질이 낮으면 가까이서만)
  const labelFar = Math.min(LABEL_FAR, quality.characterDetailDistance);

  /** 사람마다의 카메라까지 거리와, 이번 프레임에 그릴지 (가까운 순서로 remoteMax 명·remoteDistance 안) */
  const dist = useRef<number[]>([]).current;
  const order = useRef<number[]>([]).current;
  const shown = useRef<boolean[]>([]).current;

  const update = (dt: number, camera: THREE.Camera) => {
    const at = serverNow() - REALTIME_RULES.interpolationDelayMs;
    let gone: string[] | null = null;
    let points = 0;
    for (let i = 0; i < list.length; i++) {
      const r = list[i]!;
      const s = characters[i]!;
      const pose = r.track.at(at);
      // 걸어서 올 수 없는 곳으로 옮겨졌으면 미끄러지지 않고 그 자리에 다시 나타난다
      if (pose.teleported) r.fade = 0;
      // 받은 모습을 부드럽게 따라간다: 메시지가 늦게 몰려 와도 그리는 자리는 튀지 않는다 (D-143)
      followPose(s, pose, dt);
      const moving = pose.speed > 0.25;
      if (moving) s.phase += dt * gaitPhaseRate(pose.speed);
      s.gait = (s.gait ?? 0) + (gaitAmount(pose.speed) - (s.gait ?? 0)) * Math.min(1, dt * 6);
      s.stride += ((moving ? 1 : 0) - s.stride) * Math.min(1, dt * 10);
      // 들어올 때 나타나고 나갈 때 사라진다
      r.fade = Math.max(0, Math.min(1, r.fade + ((r.leaving ? -1 : 1) * dt) / REALTIME_RULES.fadeSeconds));
      s.fade = r.fade;
      // 외형은 그 사람이 바꾸면 따라 바뀐다 (인스턴스 값만 갱신된다)
      const a = r.info.avatar;
      s.bodyType = a.bodyType;
      s.hairStyle = a.hairStyle;
      s.shirt = a.topColor;
      s.pants = a.pantsColor;
      s.hair = a.hairColor;
      s.shoes = a.shoesColor;

      if (r.leaving && r.fade <= 0) (gone ??= []).push(r.info.id);
      else if (!r.leaving) {
        // NPC 가 비켜 걷도록 지금 그려지는 자리를 알려 둔다 (객체를 다시 쓴다)
        const p = (remotePoints[points] ??= { x: 0, z: 0 });
        p.x = s.x;
        p.z = s.z;
        points++;
      }

      dist[i] = Math.hypot(s.x - camera.position.x, s.z - camera.position.z);
      // 내 캐릭터를 가리고 서 있으면 옅게 (위치는 그대로)
      s.seeThrough = approachSeeThrough(s.seeThrough, seeThroughTarget(s.x, s.z, camera.position.x, camera.position.z, playerPosition.x, playerPosition.z), dt);
    }
    remotePoints.length = points;

    // 한 화면에 그리는 사람을 줄인다 (D-142): 가까운 순서로 remoteMax 명, remoteDistance 안의 사람만. 화면 밖은 CharacterCrowd 가 건너뛴다
    const n = list.length;
    order.length = n;
    for (let i = 0; i < n; i++) order[i] = i;
    if (n > quality.remoteMax) order.sort((a, b) => dist[a]! - dist[b]!);
    let drawn = 0;
    for (let k = 0; k < n; k++) {
      const i = order[k]!;
      shown[i] = k < quality.remoteMax && dist[i]! < quality.remoteDistance;
      if (shown[i]) drawn++;
    }
    presenceStats.shown = drawn;
    for (let i = 0; i < n; i++) {
      const r = list[i]!;
      const s = characters[i]!;
      s.hidden = !shown[i];
      const sprite = sprites.current[i];
      if (!sprite) continue;
      const d = dist[i]!;
      // 내 캐릭터를 가리고 있어 옅게 그리는 동안에는 이름표도 내 캐릭터 위에 겹치므로 감춘다
      sprite.visible = shown[i]! && r.fade > 0.05 && (s.seeThrough ?? 1) > 0.6 && d > LABEL_NEAR && d < labelFar;
      if (sprite.visible) {
        sprite.position.set(s.x, CHAR.labelY + labels[i]!.h / 2 - 0.1, s.z);
        (sprite.material as THREE.SpriteMaterial).opacity = r.fade;
      }
    }
    // 다 사라진 사람을 목록에서 뺀다 (목록이 바뀌어 한 번 다시 그려진다)
    gone?.forEach(forgetRemote);
  };

  if (list.length === 0) return null;
  return (
    <>
      <CharacterCrowd key={list.length} characters={characters} onBeforeUpdate={update} castShadows={quality.npcShadows} />
      {labels.map((label, i) => (
        <sprite
          key={label.key}
          ref={(s) => {
            sprites.current[i] = s;
          }}
          visible={false}
          scale={[label.w, label.h, 1]}
        >
          {/* 깊이 검사는 그대로 둔다: 벽·기둥 뒤의 이름표가 비쳐 보이지 않는다 (D-068) */}
          <spriteMaterial map={label.texture} transparent depthWrite={false} toneMapped={false} />
        </sprite>
      ))}
    </>
  );
}
