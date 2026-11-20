// 간판·안내판·명패에 글자를 앉히는 계산. 캔버스 없이 동작하는 순수 로직이다 (글자 폭을 재는 함수만 받는다).
// 글자가 판을 넘치면 말줄임표로 자르기 전에 먼저 줄을 나누고 크기를 줄인다.

/** 글자 폭을 재는 함수: 주어진 글자 크기(px)·굵기로 그렸을 때의 폭(px) */
export type MeasureText = (text: string, sizePx: number, bold: boolean) => number;

export interface TextLayoutOptions {
  lines: string[];
  /** 판의 크기(px) */
  width: number;
  height: number;
  /** 첫 줄 글자 크기(px). 나머지 줄은 subScale 배 */
  fontSize: number;
  subScale?: number;
  /** 첫 줄을 굵게 */
  bold?: boolean;
  /** 판 가장자리와 글자 사이의 여백(px) */
  padX?: number;
  padY?: number;
  /** 첫 줄이 길 때 나눌 수 있는 최대 줄 수 (기본 1 = 나누지 않음) */
  wrap?: number;
  /** 나머지 줄이 가장 작은 크기로도 넘칠 때, 한 줄을 나눌 수 있는 최대 줄 수 (기본 1) */
  wrapSub?: number;
  /** 이 배율보다 더 줄여야 하면 그때 말줄임표로 자른다 */
  minScale?: number;
}

export interface TextRow {
  text: string;
  /** 글자 크기(px) */
  size: number;
  bold: boolean;
  /** 첫 줄(제목)에서 나온 줄인지 */
  primary: boolean;
  /** 줄 가운데의 y (px, 위가 0) */
  y: number;
}

export interface TextLayout {
  rows: TextRow[];
  /** 첫 줄과 나머지 줄을 원래 크기에서 얼마나 줄였는지 (1 = 그대로) */
  scale: number;
  subScale: number;
  /** 다 줄여도 들어가지 않아 말줄임표로 자른 줄이 있다 */
  truncated: boolean;
}

/** 줄 높이 = 글자 크기 × 이 값 */
export const LINE_HEIGHT = 1.25;
const DEFAULT_MIN_SCALE = 0.6;

/**
 * 한 줄을 n 줄로 고르게 나눈다. 띄어쓰기에서 나누는 것을 먼저 찾고, 알맞은 자리에 띄어쓰기가 없으면 글자 사이에서 나눈다
 * (한글은 음절 사이 어디서 나눠도 읽을 수 있다).
 */
export function splitBalanced(text: string, n: number, measure: (t: string) => number): string[] {
  const chars = Array.from(text.trim());
  if (n <= 1 || chars.length < n * 2) return [chars.join('')];
  const total = measure(chars.join(''));
  const rows: string[] = [];
  let start = 0;
  for (let row = 0; row < n - 1; row++) {
    const want = (total * (row + 1)) / n;
    const lastStart = chars.length - (n - 1 - row);
    let best = -1;
    let bestScore = Infinity;
    for (let i = start + 1; i <= lastStart; i++) {
      const diff = Math.abs(measure(chars.slice(0, i).join('').trimEnd()) - want);
      // 띄어쓰기가 아닌 곳은 줄 폭의 1/3 만큼 손해로 친다: 낱말 가운데를 끊기보다 조금 치우치더라도 띄어쓰기에서 나눈다.
      const atSpace = chars[i] === ' ' || chars[i - 1] === ' ';
      const score = diff + (atSpace ? 0 : total / n / 3);
      if (score < bestScore) {
        bestScore = score;
        best = i;
      }
    }
    rows.push(chars.slice(start, best).join('').trim());
    start = best;
  }
  rows.push(chars.slice(start).join('').trim());
  return rows.filter((r) => r.length > 0);
}

/** 폭에 맞는 만큼 앞에서부터 줄을 채운다. 마지막 줄에 다 들어가지 않으면 그 줄만 말줄임표로 끝낸다 (마지막 수단) */
export function fillRows(text: string, rows: number, maxWidth: number, measure: (t: string) => number): string[] {
  const out: string[] = [];
  let rest = text.trim();
  for (let row = 0; row < rows && rest.length > 0; row++) {
    if (row === rows - 1 || measure(rest) <= maxWidth) {
      out.push(ellipsize(rest, maxWidth, measure));
      break;
    }
    const chars = Array.from(rest);
    let n = chars.length;
    while (n > 1 && measure(chars.slice(0, n).join('').trimEnd()) > maxWidth) n--;
    out.push(chars.slice(0, n).join('').trim());
    rest = chars.slice(n).join('').trim();
  }
  return out;
}

/** 폭에 맞을 때까지 뒤에서부터 잘라 말줄임표를 붙인다 (마지막 수단) */
export function ellipsize(text: string, maxWidth: number, measure: (t: string) => number): string {
  if (measure(text) <= maxWidth) return text;
  const chars = Array.from(text);
  while (chars.length > 1 && measure(`${chars.join('').trimEnd()}…`) > maxWidth) chars.pop();
  return `${chars.join('').trimEnd()}…`;
}

