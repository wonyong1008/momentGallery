// 개발 모드 전용 점검 도구: 장면 안의 글자 면(간판·안내판·명패)이 잘리거나 다른 물체에 가리지 않는지 본다.
// 브라우저 콘솔에서 `await __audit()` 로 부른다 (main.tsx 가 개발 모드에서만 연결한다. 배포 번들에는 들어가지 않는다).
//
// 방법: 글자 면마다 그 앞의 여러 자리(거리 × 좌우 각도 × 눈높이)에 눈을 두고, 글자 면 위의 점들로 광선을 쏜다.
// 글자 면에 닿기 전에 다른 물체에 맞으면 가린 것으로 센다. 캐릭터(움직인다)와 빛 번짐(반투명)은 가리는 물체로 치지 않는다.
import * as THREE from 'three';

export interface TextAuditOptions {
  /** 글자 면에서 눈까지의 거리(m) */
  dists?: number[];
  /** 정면에서 좌우로 벗어난 각도(도) */
  angles?: number[];
  /** 눈높이(m) */
  heights?: number[];
  /** 눈이 이 범위(걸어 다닐 수 있는 곳) 안에 있을 때만 센다 */
  inside?: { minX: number; maxX: number; minZ: number; maxZ: number };
  /** NPC 도 가리는 물체로 친다 (지금 서 있는 자리 기준). blockedBy 에 'NPC' 로 나온다. 기본은 환경만 본다 */
  npcs?: boolean;
}

export interface TextAuditEntry {
  /** 적힌 글자 (첫 줄) */
  text: string;
  position: [number, number, number];
  size: [number, number];
  /** 글자를 줄인 배율과 줄 수, 말줄임표로 잘렸는지 (three/textTexture.ts 가 남긴 값) */
  fit: { scale: number; subScale: number; rows: number; truncated: boolean } | null;
  /** 가린 광선의 비율(%) — 전체, 그리고 정면(각도 0)에서 */
  blockedPct: number | null;
  frontBlockedPct: number | null;
  /** 가린 물체별 광선 수 */
  blockedBy: Record<string, number>;
}

const materialOf = (mesh: THREE.Mesh): THREE.Material | undefined => (Array.isArray(mesh.material) ? mesh.material[0] : mesh.material);

function isShown(obj: THREE.Object3D): boolean {
  for (let o: THREE.Object3D | null = obj; o; o = o.parent) if (!o.visible) return false;
  return true;
}

/** three/NpcCrowd 가 그린 캐릭터인지 (그 무리를 감싼 그룹에 표시가 있다) */
function isNpc(obj: THREE.Object3D): boolean {
  for (let o: THREE.Object3D | null = obj; o; o = o.parent) if (o.userData.npc) return true;
  return false;
}

