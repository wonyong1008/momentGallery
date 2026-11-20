import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { eq } from 'drizzle-orm';
import sharp from 'sharp';
import { beforeEach, describe, expect, it } from 'vitest';
import { LIMITS, type ArtworkDto, type GalleryDto } from '@gallery-town/shared';
import { db } from '../src/db/client';
import { artworks, galleryLayouts } from '../src/db/schema';
import { Client, createGallery, errorCode, makeImage, makeTestApp, resetDb, signUp } from './helpers';

const { app, uploadDir } = makeTestApp();

beforeEach(resetDb);

const getGallery = async (client: Client, id: string) => (await (await client.get(`/api/galleries/${id}`)).json()) as GalleryDto;
const storedFiles = (galleryId: string) => {
  const dir = path.join(uploadDir, 'galleries', galleryId);
  return existsSync(dir) ? readdirSync(dir) : [];
};
const keyOf = (artwork: ArtworkDto) => artwork.imageUrl.replace('/api/files/', '');
const storedPath = (artwork: ArtworkDto) => path.join(uploadDir, keyOf(artwork));

async function setup(overrides: Record<string, unknown> = {}) {
  const owner = await signUp(app);
  const gallery = await createGallery(owner.client, overrides);
  return { owner: owner.client, gallery };
}

async function uploadOk(client: Client, galleryId: string, fields: Record<string, string> = {}): Promise<ArtworkDto> {
  const res = await client.upload(galleryId, await makeImage('png'), fields);
  if (res.status !== 201) throw new Error(`upload failed: ${res.status} ${await res.text()}`);
  return (await res.json()) as ArtworkDto;
}

