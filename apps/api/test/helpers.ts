import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { eq, sql } from 'drizzle-orm';
import sharp from 'sharp';
import { afterAll } from 'vitest';
import type { GalleryDto, UserDto, VideoCheckStatus } from '@gallery-town/shared';
import { createApp } from '../src/app';
import { db, pool } from '../src/db/client';
import { users } from '../src/db/schema';
import { resetAnalyticsCache } from '../src/analytics';
import { seedCategories } from '../src/db/seed';
import { env } from '../src/env';
import type { Mail, Mailer } from '../src/lib/mailer';
import { rateLimit } from '../src/lib/rateLimit';
import { createLocalStorage } from '../src/lib/storage';
import { databaseNameOf } from './testDb';

export const WEB_ORIGIN = 'http://localhost:5173';

/** 임시 디렉터리 Storage 와 메일을 모아 두는 Mailer 로 앱을 만든다. */
export function makeTestApp() {
  const uploadDir = mkdtempSync(path.join(tmpdir(), 'gallery-town-test-'));
  const mails: Mail[] = [];
  const mailer: Mailer = {
    async send(mail) {
      mails.push(mail);
    },
  };
  const storage = createLocalStorage(uploadDir);
  // YouTube 에 실제로 묻지 않는다: 영상 ID 마다 결과를 정해 두고(없으면 ok), 몇 번 물었는지 센다
  const videoStatus = new Map<string, VideoCheckStatus>();
  const videoLookups: string[] = [];
  const app = createApp({
    storage,
    mailer,
    videos: async (videoId) => {
      videoLookups.push(videoId);
      const status = videoStatus.get(videoId) ?? 'ok';
      return status === 'ok' ? { videoId, status, title: `영상 ${videoId}`, channel: '테스트 채널' } : { videoId, status };
    },
  });
  afterAll(async () => {
    await pool.end();
  });
  return { app, storage, uploadDir, mails, videoStatus, videoLookups };
}

export type TestApp = ReturnType<typeof makeTestApp>['app'];

/** 모든 테이블을 비우고 주제만 다시 넣는다. 테스트 DB 가 아니면 거부한다. */
export async function resetDb(): Promise<void> {
  const name = databaseNameOf(env.DATABASE_URL);
  if (!name.endsWith('_test')) throw new Error(`테스트 DB 가 아닌 곳을 비우려 했습니다: ${name}`);
  await db.execute(
    sql`truncate table users, auth_identities, sessions, password_reset_tokens, email_verification_tokens, categories, galleries, artworks, gallery_layouts, gallery_daily_stats, street_assignments, analytics_events, analytics_salts, artwork_daily_stats, site_daily_stats, recommend_daily_stats, artwork_reports, admin_actions, artwork_likes, comments, comment_reports, friendships, user_blocks, chat_reports, user_restrictions, pending_file_deletions, reserved_handles, carried_restrictions restart identity cascade`,
  );
  await seedCategories();
  rateLimit.reset();
  rateLimit.setEnabled(false);
  resetAnalyticsCache();
}

interface RequestOptions {
  json?: unknown;
  form?: FormData;
  headers?: Record<string, string>;
}

/** 쿠키를 기억하는 간단한 클라이언트 (브라우저 한 개에 해당). */
export class Client {
  cookies = new Map<string, string>();
  /** 마지막 응답의 Set-Cookie 원문 */
  lastSetCookies: string[] = [];

  constructor(readonly app: TestApp) {}

