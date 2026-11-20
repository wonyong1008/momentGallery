// 액자 배치(layout_data.frames, version 2): 크기·벽·위치 저장, 배치 규칙 검증, 이전 형식과의 호환.
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { legacyPlacement, validateFrames, wallFeaturesOf, type ArtworkDto, type FramePlacement, type GalleryDto } from '@gallery-town/shared';
import { db } from '../src/db/client';
import { galleryLayouts } from '../src/db/schema';
import { Client, createGallery, errorCode, makeImage, makeTestApp, resetDb, signUp } from './helpers';

const { app } = makeTestApp();

beforeEach(resetDb);

const getGallery = async (client: Client, id: string) => (await (await client.get(`/api/galleries/${id}`)).json()) as GalleryDto;
const stored = async (galleryId: string) => (await db.select().from(galleryLayouts).where(eq(galleryLayouts.galleryId, galleryId)))[0]!.layoutData;
const frame = (wallId: FramePlacement['wallId'], size: FramePlacement['size'], x: number, y: number, extra: Partial<FramePlacement> = {}): FramePlacement => ({ wallId, size, position: { x, y }, rotation: 0, ...extra });
const message = async (res: Response) => ((await res.json()) as { error: { message: string } }).error.message;

/** 주인, 전시관, 작품 n 점 (예전 자리 0..n-1) */
async function setup(count: number, overrides: Record<string, unknown> = {}) {
  const owner = (await signUp(app)).client;
  const gallery = await createGallery(owner, overrides);
  const artworks: ArtworkDto[] = [];
  for (let i = 0; i < count; i++) {
    const res = await owner.upload(gallery.id, await makeImage('png'), { title: `작품 ${i + 1}` });
    if (res.status !== 201) throw new Error(`upload failed: ${res.status} ${await res.text()}`);
    artworks.push((await res.json()) as ArtworkDto);
  }
  return { owner, gallery, artworks, url: `/api/galleries/${gallery.id}/layout` };
}

