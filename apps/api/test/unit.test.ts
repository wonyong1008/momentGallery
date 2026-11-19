// DB 없이 도는 순수 로직 테스트
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { rateLimit } from '../src/lib/rateLimit';
import { lowestFreeSlot, resolveSlots } from '../src/lib/slots';
import { createLocalStorage, isValidStorageKey } from '../src/lib/storage';

describe('slots', () => {
  it('lowestFreeSlot', () => {
    expect(lowestFreeSlot([])).toBe(0);
    expect(lowestFreeSlot([0, 1, 3])).toBe(2);
    expect(lowestFreeSlot([0, 1, 2, 3, 4, 5, 6, 7, 8, 9])).toBeNull();
  });

  it('resolveSlots 는 유효한 값은 두고 나머지를 빈 슬롯에 채운다', () => {
    expect(resolveSlots(['a', 'b', 'c'], { a: 2, b: 0, c: 1 })).toEqual({ a: 2, b: 0, c: 1 });
    expect(resolveSlots(['a', 'b', 'c'], {})).toEqual({ a: 0, b: 1, c: 2 });
    // 중복·범위 밖·숫자가 아닌 값·없는 작품
    expect(resolveSlots(['a', 'b', 'c', 'd'], { a: 1, b: 1, c: 42, d: '3', ghost: 0 })).toEqual({ a: 1, b: 0, c: 2, d: 3 });
    expect(resolveSlots(['toString'], {})).toEqual({ toString: 0 });
  });
});

describe('local storage', () => {
  it('키 형식을 벗어나면 받지 않는다', () => {
    expect(isValidStorageKey('galleries/g_abc-123/0123abcd.webp')).toBe(true);
    for (const key of ['', '../x.webp', 'a/../b.webp', '/etc/passwd', 'a\\b.webp', 'a//b.webp', 'a/b', 'a/.hidden', 'a/b.webp/', 'a/b.webp\0', 'a b.webp']) {
      expect(isValidStorageKey(key), key).toBe(false);
    }
  });

  it('저장소 밖의 파일은 읽거나 쓰거나 지우지 않는다', async () => {
    const base = mkdtempSync(path.join(tmpdir(), 'gallery-town-storage-'));
    const root = path.join(base, 'uploads');
    writeFileSync(path.join(base, 'secret.txt'), 'secret');
    const storage = createLocalStorage(root);

    await storage.put('galleries/g1/a.webp', Buffer.from('hello'), 'image/webp');
    expect((await storage.get('galleries/g1/a.webp'))?.bytes.toString()).toBe('hello');
    expect((await storage.get('galleries/g1/a.webp'))?.contentType).toBe('image/webp');
    expect(await storage.get('galleries/g1/missing.webp')).toBeNull();

    expect(await storage.get('../secret.txt')).toBeNull();
    await expect(storage.put('../evil.txt', Buffer.from('x'), 'text/plain')).rejects.toThrow();
    await storage.delete('../secret.txt');
    expect(await createLocalStorage(base).get('secret.txt')).not.toBeNull();

    await storage.delete('galleries/g1/a.webp');
    expect(await storage.get('galleries/g1/a.webp')).toBeNull();
    await storage.delete('galleries/g1/a.webp'); // 없는 키를 지워도 오류가 아니다
  });
});

describe('rateLimit', () => {
  it('창 안에서 한도를 넘으면 던지고, 창이 지나면 다시 받는다', async () => {
    rateLimit.reset();
    rateLimit.setEnabled(true);
    for (let i = 0; i < 3; i++) rateLimit.hit('k', 3, 30);
    expect(() => rateLimit.hit('k', 3, 30)).toThrow();
    rateLimit.hit('other', 3, 30); // 다른 키는 따로 센다
    await new Promise((r) => setTimeout(r, 40));
    rateLimit.hit('k', 3, 30);
    rateLimit.setEnabled(false);
    for (let i = 0; i < 10; i++) rateLimit.hit('k', 3, 30);
    rateLimit.reset();
  });
});