describe('작품 올리기', () => {
  it.each(['jpeg', 'png', 'webp'] as const)('%s 이미지를 올리면 WebP 로 저장되고 파일 주소로 받을 수 있다', async (format) => {
    const { owner, gallery } = await setup();
    const res = await owner.upload(gallery.id, await makeImage(format, 320, 200), { title: '  첫 작품 ', description: '설명' }, `photo.${format}`, `image/${format}`);
    expect(res.status).toBe(201);
    const artwork = (await res.json()) as ArtworkDto;
    expect(artwork).toEqual({
      id: expect.stringMatching(/^a_[A-Za-z0-9_-]{16}$/),
      title: '첫 작품',
      description: '설명',
      // 올린 사진은 유형이 photo 다 (영상 작품은 youtube, D-121)
      kind: 'photo',
      imageUrl: expect.stringMatching(new RegExp(`^/api/files/galleries/${gallery.id}/[0-9a-f]{32}\\.webp$`)),
      slot: 0,
      sortOrder: 0,
      // 주인에게 주는 응답에는 공개 상태가 함께 온다 (D-106)
      status: 'active',
      moderationReason: null,
    });

    const file = await new Client(app).get(artwork.imageUrl);
    expect(file.status).toBe(200);
    expect(file.headers.get('content-type')).toBe('image/webp');
    // 숨기면 바로 막혀야 하므로 오래 캐시하지 않고 쓸 때마다 확인한다 (D-111)
    expect(file.headers.get('cache-control')).toBe('public, no-cache');
    expect(file.headers.get('etag')).toBeTruthy();
    expect(file.headers.get('x-content-type-options')).toBe('nosniff');
    const meta = await sharp(Buffer.from(await file.arrayBuffer())).metadata();
    expect(meta).toMatchObject({ format: 'webp', width: 320, height: 200 });

    const fetched = await getGallery(owner, gallery.id);
    expect(fetched.artworks).toEqual([artwork]);
    // 다른 사람에게는 상태 필드 없이 간다
    const seen = (await (await new Client(app).get(`/api/galleries/${gallery.id}`)).json()) as GalleryDto;
    const { status: _s, moderationReason: _m, ...publicArtwork } = artwork;
    expect(seen.artworks).toEqual([publicArtwork]);
    expect(fetched.coverImageUrl).toBe(artwork.imageUrl);
    expect(fetched.layout).toEqual({ version: 1, slots: { [artwork.id]: 0 } });
    expect((await (await owner.get(`/api/galleries/${gallery.id}/artworks`)).json()) as unknown).toEqual({ artworks: [artwork] });
  });

  it('EXIF·GPS 를 지우고 방향을 픽셀에 반영한다', async () => {
    const { owner, gallery } = await setup();
    const original = await sharp({ create: { width: 400, height: 200, channels: 3, background: { r: 10, g: 120, b: 200 } } })
      .jpeg()
      .withExif({
        IFD0: { Copyright: 'secret-owner-name', Make: 'TestCam' },
        IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '37/1 33/1 59/1', GPSLongitudeRef: 'E', GPSLongitude: '126/1 58/1 40/1' },
      })
      .withMetadata({ orientation: 6 })
      .toBuffer();
    const before = await sharp(original).metadata();
    expect(before.exif).toBeDefined();
    expect(before.orientation).toBe(6);
    expect(original.includes('secret-owner-name')).toBe(true);

    const res = await owner.upload(gallery.id, original, {}, 'IMG_0001.JPG', 'image/jpeg');
    expect(res.status).toBe(201);
    const artwork = (await res.json()) as ArtworkDto;

    const stored = await sharp(storedPath(artwork)).metadata();
    expect(stored.format).toBe('webp');
    expect(stored.exif).toBeUndefined();
    expect(stored.xmp).toBeUndefined();
    expect(stored.icc).toBeUndefined();
    expect(stored.orientation).toBeUndefined();
    // 방향 6(시계 방향 90도)이 적용되어 가로·세로가 바뀐다
    expect([stored.width, stored.height]).toEqual([200, 400]);
    const served = Buffer.from(await (await owner.get(artwork.imageUrl)).arrayBuffer());
    expect(served.includes('secret-owner-name')).toBe(false);
    expect(served.includes('TestCam')).toBe(false);
    expect(served.includes('Exif')).toBe(false);
  });

  it('긴 변이 imageMaxEdge 를 넘으면 줄인다', async () => {
    const { owner, gallery } = await setup();
    const res = await owner.upload(gallery.id, await makeImage('jpeg', 3200, 1000));
    expect(res.status).toBe(201);
    const stored = await sharp(storedPath((await res.json()) as ArtworkDto)).metadata();
    expect([stored.width, stored.height]).toEqual([LIMITS.imageMaxEdge, 500]);
  });

  it('이미지가 아닌 파일은 이름·Content-Type 을 속여도 415', async () => {
    const { owner, gallery } = await setup();
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><script>alert(1)</script><rect width="10" height="10"/></svg>');
    const gif = await sharp({ create: { width: 8, height: 8, channels: 3, background: '#fff' } }).gif().toBuffer();
    const pngHeaderOnly = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('not really a png')]);
    for (const bytes of [svg, Buffer.from('just some text, definitely not an image'), gif, pngHeaderOnly, Buffer.alloc(0)]) {
      const res = await owner.upload(gallery.id, bytes, {}, 'photo.png', 'image/png');
      expect(res.status).toBe(415);
      expect(await errorCode(res)).toBe('UNSUPPORTED_MEDIA_TYPE');
    }
    expect(await db.$count(artworks)).toBe(0);
    expect(storedFiles(gallery.id)).toEqual([]);
  });

  it('uploadMaxBytes 를 넘으면 413', async () => {
    const { owner, gallery } = await setup();
    // 파일만 한도를 1바이트 넘는 경우와, 본문 전체가 한도를 크게 넘는 경우
    for (const size of [LIMITS.uploadMaxBytes + 1, LIMITS.uploadMaxBytes + 2 * 1024 * 1024]) {
      const res = await owner.upload(gallery.id, new Uint8Array(size));
      expect(res.status).toBe(413);
      expect(await errorCode(res)).toBe('PAYLOAD_TOO_LARGE');
    }
    // Content-Length 로 미리 알 수 있는 경우
    const declared = await app.request(`/api/galleries/${gallery.id}/artworks`, {
      method: 'POST',
      headers: { cookie: `gt_session=${owner.cookies.get('gt_session')}`, 'content-type': 'multipart/form-data; boundary=x', 'content-length': String(LIMITS.uploadMaxBytes * 2) },
      body: '--x--',
    });
    expect(declared.status).toBe(413);
    expect(await db.$count(artworks)).toBe(0);
    expect(storedFiles(gallery.id)).toEqual([]);
  });

  it('JSON 요청 본문은 64KB 를 넘으면 413', async () => {
    const { owner, gallery } = await setup();
    const res = await owner.patch(`/api/galleries/${gallery.id}`, { description: 'x'.repeat(100_000) });
    expect(res.status).toBe(413);
    expect(await errorCode(res)).toBe('PAYLOAD_TOO_LARGE');
  });

  it('11번째 작품은 409 ARTWORK_LIMIT 이고 파일도 남지 않는다', async () => {
    const { owner, gallery } = await setup();
    const image = await makeImage('png');
    for (let i = 0; i < LIMITS.artworksPerGallery; i++) {
      expect((await owner.upload(gallery.id, image, { title: `작품 ${i + 1}` })).status).toBe(201);
    }
    const res = await owner.upload(gallery.id, image, { title: '하나 더' });
    expect(res.status).toBe(409);
    expect(await errorCode(res)).toBe('ARTWORK_LIMIT');
    expect(await db.$count(artworks)).toBe(LIMITS.artworksPerGallery);
    expect(storedFiles(gallery.id)).toHaveLength(LIMITS.artworksPerGallery);

    const full = await getGallery(owner, gallery.id);
    expect(full.artworks.map((a) => a.slot)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(full.artworks.map((a) => a.sortOrder)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
  });

  it('동시에 올려도 한도와 슬롯이 어긋나지 않는다', async () => {
    const { owner, gallery } = await setup();
    const image = await makeImage('png');
    const results = await Promise.all(Array.from({ length: 13 }, (_, i) => owner.upload(gallery.id, image, { title: `작품 ${i}` })));
    expect(results.filter((r) => r.status === 201)).toHaveLength(LIMITS.artworksPerGallery);
    expect(results.filter((r) => r.status === 409)).toHaveLength(3);
    const full = await getGallery(owner, gallery.id);
    expect(full.artworks.map((a) => a.slot).sort((a, b) => a - b)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(storedFiles(gallery.id)).toHaveLength(LIMITS.artworksPerGallery);
  });

  it('제목이 없거나 image 필드가 없으면 400', async () => {
    const { owner, gallery } = await setup();
    const image = await makeImage('png');
    expect((await owner.upload(gallery.id, image, { title: ' ' })).status).toBe(400);
    expect((await owner.upload(gallery.id, image, { title: '가'.repeat(61) })).status).toBe(400);
    expect((await owner.upload(gallery.id, image, { slot: '10' })).status).toBe(400);
    expect((await owner.upload(gallery.id, image, { slot: 'abc' })).status).toBe(400);
    const form = new FormData();
    form.set('title', '파일 없음');
    form.set('image', 'not a file');
    expect((await owner.request('POST', `/api/galleries/${gallery.id}/artworks`, { form })).status).toBe(400);
    expect((await owner.post(`/api/galleries/${gallery.id}/artworks`, { title: 'json' })).status).toBe(400);
    expect(storedFiles(gallery.id)).toEqual([]);
  });

  it('남의 전시관에는 올릴 수 없다 (공개 403, 비공개 404)', async () => {
    const { gallery } = await setup();
    const hidden = await setup({ isPublic: false });
    const stranger = (await signUp(app)).client;
    const image = await makeImage('png');
    expect((await stranger.upload(gallery.id, image)).status).toBe(403);
    expect((await stranger.upload(hidden.gallery.id, image)).status).toBe(404);
    expect((await stranger.upload('g_doesnotexist', image)).status).toBe(404);
    expect(await db.$count(artworks)).toBe(0);
  });
});

describe('슬롯과 배치', () => {
  it('새 작품은 비어 있는 가장 낮은 슬롯에 들어가고, 지우면 그 자리가 빈다', async () => {
    const { owner, gallery } = await setup();
    const a = await uploadOk(owner, gallery.id);
    const b = await uploadOk(owner, gallery.id);
    const c = await uploadOk(owner, gallery.id, { slot: '7' });
    expect([a.slot, b.slot, c.slot]).toEqual([0, 1, 7]);

    const taken = await owner.upload(gallery.id, await makeImage('png'), { slot: '7' });
    expect(taken.status).toBe(409);
    expect(await errorCode(taken)).toBe('SLOT_TAKEN');
    expect(storedFiles(gallery.id)).toHaveLength(3);

    expect((await owner.delete(`/api/artworks/${a.id}`)).status).toBe(204);
    const [layout] = await db.select().from(galleryLayouts).where(eq(galleryLayouts.galleryId, gallery.id));
    expect(layout!.layoutData.slots).toEqual({ [b.id]: 1, [c.id]: 7 });

    const d = await uploadOk(owner, gallery.id);
    expect(d.slot).toBe(0);
    expect((await getGallery(owner, gallery.id)).coverImageUrl).toBe(d.imageUrl);
  });

  it('PATCH 로 슬롯을 바꾸면 그 자리에 있던 작품과 맞바꾼다', async () => {
    const { owner, gallery } = await setup();
    const a = await uploadOk(owner, gallery.id);
    const b = await uploadOk(owner, gallery.id);

    const swap = await owner.patch(`/api/artworks/${a.id}`, { slot: 1 });
    expect(swap.status).toBe(200);
    expect(((await swap.json()) as ArtworkDto).slot).toBe(1);
    let slots = (await getGallery(owner, gallery.id)).layout.slots;
    expect(slots).toEqual({ [a.id]: 1, [b.id]: 0 });
    expect((await getGallery(owner, gallery.id)).coverImageUrl).toBe(b.imageUrl);

    // 빈 슬롯으로 옮기기
    expect((await owner.patch(`/api/artworks/${a.id}`, { slot: 9 })).status).toBe(200);
    slots = (await getGallery(owner, gallery.id)).layout.slots;
    expect(slots).toEqual({ [a.id]: 9, [b.id]: 0 });

    expect((await owner.patch(`/api/artworks/${a.id}`, { slot: 10 })).status).toBe(400);
    expect((await owner.patch(`/api/artworks/${a.id}`, { slot: -1 })).status).toBe(400);
    expect((await owner.patch(`/api/artworks/${a.id}`, { slot: 1.5 })).status).toBe(400);
  });

  it('PUT layout 은 범위·중복·작품 소속을 검증한다', async () => {
    const { owner, gallery } = await setup();
    const other = await setup();
    const a = await uploadOk(owner, gallery.id);
    const b = await uploadOk(owner, gallery.id);
    const c = await uploadOk(owner, gallery.id);
    const foreign = await uploadOk(other.owner, other.gallery.id);
    const url = `/api/galleries/${gallery.id}/layout`;

    const ok = await owner.put(url, { slots: { [a.id]: 5, [b.id]: 2, [c.id]: 9 }, frameStyle: 'gold' });
    expect(ok.status).toBe(200);
    const updated = (await ok.json()) as GalleryDto;
    expect(updated.layout).toEqual({ version: 1, slots: { [a.id]: 5, [b.id]: 2, [c.id]: 9 }, frameStyle: 'gold' });
    expect(updated.artworks.map((x) => x.slot)).toEqual([5, 2, 9]);
    expect(updated.coverImageUrl).toBe(b.imageUrl);

    for (const body of [
      { slots: { [a.id]: 10 } }, // 범위 밖
      { slots: { [a.id]: -1 } },
      { slots: { [a.id]: 1.5 } },
      { slots: { [a.id]: 3, [b.id]: 3 } }, // 중복
      { slots: { [foreign.id]: 1 } }, // 다른 전시관의 작품
      { slots: { 'no-such-artwork': 1 } },
      { slots: { [a.id]: 1 }, frameStyle: 'neon' },
      { slots: [0, 1] },
      {},
    ]) {
      const res = await owner.put(url, body);
      expect(res.status, JSON.stringify(body)).toBe(400);
    }
    expect((await getGallery(owner, gallery.id)).layout).toEqual(updated.layout);

    // 일부만 보내면 나머지는 빈 슬롯 중 낮은 번호부터 채우고, frameStyle 은 유지한다
    const partial = await owner.put(url, { slots: { [c.id]: 0 } });
    expect(partial.status).toBe(200);
    expect(((await partial.json()) as GalleryDto).layout).toEqual({ version: 1, slots: { [c.id]: 0, [a.id]: 1, [b.id]: 2 }, frameStyle: 'gold' });
  });

  it('PUT layout 으로 액자·벽·바닥 꾸미기를 저장하고, 다시 읽어도 그대로다', async () => {
    const { owner, gallery } = await setup();
    const a = await uploadOk(owner, gallery.id);
    const b = await uploadOk(owner, gallery.id);
    const url = `/api/galleries/${gallery.id}/layout`;
    const slots = { [a.id]: 4, [b.id]: 7 };

    const saved = await owner.put(url, { slots, frameStyle: 'white', wallColor: '#2f3a5f', floorStyle: 'walnut' });
    expect(saved.status).toBe(200);
    const layout = { version: 1, slots, frameStyle: 'white', wallColor: '#2f3a5f', floorStyle: 'walnut' };
    expect(((await saved.json()) as GalleryDto).layout).toEqual(layout);
    // DB 의 JSONB 에 그대로 들어 있고, 로그인하지 않은 방문자에게도 같은 모습으로 내려간다
    const [row] = await db.select().from(galleryLayouts).where(eq(galleryLayouts.galleryId, gallery.id));
    expect(row!.layoutData).toEqual(layout);
    expect((await getGallery(new Client(app), gallery.id)).layout).toEqual(layout);
    const listed = ((await (await new Client(app).get('/api/galleries')).json()) as { galleries: GalleryDto[] }).galleries.find((g) => g.id === gallery.id);
    expect(listed!.layout).toEqual(layout);

    // 꾸미기 항목만 보내면 배치는 그대로 두고 보낸 항목만 바뀐다
    const wallOnly = await owner.put(url, { wallColor: '#a5403c' });
    expect(wallOnly.status).toBe(200);
    expect(((await wallOnly.json()) as GalleryDto).layout).toEqual({ ...layout, wallColor: '#a5403c' });

    // null 은 그 항목을 지워 내부 테마의 기본 모습으로 되돌린다
    const reset = await owner.put(url, { frameStyle: null, floorStyle: null });
    expect(reset.status).toBe(200);
    expect(((await reset.json()) as GalleryDto).layout).toEqual({ version: 1, slots, wallColor: '#a5403c' });

    // 목록에 없는 값은 저장하지 않는다
    for (const body of [{ wallColor: '#123456' }, { wallColor: 'red' }, { floorStyle: 'lava' }, { frameStyle: 'neon' }, { wallColor: 7 }, { unknown: true }]) {
      const res = await owner.put(url, body);
      expect(res.status, JSON.stringify(body)).toBe(400);
    }
    expect((await getGallery(owner, gallery.id)).layout).toEqual({ version: 1, slots, wallColor: '#a5403c' });
  });

  it('작품을 올리고·옮기고·내려도 꾸미기 설정은 남는다', async () => {
    const { owner, gallery } = await setup();
    const a = await uploadOk(owner, gallery.id);
    const decor = { frameStyle: 'gold', wallColor: '#3f6b57', floorStyle: 'tile' };
    expect((await owner.put(`/api/galleries/${gallery.id}/layout`, decor)).status).toBe(200);

    const b = await uploadOk(owner, gallery.id);
    expect((await getGallery(owner, gallery.id)).layout).toEqual({ version: 1, slots: { [a.id]: 0, [b.id]: 1 }, ...decor });
    expect((await owner.patch(`/api/artworks/${b.id}`, { slot: 6 })).status).toBe(200);
    expect((await getGallery(owner, gallery.id)).layout).toEqual({ version: 1, slots: { [a.id]: 0, [b.id]: 6 }, ...decor });
    expect((await owner.delete(`/api/artworks/${a.id}`)).status).toBe(204);
    expect((await getGallery(owner, gallery.id)).layout).toEqual({ version: 1, slots: { [b.id]: 6 }, ...decor });
  });

  it('꾸미기는 주인만 저장할 수 있다 (남의 전시관 403·비공개 404, 로그인 전 401, 이메일 인증 전 403)', async () => {
    const { owner, gallery } = await setup();
    const url = `/api/galleries/${gallery.id}/layout`;
    const decor = { wallColor: '#2f3a5f', floorStyle: 'carpet', frameStyle: 'gold' };
    const stranger = (await signUp(app)).client;
    const unverified = (await signUp(app, {}, { verified: false })).client;

    const forbidden = await stranger.put(url, decor);
    expect(forbidden.status).toBe(403);
    expect(await errorCode(forbidden)).toBe('FORBIDDEN');
    const anon = await new Client(app).put(url, decor);
    expect(anon.status).toBe(401);
    const notVerified = await unverified.put(url, decor);
    expect(notVerified.status).toBe(403);
    expect(await errorCode(notVerified)).toBe('EMAIL_NOT_VERIFIED');

    await owner.patch(`/api/galleries/${gallery.id}`, { isPublic: false });
    expect((await stranger.put(url, decor)).status).toBe(404);
    // 아무것도 바뀌지 않았다
    expect((await getGallery(owner, gallery.id)).layout).toEqual({ version: 1, slots: {} });
  });
});

describe('작품 고치기·지우기', () => {
  it('제목·설명·순서를 고친다', async () => {
    const { owner, gallery } = await setup();
    const a = await uploadOk(owner, gallery.id, { title: '하나' });
    const b = await uploadOk(owner, gallery.id, { title: '둘' });
    const res = await owner.patch(`/api/artworks/${a.id}`, { title: '바뀐 제목', description: '바뀐 설명', sortOrder: 5 });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ...a, title: '바뀐 제목', description: '바뀐 설명', sortOrder: 5 });
    // sort_order 순으로 나온다
    expect((await getGallery(owner, gallery.id)).artworks.map((x) => x.id)).toEqual([b.id, a.id]);
    expect((await owner.patch(`/api/artworks/${a.id}`, { title: '' })).status).toBe(400);
    expect((await owner.patch('/api/artworks/a_doesnotexist', { title: 'x' })).status).toBe(404);
  });

  it('작품을 지우면 저장된 파일도 지워진다', async () => {
    const { owner, gallery } = await setup();
    const a = await uploadOk(owner, gallery.id);
    const b = await uploadOk(owner, gallery.id);
    expect(storedFiles(gallery.id)).toHaveLength(2);
    expect((await owner.delete(`/api/artworks/${a.id}`)).status).toBe(204);
    expect(existsSync(storedPath(a))).toBe(false);
    expect(existsSync(storedPath(b))).toBe(true);
    expect((await owner.get(a.imageUrl)).status).toBe(404);
    expect((await getGallery(owner, gallery.id)).artworks.map((x) => x.id)).toEqual([b.id]);
    expect((await owner.delete(`/api/artworks/${a.id}`)).status).toBe(404);
  });

  it('전시관을 지우면 작품 파일도 모두 지워진다', async () => {
    const { owner, gallery } = await setup();
    await uploadOk(owner, gallery.id);
    await uploadOk(owner, gallery.id);
    expect(storedFiles(gallery.id)).toHaveLength(2);
    expect((await owner.delete(`/api/galleries/${gallery.id}`)).status).toBe(204);
    expect(storedFiles(gallery.id)).toEqual([]);
    expect(await db.$count(artworks)).toBe(0);
    expect(await db.$count(galleryLayouts)).toBe(0);
  });

  it('남의 작품은 고치거나 지울 수 없다 (공개 403, 비공개 404)', async () => {
    const pub = await setup();
    const priv = await setup({ isPublic: false });
    const stranger = (await signUp(app)).client;
    const a = await uploadOk(pub.owner, pub.gallery.id);
    const b = await uploadOk(priv.owner, priv.gallery.id);

    expect((await stranger.patch(`/api/artworks/${a.id}`, { title: '낙서' })).status).toBe(403);
    expect((await stranger.delete(`/api/artworks/${a.id}`)).status).toBe(403);
    expect((await stranger.patch(`/api/artworks/${b.id}`, { title: '낙서' })).status).toBe(404);
    expect((await stranger.delete(`/api/artworks/${b.id}`)).status).toBe(404);
    expect(await db.$count(artworks)).toBe(2);
    expect(existsSync(storedPath(a)) && existsSync(storedPath(b))).toBe(true);
  });
});

