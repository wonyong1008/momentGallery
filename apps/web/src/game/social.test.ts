import { describe, expect, it } from 'vitest';
import { COMMENT_RULES, commentIssue, commentStatusOf, normalizeCommentBody } from '@gallery-town/shared';
import { shortCount, timeAgo } from './timeAgo';

describe('댓글 글 다듬기 (서버와 화면이 같은 규칙)', () => {
  it('앞뒤 공백·줄 끝 공백을 떼고 빈 줄은 한 줄까지만 남긴다', () => {
    expect(normalizeCommentBody('  안녕하세요  \r\n\r\n\r\n\r\n잘 봤습니다 \n')).toBe('안녕하세요\n\n잘 봤습니다');
    expect(normalizeCommentBody('\r줄\r바꿈')).toBe('줄\n바꿈');
  });

  it('제어 문자와 보이지 않는 방향 문자를 뺀다', () => {
    expect(normalizeCommentBody('가\u0000나\u0007다\u200b라\u202e마\ufeff')).toBe('가나다라마');
    // 탭은 빈칸으로 바꾼다 (줄 끝의 것은 뗀다)
    expect(normalizeCommentBody('a\tb\t\nc')).toBe('a b\nc');
  });

  it('HTML 은 지우지 않는다 — 글자 그대로 두고 화면이 글자로만 그린다', () => {
    const html = '<script>alert(1)</script> <b>굵게</b> &amp;';
    expect(normalizeCommentBody(html)).toBe(html);
  });

  it('빈 글과 너무 긴 글을 가려낸다 (글자 수는 이모지도 한 글자)', () => {
    expect(commentIssue('')).toBeTruthy();
    expect(commentIssue(normalizeCommentBody('  \n \u200b '))).toBeTruthy();
    expect(commentIssue('가'.repeat(COMMENT_RULES.bodyMax))).toBeNull();
    expect(commentIssue('가'.repeat(COMMENT_RULES.bodyMax + 1))).toBeTruthy();
    expect(commentIssue('😀'.repeat(COMMENT_RULES.bodyMax))).toBeNull();
  });

  it('상태: 지운 글이 숨긴 글보다 앞선다', () => {
    expect(commentStatusOf({ deletedAt: null, moderation: 'none' })).toBe('visible');
    expect(commentStatusOf({ deletedAt: null, moderation: 'hidden' })).toBe('hidden');
    expect(commentStatusOf({ deletedAt: new Date(), moderation: 'hidden' })).toBe('deleted');
  });
});

describe('시각과 수 표시', () => {
  const now = Date.parse('2026-11-20T12:00:00.000Z');
  const ago = (ms: number) => new Date(now - ms).toISOString();
  it('지난 시간을 단위에 맞춰 보여 준다', () => {
    expect(timeAgo(ago(5_000), now)).toBe('방금');
    expect(timeAgo(ago(59_000), now)).toBe('방금');
    expect(timeAgo(ago(60_000), now)).toBe('1분 전');
    expect(timeAgo(ago(59 * 60_000), now)).toBe('59분 전');
    expect(timeAgo(ago(3 * 3600_000), now)).toBe('3시간 전');
    expect(timeAgo(ago(2 * 86_400_000), now)).toBe('2일 전');
    expect(timeAgo(ago(30 * 86_400_000), now)).toMatch(/^2026\.10\.\d\d$/);
  });
  it('시계가 어긋나 미래로 보이는 글은 방금, 잘못된 값은 빈 글자', () => {
    expect(timeAgo(ago(-30_000), now)).toBe('방금');
    expect(timeAgo('nope', now)).toBe('');
  });
  it('큰 수는 만 단위로 줄인다', () => {
    expect(shortCount(0)).toBe('0');
    expect(shortCount(1234)).toBe('1,234');
    expect(shortCount(12_345)).toBe('1.2만');
    expect(shortCount(1_234_567)).toBe('123만');
  });
});
