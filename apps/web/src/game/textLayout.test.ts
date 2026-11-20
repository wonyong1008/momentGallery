import { describe, expect, it } from 'vitest';
import { ellipsize, layoutText, LINE_HEIGHT, splitBalanced, type MeasureText } from './textLayout';

/** 시험용 글자 폭: 한글은 글자 크기만큼, 띄어쓰기는 0.3배, 그 밖(영문·숫자)은 0.6배 */
const measure: MeasureText = (text, size, bold) => {
  let em = 0;
  for (const ch of text) em += ch === ' ' ? 0.3 : /[ㄱ-힝]/.test(ch) ? 1 : 0.6;
  return em * size * (bold ? 1.04 : 1);
};
const widthOf = (rows: { text: string; size: number; bold: boolean }[]) => Math.max(...rows.map((r) => measure(r.text, r.size, r.bold)));

describe('layoutText', () => {
  it('들어가는 글자는 크기도 내용도 그대로 둔다', () => {
    const out = layoutText({ lines: ['작은 동물 사진전'], width: 845, height: 118, fontSize: 62 }, measure);
    expect(out.rows).toHaveLength(1);
    expect(out.rows[0]).toMatchObject({ text: '작은 동물 사진전', size: 62, bold: true });
    expect(out.scale).toBe(1);
    expect(out.truncated).toBe(false);
    // 세로 가운데
    expect(out.rows[0].y).toBeCloseTo(59, 5);
  });

  it('긴 줄은 자르지 않고 판 폭에 맞게 줄인다 (광장 안내판의 마지막 줄)', () => {
    const lines = ['Gallery Town', '아치를 지나면 주제별 전시 거리', '건물 문 앞에서 E 키로 입장', '걸어 다니는 관람객은 NPC 입니다'];
    // 고치기 전 안내판의 크기: 이 폭에서는 마지막 줄이 넘쳐 말줄임표로 잘렸다.
    const out = layoutText({ lines, width: 384, height: 205, fontSize: 58, subScale: 0.48 }, measure);
    expect(out.truncated).toBe(false);
    expect(out.rows.map((r) => r.text)).toEqual(lines);
    expect(out.subScale).toBeLessThan(1);
    expect(widthOf(out.rows)).toBeLessThanOrEqual(384 - 28 + 1e-6);
    // 나머지 줄은 모두 같은 크기로 줄어든다
    expect(new Set(out.rows.slice(1).map((r) => r.size)).size).toBe(1);
  });

  it('줄이 많아 높이를 넘으면 전체를 함께 줄여 판 안에 넣는다', () => {
    const out = layoutText({ lines: ['제목', '하나', '둘', '셋', '넷'], width: 400, height: 100, fontSize: 40, subScale: 0.6, padY: 6 }, measure);
    const total = out.rows.reduce((sum, r) => sum + r.size * LINE_HEIGHT, 0);
    expect(total).toBeLessThanOrEqual(100 - 12 + 1e-6);
    const first = out.rows[0];
    const last = out.rows[out.rows.length - 1];
    expect(first.y - (first.size * LINE_HEIGHT) / 2).toBeGreaterThanOrEqual(6 - 1e-6);
    expect(last.y + (last.size * LINE_HEIGHT) / 2).toBeLessThanOrEqual(100 - 6 + 1e-6);
  });

  it('전시관 이름이 길면 두 줄로 나눠 글자를 크게 유지한다', () => {
    const title = '우리 가족이 십 년 동안 다녀온 여행지의 풍경과 사람들'; // 제한(40자)에 가까운 제목
    const one = layoutText({ lines: [title], width: 845, height: 118, fontSize: 62 }, measure);
    const two = layoutText({ lines: [title], width: 845, height: 118, fontSize: 62, wrap: 2 }, measure);
    expect(two.rows).toHaveLength(2);
    expect(two.rows.map((r) => r.text).join(' ')).toBe(title);
    // 한 줄로는 가장 작은 크기에서도 넘쳐 잘리지만, 두 줄이면 더 큰 글자로 다 들어간다.
    expect(one.truncated).toBe(true);
    expect(two.truncated).toBe(false);
    expect(two.rows[0].size).toBeGreaterThan(one.rows[0].size);
    expect(widthOf(two.rows)).toBeLessThanOrEqual(845 - 28 + 1e-6);
    // 두 줄의 길이가 한쪽으로 쏠리지 않는다
    const [a, b] = two.rows.map((r) => measure(r.text, r.size, r.bold));
    expect(Math.min(a, b) / Math.max(a, b)).toBeGreaterThan(0.6);
  });

  it('짧은 제목은 wrap 을 허용해도 한 줄로 둔다', () => {
    const out = layoutText({ lines: ['고양이의 하루'], width: 845, height: 118, fontSize: 62, wrap: 2 }, measure);
    expect(out.rows).toHaveLength(1);
    expect(out.scale).toBe(1);
  });

  it('다 줄여도 안 들어갈 때만 말줄임표로 자르고, 그때도 판을 넘지 않는다', () => {
    const title = '가'.repeat(60); // 작품 제목 제한
    const out = layoutText({ lines: [title], width: 418, height: 79, fontSize: 38, wrap: 2, bold: false }, measure);
    expect(out.truncated).toBe(true);
    expect(out.rows.some((r) => r.text.endsWith('…'))).toBe(true);
    expect(widthOf(out.rows)).toBeLessThanOrEqual(418 - 28 + 1e-6);
    const total = out.rows.reduce((sum, r) => sum + r.size * LINE_HEIGHT, 0);
    expect(total).toBeLessThanOrEqual(79);
  });

  it('잘라야 할 때는 앞에서부터 채우고 맨 끝에만 말줄임표를 붙인다', () => {
    const title = '가나다라마바사아자차'.repeat(6);
    const out = layoutText({ lines: [title], width: 418, height: 79, fontSize: 38, wrap: 2, bold: false }, measure);
    expect(out.rows).toHaveLength(2);
    expect(out.rows[0].text.endsWith('…')).toBe(false);
    expect(out.rows[1].text.endsWith('…')).toBe(true);
    // 첫 줄과 둘째 줄이 원문의 앞부분을 끊김 없이 잇는다
    const shown = out.rows[0].text + out.rows[1].text.slice(0, -1);
    expect(title.startsWith(shown)).toBe(true);
  });

  it('낱말 가운데보다 띄어쓰기에서 줄을 나눈다', () => {
    const out = layoutText({ lines: ['우리 가족이 십 년 동안 다녀온 여행지의 풍경과 사람들 그리고 그 기억'], width: 845, height: 118, fontSize: 62, wrap: 2 }, measure);
    // 예전 규칙으로는 '…다녀온 여행 / 지의 풍경과…' 처럼 낱말 가운데가 끊겼다.
    expect(out.rows.map((r) => r.text)).toEqual(['우리 가족이 십 년 동안 다녀온 여행지의', '풍경과 사람들 그리고 그 기억']);
    expect(out.truncated).toBe(false);
  });

  it('나머지 줄이 가장 작은 크기로도 넘치면 그 줄을 나눈다 (입간판의 긴 별명)', () => {
    const lines = ['사진', '작품 10점', '스무글자짜리아주아주긴별명을쓰는사람'];
    const plain = layoutText({ lines, width: 160, height: 220, fontSize: 24, subScale: 0.72 }, measure);
    expect(plain.truncated).toBe(true);
    const out = layoutText({ lines, width: 160, height: 220, fontSize: 24, subScale: 0.72, wrapSub: 2 }, measure);
    expect(out.truncated).toBe(false);
    expect(out.rows).toHaveLength(4);
    expect(out.rows.slice(2).map((r) => r.text).join('')).toBe(lines[2]);
    expect(widthOf(out.rows)).toBeLessThanOrEqual(160 - 28 + 1e-6);
    // 짧은 별명은 나누지 않는다
    expect(layoutText({ lines: ['사진', '작품 10점', '운영자 전시관'], width: 160, height: 220, fontSize: 24, subScale: 0.72, wrapSub: 2 }, measure).rows).toHaveLength(3);
  });

  it('여백을 주면 그만큼 안쪽에 앉힌다', () => {
    const out = layoutText({ lines: ['걸어 다니는 관람객은 NPC 입니다'], width: 400, height: 80, fontSize: 40, padX: 40 }, measure);
    expect(widthOf(out.rows)).toBeLessThanOrEqual(320 + 1e-6);
  });
});

describe('splitBalanced', () => {
  const m = (t: string) => measure(t, 10, false);
  it('띄어쓰기에서 나눈다', () => {
    expect(splitBalanced('바다로 떠난 여행 사진 모음', 2, m)).toEqual(['바다로 떠난', '여행 사진 모음']);
  });
  it('띄어쓰기가 없으면 글자 사이에서 나눈다', () => {
    const rows = splitBalanced('가나다라마바사아자차', 2, m);
    expect(rows).toEqual(['가나다라마', '바사아자차']);
  });
  it('너무 짧으면 나누지 않는다', () => {
    expect(splitBalanced('가나', 2, m)).toEqual(['가나']);
  });
});

describe('ellipsize', () => {
  const m = (t: string) => measure(t, 10, false);
  it('폭에 맞으면 그대로, 넘으면 말줄임표를 붙여 폭 안으로', () => {
    expect(ellipsize('가나다', 100, m)).toBe('가나다');
    const cut = ellipsize('가나다라마바사', 40, m);
    expect(cut.endsWith('…')).toBe(true);
    expect(m(cut)).toBeLessThanOrEqual(40);
  });
});
