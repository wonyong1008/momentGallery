// 가구·소품 배치(layout_data.furniture): 저장·복원, 서버 검증(종류·색·자리·겹침·출입구·감상 공간·통로·개수), 권한, 액자와 함께 저장.
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { artZone, FURNITURE_MAX_ITEMS, furnitureRect, rectsOverlap, type ArtworkDto, type FramePlacement, type FurniturePlacement, type GalleryDto } from '@gallery-town/shared';
import { db } from '../src/db/client';
import { galleryLayouts } from '../src/db/schema';
import { Client, createGallery, errorCode, makeImage, makeTestApp, resetDb, signUp } from './helpers';

const { app } = makeTestApp();

beforeEach(resetDb);

const getGallery = async (client: Client, id: string) => (await (await client.get(`/api/galleries/${id}`)).json()) as GalleryDto;
const stored = async (galleryId: string) => (await db.select().from(galleryLayouts).where(eq(galleryLayouts.galleryId, galleryId)))[0]!.layoutData;
const message = async (res: Response) => ((await res.json()) as { error: { message: string } }).error.message;
const frame = (wallId: FramePlacement['wallId'], x: number): FramePlacement => ({ wallId, size: 'medium', position: { x, y: 2.25 }, rotation: 0 });
let seq = 0;
const item = (type: FurniturePlacement['type'], x: number, z: number, rotation = 0, variant?: string): FurniturePlacement => ({ id: `f_api${++seq}x`, type, x, z, rotation, ...(variant ? { variant } : {}) });

/** 주인, 전시관(화이트 테마), 작품 n 점 (예전 자리 0..n-1: 안쪽 벽 -3.5, 3.5, 왼쪽 벽 -6 …) */
async function setup(count: number) {
  const owner = (await signUp(app)).client;
  const gallery = await createGallery(owner, { interiorTheme: 'white' });
  const artworks: ArtworkDto[] = [];
  for (let i = 0; i < count; i++) {
    const res = await owner.upload(gallery.id, await makeImage('png'), { title: `작품 ${i + 1}` });
    if (res.status !== 201) throw new Error(`upload failed: ${res.status} ${await res.text()}`);
    artworks.push((await res.json()) as ArtworkDto);
  }
  return { owner, gallery, artworks, url: `/api/galleries/${gallery.id}/layout` };
}

