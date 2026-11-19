import { createHash, randomBytes } from 'node:crypto';
import { hash, verify } from '@node-rs/argon2';

/** Argon2id (OWASP 권장 최소값: 19 MiB, 2회, 병렬 1). @node-rs/argon2 의 기본 알고리즘이 Argon2id 다. */
const ARGON2 = { memoryCost: 19_456, timeCost: 2, parallelism: 1, outputLen: 32 } as const;

export const hashPassword = (password: string): Promise<string> => hash(password, ARGON2);

export async function verifyPassword(passwordHash: string, password: string): Promise<boolean> {
  try {
    return await verify(passwordHash, password);
  } catch {
    return false;
  }
}

// 없는 계정으로 로그인할 때도 비슷한 시간을 쓰도록 미리 만들어 두는 해시
let dummyHash: Promise<string> | undefined;
export async function burnPasswordCheck(password: string): Promise<void> {
  dummyHash ??= hashPassword(randomBytes(16).toString('hex'));
  await verifyPassword(await dummyHash, password);
}

/** 세션·재설정 토큰: 256비트 무작위 값 (base64url) */
export const randomToken = (): string => randomBytes(32).toString('base64url');
export const sha256Hex = (value: string): string => createHash('sha256').update(value).digest('hex');

/** URL 에 그대로 쓸 수 있는 무작위 문자열. bytes 는 3의 배수로 준다 (9바이트 → 12자). */
export const randomUrlSafe = (bytes: number): string => randomBytes(bytes).toString('base64url');
export const randomHex = (bytes: number): string => randomBytes(bytes).toString('hex');
