// 볼 수 없게 된 전시관을 이 브라우저에서 치우는 것 (D-144): data/galleries.ts 의 revokeGallery·recheckGallery, store 의 galleryLost·syncLightbox
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useGame } from '../store';
import { getGallery, listGalleries, plazaGallery, recheckGallery, revokeGallery, upsertGallery } from './galleries';
import type { Artwork, Gallery } from './types';

const art = (id: string, over: Partial<Artwork> = {}): Artwork => ({ id, title: id, description: '', kind: 'photo', imageUrl: `/api/files/u/${id}.webp`, slot: 0, sortOrder: 0, ...over }) as Artwork;
const member = (id: string, artworks: Artwork[] = [art('a1'), art('a2')]): Gallery => ({ ...listGalleries()[0]!, id, title: `회원 전시 ${id}`, isOperator: false, ownerId: 'owner-1', ownerName: '주인', artworks, layout: { version: 1, slots: {} } }) as Gallery;
const respond = (status: number, body: unknown) => vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })));

afterEach(() => {
  vi.unstubAllGlobals();
  useGame.setState({ lightbox: null, panel: null, prompt: null, lostGalleries: new Set() });
});

describe('볼 수 없게 된 전시관 치우기', () => {
  it('목록에서 빼고, 그 전시관의 확대 보기·방명록·안내를 닫고, 볼 수 없는 전시관으로 표시한다', () => {
    const g = member('g_lost');
    const other = member('g_other');
    upsertGallery(g);
    upsertGallery(other);
    useGame.getState().openLightbox(g, g.artworks[0]!);
    useGame.setState({ panel: 'guestbook', prompt: { id: 'art:a1', label: '크게 보기', action: () => {} } });
    const before = useGame.getState().dataVersion;

    expect(revokeGallery('g_lost')).toBe(true);
    expect(getGallery('g_lost')).toBeUndefined();
    expect(getGallery('g_other')).toBeDefined();
    const s = useGame.getState();
    expect(s.lightbox).toBeNull();
    expect(s.panel).toBeNull();
    expect(s.prompt).toBeNull();
    expect([...s.lostGalleries]).toEqual(['g_lost']);
    // 장면이 다시 그려진다 (전시관 장면이 내려간다)
    expect(s.dataVersion).toBeGreaterThan(before);
    // 다른 곳으로 가면 표시를 비운다 — 다시 찾아오면 서버에 새로 묻는다
    s.clearLostGalleries();
    expect(useGame.getState().lostGalleries.size).toBe(0);
    revokeGallery('g_other');
  });

  it('다른 전시관의 확대 보기와 다른 패널은 닫지 않는다', () => {
    const g = member('g_lost2');
    const other = member('g_keep');
    upsertGallery(g);
    upsertGallery(other);
    useGame.getState().openLightbox(other, other.artworks[0]!);
    useGame.setState({ panel: 'explore' });
    revokeGallery('g_lost2');
    expect(useGame.getState().lightbox?.gallery.id).toBe('g_keep');
    expect(useGame.getState().panel).toBe('explore');
    revokeGallery('g_keep');
  });

  it('번들에 든 큐레이터 전시관은 치우지 않는다 (누구에게나 공개된 예시다)', () => {
    const seed = listGalleries()[0]!;
    expect(revokeGallery(seed.id)).toBe(false);
    expect(getGallery(seed.id)).toBe(seed);
    expect(useGame.getState().lostGalleries.size).toBe(0);
    expect(plazaGallery(seed.category)).toBeDefined();
  });
});

describe('들어와 있는 전시관을 다시 받기', () => {
  it('숨겨진 작품이 빠진 응답이면 벽에서 내리고, 그 작품의 확대 보기를 닫는다 (다른 작품을 보던 중이면 그대로)', async () => {
    const g = member('g_live', [art('a1'), art('a2'), art('a3')]);
    upsertGallery(g);
    // a2 를 보던 중 a3 이 숨겨졌다
    useGame.getState().openLightbox(g, g.artworks[1]!);
    respond(200, { ...g, artworks: [g.artworks[0], g.artworks[1]] });
    await recheckGallery('g_live');
    expect(getGallery('g_live')!.artworks.map((a) => a.id)).toEqual(['a1', 'a2']);
    const open = useGame.getState().lightbox!;
    // 보던 작품의 객체는 그대로 (영상 플레이어가 다시 만들어지지 않는다), 앞뒤로 넘길 목록은 새것
    expect(open.artwork).toBe(g.artworks[1]);
    expect(open.gallery.artworks.map((a) => a.id)).toEqual(['a1', 'a2']);
    // 이번에는 보던 a2 가 숨겨졌다
    respond(200, { ...g, artworks: [g.artworks[0]] });
    await recheckGallery('g_live');
    expect(useGame.getState().lightbox).toBeNull();
    expect(useGame.getState().lostGalleries.size).toBe(0);
    revokeGallery('g_live');
  });

  it('볼 수 없는 전시관(404)이 됐으면 치우고, 서버에 닿지 않으면 그대로 둔다', async () => {
    const g = member('g_gone');
    upsertGallery(g);
    // 서버에 닿지 않음: 지금 보던 것을 그대로 둔다
    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new TypeError('network'))));
    await recheckGallery('g_gone');
    expect(getGallery('g_gone')).toBeDefined();
    // 5xx 도 마찬가지
    respond(503, { error: { code: 'DB_UNAVAILABLE', message: '…' } });
    await recheckGallery('g_gone');
    expect(getGallery('g_gone')).toBeDefined();
    respond(404, { error: { code: 'NOT_FOUND', message: '전시관을 찾을 수 없습니다.' } });
    await recheckGallery('g_gone');
    expect(getGallery('g_gone')).toBeUndefined();
    expect(useGame.getState().lostGalleries.has('g_gone')).toBe(true);
  });

  it('알림이 몰려와도 요청은 한 번에 하나씩이고, 마지막 알림 뒤의 상태로 끝난다', async () => {
    const g = member('g_burst', [art('a1'), art('a2')]);
    upsertGallery(g);
    let calls = 0;
    const waiting: ((r: Response) => void)[] = [];
    vi.stubGlobal('fetch', vi.fn(() => (calls++, new Promise<Response>((resolve) => waiting.push(resolve)))));
    const json = (artworks: Artwork[]) => new Response(JSON.stringify({ ...g, artworks }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    const first = recheckGallery('g_burst');
    void recheckGallery('g_burst');
    void recheckGallery('g_burst');
    void recheckGallery('g_burst');
    expect(calls).toBe(1);
    waiting.shift()!(json([g.artworks[0]!, g.artworks[1]!]));
    await vi.waitFor(() => expect(calls).toBe(2));
    waiting.shift()!(json([g.artworks[0]!]));
    await first;
    expect(calls).toBe(2);
    expect(getGallery('g_burst')!.artworks.map((a) => a.id)).toEqual(['a1']);
    revokeGallery('g_burst');
  });
});
