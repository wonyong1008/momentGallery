// 환경 변수 읽기. 루트 .env 가 있으면 먼저 불러오고(이미 설정된 값은 덮어쓰지 않는다),
// 없으면 docker-compose.yml 의 개발용 기본값으로 동작한다.
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { parseTrustedProxies, setTrustedProxies } from './lib/clientIp';

export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

const dotenvPath = path.join(REPO_ROOT, '.env');
if (existsSync(dotenvPath)) process.loadEnvFile(dotenvPath);

/** 빈 문자열로 설정된 값은 없는 것으로 본다. */
const emptyToUndefined = (v: unknown) => (typeof v === 'string' && v.trim() === '' ? undefined : v);
const optional = <T extends z.ZodType>(schema: T) => z.preprocess(emptyToUndefined, schema.optional());

const schema = z.object({
  NODE_ENV: z.preprocess(emptyToUndefined, z.enum(['development', 'test', 'production']).default('development')),
  DATABASE_URL: z.preprocess(
    emptyToUndefined,
    z.string().regex(/^postgres(ql)?:\/\//, 'postgres:// 로 시작해야 합니다').default('postgres://gallery_town:gallery_town_dev@127.0.0.1:5432/gallery_town'),
  ),
  HOST: z.preprocess(emptyToUndefined, z.string().default('127.0.0.1')),
  PORT: z.preprocess(emptyToUndefined, z.coerce.number().int().min(1).max(65535).default(8787)),
  WEB_ORIGIN: z.preprocess(emptyToUndefined, z.string().default('http://localhost:5173,http://127.0.0.1:5173')),
  UPLOAD_DIR: z.preprocess(emptyToUndefined, z.string().default('apps/api/storage/uploads')),
  SMTP_HOST: optional(z.string()),
  SMTP_PORT: z.preprocess(emptyToUndefined, z.coerce.number().int().min(1).max(65535).default(1025)),
  MAIL_FROM: z.preprocess(emptyToUndefined, z.string().default('Gallery Town <no-reply@gallery-town.local>')),
  /**
   * 믿는 리버스 프록시의 주소·CIDR (쉼표로). 여기서 온 요청에서만 X-Forwarded-For 로 실제 클라이언트 주소를 정한다 (D-163).
   * 비워 두면(기본) 어떤 헤더도 믿지 않는다. 운영 예: Caddy 컨테이너의 고정 주소 `172.30.0.10`
   */
  TRUSTED_PROXIES: optional(z.string()),
  /**
   * 탈퇴한 회원의 이메일을 알아볼 수 없는 값(HMAC-SHA256)으로 바꿀 때 쓰는 비밀값 (D-175). DB 만 새어도 이메일 목록으로 맞춰 볼 수 없게
   * DB 밖에 둔다. 운영에서는 필수(32자 이상, `openssl rand -base64 48`). 바꾸면 이미 남긴 해시와 맞지 않게 된다(그 기간의 제재가 이어지지 않음)
   */
  ACCOUNT_HASH_SECRET: optional(z.string().min(32, '32자 이상이어야 합니다')),
});

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  const lines = parsed.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`).join('\n');
  throw new Error(`환경 변수 설정이 올바르지 않습니다:\n${lines}`);
}

const origins = parsed.data.WEB_ORIGIN.split(',').map((s) => s.trim().replace(/\/+$/, '')).filter(Boolean);
for (const origin of origins) {
  let ok = false;
  try {
    ok = new URL(origin).origin === origin;
  } catch {
    ok = false;
  }
  if (!ok) throw new Error(`환경 변수 설정이 올바르지 않습니다:\n  - WEB_ORIGIN: "${origin}" 은(는) 올바른 origin 이 아닙니다 (예: http://localhost:5173)`);
}
if (origins.length === 0) throw new Error('환경 변수 설정이 올바르지 않습니다:\n  - WEB_ORIGIN: 최소 한 개가 필요합니다');

// 믿는 프록시 목록은 한 번 읽어 둔다 (잘못된 값이면 서버를 띄우지 않는다)
try {
  setTrustedProxies(parseTrustedProxies(parsed.data.TRUSTED_PROXIES));
} catch (err) {
  throw new Error(`환경 변수 설정이 올바르지 않습니다:\n  - ${(err as Error).message}`);
}

if (parsed.data.NODE_ENV === 'production' && !parsed.data.ACCOUNT_HASH_SECRET) {
  throw new Error('환경 변수 설정이 올바르지 않습니다:\n  - ACCOUNT_HASH_SECRET: 운영에서는 필요합니다 (openssl rand -base64 48)');
}

export const env = {
  ...parsed.data,
  /** 개발·테스트에서는 고정된 자리표시자 (실제 비밀이 아님) */
  accountHashSecret: parsed.data.ACCOUNT_HASH_SECRET ?? 'gallery-town-development-only-account-hash-secret',
  isProduction: parsed.data.NODE_ENV === 'production',
  isTest: parsed.data.NODE_ENV === 'test',
  /** 상태 변경 요청을 허용하는 origin 목록 */
  webOrigins: origins,
  /** 메일 링크 등에 쓰는 대표 웹 주소 */
  primaryWebOrigin: origins[0]!,
  /**
   * 메일 링크의 주소: 요청이 온 출처가 허용 목록에 있으면 그 주소, 아니면 대표 주소.
   * 같은 Wi-Fi 의 휴대폰(http://192.168.x.x:5173)에서 가입해도 그 휴대폰에서 열리는 링크가 간다 (허용 목록 밖의 값은 쓰지 않는다)
   */
  linkOrigin: (requestOrigin: string | undefined): string => (requestOrigin && origins.includes(requestOrigin) ? requestOrigin : origins[0]!),
  uploadDir: path.resolve(REPO_ROOT, parsed.data.UPLOAD_DIR),
};