describe('액자 배치 저장', () => {
  it('크기·벽·위치·작품별 액자 스타일을 저장하고, 다시 읽어도 그대로다', async () => {
    const { owner, gallery, artworks, url } = await setup(3, { interiorTheme: 'white' });
    const [a, b, c] = artworks.map((x) => x.id) as [string, string, string];
    const frames = {
      [a]: frame('back', 'hero', 0, 2.75, { aspect: 1.333 }),
      [b]: frame('left', 'small', -2, 3.2, { frameStyle: 'gold' }),
      [c]: frame('left', 'small', -2, 1.4),
    };
    const saved = await owner.put(url, { frames, wallColor: '#2f3a5f' });
    expect(saved.status).toBe(200);
    const layout = ((await saved.json()) as GalleryDto).layout;
    expect(layout).toEqual({ version: 2, slots: { [a]: 0, [b]: 1, [c]: 2 }, frames, wallColor: '#2f3a5f' });

    // DB 의 JSONB 에 그대로 들어 있고, 다시 읽어도·목록에서도·로그인하지 않은 방문자에게도 같다
    expect(await stored(gallery.id)).toEqual(layout);
    expect((await getGallery(owner, gallery.id)).layout).toEqual(layout);
    expect((await getGallery(new Client(app), gallery.id)).layout).toEqual(layout);
    const listed = ((await (await new Client(app).get('/api/galleries')).json()) as { galleries: GalleryDto[] }).galleries.find((g) => g.id === gallery.id);
    expect(listed!.layout).toEqual(layout);
    // 작품의 번호(순서)와 대표 사진은 그대로다
    expect((await getGallery(owner, gallery.id)).artworks.map((x) => x.slot)).toEqual([0, 1, 2]);
  });

  it('위치는 5cm 단위로 맞추고, 모르는 필드와 0 이 아닌 기울기는 받지 않는다', async () => {
    const { owner, artworks, url } = await setup(1);
    const id = artworks[0]!.id;
    const res = await owner.put(url, { frames: { [id]: { wallId: 'left', size: 'large', position: { x: 1.234, y: 2.61 }, rotation: 0, aspect: 1.5, note: '버려진다' } } });
    expect(res.status).toBe(200);
    expect(((await res.json()) as GalleryDto).layout.frames).toEqual({ [id]: { wallId: 'left', size: 'large', position: { x: 1.25, y: 2.6 }, rotation: 0, aspect: 1.5 } });
    expect((await owner.put(url, { frames: { [id]: { wallId: 'left', size: 'large', position: { x: 0, y: 2.6 }, rotation: 15 } } })).status).toBe(400);
  });

  it('겹치거나, 벽을 벗어나거나, 문·창·이름표를 가리는 배치는 저장하지 않는다', async () => {
    const { owner, gallery, artworks, url } = await setup(2, { interiorTheme: 'wood' }); // 우드 테마는 안쪽 벽에 창이 있다
    const [a, b] = artworks.map((x) => x.id) as [string, string];
    const cases: [string, Record<string, unknown>, string][] = [
      ['겹침', { [a]: frame('left', 'medium', 0, 2.25), [b]: frame('left', 'medium', 2, 2.25) }, '겹치거나'],
      ['최소 간격', { [a]: frame('left', 'medium', 0, 2.25), [b]: frame('left', 'medium', 3.2, 2.25) }, '겹치거나'],
      ['벽 끝', { [a]: frame('left', 'medium', 9, 2.25) }, '벽 끝'],
      ['너무 높음', { [a]: frame('left', 'medium', 0, 3.6) }, '너무 높'],
      ['너무 낮음', { [a]: frame('left', 'medium', 0, 1.2) }, '너무 낮'],
      ['문', { [a]: frame('front', 'small', 0, 2.1) }, '문'],
      ['이름표', { [a]: frame('front', 'small', 2.2, 3.3) }, '이름표'],
      ['창', { [a]: frame('back', 'medium', 0, 2.25) }, '창문'],
      ['메인 작품은 문 쪽 벽에 들어가지 않는다', { [a]: frame('front', 'hero', 4, 2.75) }, '벽 끝'],
    ];
    for (const [name, frames, expected] of cases) {
      const res = await owner.put(url, { frames });
      expect(res.status, name).toBe(400);
      expect(await message(res), name).toContain(expected);
    }
    // 형식이 틀린 요청
    for (const frames of [
      { [a]: { wallId: 'ceiling', size: 'medium', position: { x: 0, y: 2.25 } } },
      { [a]: { wallId: 'left', size: 'giant', position: { x: 0, y: 2.25 } } },
      { [a]: { wallId: 'left', size: 'medium', position: { x: 'left', y: 2.25 } } },
      { [a]: { wallId: 'left', size: 'medium', position: { x: 0, y: 99 } } },
      { [a]: { wallId: 'left', size: 'medium' } },
      { [a]: frame('left', 'medium', 0, 2.25, { frameStyle: 'neon' as never }) },
      { 'no-such-artwork': frame('left', 'medium', 0, 2.25) },
      [frame('left', 'medium', 0, 2.25)],
    ]) {
      expect((await owner.put(url, { frames })).status, JSON.stringify(frames)).toBe(400);
    }
    // 아무것도 바뀌지 않았다 (이전 형식 그대로)
    expect((await getGallery(owner, gallery.id)).layout).toEqual({ version: 1, slots: { [a]: 0, [b]: 1 } });
  });

  it('다른 전시관의 작품은 배치에 넣을 수 없고, 주인만 저장할 수 있다', async () => {
    const mine = await setup(1);
    const other = await setup(1);
    const frames = { [mine.artworks[0]!.id]: frame('left', 'large', 0, 2.6) };
    expect((await mine.owner.put(mine.url, { frames: { [other.artworks[0]!.id]: frame('left', 'small', 0, 2.1) } })).status).toBe(400);
    const forbidden = await other.owner.put(mine.url, { frames });
    expect(forbidden.status).toBe(403);
    expect(await errorCode(forbidden)).toBe('FORBIDDEN');
    expect((await new Client(app).put(mine.url, { frames })).status).toBe(401);
    const unverified = (await signUp(app, {}, { verified: false })).client;
    expect(await errorCode(await unverified.put(mine.url, { frames }))).toBe('EMAIL_NOT_VERIFIED');
    expect((await getGallery(mine.owner, mine.gallery.id)).layout.version).toBe(1);
  });

  it('보낸 작품의 배치만 바꾸고 나머지는 그대로 둔다. 배치가 없던 작품은 예전 자리에 걸린다', async () => {
    const { owner, artworks, url } = await setup(3);
    const [a, b, c] = artworks.map((x) => x.id) as [string, string, string];
    // a 만 보낸다: b·c 는 번호(1·2)의 자리에 그대로
    const first = await owner.put(url, { frames: { [a]: frame('right', 'large', 0, 2.6) } });
    expect(first.status).toBe(200);
    expect(((await first.json()) as GalleryDto).layout.frames).toEqual({ [a]: frame('right', 'large', 0, 2.6), [b]: legacyPlacement(1), [c]: legacyPlacement(2) });
    // b 만 보낸다: a 는 앞서 저장한 대로
    const second = await owner.put(url, { frames: { [b]: frame('left', 'small', 5, 2.1) } });
    expect(((await second.json()) as GalleryDto).layout.frames).toEqual({ [a]: frame('right', 'large', 0, 2.6), [b]: frame('left', 'small', 5, 2.1), [c]: legacyPlacement(2) });
    // 저장된 다른 작품과 겹치는 자리는 거절한다
    const clash = await owner.put(url, { frames: { [c]: frame('right', 'medium', 1, 2.25) } });
    expect(clash.status).toBe(400);
    expect(await message(clash)).toContain('「작품 1」');
    // 꾸미기 항목이나 번호만 보내면 배치는 그대로다
    const decor = await owner.put(url, { frameStyle: 'gold', slots: { [a]: 2, [b]: 1, [c]: 0 } });
    expect(((await decor.json()) as GalleryDto).layout).toEqual({
      version: 2,
      slots: { [a]: 2, [b]: 1, [c]: 0 },
      frames: { [a]: frame('right', 'large', 0, 2.6), [b]: frame('left', 'small', 5, 2.1), [c]: legacyPlacement(2) },
      frameStyle: 'gold',
    });
  });

  it('frames 에 null 을 보내면 이전 형식(정해진 자리 10곳)으로 돌아간다', async () => {
    const { owner, gallery, artworks, url } = await setup(2);
    const [a, b] = artworks.map((x) => x.id) as [string, string];
    expect((await owner.put(url, { frames: { [a]: frame('left', 'hero', 0, 2.75) }, floorStyle: 'tile' })).status).toBe(200);
    const reset = await owner.put(url, { frames: null });
    expect(reset.status).toBe(200);
    const layout = { version: 1, slots: { [a]: 0, [b]: 1 }, floorStyle: 'tile' };
    expect(((await reset.json()) as GalleryDto).layout).toEqual(layout);
    expect(await stored(gallery.id)).toEqual(layout);
  });
});

