import { mkdir, readFile, rm, rmdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

/** 업로드 파일 저장소. 지금은 로컬 디스크 구현만 있고, 이후 객체 저장소 구현으로 바꿔 끼운다. */
export interface Storage {
  put(key: string, bytes: Uint8Array, contentType: string): Promise<void>;
  /** 없으면 null */
  get(key: string): Promise<{ bytes: Buffer; contentType: string } | null>;
  /** 없는 키를 지워도 오류가 아니다 */
  delete(key: string): Promise<void>;
}

const CONTENT_TYPES: Record<string, string> = { '.webp': 'image/webp' };

/** 키는 소문자·숫자·`_`·`-` 로 된 경로 조각과 확장자만 허용한다 (`..`, 절대 경로, 역슬래시 불가). */
const KEY_PATTERN = /^[A-Za-z0-9_-]+(\/[A-Za-z0-9_-]+)*\.[a-z0-9]+$/;
export const isValidStorageKey = (key: string): boolean => key.length <= 200 && KEY_PATTERN.test(key);

export function createLocalStorage(rootDir: string): Storage {
  const root = path.resolve(rootDir);

  function resolveKey(key: string): string | null {
    if (!isValidStorageKey(key)) return null;
    const full = path.resolve(root, key);
    return full.startsWith(root + path.sep) ? full : null;
  }

  return {
    async put(key, bytes) {
      const full = resolveKey(key);
      if (!full) throw new Error(`잘못된 저장소 키: ${key}`);
      await mkdir(path.dirname(full), { recursive: true });
      // 같은 폴더의 마지막 파일을 지우며 폴더를 없애는 것과 겹치면 한 번 더 만든다
      await writeFile(full, bytes).catch(async (err: NodeJS.ErrnoException) => {
        if (err.code !== 'ENOENT') throw err;
        await mkdir(path.dirname(full), { recursive: true });
        await writeFile(full, bytes);
      });
    },
    async get(key) {
      const full = resolveKey(key);
      if (!full) return null;
      try {
        const bytes = await readFile(full);
        return { bytes, contentType: CONTENT_TYPES[path.extname(full)] ?? 'application/octet-stream' };
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === 'ENOENT' || (err as NodeJS.ErrnoException).code === 'EISDIR') return null;
        throw err;
      }
    },
    async delete(key) {
      const full = resolveKey(key);
      if (!full) return;
      await rm(full, { force: true });
      // 비게 된 폴더(이름이 전시관 ID)도 지운다 — 다른 파일이 있으면 그대로 둔다 (ENOTEMPTY 등은 무시)
      const dir = path.dirname(full);
      if (dir !== root) await rmdir(dir).catch(() => undefined);
    },
  };
}
