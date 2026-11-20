// 전시관 발견 (0.10.0): 공개 범위(전체·링크·비공개), 거리 부지 배정의 저장과 공유, 탐색 목록, 목록·검색 페이지, 실제 노출·방문 수.
import { eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { discoveryPeriod, STREET_LOT_COUNT, streetAssignmentId, type ArtworkDto, type DiscoveryDto, type GalleryDto, type GalleryPageDto, type StreetAssignmentDto } from '@gallery-town/shared';
import { db } from '../src/db/client';
import { artworks, categories, galleries, galleryDailyStats, streetAssignments, users } from '../src/db/schema';
import { Client, createGallery, errorCode, makeImage, makeTestApp, resetDb, signUp } from './helpers';

const { app } = makeTestApp();
beforeEach(resetDb);

const json = async <T>(res: Response) => {
  if (!res.ok) throw new Error(`${res.status} ${await res.text()}`);
  return (await res.json()) as T;
};
const anon = () => new Client(app);
const street = async (client: Client, category = 'photo') => json<StreetAssignmentDto>(await client.get(`/api/streets/${category}`));
const explore = async (client: Client, query = '') => json<GalleryPageDto>(await client.get(`/api/explore${query}`));
const discovery = async (client: Client, topics = '') => json<DiscoveryDto>(await client.get(`/api/discovery${topics ? `?topics=${topics}` : ''}`));
const stats = async (galleryId: string) => {
  const rows = await db.select().from(galleryDailyStats).where(eq(galleryDailyStats.galleryId, galleryId));
  return { impressions: rows.reduce((n, r) => n + r.impressions, 0), visits: rows.reduce((n, r) => n + r.visits, 0) };
};

/** 회원 한 명과 작품 n 점이 걸린 전시관 */
async function memberGallery(overrides: Record<string, unknown> = {}, artworkCount = 1) {
  const { client, user } = await signUp(app);
  const gallery = await createGallery(client, overrides);
  for (let i = 0; i < artworkCount; i++) {
    const res = await client.upload(gallery.id, await makeImage('png'), { title: `작품 ${i + 1}` });
    if (res.status !== 201) throw new Error(await res.text());
    (await res.json()) as ArtworkDto;
  }
  return { client, user, gallery };
}

/** 운영팀(큐레이터) 전시관 n 곳을 그 주제에 직접 넣는다 (시드와 같은 모양) */
async function curatorGalleries(category: string, count: number) {
  const opId = '00000000-0000-4000-8000-000000000001';
  await db
    .insert(users)
    .values({ id: opId, email: 'operator@gallery-town.invalid', nickname: 'Gallery Town 운영팀', avatar: { bodyType: 'male', hairStyle: 'short', hairColor: '#63402c', topColor: '#f2b134', pantsColor: '#2f3a5f', shoesColor: '#3a86c8' }, role: 'operator' })
    .onConflictDoNothing();
  const [cat] = await db.select().from(categories).where(eq(categories.slug, category));
  const ids: string[] = [];
  for (let i = 0; i < count; i++) {
    const id = `cur-${category}-${i}`;
    const at = new Date(Date.UTC(2026, 10, 18, 0, i));
    await db.insert(galleries).values({ id, ownerId: opId, title: `큐레이터 ${category} ${i}`, categoryId: cat!.id, theme: 'white', exterior: 'classic', exteriorColor: '#f6e3c5', visibility: 'public', createdAt: at, publishedAt: at });
    await db.insert(artworks).values({ id: `${id}-a1`, galleryId: id, title: '작품', imagePath: `/seed/${id}/1.svg` });
    ids.push(id);
  }
  return ids;
}

describe('공개 범위', () => {
  it('링크 공개: 주소로는 누구나 들어가고(이미지 포함) 거리·탐색·검색·추천에는 나오지 않는다', async () => {
    await curatorGalleries('photo', 3);
    const { gallery, client } = await memberGallery({ visibility: 'unlisted', title: '링크로만' });
    expect(gallery.visibility).toBe('unlisted');
    expect(gallery.isPublic).toBe(false);
    expect(gallery.publishedAt).toBeNull();
    const fetched = await json<GalleryDto>(await anon().get(`/api/galleries/${gallery.id}`));
    expect(fetched.title).toBe('링크로만');
    // 업로드 이미지도 주소를 아는 사람에게 준다 (공용 캐시에는 남기지 않음)
    const image = await anon().get(fetched.artworks[0]!.imageUrl);
    expect(image.status).toBe(200);
    expect(image.headers.get('cache-control')).toContain('private');

    expect((await street(anon())).lots.map((l) => l.gallery.id)).not.toContain(gallery.id);
    expect((await explore(anon(), '?q=링크')).items).toHaveLength(0);
    const d = await discovery(anon(), 'photo');
    expect(Object.values(d.sections).flat().map((g) => g.id)).not.toContain(gallery.id);
    // 주인이 봐도 탐색에는 나오지 않는다 (목록은 누구에게나 같다)
    expect((await explore(client, '?q=링크')).items).toHaveLength(0);
  });

  it('비공개: 주인이 아니면 ID 를 직접 넣어도 404 (이미지·방문·추천 포함), 주인은 볼 수 있다', async () => {
    const { gallery, client } = await memberGallery({ visibility: 'private' });
    const other = (await signUp(app)).client;
    for (const who of [anon(), other]) {
      expect((await who.get(`/api/galleries/${gallery.id}`)).status).toBe(404);
      expect((await who.post(`/api/galleries/${gallery.id}/visits`)).status).toBe(404);
      expect((await who.get(`/api/galleries/${gallery.id}/related`)).status).toBe(404);
    }
    const mine = await json<GalleryDto>(await client.get(`/api/galleries/${gallery.id}`));
    expect(mine.visibility).toBe('private');
    expect((await anon().get(mine.artworks[0]!.imageUrl)).status).toBe(404);
    expect((await client.get(mine.artworks[0]!.imageUrl)).status).toBe(200);
    // 남의 비공개 전시관을 고치려 하면 404, 남의 링크 공개 전시관은 403
    expect((await other.patch(`/api/galleries/${gallery.id}`, { title: '바꿈' })).status).toBe(404);
    const unlisted = await memberGallery({ visibility: 'unlisted' });
    expect((await other.patch(`/api/galleries/${unlisted.gallery.id}`, { title: '바꿈' })).status).toBe(403);
  });

  it('없는 전시관은 404, 이전 클라이언트의 isPublic 도 그대로 받는다', async () => {
    expect(await errorCode(await anon().get('/api/galleries/g_nonexistent00'))).toBe('NOT_FOUND');
    const { client } = await signUp(app);
    const g = await createGallery(client, { isPublic: false });
    expect(g.visibility).toBe('private');
    const patched = await json<GalleryDto>(await client.patch(`/api/galleries/${g.id}`, { isPublic: true }));
    expect(patched.visibility).toBe('public');
    expect((await client.patch(`/api/galleries/${g.id}`, { visibility: 'hidden' })).status).toBe(400);
  });

  it('공개 범위를 바꾸면 목록에 바로 반영되고, 처음 공개한 시각은 수정·다시 공개해도 바뀌지 않는다', async () => {
    const { gallery, client } = await memberGallery({ title: '오르내리는 전시' });
    const first = gallery.publishedAt!;
    expect(first).toBeTruthy();
    expect((await explore(anon(), '?q=오르내리는')).items.map((g) => g.id)).toEqual([gallery.id]);

    await client.patch(`/api/galleries/${gallery.id}`, { visibility: 'unlisted' });
    expect((await explore(anon(), '?q=오르내리는')).items).toHaveLength(0);
    await client.patch(`/api/galleries/${gallery.id}`, { visibility: 'private' });
    expect((await anon().get(`/api/galleries/${gallery.id}`)).status).toBe(404);
    await new Promise((r) => setTimeout(r, 15));
    const back = await json<GalleryDto>(await client.patch(`/api/galleries/${gallery.id}`, { visibility: 'public', title: '오르내리는 전시 2' }));
    expect(back.publishedAt).toBe(first);
    expect((await explore(anon(), '?q=오르내리는')).items.map((g) => g.id)).toEqual([gallery.id]);

    // 처음에 링크 공개로 만들었다가 전체 공개하면 그때가 처음 공개한 시각
    const later = await memberGallery({ visibility: 'unlisted' });
    expect(later.gallery.publishedAt).toBeNull();
    const opened = await json<GalleryDto>(await later.client.patch(`/api/galleries/${later.gallery.id}`, { visibility: 'public' }));
    expect(Date.parse(opened.publishedAt!)).toBeGreaterThan(Date.parse(first));
  });

  it('기존 데이터 이전: 이미 전체 공개인 전시관은 만든 시각이 처음 공개한 시각이고, 비공개는 비어 있다', async () => {
    const rows = await db.execute(sql`select count(*)::int as n from galleries where visibility = 'public' and published_at is null`);
    expect((rows.rows[0] as { n: number }).n).toBe(0);
  });
});

describe('거리 부지 배정', () => {
  it('후보가 없어도 오류 없이 빈 거리', async () => {
    const s = await street(anon(), 'pets');
    expect(s.id).toBe(streetAssignmentId('pets', discoveryPeriod(new Date()).key));
    expect(s.lots).toEqual([]);
  });

  it('회원 전시관이 적으면 큐레이터 전시관으로 채우고, 새로 공개한 전시관에 자리를 준다', async () => {
    await curatorGalleries('photo', 10);
    const { gallery } = await memberGallery();
    const s = await street(anon());
    expect(s.lots).toHaveLength(STREET_LOT_COUNT);
    const mine = s.lots.find((l) => l.gallery.id === gallery.id);
    expect(mine?.reason).toBe('new');
    expect(s.lots.filter((l) => l.reason === 'curator')).toHaveLength(STREET_LOT_COUNT - 1);
    // 큐레이터 전시관은 운영팀 표시를 그대로 갖는다
    for (const l of s.lots.filter((x) => x.reason === 'curator')) expect(l.gallery.isOperator).toBe(true);
  });

  it('작품이 없는 전시관과 다른 주제의 전시관은 거리에 서지 않고, 같은 전시관이 두 번 서지 않는다', async () => {
    await curatorGalleries('photo', 3);
    const empty = await memberGallery({}, 0);
    const travel = await memberGallery({ category: 'travel' });
    const members: string[] = [];
    for (let i = 0; i < 6; i++) members.push((await memberGallery()).gallery.id);
    const s = await street(anon());
    const ids = s.lots.map((l) => l.gallery.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).not.toContain(empty.gallery.id);
    expect(ids).not.toContain(travel.gallery.id);
    for (const l of s.lots) expect(l.gallery.category).toBe('photo');
    // 회원 전시관이 충분하면 몫대로: 회원 6곳 + 큐레이터 2곳
    expect(s.lots.filter((l) => l.reason === 'curator')).toHaveLength(2);
    expect(ids.filter((id) => members.includes(id))).toHaveLength(6);
  });

  it('같은 배정 ID 는 같은 구성: 기간 중에 새 전시관이 생겨도 바뀌지 않고, ID 로 받아도 같다', async () => {
    await curatorGalleries('photo', 6);
    const before = await street(anon());
    const late = await memberGallery();
    const again = await street((await signUp(app)).client);
    expect(again.id).toBe(before.id);
    expect(again.lots.map((l) => [l.index, l.gallery.id, l.reason])).toEqual(before.lots.map((l) => [l.index, l.gallery.id, l.reason]));
    expect(again.lots.map((l) => l.gallery.id)).not.toContain(late.gallery.id);
    const byId = await json<StreetAssignmentDto>(await anon().get(`/api/streets/assignments/${encodeURIComponent(before.id)}`));
    expect(byId.lots.map((l) => l.gallery.id)).toEqual(before.lots.map((l) => l.gallery.id));
    // 저장되지 않은 지난 기간·형식이 틀린 ID 는 404
    expect((await anon().get(`/api/streets/assignments/${encodeURIComponent('photo:20200101T00')}`)).status).toBe(404);
    expect((await anon().get('/api/streets/assignments/nope')).status).toBe(404);
    expect((await anon().get('/api/streets/unknown')).status).toBe(400);
    expect(await db.select().from(streetAssignments)).toHaveLength(1);
  });

  it('배정된 전시관이 비공개가 되면 그 자리는 예비 후보로 채워지고, 모두에게 같은 결과다', async () => {
    await curatorGalleries('photo', 9);
    const { gallery, client } = await memberGallery();
    const before = await street(anon());
    const lot = before.lots.find((l) => l.gallery.id === gallery.id)!;
    expect(lot).toBeTruthy();
    await client.patch(`/api/galleries/${gallery.id}`, { visibility: 'private' });
    const a = await street(anon());
    const b = await street((await signUp(app)).client);
    expect(a.lots.map((l) => l.gallery.id)).not.toContain(gallery.id);
    const filled = a.lots.find((l) => l.index === lot.index)!;
    expect(filled.reason).toBe('curator');
    expect(b.lots.map((l) => l.gallery.id)).toEqual(a.lots.map((l) => l.gallery.id));
  });

  it('광장의 대표 전시관은 주제마다 지금 거리 배정의 첫 부지다', async () => {
    await curatorGalleries('photo', 2);
    await curatorGalleries('travel', 2);
    const plaza = await json<{ galleries: GalleryDto[] }>(await anon().get('/api/plaza'));
    expect(plaza.galleries.map((g) => g.category)).toEqual(['photo', 'travel']);
    expect(plaza.galleries[0]!.id).toBe((await street(anon(), 'photo')).lots[0]!.gallery.id);
  });
});

describe('탐색 목록·검색', () => {
  it('추천 목록: 기록이 없어도 동작하고, 관심 주제를 주면 그 주제를 먼저 보여 준다. 한 전시관은 한 목록에만', async () => {
    await curatorGalleries('photo', 3);
    await curatorGalleries('pets', 3);
    const { gallery } = await memberGallery({ category: 'pets' });
    const plain = await discovery(anon());
    expect(plain.sections.topic).toEqual([]);
    expect(plain.sections.fresh.map((g) => g.id)).toContain(gallery.id);
    expect(plain.counts.photo).toBe(3);
    expect(plain.counts.pets).toBe(4);
    const personal = await discovery(anon(), 'pets,unknown');
    expect(personal.sections.topic.length).toBeGreaterThan(0);
    for (const g of personal.sections.topic) expect(g.category).toBe('pets');
    const all = Object.values(personal.sections).flat().map((g) => g.id);
    expect(new Set(all).size).toBe(all.length);
  });

  it('최신 공개순 페이지 나누기: 겹치거나 빠지는 것 없이 끝까지, 주제로 거르기', async () => {
    await curatorGalleries('photo', 3);
    const mine: string[] = [];
    for (let i = 0; i < 5; i++) mine.push((await memberGallery({ title: `시리즈 ${i}` })).gallery.id);
    const seen: string[] = [];
    let cursor: string | null = '';
    let pages = 0;
    while (cursor !== null) {
      const page = await explore(anon(), `?limit=3${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`);
      seen.push(...page.items.map((g) => g.id));
      cursor = page.nextCursor;
      if (++pages > 10) throw new Error('끝나지 않음');
    }
    expect(seen).toHaveLength(8);
    expect(new Set(seen).size).toBe(8);
    // 가장 최근에 공개한 것이 먼저
    expect(seen.slice(0, 5)).toEqual([...mine].reverse());
    expect((await explore(anon(), '?category=travel')).items).toHaveLength(0);
    expect((await anon().get('/api/explore?cursor=garbage')).status).toBe(400);
    expect((await anon().get('/api/explore?limit=500')).status).toBe(400);
  });

  it('제목 검색: 대소문자 무시, %·_ 는 글자 그대로', async () => {
    await memberGallery({ title: 'Blue 100% Sky' });
    await memberGallery({ title: 'Blue sky' });
    expect((await explore(anon(), `?q=${encodeURIComponent('100%')}`)).items.map((g) => g.title)).toEqual(['Blue 100% Sky']);
    expect((await explore(anon(), '?q=BLUE')).items).toHaveLength(2);
    expect((await explore(anon(), `?q=${encodeURIComponent('_')}`)).items).toHaveLength(0);
  });

  it('같은 주제의 다른 전시관 (전시관 안의 추천): 자기 자신과 공개되지 않은 것은 빠진다', async () => {
    await curatorGalleries('photo', 4);
    const { gallery } = await memberGallery();
    const hidden = await memberGallery({ visibility: 'unlisted' });
    const related = await json<{ items: { id: string; category: string }[] }>(await anon().get(`/api/galleries/${gallery.id}/related?limit=3`));
    expect(related.items).toHaveLength(3);
    const ids = related.items.map((g) => g.id);
    expect(ids).not.toContain(gallery.id);
    expect(ids).not.toContain(hidden.gallery.id);
    for (const g of related.items) expect(g.category).toBe('photo');
  });
});

describe('실제 노출·방문 수', () => {
  it('거리를 본 사람마다 한 번씩 노출을 센다 (자기 전시관은 빼고), 큐레이터 시드는 수를 만들지 않는다', async () => {
    await curatorGalleries('photo', 2);
    const { gallery, client: owner } = await memberGallery();
    const s = await street(anon());
    expect(await stats(gallery.id)).toEqual({ impressions: 0, visits: 0 });
    const viewer = (await signUp(app)).client;
    expect((await viewer.post(`/api/streets/assignments/${encodeURIComponent(s.id)}/views`)).status).toBe(204);
    expect((await viewer.post(`/api/streets/assignments/${encodeURIComponent(s.id)}/views`)).status).toBe(204);
    expect((await stats(gallery.id)).impressions).toBe(1);
    await owner.post(`/api/streets/assignments/${encodeURIComponent(s.id)}/views`);
    // 주인은 자기 전시관의 노출로 세지 않는다 (다른 건물은 센다)
    expect((await stats(gallery.id)).impressions).toBe(1);
    expect((await stats('cur-photo-0')).impressions).toBe(2);
    expect((await anon().post('/api/streets/assignments/nope/views')).status).toBe(404);
  });

  it('방문은 다른 사람이 들어온 것만, 같은 사람은 30분에 한 번 센다', async () => {
    const { gallery, client: owner } = await memberGallery();
    await owner.post(`/api/galleries/${gallery.id}/visits`);
    expect((await stats(gallery.id)).visits).toBe(0);
    const a = (await signUp(app)).client;
    const b = (await signUp(app)).client;
    await a.post(`/api/galleries/${gallery.id}/visits`);
    await a.post(`/api/galleries/${gallery.id}/visits`);
    await b.post(`/api/galleries/${gallery.id}/visits`);
    expect((await stats(gallery.id)).visits).toBe(2);
    // 수는 화면에 내보내지 않는다 (순위 경쟁·허위 지표 없음)
    expect(JSON.stringify(await json(await anon().get(`/api/galleries/${gallery.id}`)))).not.toContain('visits');
  });
});
