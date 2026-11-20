// packages/shared 의 공개 사용자 ID 규칙 (handle.ts, D-103)
import { describe, expect, it } from 'vitest';
import { handleIssue, handleQuery, normalizeHandle, RESERVED_HANDLES } from '@gallery-town/shared';

describe('공개 ID (@handle)', () => {
  it('앞뒤 공백과 맨 앞의 @ 를 떼고 소문자로 맞춘다', () => {
    expect(normalizeHandle('  @Mina_Photo ')).toBe('mina_photo');
    expect(normalizeHandle('@@abc')).toBe('abc');
  });

  it('영문 소문자로 시작하는 3~20자, 소문자·숫자·밑줄만, 예약어는 안 된다', () => {
    for (const ok of ['abc', 'mina_photo', 'a1_b2', 'z'.repeat(20)]) expect(handleIssue(ok), ok).toBeNull();
    for (const bad of ['ab', 'z'.repeat(21), '1abc', '_abc', 'mi-na', 'mi.na', 'mi na', '민아', 'Mina']) expect(handleIssue(bad), bad).not.toBeNull();
    for (const reserved of RESERVED_HANDLES) expect(handleIssue(reserved), reserved).not.toBeNull();
  });

  it('검색어: @ 를 떼고, 쓸 수 없는 글자가 있으면 검색하지 않는다', () => {
    expect(handleQuery('@MI')).toBe('mi');
    expect(handleQuery('%')).toBeNull();
    expect(handleQuery('')).toBeNull();
    expect(handleQuery('a b')).toBeNull();
  });
});
