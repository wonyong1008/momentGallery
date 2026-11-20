// 캔버스에 글자를 그려 텍스처로 만든다.
// 웹폰트/3D 폰트 파일을 내려받지 않고 시스템 글꼴로 한글을 표시하기 위한 방법.
import * as THREE from 'three';
import { layoutText } from '../game/textLayout';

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
  /** 판 가장자리와 글자 사이의 여백(px). 기본은 좌우 14 */
  padX?: number;
  padY?: number;
  /** 첫 줄이 길 때 나눌 수 있는 최대 줄 수 (기본 1). 넘치는 글자는 줄을 나누고 크기를 줄여 판 안에 넣는다 */
  wrap?: number;
  /** 나머지 줄이 가장 작은 크기로도 넘칠 때 한 줄을 나눌 수 있는 최대 줄 수 (기본 1) */
  wrapSub?: number;
}

const FONT = '"Pretendard", "Apple SD Gothic Neo", "Malgun Gothic", "Noto Sans KR", system-ui, sans-serif';
const fontOf = (px: number, bold: boolean) => `${bold ? '700' : '500'} ${px}px ${FONT}`;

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

  // 글자는 판을 넘지 않게 앉힌다: 줄 나누기 → 크기 줄이기 → (그래도 안 되면) 말줄임표. 계산은 game/textLayout.ts
  const padX = o.padX ?? 14;
  const layout = layoutText(
    { lines: o.lines, width: o.width, height: o.height, fontSize: o.fontSize ?? Math.floor(o.height * 0.5), subScale: o.subScale, bold: o.bold, padX, padY: o.padY, wrap: o.wrap, wrapSub: o.wrapSub },
    (text, px, bold) => {
      ctx.font = fontOf(px, bold);
      return ctx.measureText(text).width;
    },
  );
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (const row of layout.rows) {
    ctx.font = fontOf(row.size, row.bold);
    ctx.fillStyle = row.primary ? (o.color ?? '#222') : (o.subColor ?? o.color ?? '#222');
    // 마지막 인자(최대 폭)는 글꼴 차이로 계산이 조금 어긋났을 때의 안전장치다.
    ctx.fillText(row.text, o.width / 2, row.y, o.width - padX * 2);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  // 비스듬히 볼 때도 글자가 뭉개지지 않게 한다 (렌더러가 지원하는 값까지만 적용된다).
  tex.anisotropy = 8;
  // 점검용: 글자를 얼마나 줄였는지, 잘린 줄이 있는지 (개발 모드의 __audit() 가 읽는다)
  tex.userData.fit = { scale: Math.round(layout.scale * 100) / 100, subScale: Math.round(layout.subScale * 100) / 100, rows: layout.rows.length, truncated: layout.truncated };
  return tex;
}
