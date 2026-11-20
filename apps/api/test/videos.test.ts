// 0.13.0 YouTube 영상 작품: 등록(주소 검증)·수정·삭제, 사진과 섞은 배치, 좋아요·댓글, 재생 통계, 신고·관리자 숨김, 공개 범위 (D-121~D-127).
// YouTube 에는 실제로 묻지 않는다 — makeTestApp 의 videoStatus 로 영상마다 결과를 정한다.
import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  LIMITS,
  type AdminActionRow,
  type AdminArtworkRow,
  type AdminOverviewDto,
  type AdminPage,
  type AdminReportRow,
  type ArtworkDto,
  type ArtworkSocialDto,
  type CommentPageDto,
  type GalleryDto,
  type GallerySummaryDto,
  type VideoLookupDto,
} from '@gallery-town/shared';
import { db } from '../src/db/client';
import { analyticsEvents, artworkDailyStats, artworks, users } from '../src/db/schema';
import { createYouTubeLookup } from '../src/lib/youtube';
import { Client, createGallery, errorCode, makeImage, makeTestApp, resetDb, signUp } from './helpers';

const { app, uploadDir, videoStatus, videoLookups } = makeTestApp();
beforeEach(async () => {
  await resetDb();
  videoStatus.clear();
  videoLookups.length = 0;
});

const VID = 'aqz-KE-bpKQ';
const VID2 = 'dQw4w9WgXcQ';
const VID3 = 'M7lc1UVf-VE';
const THUMB = (id: string) => `https://i.ytimg.com/vi/${id}/mqdefault.jpg`;

const json = async <T>(res: Response): Promise<T> => {
  if (!res.ok) throw new Error(`${res.status} ${await res.text()}`);
  return (await res.json()) as T;
};
const anon = () => new Client(app);
const addVideo = (client: Client, galleryId: string, url: string, fields: Record<string, unknown> = {}) =>
  client.post(`/api/galleries/${galleryId}/artworks`, { kind: 'youtube', url, title: '영상 작품', ...fields });
const addVideoOk = async (client: Client, galleryId: string, url: string, fields: Record<string, unknown> = {}) => json<ArtworkDto & { videoCheck: string }>(await addVideo(client, galleryId, url, fields));
const addPhoto = async (client: Client, galleryId: string, title = '사진') => json<ArtworkDto>(await client.upload(galleryId, await makeImage('png'), { title }));
const getGallery = async (client: Client, id: string) => json<GalleryDto>(await client.get(`/api/galleries/${id}`));
const event = (client: Client, body: Record<string, unknown>) => client.post('/api/events', body);
const social = async (client: Client, artworkId: string) => json<ArtworkSocialDto>(await client.get(`/api/artworks/${artworkId}/social`));
const stats = async (artworkId: string) => {
  const rows = await db.select().from(artworkDailyStats).where(eq(artworkDailyStats.artworkId, artworkId));
  return { views: rows.reduce((n, r) => n + r.views, 0), expands: rows.reduce((n, r) => n + r.expands, 0), plays: rows.reduce((n, r) => n + r.plays, 0) };
};
const rawCount = async (type: string) => db.$count(analyticsEvents, eq(analyticsEvents.type, type));

async function setup(overrides: Record<string, unknown> = {}) {
  const owner = await signUp(app, { nickname: '주인' });
  const gallery = await createGallery(owner.client, overrides);
  return { owner: owner.client, ownerUser: owner.user, gallery };
}
async function makeAdmin() {
  const s = await signUp(app, { nickname: '관리자' });
  await db.update(users).set({ role: 'admin' }).where(eq(users.id, s.user.id));
  return s;
}

