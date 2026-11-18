// 코드로 그려 만드는 재질 텍스처. 외부 이미지 파일 없이 바닥·벽·지붕에 질감을 준다.
// 무늬는 흰색~회색으로만 그리고 실제 색은 재질의 color 로 입히므로, 하나의 무늬를 여러 색에 재사용한다.
import * as THREE from 'three';
import { makeRng } from '../game/rng';

export type PatternKind = 'speckle' | 'grass' | 'tiles' | 'cobble' | 'planks' | 'shingles' | 'fabric';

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
  } else if (kind === 'tiles' || kind === 'cobble') {
    const n = kind === 'tiles' ? 4 : 6;
    const t = size / n;
    for (let row = 0; row < n; row++) {
      for (let col = -1; col < n; col++) {
        const x = col * t + (row % 2 ? t / 2 : 0);
        ctx.fillStyle = gray(Math.round(r(226, 252)));
        ctx.beginPath();
        ctx.roundRect(x + 2, row * t + 2, t - 4, t - 4, kind === 'cobble' ? 9 : 3);
        ctx.fill();
      }
    }
    speckle(1400, 190, 255, 3, 0.3);
    ctx.globalCompositeOperation = 'destination-over';
    ctx.fillStyle = gray(196);
    ctx.fillRect(0, 0, size, size);
    ctx.globalCompositeOperation = 'source-over';
  } else if (kind === 'planks') {
    const n = 5;
    const w = size / n;
    for (let i = 0; i < n; i++) {
      ctx.fillStyle = gray(Math.round(r(212, 250)));
      ctx.fillRect(i * w, 0, w, size);
      for (let g = 0; g < 14; g++) {
        ctx.strokeStyle = gray(Math.round(r(180, 225)), 0.5);
        ctx.lineWidth = r(0.5, 1.6);
        const x = i * w + r(3, w - 3);
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.bezierCurveTo(x + r(-4, 4), size * 0.33, x + r(-4, 4), size * 0.66, x + r(-2, 2), size);
        ctx.stroke();
      }
      ctx.fillStyle = gray(150);
      ctx.fillRect(i * w, 0, 2, size);
      const joint = r(20, size - 20);
      ctx.fillRect(i * w, joint, w, 2);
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