describe('액자 배치와 작품 올리기·내리기', () => {
  it('액자를 배치한 전시관에 새 작품을 올리면 겹치지 않는 자리에 걸리고, 내리면 배치에서 빠진다', async () => {
    const { owner, gallery, artworks, url } = await setup(1, { interiorTheme: 'wood' });
    const a = artworks[0]!.id;
    // 오른쪽 벽 안쪽(번호 3 의 자리)을 메인 작품으로 막아 둔다
    expect((await owner.put(url, { frames: { [a]: frame('right', 'hero', -6.05, 2.75) } })).status).toBe(200);

    const res = await owner.upload(gallery.id, await makeImage('png'), { title: '새 작품' });
    expect(res.status).toBe(201);
    const b = ((await res.json()) as ArtworkDto).id;
    let layout = (await getGallery(owner, gallery.id)).layout;
    expect(layout.version).toBe(2);
    expect(layout.frames![b]).toEqual(legacyPlacement(1));
    expect(validateFrames(layout.frames!, wallFeaturesOf('wood'))).toBeNull();
    expect(await stored(gallery.id)).toEqual(layout);

    // 번호 3(오른쪽 벽 안쪽)은 메인 작품이 차지했다 → 같은 벽의 가까운 빈 자리로
    const third = await owner.upload(gallery.id, await makeImage('png'), { title: '셋째', slot: '3' });
    expect(third.status).toBe(201);
    const c = ((await third.json()) as ArtworkDto).id;
    layout = (await getGallery(owner, gallery.id)).layout;
    expect(layout.frames![c]).toMatchObject({ wallId: 'right', size: 'medium' });
    expect(layout.frames![c]).not.toEqual(legacyPlacement(3));
    expect(validateFrames(layout.frames!, wallFeaturesOf('wood'))).toBeNull();

    expect((await owner.delete(`/api/artworks/${a}`)).status).toBe(204);
    const after = await stored(gallery.id);
    expect(Object.keys(after.frames ?? {}).sort()).toEqual([b, c].sort());
    expect(Object.keys(after.slots).sort()).toEqual([b, c].sort());
    expect(after.version).toBe(2);
  });

  it('번호를 바꿔도(PATCH slot) 액자는 움직이지 않는다', async () => {
    const { owner, gallery, artworks, url } = await setup(2);
    const [a, b] = artworks.map((x) => x.id) as [string, string];
    const frames = { [a]: frame('left', 'hero', 0, 2.75), [b]: frame('right', 'small', 3, 2.1) };
    expect((await owner.put(url, { frames })).status).toBe(200);
    expect((await owner.patch(`/api/artworks/${a}`, { slot: 1 })).status).toBe(200);
    const layout = (await getGallery(owner, gallery.id)).layout;
    expect(layout).toEqual({ version: 2, slots: { [a]: 1, [b]: 0 }, frames });
    // 대표 사진은 번호가 가장 낮은 작품
    expect((await getGallery(owner, gallery.id)).coverImageUrl).toBe(artworks[1]!.imageUrl);
  });

  it('내부 테마를 바꿔 창이 생기면 창을 가리던 액자를 가까운 자리로 옮겨 저장한다', async () => {
    const { owner, gallery, artworks, url } = await setup(2, { interiorTheme: 'white' });
    const [a, b] = artworks.map((x) => x.id) as [string, string];
    const frames = { [a]: frame('back', 'large', 0, 2.6, { frameStyle: 'gold' }), [b]: frame('left', 'small', 0, 2.1) };
    expect((await owner.put(url, { frames })).status).toBe(200);

    // 창이 없는 테마끼리는 그대로
    expect((await owner.patch(`/api/galleries/${gallery.id}`, { interiorTheme: 'dark' })).status).toBe(200);
    expect((await stored(gallery.id)).frames).toEqual(frames);

    const res = await owner.patch(`/api/galleries/${gallery.id}`, { interiorTheme: 'sage' });
    expect(res.status).toBe(200);
    const layout = ((await res.json()) as GalleryDto).layout;
    expect(validateFrames(layout.frames!, wallFeaturesOf('sage'))).toBeNull();
    // 크기와 액자 스타일은 지키고, 같은 벽의 창 옆으로 옮긴다
    expect(layout.frames![a]).toMatchObject({ wallId: 'back', size: 'large', frameStyle: 'gold' });
    expect(Math.abs(layout.frames![a]!.position.x)).toBeGreaterThan(3);
    expect(layout.frames![b]).toEqual(frames[b]);
    expect(await stored(gallery.id)).toEqual(layout);
  });
});