  async request(method: string, url: string, options: RequestOptions = {}): Promise<Response> {
    const headers = new Headers(options.headers);
    if (this.cookies.size > 0 && !headers.has('cookie')) {
      headers.set('cookie', [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; '));
    }
    let body: string | FormData | undefined;
    if (options.json !== undefined) {
      headers.set('content-type', 'application/json');
      body = JSON.stringify(options.json);
    } else if (options.form) {
      body = options.form;
    }
    const res = await this.app.request(url, { method, headers, body });
    this.lastSetCookies = res.headers.getSetCookie();
    for (const line of this.lastSetCookies) {
      const [pair = ''] = line.split(';');
      const eq = pair.indexOf('=');
      const name = pair.slice(0, eq).trim();
      const value = pair.slice(eq + 1).trim();
      if (value === '' || /max-age=0/i.test(line)) this.cookies.delete(name);
      else this.cookies.set(name, value);
    }
    return res;
  }

  get = (url: string, options?: RequestOptions) => this.request('GET', url, options);
  post = (url: string, json?: unknown, options?: RequestOptions) => this.request('POST', url, { ...options, json });
  patch = (url: string, json?: unknown, options?: RequestOptions) => this.request('PATCH', url, { ...options, json });
  put = (url: string, json?: unknown, options?: RequestOptions) => this.request('PUT', url, { ...options, json });
  delete = (url: string, options?: RequestOptions) => this.request('DELETE', url, options);

  async upload(galleryId: string, image: Uint8Array | Blob, fields: Record<string, string> = {}, filename = 'photo.png', type = 'image/png'): Promise<Response> {
    const form = new FormData();
    const blob = image instanceof Blob ? image : new Blob([image as Uint8Array<ArrayBuffer>], { type });
    form.set('image', blob, filename);
    for (const [k, v] of Object.entries({ title: '작품', ...fields })) form.set(k, v);
    return this.request('POST', `/api/galleries/${galleryId}/artworks`, { form });
  }
}

let userSeq = 0;
export const PASSWORD = 'correct-horse-battery';

/**
 * 가입까지 마친 클라이언트. 대부분의 테스트는 전시관을 만들어야 하므로 이메일 인증까지 끝난 상태로 돌려준다
 * (인증 흐름 자체는 auth.test.ts 가 메일의 링크로 검증한다). 인증 전 상태가 필요하면 verified: false.
 */
export async function signUp(app: TestApp, overrides: Record<string, unknown> = {}, options: { verified?: boolean } = {}): Promise<{ client: Client; user: UserDto; email: string }> {
  const client = new Client(app);
  const email = `user${++userSeq}-${Date.now()}@example.com`;
  const res = await client.post('/api/auth/signup', { email, password: PASSWORD, nickname: `회원${userSeq}`, ...overrides });
  if (res.status !== 201) throw new Error(`signup failed: ${res.status} ${await res.text()}`);
  let { user } = (await res.json()) as { user: UserDto };
  if (options.verified ?? true) {
    await db.update(users).set({ emailVerifiedAt: new Date() }).where(eq(users.id, user.id));
    user = { ...user, emailVerified: true };
  }
  return { client, user, email: user.email };
}

export const GALLERY_INPUT = {
  title: '나의 첫 전시관',
  description: '테스트 전시관입니다.',
  category: 'photo',
  interiorTheme: 'white',
  exterior: 'modern',
  exteriorColor: '#c5dff0',
  isPublic: true,
};

export async function createGallery(client: Client, overrides: Record<string, unknown> = {}): Promise<GalleryDto> {
  const res = await client.post('/api/galleries', { ...GALLERY_INPUT, ...overrides });
  if (res.status !== 201) throw new Error(`create gallery failed: ${res.status} ${await res.text()}`);
  return (await res.json()) as GalleryDto;
}

export function makeImage(format: 'jpeg' | 'png' | 'webp' = 'png', width = 64, height = 48): Promise<Buffer> {
  return sharp({ create: { width, height, channels: 3, background: { r: 200, g: 80, b: 40 } } })[format]().toBuffer();
}

export async function errorCode(res: Response): Promise<string> {
  const body = (await res.json()) as { error?: { code?: string; message?: string } };
  if (!body.error?.code || !body.error.message) throw new Error(`오류 본문 형식이 아닙니다: ${JSON.stringify(body)}`);
  return body.error.code;
}
