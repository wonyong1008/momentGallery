// 캔버스에 글자를 그려 텍스처로 만든다.
// 웹폰트/3D 폰트 파일을 내려받지 않고 시스템 글꼴로 한글을 표시하기 위한 방법.
import * as THREE from 'three';

export interface TextTextureOptions {
  lines: string[];
  /** 캔버스 픽셀 크기 */
  width: number;
  height: number;
  color?: string;
  bg?: string | null;
  /** 첫 줄 글자 크기(px). 나머지 줄은 subScale 배 */
  fontSize?: number;
  subScale?: number;
  subColor?: string;
  radius?: number;
  border?: string | null;
  bold?: boolean;
}

const FONT = '"Pretendard", "Apple SD Gothic Neo", "Malgun Gothic", "Noto Sans KR", system-ui, sans-serif';

function fitText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let t = text;
  while (t.length > 1 && ctx.measureText(`${t}…`).width > maxWidth) t = t.slice(0, -1);
  return `${t}…`;
}

export function makeTextTexture(o: TextTextureOptions): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = o.width;
  canvas.height = o.height;
  const ctx = canvas.getContext('2d')!;
  const radius = o.radius ?? 0;

  if (o.bg) {
    ctx.fillStyle = o.bg;
    ctx.beginPath();
    ctx.roundRect(0, 0, o.width, o.height, radius);
    ctx.fill();
  }
  if (o.border) {
    ctx.strokeStyle = o.border;
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.roundRect(3, 3, o.width - 6, o.height - 6, Math.max(0, radius - 3));
    ctx.stroke();
  }

  const size = o.fontSize ?? Math.floor(o.height * 0.5);
  const sub = size * (o.subScale ?? 0.6);
  const heights = o.lines.map((_, i) => (i === 0 ? size : sub) * 1.25);
  const total = heights.reduce((a, b) => a + b, 0);
  let y = (o.height - total) / 2;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  o.lines.forEach((line, i) => {
    const px = i === 0 ? size : sub;
    ctx.font = `${i === 0 && o.bold !== false ? '700' : '500'} ${px}px ${FONT}`;
    ctx.fillStyle = i === 0 ? (o.color ?? '#222') : (o.subColor ?? o.color ?? '#222');
    ctx.fillText(fitText(ctx, line, o.width - 28), o.width / 2, y + heights[i] / 2);
    y += heights[i];
  });

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}