export function auditTexts(scene: THREE.Scene, opts: TextAuditOptions = {}): TextAuditEntry[] {
  scene.updateMatrixWorld(true);
  const texts: THREE.Mesh[] = [];
  const occluders: THREE.Mesh[] = [];
  scene.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh || !isShown(mesh)) return;
    const mat = materialOf(mesh) as (THREE.Material & { map?: THREE.Texture | null }) | undefined;
    if (!mat) return;
    // map 이 텍스처가 아닐 수 있다: 건물 양식이 바뀌어 재질의 map 속성이 빠지면 R3F 가 0 을 넣어 둔다 (그릴 때는 없는 것과 같다)
    if (mat.map?.userData?.fit) texts.push(mesh);
    // 깊이를 쓰지 않는 빛 번짐, 거의 투명한 것, 캐릭터(aMix 속성), 셰이더로 그리는 하늘·물은 가리는 물체로 치지 않는다.
    if (!mat.depthWrite || mat.blending !== THREE.NormalBlending || (mat.transparent && mat.opacity < 0.5)) return;
    if (mat.type === 'ShaderMaterial') return;
    if (mesh.geometry.getAttribute('aMix')) {
      // 캐릭터: 내 캐릭터는 치지 않는다. NPC 는 opts.npcs 를 켰을 때만 — 지금 서 있는 자리에서 글자를 가리는지 본다
      if (!opts.npcs || !isNpc(mesh)) return;
      // 움직이는 인스턴스 메시는 처음 계산해 둔 경계 구가 지금 위치와 달라 광선 검사에서 빠진다. 지금 위치로 다시 계산한다
      (mesh as unknown as THREE.InstancedMesh).computeBoundingSphere();
    }
    occluders.push(mesh);
  });

  const dists = opts.dists ?? [3, 6, 10];
  const angles = opts.angles ?? [-55, -30, 0, 30, 55];
  const heights = opts.heights ?? [1.6, 3.2];
  const ray = new THREE.Raycaster();
  const up = new THREE.Vector3(0, 1, 0);
  const pct = (n: number, total: number) => (total ? Math.round((n / total) * 1000) / 10 : null);

  return texts.map((mesh) => {
    const { width, height } = (mesh.geometry as THREE.PlaneGeometry).parameters;
    const center = new THREE.Vector3().setFromMatrixPosition(mesh.matrixWorld);
    const normal = new THREE.Vector3(0, 0, 1).transformDirection(mesh.matrixWorld);
    const others = occluders.filter((o) => o !== mesh);
    let rays = 0;
    let blocked = 0;
    let frontRays = 0;
    let frontBlocked = 0;
    const blockedBy: Record<string, number> = {};
    // 바닥에 눕힌 카드(꾸미기 모드)는 위에서 내려다보는 것이라 이 방법으로 재지 않는다.
    if (Math.abs(normal.y) < 0.9) {
      const forward = normal.clone().setY(0).normalize();
      for (const d of dists) {
        for (const a of angles) {
          for (const h of heights) {
            const dir = forward.clone().applyAxisAngle(up, (a * Math.PI) / 180);
            const eye = new THREE.Vector3(center.x + dir.x * d, h, center.z + dir.z * d);
            const box = opts.inside;
            if (box && (eye.x < box.minX || eye.x > box.maxX || eye.z < box.minZ || eye.z > box.maxZ)) continue;
            for (let ix = 0; ix < 11; ix++) {
              for (let iy = 0; iy < 5; iy++) {
                const target = new THREE.Vector3(((ix + 0.5) / 11 - 0.5) * width * 0.96, ((iy + 0.5) / 5 - 0.5) * height * 0.92, 0).applyMatrix4(mesh.matrixWorld);
                const toTarget = target.clone().sub(eye);
                const length = toTarget.length();
                ray.set(eye, toTarget.normalize());
                ray.near = 0.05;
                ray.far = length - 0.004;
                const hit = ray.intersectObjects(others, false)[0];
                rays++;
                if (a === 0) frontRays++;
                if (!hit) continue;
                blocked++;
                if (a === 0) frontBlocked++;
                const o = hit.object as THREE.Mesh;
                const m = materialOf(o) as THREE.Material & { color?: THREE.Color };
                const at = new THREE.Vector3().setFromMatrixPosition(o.matrixWorld);
                // NPC 는 따로 표시한다 (나무·화분 같은 다른 인스턴스 메시와 구분)
                const key = o.geometry.getAttribute('aMix')
                  ? 'NPC'
                  : `${o.geometry.type}${(o as unknown as THREE.InstancedMesh).isInstancedMesh ? '[inst]' : ''} #${m.color?.getHexString() ?? '-'} @${at.x.toFixed(1)},${at.y.toFixed(1)},${at.z.toFixed(1)}`;
                blockedBy[key] = (blockedBy[key] ?? 0) + 1;
              }
            }
          }
        }
      }
    }
    const lines = mesh.userData.text as string[] | undefined;
    return {
      text: lines?.[0] ?? '',
      position: [center.x, center.y, center.z].map((v) => Math.round(v * 100) / 100) as [number, number, number],
      size: [width, height],
      fit: (materialOf(mesh) as THREE.MeshBasicMaterial).map?.userData.fit ?? null,
      blockedPct: pct(blocked, rays),
      frontBlockedPct: pct(frontBlocked, frontRays),
      blockedBy,
    };
  });
}