describe('GET /api/files', () => {
  it('비공개 전시관의 이미지는 주인에게만 주고 캐시하지 않게 한다', async () => {
    const { owner, gallery } = await setup({ isPublic: false });
    const stranger = (await signUp(app)).client;
    const artwork = await uploadOk(owner, gallery.id);

    const mine = await owner.get(artwork.imageUrl);
    expect(mine.status).toBe(200);
    expect(mine.headers.get('cache-control')).toBe('private, no-store');
    for (const client of [stranger, new Client(app)]) {
      const res = await client.get(artwork.imageUrl);
      expect(res.status).toBe(404);
      expect(await errorCode(res)).toBe('NOT_FOUND');
    }

    // 공개로 바꾸면 누구나 볼 수 있다
    await owner.patch(`/api/galleries/${gallery.id}`, { isPublic: true });
    const now = await new Client(app).get(artwork.imageUrl);
    expect(now.status).toBe(200);
    expect(now.headers.get('cache-control')).toBe('public, no-cache');
  });

  it('경로를 벗어나는 요청과 등록되지 않은 키는 404', async () => {
    const { owner, gallery } = await setup();
    const artwork = await uploadOk(owner, gallery.id);
    const anon = new Client(app);
    for (const url of [
      '/api/files/',
      '/api/files/galleries',
      `/api/files/galleries/${gallery.id}`,
      `/api/files/galleries/${gallery.id}/`,
      `/api/files/galleries/${gallery.id}/nope.webp`,
      '/api/files/..%2F..%2F..%2Fpackage.json',
      '/api/files/%2e%2e/%2e%2e/package.json',
      '/api/files/galleries/..%2f..%2f..%2f..%2fpackage.json',
      '/api/files/%2Fetc%2Fpasswd',
      '/api/files/galleries%5C..%5Cx.webp',
      '/api/files/%E0%A4%A',
      `/api/files/${keyOf(artwork)}%00.png`,
    ]) {
      const res = await anon.get(url);
      expect(res.status, url).toBe(404);
    }
    expect((await anon.get(artwork.imageUrl)).status).toBe(200);
  });
});