describe('가구 저장과 복원', () => {
  it('가구를 저장하고, 다시 읽어도·방문자에게도·목록에서도 같은 위치·방향·색이다', async () => {
    const { owner, gallery, url } = await setup(2);
    const furniture = [item('sofa', -6.35, -3, 90, '#b9d8a8'), item('floorLamp', -6.3, -1.6), item('roundTable', 3.2, 3.6)];
    const res = await owner.put(url, { furniture, wallColor: '#c9dcea' });
    expect(res.status).toBe(200);
    const layout = ((await res.json()) as GalleryDto).layout;
    expect(layout.furniture).toEqual({ version: 1, items: furniture });
    expect(layout.wallColor).toBe('#c9dcea');
    expect((await stored(gallery.id)).furniture).toEqual({ version: 1, items: furniture });
    expect((await getGallery(new Client(app), gallery.id)).layout.furniture).toEqual({ version: 1, items: furniture });
    const listed = ((await (await new Client(app).get('/api/galleries')).json()) as { galleries: GalleryDto[] }).galleries.find((g) => g.id === gallery.id);
    expect(listed!.layout.furniture).toEqual({ version: 1, items: furniture });
  });

  it('위치는 5cm, 회전은 15° 단위로 맞추고 기본 색은 적지 않는다', async () => {
    const { owner, url } = await setup(0);
    const res = await owner.put(url, { furniture: [{ id: 'f_round1', type: 'armchair', x: 3.217, z: 2.04, rotation: -88, variant: '#a9c8e8' }] });
    expect(res.status).toBe(200);
    expect(((await res.json()) as GalleryDto).layout.furniture!.items).toEqual([{ id: 'f_round1', type: 'armchair', x: 3.2, z: 2.05, rotation: 270 }]);
  });

  it('가구가 없는 전시관은 furniture 가 없고, 가구를 보내지 않은 저장은 가구를 그대로 둔다', async () => {
    const { owner, gallery, artworks, url } = await setup(2);
    expect((await getGallery(owner, gallery.id)).layout).not.toHaveProperty('furniture');
    const furniture = [item('plantLarge', 6.2, 3)];
    expect((await owner.put(url, { furniture })).status).toBe(200);
    // 벽 색만 바꾸기, 액자만 옮기기, 작품 올리기 — 어느 것도 가구를 지우지 않는다
    expect((await owner.put(url, { wallColor: '#3a3a40' })).status).toBe(200);
    const [a, b] = artworks.map((x) => x.id) as [string, string];
    expect((await owner.put(url, { frames: { [a]: frame('back', -3.5), [b]: frame('right', -5) } })).status).toBe(200);
    expect((await owner.upload(gallery.id, await makeImage('png'), { title: '세 번째' })).status).toBe(201);
    const layout = (await getGallery(owner, gallery.id)).layout;
    expect(layout.furniture).toEqual({ version: 1, items: furniture });
    expect(layout.wallColor).toBe('#3a3a40');
    expect(layout.frames![b]).toEqual(frame('right', -5));
    // null 은 모두 치운다
    const cleared = await owner.put(url, { furniture: null });
    expect(((await cleared.json()) as GalleryDto).layout).not.toHaveProperty('furniture');
    expect(await stored(gallery.id)).not.toHaveProperty('furniture');
  });

  it('액자 배치·액자 스타일·벽·바닥과 가구를 한 번에 저장해도 아무것도 잃지 않는다', async () => {
    const { owner, gallery, artworks, url } = await setup(3);
    const [a, b, c] = artworks.map((x) => x.id) as [string, string, string];
    const frames = { [a]: frame('back', 0), [b]: frame('left', -4), [c]: frame('right', 4) };
    const furniture = [item('longBench', 0, -5.6, 0, '#8a5a3c'), item('sculpture', 4.5, -9.3), item('sofa', -6.3, 4.6, 90)];
    const res = await owner.put(url, { frames, furniture, frameStyle: 'gold', wallColor: '#a5403c', floorStyle: 'walnut' });
    expect(res.status, await res.clone().text()).toBe(200);
    const layout = (await getGallery(owner, gallery.id)).layout;
    expect(layout).toMatchObject({ version: 2, frames, frameStyle: 'gold', wallColor: '#a5403c', floorStyle: 'walnut', furniture: { version: 1, items: furniture } });
  });
});

