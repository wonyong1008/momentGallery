// 코드로 그려 만드는 재질 텍스처. 외부 이미지 파일 없이 바닥·벽·지붕에 질감을 준다.
// 무늬는 흰색~회색으로만 그리고 실제 색은 재질의 color 로 입히므로, 하나의 무늬를 여러 색에 재사용한다.
import * as THREE from 'three';
import { makeRng } from '../game/rng';

export type PatternKind = 'speckle' | 'grass' | 'tiles' | 'cobble' | 'planks' | 'shingles' | 'fabric' | 'plaster' | 'brick' | 'concrete' | 'stripes';

const sources = new Map<PatternKind, HTMLCanvasElement>();
const textures = new Map<string, THREE.Texture>();
let glow: THREE.Texture | null = null;

const gray = (v: number, a = 1) => `rgba(${v},${v},${v},${a})`;

function draw(kind: PatternKind): HTMLCanvasElement {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const rng = makeRng(kind.length * 977 + 13);
  const r = (min: number, max: number) => min + rng() * (max - min);
  ctx.fillStyle = gray(236);
  ctx.fillRect(0, 0, size, size);

  const speckle = (count: number, lo: number, hi: number, maxSize: number, alpha: number) => {
    for (let i = 0; i < count; i++) {
      ctx.fillStyle = gray(Math.round(r(lo, hi)), alpha);
      const s = r(1, maxSize);
      ctx.fillRect(r(0, size), r(0, size), s, s);
    }
  };

  if (kind === 'speckle') {
    speckle(2600, 205, 255, 3, 0.5);
  } else if (kind === 'grass') {
    speckle(1800, 190, 255, 5, 0.45);
    for (let i = 0; i < 1500; i++) {
      ctx.strokeStyle = gray(Math.round(r(175, 255)), 0.55);
      ctx.lineWidth = r(1, 2);
      const x = r(0, size);
      const y = r(0, size);
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + r(-3, 3), y - r(3, 9));
      ctx.stroke();
    }
  } else if (kind === 'cobble') {
    // 폭이 제각각인 돌을 줄 맞춰 깐 길바닥. 줄눈이 또렷하게 보인다.
    ctx.fillStyle = gray(150);
    ctx.fillRect(0, 0, size, size);
    const rows = 8;
    const h = size / rows;
    for (let row = 0; row < rows; row++) {
      let x = -r(0, 30);
      while (x < size) {
        const w = r(26, 52);
        const v = Math.round(r(205, 255));
        ctx.fillStyle = gray(v);
        ctx.beginPath();
        ctx.roundRect(x + 2, row * h + 2, w - 4, h - 4, 5);
        ctx.fill();
        // 돌 윗면의 밝은 쪽과 어두운 쪽
        ctx.fillStyle = gray(255, 0.35);
        ctx.fillRect(x + 4, row * h + 3, w - 8, 3);
        ctx.fillStyle = gray(120, 0.22);
        ctx.fillRect(x + 4, (row + 1) * h - 6, w - 8, 3);
        x += w;
      }
    }
    speckle(900, 190, 255, 3, 0.25);
  } else if (kind === 'tiles') {
    const n = 4;
    const t = size / n;
    for (let row = 0; row < n; row++) {
      for (let col = -1; col < n; col++) {
        const x = col * t + (row % 2 ? t / 2 : 0);
        ctx.fillStyle = gray(Math.round(r(226, 252)));
        ctx.beginPath();
        ctx.roundRect(x + 2, row * t + 2, t - 4, t - 4, 3);
        ctx.fill();
      }
    }
    speckle(1400, 190, 255, 3, 0.3);
    ctx.globalCompositeOperation = 'destination-over';
    ctx.fillStyle = gray(196);
    ctx.fillRect(0, 0, size, size);
    ctx.globalCompositeOperation = 'source-over';
  } else if (kind === 'plaster') {
    // 흙손 자국이 남은 회벽: 크고 흐릿한 얼룩을 겹친다.
    ctx.fillStyle = gray(222);
    ctx.fillRect(0, 0, size, size);
    for (let i = 0; i < 90; i++) {
      const x = r(0, size);
      const y = r(0, size);
      const rad = r(18, 70);
      const g = ctx.createRadialGradient(x, y, 0, x, y, rad);
      const v = Math.round(r(170, 255));
      g.addColorStop(0, gray(v, 0.3));
      g.addColorStop(1, gray(v, 0));
      ctx.fillStyle = g;
      ctx.fillRect(x - rad, y - rad, rad * 2, rad * 2);
    }
    speckle(1600, 180, 255, 2, 0.25);
  } else if (kind === 'brick') {
    ctx.fillStyle = gray(205);
    ctx.fillRect(0, 0, size, size);
    const rows = 8;
    const h = size / rows;
    const w = size / 4;
    for (let row = 0; row < rows; row++) {
      for (let col = -1; col < 5; col++) {
        const x = col * w + (row % 2 ? w / 2 : 0);
        ctx.fillStyle = gray(Math.round(r(150, 250)));
        ctx.fillRect(x + 2, row * h + 2, w - 4, h - 4);
        ctx.fillStyle = gray(90, 0.18);
        ctx.fillRect(x + 2, (row + 1) * h - 6, w - 4, 4);
      }
    }
    speckle(1800, 120, 255, 3, 0.2);
  } else if (kind === 'concrete') {
    ctx.fillStyle = gray(228);
    ctx.fillRect(0, 0, size, size);
    for (let i = 0; i < 40; i++) {
      const x = r(0, size);
      const y = r(0, size);
      const rad = r(30, 90);
      const g = ctx.createRadialGradient(x, y, 0, x, y, rad);
      const v = Math.round(r(190, 255));
      g.addColorStop(0, gray(v, 0.22));
      g.addColorStop(1, gray(v, 0));
      ctx.fillStyle = g;
      ctx.fillRect(x - rad, y - rad, rad * 2, rad * 2);
    }
    speckle(2200, 170, 255, 2, 0.3);
    // 거푸집 이음선과 폼타이 구멍
    ctx.fillStyle = gray(150, 0.5);
    ctx.fillRect(0, 0, size, 2);
    ctx.fillRect(0, 0, 2, size);
    for (const [hx, hy] of [[40, 40], [216, 40], [40, 216], [216, 216]]) {
      ctx.beginPath();
      ctx.arc(hx, hy, 5, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (kind === 'stripes') {
    // 엮은 조명 갓: 어두운 띠
    for (let i = 0; i < 8; i++) {
      ctx.fillStyle = i % 2 ? gray(255) : gray(40);
      ctx.fillRect(0, i * (size / 8), size, size / 8);
    }
  } else if (kind === 'planks') {
    const n = 6;
    const w = size / n;
    for (let i = 0; i < n; i++) {
      // 널마다 이음매 위치를 어긋나게 해서 길게 이어 붙인 마루처럼 보이게 한다.
      const joints = [0, r(60, 110), r(150, 200), size];
      for (let j = 0; j < joints.length - 1; j++) {
        ctx.fillStyle = gray(Math.round(r(226, 252)));
        ctx.fillRect(i * w, joints[j], w, joints[j + 1] - joints[j]);
        ctx.fillStyle = gray(150, 0.6);
        ctx.fillRect(i * w, joints[j], w, 1.5);
      }
      for (let g = 0; g < 16; g++) {
        ctx.strokeStyle = gray(Math.round(r(165, 225)), 0.45);
        ctx.lineWidth = r(0.5, 1.5);
        const x = i * w + r(3, w - 3);
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.bezierCurveTo(x + r(-4, 4), size * 0.33, x + r(-4, 4), size * 0.66, x + r(-2, 2), size);
        ctx.stroke();
      }
      ctx.fillStyle = gray(140, 0.7);
      ctx.fillRect(i * w, 0, 1.5, size);
    }
  } else if (kind === 'shingles') {
    const rows = 8;
    const h = size / rows;
    const w = size / 8;
    for (let row = 0; row < rows; row++) {
      const g = ctx.createLinearGradient(0, row * h, 0, (row + 1) * h);
      g.addColorStop(0, gray(250));
      g.addColorStop(0.8, gray(205));
      g.addColorStop(1, gray(140));
      ctx.fillStyle = g;
      ctx.fillRect(0, row * h, size, h);
      for (let col = -1; col < 9; col++) {
        const x = col * w + (row % 2 ? w / 2 : 0);
        ctx.fillStyle = gray(Math.round(r(150, 255)), 0.22);
        ctx.fillRect(x, row * h, w, h);
        ctx.fillStyle = gray(120, 0.8);
        ctx.fillRect(x, row * h, 2, h);
      }
    }
  } else {
    // fabric: 굵은 줄무늬 (차양)
    for (let i = 0; i < 8; i++) {
      ctx.fillStyle = i % 2 ? gray(255) : gray(205);
      ctx.fillRect(i * (size / 8), 0, size / 8, size);
    }
  }
  return canvas;
}

/** 무늬 텍스처. 같은 (종류, 반복 횟수) 조합은 한 번만 만들어 모든 장면에서 재사용한다. */
export function patternTexture(kind: PatternKind, repeatX = 1, repeatY = repeatX): THREE.Texture {
  const key = `${kind}:${repeatX}:${repeatY}`;
  let tex = textures.get(key);
  if (tex) return tex;
  let source = sources.get(kind);
  if (!source) {
    source = draw(kind);
    sources.set(kind, source);
  }
  tex = new THREE.CanvasTexture(source);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  textures.set(key, tex);
  return tex;
}

/** 가운데가 밝고 가장자리로 사라지는 원형 빛. 가로등 빛무리, 벽 조명, 구름에 쓴다. */
export function glowTexture(): THREE.Texture {
  if (glow) return glow;
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.35, 'rgba(255,255,255,0.55)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  glow = new THREE.CanvasTexture(canvas);
  glow.colorSpace = THREE.SRGBColorSpace;
  return glow;
}

// ── 사진 기반 재질 (CC0, docs/ASSET_LICENSES.md) ─────────
export type PhotoTextureName = 'wood_floor' | 'laminate_floor_02' | 'grey_plaster' | 'red_brick_03';

const photoSources = new Map<PhotoTextureName, { image: HTMLImageElement | null; waiting: ((img: HTMLImageElement) => void)[] }>();
const photoTextures = new Map<string, THREE.Texture>();

function loadPhoto(name: PhotoTextureName, onLoad: (img: HTMLImageElement) => void): void {
  let entry = photoSources.get(name);
  if (!entry) {
    const created = { image: null as HTMLImageElement | null, waiting: [] as ((img: HTMLImageElement) => void)[] };
    photoSources.set(name, created);
    entry = created;
    const img = new Image();
    img.onload = () => {
      created.image = img;
      created.waiting.splice(0).forEach((fn) => fn(img));
    };
    img.src = `/textures/${name}.jpg`;
  }
  if (entry.image) onLoad(entry.image);
  else entry.waiting.push(onLoad);
}

/**
 * 사진 재질 텍스처를 요청한다. 이미 받아 둔 것이면 바로 돌려주고, 아니면 null 을 돌려준 뒤
 * 준비되면 onReady 를 부른다. (그동안은 코드로 그린 무늬를 대신 쓴다.)
 */
export function photoTexture(name: PhotoTextureName, repeatX: number, repeatY: number, onReady: (tex: THREE.Texture) => void): THREE.Texture | null {
  const key = `${name}:${repeatX}:${repeatY}`;
  const cached = photoTextures.get(key);
  if (cached) return cached;
  loadPhoto(name, (img) => {
    let tex = photoTextures.get(key);
    if (!tex) {
      tex = new THREE.Texture(img);
      tex.wrapS = THREE.RepeatWrapping;
      tex.wrapT = THREE.RepeatWrapping;
      tex.repeat.set(repeatX, repeatY);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = 8;
      tex.needsUpdate = true;
      photoTextures.set(key, tex);
    }
    onReady(tex);
  });
  return photoTextures.get(key) ?? null;
}