describe('영상 작품 등록 (2~4)', () => {
  it.each([
    ['watch 주소', `https://www.youtube.com/watch?v=${VID}`],
    ['watch 주소 + 다른 쿼리', `https://www.youtube.com/watch?feature=shared&v=${VID}&t=42s&list=PL123`],
    ['짧은 주소', `https://youtu.be/${VID}?si=abcDEF`],
    ['shorts', `https://www.youtube.com/shorts/${VID}`],
    ['embed', `https://www.youtube.com/embed/${VID}?start=3`],
    ['모바일 주소', `https://m.youtube.com/watch?v=${VID}`],
    ['스킴 없이', `youtube.com/watch?v=${VID}`],
    ['영상 ID 만', VID],
  ])('%s 를 받아 영상 ID 만 저장한다', async (_name, url) => {
    const { owner, gallery } = await setup();
    const res = await addVideo(owner, gallery.id, `  ${url}  `, { title: '  바다 영상 ', description: '설명' });
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({
      id: expect.stringMatching(/^a_[A-Za-z0-9_-]{16}$/),
      title: '바다 영상',
      description: '설명',
      kind: 'youtube',
      // 벽·목록에 보이는 그림은 YouTube 가 주는 썸네일 주소다 (서버에 복사하지 않는다)
      imageUrl: THUMB(VID),
      video: { provider: 'youtube', videoId: VID },
      slot: 0,
      sortOrder: 0,
      status: 'active',
      moderationReason: null,
      videoCheck: 'ok',
    });
    // DB 에는 검증된 영상 ID 만 있다: 받은 주소·파일 경로는 없다
    const [row] = await db.select().from(artworks).where(eq(artworks.galleryId, gallery.id));
    expect(row).toMatchObject({ kind: 'youtube', videoId: VID, imagePath: null });
    // 영상 파일·썸네일을 서버에 받지 않는다
    expect(existsSync(path.join(uploadDir, 'galleries', gallery.id)) ? readdirSync(path.join(uploadDir, 'galleries', gallery.id)) : []).toEqual([]);
    expect(videoLookups).toEqual([VID]);
  });

  it.each([
    ['iframe 코드', `<iframe width="560" height="315" src="https://www.youtube.com/embed/${VID}" frameborder="0"></iframe>`],
    ['script 가 섞인 주소', `https://www.youtube.com/watch?v=${VID}"><script>alert(1)</script>`],
    ['javascript: 스킴', `javascript:alert('https://www.youtube.com/watch?v=${VID}')`],
    ['data: 스킴', `data:text/html,<a href="https://youtu.be/${VID}">x</a>`],
    ['다른 호스트', `https://vimeo.com/${VID}`],
    ['YouTube 처럼 보이는 호스트', `https://www.youtube.com.evil.example/watch?v=${VID}`],
    ['호스트 뒤에 붙인 것', `https://evil.example/https://www.youtube.com/watch?v=${VID}`],
    ['쿼리에 숨긴 주소', `https://evil.example/?u=https://youtu.be/${VID}`],
    ['사용자 정보가 든 주소', `https://www.youtube.com@evil.example/watch?v=${VID}`],
    ['youtube.com 을 사용자 이름으로', `https://evil.example\\@www.youtube.com/watch?v=${VID}`],
    ['포트가 붙은 주소', `https://www.youtube.com:8443/watch?v=${VID}`],
    ['재생 목록', 'https://www.youtube.com/playlist?list=PLabcdefghijk'],
    ['채널', 'https://www.youtube.com/@BlenderOfficial'],
    ['짧은 ID', 'https://youtu.be/abc'],
    ['긴 ID', `https://youtu.be/${VID}x`],
    ['ID 에 쓸 수 없는 글자', 'https://www.youtube.com/watch?v=aqz-KE-bpK%3C'],
    ['앞에 다른 글', `이 영상 https://youtu.be/${VID}`],
    ['두 줄', `https://youtu.be/${VID}\nhttps://youtu.be/${VID2}`],
    ['빈 값', '   '],
  ])('%s 는 거절한다', async (_name, url) => {
    const { owner, gallery } = await setup();
    const res = await addVideo(owner, gallery.id, url);
    expect(res.status).toBe(400);
    expect(await errorCode(res)).toBe('INVALID_VIDEO_URL');
    expect(await db.$count(artworks)).toBe(0);
    // 주소가 틀리면 YouTube 에 묻지도 않는다
    expect(videoLookups).toEqual([]);
  });

  it('본문의 모양을 확인한다: 주소가 글자가 아니거나, 제목이 없거나, 다른 유형이면 400', async () => {
    const { owner, gallery } = await setup();
    const post = (body: unknown) => owner.post(`/api/galleries/${gallery.id}/artworks`, body);
    expect((await post({ kind: 'youtube', url: { $ne: '' }, title: '영상' })).status).toBe(400);
    expect((await post({ kind: 'youtube', url: `https://youtu.be/${VID}` })).status).toBe(400);
    expect((await post({ kind: 'youtube', url: `https://youtu.be/${VID}`, title: 'x'.repeat(LIMITS.artworkTitleMax + 1) })).status).toBe(400);
    expect((await post({ kind: 'vimeo', url: `https://youtu.be/${VID}`, title: '영상' })).status).toBe(400);
    expect((await post({ kind: 'youtube', url: `https://youtu.be/${VID}?${'a'.repeat(400)}`, title: '영상' })).status).toBe(400);
    // 영상 ID 를 직접 정해 보내도 쓰지 않는다 (url 만 본다)
    expect((await post({ kind: 'youtube', videoId: VID, title: '영상' })).status).toBe(400);
    expect(await db.$count(artworks)).toBe(0);
  });

  it('YouTube 에 없는 영상·퍼갈 수 없는 영상은 이유와 함께 거절하고, 확인하지 못했으면 받는다 (12)', async () => {
    const { owner, gallery } = await setup();
    videoStatus.set(VID, 'not_found');
    videoStatus.set(VID2, 'not_embeddable');
    videoStatus.set(VID3, 'unknown');

    const missing = await addVideo(owner, gallery.id, `https://youtu.be/${VID}`);
    expect(missing.status).toBe(422);
    expect(await missing.json()).toEqual({ error: { code: 'VIDEO_NOT_FOUND', message: expect.stringContaining('찾을 수 없습니다') } });
    const blocked = await addVideo(owner, gallery.id, `https://youtu.be/${VID2}`);
    expect(blocked.status).toBe(422);
    expect(await blocked.json()).toEqual({ error: { code: 'VIDEO_NOT_EMBEDDABLE', message: expect.stringContaining('다른 사이트에서 재생할 수 없게') } });
    expect(await db.$count(artworks)).toBe(0);

    // YouTube 에 닿지 않아 확인하지 못한 영상: 등록은 되고, 화면이 안내할 수 있게 알려 준다
    expect((await addVideoOk(owner, gallery.id, `https://youtu.be/${VID3}`)).videoCheck).toBe('unknown');
  });

  it('권한: 로그인·이메일 인증·주인만, 남의 비공개 전시관은 없는 것처럼', async () => {
    const { gallery } = await setup();
    const hidden = await setup({ visibility: 'private' });
    const url = `https://youtu.be/${VID}`;
    expect((await addVideo(anon(), gallery.id, url)).status).toBe(401);
    const unverified = await signUp(app, {}, { verified: false });
    expect(await errorCode(await addVideo(unverified.client, gallery.id, url))).toBe('EMAIL_NOT_VERIFIED');
    const other = (await signUp(app)).client;
    expect((await addVideo(other, gallery.id, url)).status).toBe(403);
    expect((await addVideo(other, hidden.gallery.id, url)).status).toBe(404);
    expect(await db.$count(artworks)).toBe(0);
  });

  it('사진과 영상은 같은 한도(전시관마다 10점)를 나눠 쓰고, 같은 영상은 한 번만 건다', async () => {
    const { owner, gallery } = await setup();
    await addVideoOk(owner, gallery.id, VID);
    const dup = await addVideo(owner, gallery.id, `https://www.youtube.com/embed/${VID}`);
    expect(dup.status).toBe(409);
    expect(await errorCode(dup)).toBe('VIDEO_DUPLICATE');
    for (let i = 0; i < LIMITS.artworksPerGallery - 2; i++) await addPhoto(owner, gallery.id, `사진 ${i}`);
    await addVideoOk(owner, gallery.id, VID2);
    const over = await addVideo(owner, gallery.id, VID3);
    expect(over.status).toBe(409);
    expect(await errorCode(over)).toBe('ARTWORK_LIMIT');
    expect((await owner.upload(gallery.id, await makeImage('png'))).status).toBe(409);
    const g = await getGallery(owner, gallery.id);
    expect(g.artworks.map((a) => a.kind)).toEqual(['youtube', ...Array(8).fill('photo'), 'youtube']);
    // 자리 번호는 사진·영상 구분 없이 0~9 를 하나씩
    expect(g.artworks.map((a) => a.slot)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
  });

  it('DB 가 유형과 원본이 어긋난 행을 받지 않는다', async () => {
    const { gallery } = await setup();
    const insert = (values: Record<string, unknown>) => db.insert(artworks).values({ id: `a_${Math.random().toString(36).slice(2)}`, galleryId: gallery.id, title: 'x', ...values } as typeof artworks.$inferInsert);
    await expect(insert({ kind: 'youtube', videoId: null })).rejects.toThrow();
    await expect(insert({ kind: 'youtube', videoId: '<script>' })).rejects.toThrow();
    await expect(insert({ kind: 'youtube', videoId: VID, imagePath: '/seed/x/1.webp' })).rejects.toThrow();
    await expect(insert({ kind: 'photo', imagePath: null })).rejects.toThrow();
    await expect(insert({ kind: 'photo', imagePath: '/seed/x/1.webp', videoId: VID })).rejects.toThrow();
    await expect(insert({ kind: 'audio', imagePath: '/seed/x/1.webp' })).rejects.toThrow();
    // 유형을 적지 않은 행(이전 코드·시드)은 사진이다
    await insert({ imagePath: '/seed/x/1.webp' });
    expect((await db.select({ kind: artworks.kind }).from(artworks))[0]!.kind).toBe('photo');
  });
});

describe('영상 미리 확인 GET /api/videos/youtube/lookup', () => {
  it('작품을 올릴 수 있는 회원에게만 영상 ID·상태·제목·채널을 알려 준다', async () => {
    const { owner } = await setup();
    const q = (client: Client, url: string) => client.get(`/api/videos/youtube/lookup?url=${encodeURIComponent(url)}`);
    expect(await json<VideoLookupDto>(await q(owner, `https://www.youtube.com/shorts/${VID}`))).toEqual({ videoId: VID, status: 'ok', title: `영상 ${VID}`, channel: '테스트 채널' });
    videoStatus.set(VID2, 'not_embeddable');
    expect(await json<VideoLookupDto>(await q(owner, VID2))).toEqual({ videoId: VID2, status: 'not_embeddable' });
    const bad = await q(owner, 'https://example.com/watch?v=aqz-KE-bpKQ');
    expect(bad.status).toBe(400);
    expect(await errorCode(bad)).toBe('INVALID_VIDEO_URL');
    expect((await q(anon(), VID)).status).toBe(401);
    expect((await q((await signUp(app, {}, { verified: false })).client, VID)).status).toBe(403);
  });

  it('oEmbed 응답을 상태로 옮기고, 영상 ID 로만 YouTube 에 묻는다', async () => {
    const calls: string[] = [];
    const fake = (status: number, body: unknown = {}) =>
      createYouTubeLookup((async (url: string | URL | Request) => {
        calls.push(String(url));
        return new Response(JSON.stringify(body), { status });
      }) as typeof fetch);
    expect(await fake(200, { title: ' 제목 ', author_name: '채널', html: '<iframe></iframe>' })(VID)).toEqual({ videoId: VID, status: 'ok', title: '제목', channel: '채널' });
    expect(calls).toEqual([`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(`https://www.youtube.com/watch?v=${VID}`)}`]);
    expect((await fake(404)(VID)).status).toBe('not_found');
    expect((await fake(401)(VID)).status).toBe('not_embeddable');
    expect((await fake(403)(VID)).status).toBe('not_embeddable');
    expect((await fake(429)(VID)).status).toBe('unknown');
    expect((await fake(503)(VID)).status).toBe('unknown');
    const failing = createYouTubeLookup((async () => {
      throw new Error('network');
    }) as typeof fetch);
    expect((await failing(VID)).status).toBe('unknown');
    // 영상 ID 모양이 아니면 나가지 않는다
    calls.length = 0;
    expect((await fake(200)('../../etc')).status).toBe('not_found');
    expect(calls).toEqual([]);
    // 확인한 결과는 잠깐 기억한다 (미리 보기와 등록이 잇달아 물어도 한 번만 나간다)
    const cached = fake(200, { title: 't' });
    await cached(VID);
    await cached(VID);
    expect(calls).toHaveLength(1);
  });
});

describe('영상 작품 수정·삭제와 배치 (5~8)', () => {
  it('제목·설명을 고치고, 숨기고, 내린다 — 사진 작품은 그대로', async () => {
    const { owner, gallery } = await setup();
    const photo = await addPhoto(owner, gallery.id);
    const video = await addVideoOk(owner, gallery.id, VID);
    expect(await json<ArtworkDto>(await owner.patch(`/api/artworks/${video.id}`, { title: '새 제목', description: '새 설명' }))).toMatchObject({ kind: 'youtube', title: '새 제목', description: '새 설명', video: { videoId: VID } });
    // 영상 자체는 PATCH 로 바꿀 수 없다 (모르는 필드는 버린다)
    await owner.patch(`/api/artworks/${video.id}`, { videoId: VID2, kind: 'photo', imagePath: '/x' });
    expect((await db.select().from(artworks).where(eq(artworks.id, video.id)))[0]).toMatchObject({ kind: 'youtube', videoId: VID, imagePath: null });

    // 사용자 비공개: 다른 사람의 응답에서 영상이 빠진다 (영상 ID 도 가지 않는다)
    await owner.patch(`/api/artworks/${video.id}`, { hidden: true });
    const seen = await getGallery(anon(), gallery.id);
    expect(seen.artworks.map((a) => a.id)).toEqual([photo.id]);
    expect(JSON.stringify(seen)).not.toContain(VID);
    await owner.patch(`/api/artworks/${video.id}`, { hidden: false });
    expect((await getGallery(anon(), gallery.id)).artworks).toHaveLength(2);

    expect((await (await signUp(app)).client.delete(`/api/artworks/${video.id}`)).status).toBe(403);
    expect((await owner.delete(`/api/artworks/${video.id}`)).status).toBe(204);
    const after = await getGallery(owner, gallery.id);
    expect(after.artworks.map((a) => a.id)).toEqual([photo.id]);
    expect(after.layout.slots).toEqual({ [photo.id]: 0 });
    // 사진 파일은 남아 있다
    expect((await anon().get(photo.imageUrl)).status).toBe(200);
  });

  it('사진과 영상을 같은 벽 규칙으로 배치하고, 다시 읽어도 그대로다 (크기 4종)', async () => {
    const { owner, gallery } = await setup();
    const p1 = await addPhoto(owner, gallery.id, '사진 1');
    const hero = await addVideoOk(owner, gallery.id, VID, { title: '메인 영상' });
    const p2 = await addPhoto(owner, gallery.id, '사진 2');
    const small = await addVideoOk(owner, gallery.id, VID2, { title: '작은 영상' });
    const url = `/api/galleries/${gallery.id}/layout`;
    const frames = {
      [p1.id]: { wallId: 'left', size: 'medium', position: { x: -5, y: 2.3 }, rotation: 0, aspect: 1.33 },
      [hero.id]: { wallId: 'right', size: 'hero', position: { x: 3, y: 2.75 }, rotation: 0, aspect: 1.778 },
      [p2.id]: { wallId: 'left', size: 'large', position: { x: 2, y: 2.6 }, rotation: 0, frameStyle: 'gold' },
      [small.id]: { wallId: 'right', size: 'small', position: { x: -5, y: 2.2 }, rotation: 0, aspect: 1.778, frameStyle: 'black' },
    };
    const saved = await json<GalleryDto>(await owner.put(url, { frames }));
    expect(saved.layout.version).toBe(2);
    expect(saved.layout.frames).toEqual(frames);
    // 새로 읽어도(다른 사람이 받아도) 같은 배치와 유형
    const seen = await getGallery(anon(), gallery.id);
    expect(seen.layout.frames).toEqual(frames);
    expect(seen.artworks.map((a) => [a.title, a.kind])).toEqual([['사진 1', 'photo'], ['메인 영상', 'youtube'], ['사진 2', 'photo'], ['작은 영상', 'youtube']]);

    // 영상 액자도 크기를 바꾸고 옮길 수 있다 (작게 → 보통, 다른 벽으로)
    const moved = { ...frames, [small.id]: { wallId: 'front', size: 'medium', position: { x: -4.5, y: 2.3 }, rotation: 0, aspect: 1.778 } };
    expect((await json<GalleryDto>(await owner.put(url, { frames: moved }))).layout.frames![small.id]).toEqual(moved[small.id]);
    // 겹침 검사는 유형과 관계없이 같다: 영상을 사진 위에 겹쳐 걸 수 없다
    const overlap = await owner.put(url, { frames: { [small.id]: { wallId: 'left', size: 'medium', position: { x: -5, y: 2.3 }, rotation: 0 } } });
    expect(overlap.status).toBe(400);
    expect(((await overlap.json()) as { error: { message: string } }).error.message).toContain('작은 영상');
    // 문 위에는 영상도 걸 수 없다
    expect((await owner.put(url, { frames: { [small.id]: { wallId: 'front', size: 'small', position: { x: 0, y: 2 }, rotation: 0 } } })).status).toBe(400);
    expect((await getGallery(owner, gallery.id)).layout.frames).toEqual(moved);
  });

  it('액자를 따로 배치한 전시관에 영상을 더하면 16:9 자리로 걸리고, 꾸미기 설정은 남는다', async () => {
    const { owner, gallery } = await setup();
    const p = await addPhoto(owner, gallery.id);
    await owner.put(`/api/galleries/${gallery.id}/layout`, { frames: { [p.id]: { wallId: 'left', size: 'large', position: { x: 0, y: 2.6 }, rotation: 0 } }, wallColor: '#2f3a5f', frameStyle: 'gold' });
    const v = await addVideoOk(owner, gallery.id, VID);
    const g = await getGallery(owner, gallery.id);
    expect(g.layout).toMatchObject({ version: 2, wallColor: '#2f3a5f', frameStyle: 'gold' });
    expect(g.layout.frames![v.id]).toMatchObject({ aspect: 1.778, rotation: 0 });
    expect(g.layout.frames![p.id]).toEqual({ wallId: 'left', size: 'large', position: { x: 0, y: 2.6 }, rotation: 0 });
  });

  it('영상이 첫 작품이면 전시관의 대표 이미지가 그 썸네일이고, 전시관을 지우면 함께 지워진다', async () => {
    const { owner, gallery } = await setup();
    await addVideoOk(owner, gallery.id, VID);
    const photo = await addPhoto(owner, gallery.id);
    expect((await getGallery(anon(), gallery.id)).coverImageUrl).toBe(THUMB(VID));
    const explore = await json<{ items: GallerySummaryDto[] }>(await anon().get('/api/explore'));
    expect(explore.items.find((g) => g.id === gallery.id)).toMatchObject({ coverImageUrl: THUMB(VID), artworkCount: 2 });
    expect((await owner.delete(`/api/galleries/${gallery.id}`)).status).toBe(204);
    expect(await db.$count(artworks)).toBe(0);
    expect((await anon().get(photo.imageUrl)).status).toBe(404);
  });
});

describe('좋아요·댓글 (13)', () => {
  it('영상 작품에도 좋아요와 댓글을 남기고, 재생 수는 영상에만 있다', async () => {
    const { owner, gallery } = await setup();
    const photo = await addPhoto(owner, gallery.id);
    const video = await addVideoOk(owner, gallery.id, VID);
    const fan = (await signUp(app, { nickname: '관람객' })).client;

    expect(await social(fan, video.id)).toEqual({ artworkId: video.id, likeCount: 0, liked: false, commentCount: 0, viewCount: 0, playCount: 0, commentsEnabled: true });
    // 사진 작품의 응답에는 재생 수가 없다
    expect(await social(fan, photo.id)).not.toHaveProperty('playCount');
    expect((await fan.put(`/api/artworks/${video.id}/like`)).status).toBe(200);
    expect((await fan.post(`/api/artworks/${video.id}/comments`, { body: '영상 잘 봤어요 <b>!</b>' })).status).toBe(201);
    expect(await social(fan, video.id)).toMatchObject({ likeCount: 1, liked: true, commentCount: 1 });
    const page = await json<CommentPageDto>(await anon().get(`/api/artworks/${video.id}/comments`));
    expect(page.items.map((c) => c.body)).toEqual(['영상 잘 봤어요 <b>!</b>']);
    // 좋아요·댓글은 행동 이벤트를 만들지 않는다
    expect(await db.$count(analyticsEvents)).toBe(0);
  });
});

describe('조회·재생 통계 (16, 17)', () => {
  it('작품을 본 것·감상 패널을 연 것·재생을 시작한 것을 따로 센다', async () => {
    const { gallery, owner } = await setup();
    const video = await addVideoOk(owner, gallery.id, VID);
    const guest = anon();
    const target = { galleryId: gallery.id, artworkId: video.id };
    // 들어오지 않고 보낸 재생은 받지 않는다
    expect(await json(await event(guest, { type: 'video_play', ...target }))).toEqual({ counted: false, reason: 'no_session' });
    await event(guest, { type: 'gallery_enter', galleryId: gallery.id });

    // ① 액자 앞에서 3초 감상: 조회만
    expect(await json(await event(guest, { type: 'artwork_view', ...target }))).toEqual({ counted: true });
    expect(await stats(video.id)).toEqual({ views: 1, expands: 0, plays: 0 });
    // ② 감상 패널(플레이어)을 엶: 확대 1. 재생은 아직 0 — 패널을 열었다고 재생한 것이 아니다
    await event(guest, { type: 'artwork_expand', ...target });
    expect(await stats(video.id)).toEqual({ views: 1, expands: 1, plays: 0 });
    // ③ 플레이어에서 재생을 시작함: 재생 1. 조회·확대는 그대로
    expect(await json(await event(guest, { type: 'video_play', ...target }))).toEqual({ counted: true });
    expect(await stats(video.id)).toEqual({ views: 1, expands: 1, plays: 1 });
    // 멈췄다 다시 재생·다시 열기: 30분 안에는 한 번
    expect(await json(await event(guest, { type: 'video_play', ...target }))).toEqual({ counted: false, reason: 'duplicate' });
    // 다른 방문자는 따로
    const member = (await signUp(app)).client;
    await event(member, { type: 'gallery_enter', galleryId: gallery.id });
    await event(member, { type: 'video_play', ...target });
    expect(await stats(video.id)).toEqual({ views: 1, expands: 1, plays: 2 });
    // 원본 = 집계
    expect(await rawCount('video_play')).toBe(2);
    expect(await rawCount('artwork_expand')).toBe(1);
    expect(await rawCount('artwork_view')).toBe(1);
    // 작품 상세에 보이는 Gallery Town 내부 수
    expect(await social(guest, video.id)).toMatchObject({ viewCount: 1, playCount: 2 });
  });

  it('사진 작품에는 재생이 없고, 주인·운영 계정의 재생은 세지 않는다 (NPC 는 요청을 보내지 않는다)', async () => {
    const { gallery, owner } = await setup();
    const photo = await addPhoto(owner, gallery.id);
    const video = await addVideoOk(owner, gallery.id, VID);
    const other = await setup();
    const otherVideo = await addVideoOk(other.owner, other.gallery.id, VID);
    const guest = anon();
    await event(guest, { type: 'gallery_enter', galleryId: gallery.id });
    expect((await event(guest, { type: 'video_play', galleryId: gallery.id, artworkId: photo.id })).status).toBe(400);
    // 다른 전시관의 영상을 이 전시관의 것으로 보낼 수 없다
    expect((await event(guest, { type: 'video_play', galleryId: gallery.id, artworkId: otherVideo.id })).status).toBe(400);
    expect((await event(guest, { type: 'video_play', galleryId: gallery.id, artworkId: 'a_missing' })).status).toBe(404);
    expect((await event(guest, { type: 'video_play', galleryId: gallery.id })).status).toBe(400);

    expect(await json(await event(owner, { type: 'video_play', galleryId: gallery.id, artworkId: video.id }))).toEqual({ counted: false, reason: 'owner' });
    const admin = await makeAdmin();
    expect(await json(await event(admin.client, { type: 'video_play', galleryId: gallery.id, artworkId: video.id }))).toEqual({ counted: false, reason: 'staff' });
    expect(await stats(video.id)).toEqual({ views: 0, expands: 0, plays: 0 });
    expect(await stats(photo.id)).toEqual({ views: 0, expands: 0, plays: 0 });
    expect(await rawCount('video_play')).toBe(0);
  });
});

describe('공개 범위 (15)', () => {
  it('비공개 전시관의 영상은 주인만 본다: 전시관·좋아요·댓글·이벤트 모두 404', async () => {
    const { owner, gallery } = await setup({ visibility: 'private' });
    const video = await addVideoOk(owner, gallery.id, VID);
    for (const client of [anon(), (await signUp(app)).client]) {
      expect((await client.get(`/api/galleries/${gallery.id}`)).status).toBe(404);
      expect((await client.get(`/api/galleries/${gallery.id}/artworks`)).status).toBe(404);
      expect((await client.get(`/api/artworks/${video.id}/social`)).status).toBe(404);
      expect((await client.get(`/api/artworks/${video.id}/comments`)).status).toBe(404);
      expect((await event(client, { type: 'video_play', galleryId: gallery.id, artworkId: video.id })).status).toBe(404);
      expect((await event(client, { type: 'gallery_enter', galleryId: gallery.id })).status).toBe(404);
    }
    expect((await getGallery(owner, gallery.id)).artworks[0]).toMatchObject({ kind: 'youtube', video: { videoId: VID } });
    // 탐색 목록에도 나오지 않는다
    expect((await json<{ items: GallerySummaryDto[] }>(await anon().get('/api/explore'))).items).toEqual([]);
    // 링크 공개는 주소를 아는 사람이 영상까지 본다
    await owner.patch(`/api/galleries/${gallery.id}`, { visibility: 'unlisted' });
    expect((await getGallery(anon(), gallery.id)).artworks[0]!.video).toEqual({ provider: 'youtube', videoId: VID });
  });
});

describe('신고와 관리자 (14)', () => {
  it('관리 목록에서 사진·영상을 가르고 영상 ID 와 원본 링크를 본다', async () => {
    const admin = await makeAdmin();
    const { owner, gallery } = await setup();
    const photo = await addPhoto(owner, gallery.id, '사진');
    const video = await addVideoOk(owner, gallery.id, VID, { title: '영상' });
    const list = async (q = '') => json<AdminPage<AdminArtworkRow>>(await admin.client.get(`/api/admin/artworks${q}`));

    const all = await list();
    expect(all.total).toBe(2);
    expect(all.items.find((a) => a.id === video.id)).toMatchObject({ kind: 'youtube', videoId: VID, watchUrl: `https://www.youtube.com/watch?v=${VID}`, thumbUrl: THUMB(VID), plays: 0, status: 'active' });
    expect(all.items.find((a) => a.id === photo.id)).toMatchObject({ kind: 'photo', videoId: null, watchUrl: null, plays: 0 });
    expect((await list('?media=youtube')).items.map((a) => a.id)).toEqual([video.id]);
    expect((await list('?media=photo')).items.map((a) => a.id)).toEqual([photo.id]);
    // 영상 ID 로 찾을 수 있다
    expect((await list(`?q=${VID}`)).items.map((a) => a.id)).toEqual([video.id]);
    expect((await admin.client.get('/api/admin/artworks?media=audio')).status).toBe(400);

    const guest = anon();
    await event(guest, { type: 'gallery_enter', galleryId: gallery.id });
    await event(guest, { type: 'artwork_expand', galleryId: gallery.id, artworkId: video.id });
    await event(guest, { type: 'video_play', galleryId: gallery.id, artworkId: video.id });
    expect((await list('?media=youtube')).items[0]).toMatchObject({ views: 1, expands: 1, plays: 1 });
    const overview = await json<AdminOverviewDto>(await admin.client.get('/api/admin/overview'));
    expect(overview.artworks.byKind).toEqual({ photo: 1, youtube: 1 });
    expect(overview.trend7.at(-1)).toMatchObject({ artworkViews: 1, artworkExpands: 1, videoPlays: 1 });
    expect(overview.topArtworks[0]).toMatchObject({ id: video.id, kind: 'youtube', thumbUrl: THUMB(VID), plays: 1 });
  });

  it('영상 신고 → 관리자 숨김 → 전시관·좋아요·댓글·통계에서 막힘 → 복원, 조치 이력이 남는다', async () => {
    const admin = await makeAdmin();
    const { owner, gallery } = await setup();
    const photo = await addPhoto(owner, gallery.id);
    const video = await addVideoOk(owner, gallery.id, VID, { title: '문제의 영상' });
    const fan = (await signUp(app)).client;
    await fan.post(`/api/artworks/${video.id}/comments`, { body: '댓글' });
    await event(fan, { type: 'gallery_enter', galleryId: gallery.id });
    const target = { galleryId: gallery.id, artworkId: video.id };

    // 신고
    expect((await fan.post(`/api/artworks/${video.id}/reports`, { reason: 'copyright', detail: '남의 영상을 자기 것처럼' })).status).toBe(201);
    expect((await owner.post(`/api/artworks/${video.id}/reports`, { reason: 'spam' })).status).toBe(400);
    const reports = await json<AdminPage<AdminReportRow>>(await admin.client.get('/api/admin/reports?status=open'));
    expect(reports.items[0]).toMatchObject({ artworkId: video.id, artworkTitle: '문제의 영상', artworkKind: 'youtube', videoId: VID, watchUrl: `https://www.youtube.com/watch?v=${VID}`, thumbUrl: THUMB(VID), reason: 'copyright' });
    expect((await json<AdminPage<AdminArtworkRow>>(await admin.client.get('/api/admin/artworks?reported=1'))).items.map((a) => a.id)).toEqual([video.id]);

    // 숨김: 사유 필수
    expect((await admin.client.post(`/api/admin/artworks/${video.id}/moderation`, { action: 'hide', reason: ' ' })).status).toBe(400);
    await json(await admin.client.post(`/api/admin/artworks/${video.id}/moderation`, { action: 'hide', reason: '저작권 신고 확인', resolveReports: true }));

    // 다른 사람: 전시관 응답·작품 목록에 영상이 없고(영상 ID 도 없다), 좋아요·댓글·재생 이벤트가 막힌다
    for (const client of [anon(), fan]) {
      const seen = await getGallery(client, gallery.id);
      expect(seen.artworks.map((a) => a.id)).toEqual([photo.id]);
      expect(JSON.stringify(seen)).not.toContain(VID);
      expect(JSON.stringify(await json(await client.get(`/api/galleries/${gallery.id}/artworks`)))).not.toContain(VID);
      expect((await client.get(`/api/artworks/${video.id}/social`)).status).toBe(404);
      expect((await client.get(`/api/artworks/${video.id}/comments`)).status).toBe(404);
    }
    expect((await fan.put(`/api/artworks/${video.id}/like`)).status).toBe(404);
    expect(await json(await event(fan, { type: 'video_play', ...target }))).toEqual({ counted: false, reason: 'not_visible' });
    expect(await json(await event(fan, { type: 'artwork_expand', ...target }))).toMatchObject({ counted: false, reason: 'not_visible' });
    // 대표 이미지가 숨긴 영상의 썸네일이 되지 않는다
    expect((await getGallery(anon(), gallery.id)).coverImageUrl).toBe(photo.imageUrl);

    // 주인: 안내와 함께 보이지만 풀 수 없다
    const mine = (await getGallery(owner, gallery.id)).artworks.find((a) => a.id === video.id)!;
    expect(mine).toMatchObject({ kind: 'youtube', status: 'admin_hidden', moderationReason: '저작권 신고 확인', video: { videoId: VID } });
    await owner.patch(`/api/artworks/${video.id}`, { hidden: false });
    expect((await getGallery(anon(), gallery.id)).artworks).toHaveLength(1);

    // 삭제 처리: 주인에게도 영상 ID 를 주지 않는다
    await json(await admin.client.post(`/api/admin/artworks/${video.id}/moderation`, { action: 'remove', reason: '반복 위반' }));
    const removed = (await getGallery(owner, gallery.id)).artworks.find((a) => a.id === video.id)!;
    expect(removed).toMatchObject({ kind: 'youtube', status: 'removed', imageUrl: '/moderation/removed.svg' });
    expect(removed.video).toBeUndefined();

    // 복원: 다시 보이고 댓글도 그대로
    await json(await admin.client.post(`/api/admin/artworks/${video.id}/moderation`, { action: 'restore', reason: '이의 제기 수용' }));
    expect((await getGallery(anon(), gallery.id)).artworks.find((a) => a.id === video.id)).toMatchObject({ kind: 'youtube', video: { provider: 'youtube', videoId: VID } });
    expect(await social(anon(), video.id)).toMatchObject({ commentCount: 1 });
    expect(await json(await event(fan, { type: 'video_play', ...target }))).toEqual({ counted: true });

    // 조치 이력: 숨김·삭제 처리·복원
    const actions = await json<AdminPage<AdminActionRow>>(await admin.client.get('/api/admin/actions'));
    expect(actions.items.filter((a) => a.targetId === video.id).map((a) => a.action)).toEqual(['artwork_restore', 'artwork_remove', 'artwork_hide']);
    expect(actions.items.find((a) => a.action === 'artwork_hide')).toMatchObject({ adminName: '관리자', targetLabel: '문제의 영상', reason: '저작권 신고 확인' });
    // 신고는 숨길 때 함께 닫혔다
    expect((await json<AdminPage<AdminReportRow>>(await admin.client.get('/api/admin/reports'))).items[0]).toMatchObject({ status: 'resolved', artworkKind: 'youtube' });
  });
});

describe('기존 사진 작품 (1, 20)', () => {
  it('마이그레이션 전의 행(유형 없음)과 올린 사진은 그대로 사진으로 보인다', async () => {
    const { owner, gallery } = await setup();
    // 0.12.0 까지의 코드가 넣던 모양: 유형·영상 ID 열을 적지 않는다
    await db.execute(sql`insert into artworks (id, gallery_id, title, image_path, sort_order) values ('a_legacy', ${gallery.id}, '예전 작품', '/seed/op-photo-1/1.webp', 0)`);
    const photo = await addPhoto(owner, gallery.id, '새 사진');
    const g = await getGallery(anon(), gallery.id);
    expect(g.artworks).toEqual([
      { id: 'a_legacy', title: '예전 작품', description: '', kind: 'photo', imageUrl: '/seed/op-photo-1/1.webp', slot: 0, sortOrder: 0 },
      { id: photo.id, title: '새 사진', description: '', kind: 'photo', imageUrl: photo.imageUrl, slot: 1, sortOrder: 1 },
    ]);
    // 사진의 응답에는 video 가 없다
    expect(g.artworks.every((a) => !('video' in a))).toBe(true);
    expect(g.layout).toEqual({ version: 1, slots: { a_legacy: 0, [photo.id]: 1 } });
  });
});