describe('가구 서버 검증', () => {
  it('규칙에 어긋나는 배치는 400 으로 거절하고 이유를 알려 준다 (DB 는 그대로)', async () => {
    const { owner, gallery, url } = await setup(2);
    const sofa = item('sofa', 4, 3);
    const cases: [string, unknown, string][] = [
      ['겹침', [sofa, item('armchair', 4.2, 3.1)], '겹치거나'],
      ['벽 밖', [item('sofa', 6.6, 0)], '벽'],
      ['기본 벤치', [item('armchair', 0.5, 2.6)], '기본 벤치'],
      ['출입구', [item('plantSmall', 0, 7.5)], '출입구'],
      ['작품 앞', [item('sofa', 3.5, -8.3)], '작품 2'],
      ['모르는 종류', [{ id: 'f_piano1', type: 'piano', x: 0, z: 0, rotation: 0 }], ''],
      ['없는 색', [item('sofa', 4, 3, 0, '#000000')], '없는 색'],
      ['잘못된 ID', [{ ...sofa, id: 'sofa-1' }], 'ID'],
      ['같은 ID', [sofa, { ...item('plantSmall', -4, 3), id: sofa.id }], '같은 ID'],
      ['개수', Array.from({ length: FURNITURE_MAX_ITEMS + 1 }, (_, i) => item('plantSmall', -5 + (i % 6) * 1.2, -2 + Math.floor(i / 6) * 1.2)), `${FURNITURE_MAX_ITEMS}개`],
      ['좌표 범위', [item('sofa', 0, 40)], ''],
    ];
    for (const [name, furniture, text] of cases) {
      const res = await owner.put(url, { furniture });
      expect(res.status, name).toBe(400);
      expect(await errorCode(res.clone())).toMatch(/BAD_REQUEST|VALIDATION/);
      if (text) expect(await message(res), name).toContain(text);
    }
    expect(await stored(gallery.id)).not.toHaveProperty('furniture');
  });

  it('작품 앞까지 가는 길이 막히는 배치는 거절한다', async () => {
    const { owner, artworks, url } = await setup(1);
    // 안쪽 벽의 작품 앞을 소파 일곱 개로 가로막는다 (사이 0.15m)
    const row = [-5.55, -3.7, -1.85, 0, 1.85, 3.7, 5.55].map((x) => item('sofa', x, -5));
    expect(artworks).toHaveLength(1);
    const res = await owner.put(url, { furniture: row });
    expect(res.status).toBe(400);
    expect(await message(res)).toContain('길이 막힙니다');
    expect((await owner.put(url, { furniture: row.slice(1) })).status).toBe(200);
  });

  it('가구가 놓인 감상 공간 앞으로 액자를 옮기는 저장은 거절한다', async () => {
    const { owner, artworks, url } = await setup(2);
    const [a, b] = artworks.map((x) => x.id) as [string, string];
    expect((await owner.put(url, { furniture: [item('sofa', -6.3, 0, 90)] })).status).toBe(200);
    const res = await owner.put(url, { frames: { [a]: frame('back', -3.5), [b]: frame('left', 0) } });
    expect(res.status).toBe(400);
    expect(await message(res)).toContain('가구');
  });

  it('새 작품은 가구가 놓인 감상 공간 앞에 걸리지 않는다', async () => {
    const { owner, gallery, artworks, url } = await setup(2);
    const [a, b] = artworks.map((x) => x.id) as [string, string];
    // 세 번째 작품이 먼저 갈 자리(왼쪽 벽 -6) 앞에 소파를 둔다
    const sofa = item('sofa', -6.3, -6, 90);
    expect((await owner.put(url, { frames: { [a]: frame('back', -3.5), [b]: frame('back', 3.5) }, furniture: [sofa] })).status).toBe(200);
    const up = await owner.upload(gallery.id, await makeImage('png'), { title: '세 번째' });
    expect(up.status).toBe(201);
    const third = ((await up.json()) as ArtworkDto).id;
    const placed = (await getGallery(owner, gallery.id)).layout.frames![third]!;
    expect(rectsOverlap(furnitureRect(sofa), artZone(placed))).toBe(false);
  });

  it('남의 전시관은 고칠 수 없고, 로그인·이메일 인증이 필요하다', async () => {
    const { gallery, url } = await setup(0);
    const furniture = [item('sofa', 4, 3)];
    const other = (await signUp(app)).client;
    expect((await other.put(url, { furniture })).status).toBe(403);
    expect((await new Client(app).put(url, { furniture })).status).toBe(401);
    const unverified = (await signUp(app, {}, { verified: false })).client;
    const res = await unverified.put(url, { furniture });
    expect(res.status).toBe(403);
    expect(await errorCode(res)).toBe('EMAIL_NOT_VERIFIED');
    expect(await stored(gallery.id)).not.toHaveProperty('furniture');
  });

  it('DB 에 잘못 들어간 가구 값은 읽을 때 걸러 낸다', async () => {
    const { owner, gallery } = await setup(0);
    const good = item('plantSmall', 4, 3);
    await db
      .update(galleryLayouts)
      .set({ layoutData: { version: 1, slots: {}, furniture: { version: 1, items: [good, { id: 'f_bad01', type: 'rocket', x: 0, z: 0, rotation: 0 }, 'junk'] } } as never })
      .where(eq(galleryLayouts.galleryId, gallery.id));
    expect((await getGallery(owner, gallery.id)).layout.furniture).toEqual({ version: 1, items: [good] });
  });
});