interface Candidate {
  primary: string[];
  /** 나머지 줄: 줄마다 나뉜 조각들 */
  subs: string[][];
  scale: number;
  subScale: number;
}

/**
 * 글자를 판 안에 앉힌다.
 * 1) 첫 줄은 필요하면 wrap 줄까지 나눈다 (글자가 가장 크게 남는 쪽을 고른다).
 * 2) 첫 줄과 나머지 줄을 각각 폭에 맞게 줄이고, 전체가 높이를 넘으면 함께 줄인다.
 * 3) minScale 아래로 내려가야 하면 그 크기에서 말줄임표로 자른다.
 */
export function layoutText(o: TextLayoutOptions, measure: MeasureText): TextLayout {
  const bold = o.bold !== false;
  const sub = o.fontSize * (o.subScale ?? 0.6);
  const padX = o.padX ?? 14;
  const padY = o.padY ?? Math.min(8, o.height * 0.08);
  const maxW = Math.max(1, o.width - padX * 2);
  const maxH = Math.max(1, o.height - padY * 2);
  const minScale = o.minScale ?? DEFAULT_MIN_SCALE;
  const [first = '', ...rest] = o.lines;
  const atBase = (t: string) => measure(t, o.fontSize, bold);
  const atSub = (t: string) => measure(t, sub, false);

  const fit = (primary: string[], subs: string[][]): Candidate => {
    const subRows = subs.flat();
    let scale = Math.min(1, maxW / Math.max(1, ...primary.map(atBase)));
    let subScale = subRows.length ? Math.min(1, maxW / Math.max(1, ...subRows.map(atSub))) : 1;
    const total = (primary.length * o.fontSize * scale + subRows.length * sub * subScale) * LINE_HEIGHT;
    if (total > maxH) {
      scale *= maxH / total;
      subScale *= maxH / total;
    }
    return { primary, subs, scale, subScale };
  };

  let best = fit(
    [first],
    rest.map((t) => [t]),
  );
  for (let n = 2; n <= (o.wrap ?? 1); n++) {
    // 이미 원래 크기로 들어가면 더 나눌 이유가 없다.
    if (best.scale >= 0.999) break;
    const candidate = fit(splitBalanced(first, n, atBase), best.subs);
    if (candidate.primary.length > best.primary.length && candidate.scale > best.scale * 1.05) best = candidate;
  }
  // 나머지 줄: 가장 작은 크기로도 넘치는 동안, 가장 긴 줄부터 나눠 본다.
  for (let guard = 0; guard < rest.length * ((o.wrapSub ?? 1) - 1) && best.subScale < minScale; guard++) {
    const widths = best.subs.map((rows) => Math.max(...rows.map(atSub)));
    const i = widths.indexOf(Math.max(...widths));
    if (best.subs[i].length >= (o.wrapSub ?? 1)) break;
    const subs = best.subs.map((rows, k) => (k === i ? splitBalanced(rest[i], rows.length + 1, atSub) : rows));
    const candidate = fit(best.primary, subs);
    if (candidate.subScale <= best.subScale) break;
    best = candidate;
  }

  let truncated = false;
  let { scale, subScale } = best;
  let { primary } = best;
  let subRows = best.subs.flat();
  if (scale < minScale) {
    scale = minScale;
    truncated = true;
  }
  if (subScale < minScale) {
    subScale = minScale;
    truncated = true;
  }
  if (truncated) {
    // 잘라야 하는 크기라도 높이는 넘지 않게 한다 (줄이 많아 높이가 모자란 경우).
    const total = (primary.length * o.fontSize * scale + subRows.length * sub * subScale) * LINE_HEIGHT;
    if (total > maxH) {
      scale *= maxH / total;
      subScale *= maxH / total;
    }
    // 앞에서부터 채우고 맨 끝만 말줄임표로 끝낸다 (줄마다 따로 자르면 가운데가 빠진다).
    primary = fillRows(first, primary.length, maxW, (t) => measure(t, o.fontSize * scale, bold));
    subRows = best.subs.flatMap((rows, i) => fillRows(rest[i], rows.length, maxW, (t) => measure(t, sub * subScale, false)));
  }

  const rows: TextRow[] = [
    ...primary.map((text) => ({ text, size: o.fontSize * scale, bold, primary: true, y: 0 })),
    ...subRows.map((text) => ({ text, size: sub * subScale, bold: false, primary: false, y: 0 })),
  ];
  const total = rows.reduce((sum, r) => sum + r.size * LINE_HEIGHT, 0);
  let y = (o.height - total) / 2;
  for (const r of rows) {
    r.y = y + (r.size * LINE_HEIGHT) / 2;
    y += r.size * LINE_HEIGHT;
  }
  return { rows, scale, subScale, truncated };
}
