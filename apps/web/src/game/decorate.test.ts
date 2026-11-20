import { describe, expect, it } from 'vitest';
import { LIMITS } from '@gallery-town/shared';
import type { Gallery } from '../data/types';
import { applyDraft, artworkAt, draftOf, isDirty, layoutRequestOf, moveToSlot, setDecorItem, syncDraft, topViewCamera, topViewPan } from './decorate';

function makeGallery(slots: number[], layout: Partial<Gallery['layout']> = {}): Gallery {
  const artworks = slots.map((slot, i) => ({ id: `a${i + 1}`, title: `작품 ${i + 1}`, description: '', imageUrl: `/img/${i + 1}.webp`, slot, sortOrder: i }));
  return {
    id: 'g_test',
    ownerId: 'u1',
    ownerName: '주인',
    title: '테스트 전시관',
    description: '',
    category: 'photo',
    interiorTheme: 'wood',
    exterior: 'cottage',
    exteriorColor: '#f6e3c5',
    isPublic: true,
    isOperator: false,
    coverImageUrl: null,
    artworks,
    layout: { version: 1, slots: Object.fromEntries(artworks.map((a) => [a.id, a.slot])), ...layout },
    createdAt: '2026-11-20T00:00:00.000Z',
    updatedAt: '2026-11-20T00:00:00.000Z',
  };
}

describe('꾸미기 draft', () => {
  it('전시관의 저장된 모습에서 시작하고, 처음에는 바뀐 것이 없다', () => {
    const gallery = makeGallery([0, 3, 7], { frameStyle: 'gold', wallColor: '#2f3a5f' });
    const draft = draftOf(gallery);
    expect(draft).toEqual({ slots: { a1: 0, a2: 3, a3: 7 }, frameStyle: 'gold', wallColor: '#2f3a5f' });
    expect(isDirty(draft, gallery)).toBe(false);
    expect(applyDraft(gallery, draft).artworks).toEqual(gallery.artworks);
  });

  it('목록에 없는 꾸미기 값은 버린다 (테마 기본 모습)', () => {
    const gallery = makeGallery([0], { frameStyle: 'neon' as never, wallColor: '#123456', floorStyle: 'lava' as never });
    expect(draftOf(gallery)).toEqual({ slots: { a1: 0 } });
  });

  it('빈 자리로 옮기면 그 작품만 움직인다', () => {
    const gallery = makeGallery([0, 1]);
    const moved = moveToSlot(draftOf(gallery), 'a1', 5);
    expect(moved.slots).toEqual({ a1: 5, a2: 1 });
    expect(artworkAt(moved, 5)).toBe('a1');
    expect(artworkAt(moved, 0)).toBeNull();
    expect(isDirty(moved, gallery)).toBe(true);
  });

  it('작품이 있는 자리로 옮기면 서로 자리를 바꾼다', () => {
    const gallery = makeGallery([0, 1, 2]);
    const swapped = moveToSlot(draftOf(gallery), 'a1', 2);
    expect(swapped.slots).toEqual({ a1: 2, a2: 1, a3: 0 });
    // 다시 바꾸면 원래대로 돌아오고 바뀐 것이 없다고 본다
    const back = moveToSlot(swapped, 'a1', 0);
    expect(back.slots).toEqual({ a1: 0, a2: 1, a3: 2 });
    expect(isDirty(back, gallery)).toBe(false);
  });

  it('같은 자리·범위 밖 자리·없는 작품은 무시한다', () => {
    const draft = draftOf(makeGallery([0, 1]));
    expect(moveToSlot(draft, 'a1', 0)).toBe(draft);
    expect(moveToSlot(draft, 'a1', LIMITS.frameSlots)).toBe(draft);
    expect(moveToSlot(draft, 'a1', -1)).toBe(draft);
    expect(moveToSlot(draft, 'a1', 1.5)).toBe(draft);
    expect(moveToSlot(draft, 'nope', 3)).toBe(draft);
    expect(moveToSlot(draft, 'toString', 3)).toBe(draft);
  });

  it('여러 번 옮겨도 자리가 겹치지 않는다', () => {
    const gallery = makeGallery([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
    let draft = draftOf(gallery);
    for (let i = 0; i < 60; i++) draft = moveToSlot(draft, `a${(i % 10) + 1}`, (i * 7 + 3) % 10);
    expect(new Set(Object.values(draft.slots)).size).toBe(10);
    expect(Object.keys(draft.slots).sort()).toEqual(gallery.artworks.map((a) => a.id).sort());
  });

  it('꾸미기 항목을 바꾸고 null 로 되돌린다', () => {
    const gallery = makeGallery([0]);
    let draft = setDecorItem(draftOf(gallery), 'wallColor', '#a5403c');
    draft = setDecorItem(draft, 'floorStyle', 'walnut');
    draft = setDecorItem(draft, 'frameStyle', 'white');
    expect(isDirty(draft, gallery)).toBe(true);
    expect(applyDraft(gallery, draft).layout).toEqual({ version: 1, slots: { a1: 0 }, wallColor: '#a5403c', floorStyle: 'walnut', frameStyle: 'white' });

    draft = setDecorItem(draft, 'wallColor', null);
    draft = setDecorItem(draft, 'floorStyle', null);
    draft = setDecorItem(draft, 'frameStyle', null);
    expect(draft).toEqual({ slots: { a1: 0 } });
    expect(isDirty(draft, gallery)).toBe(false);
  });

  it('미리 보기는 원래 전시관을 바꾸지 않는다', () => {
    const gallery = makeGallery([0, 1]);
    const before = JSON.stringify(gallery);
    const shown = applyDraft(gallery, setDecorItem(moveToSlot(draftOf(gallery), 'a2', 9), 'wallColor', '#3f6b57'));
    expect(shown.artworks.map((a) => a.slot)).toEqual([0, 9]);
    expect(shown.layout.wallColor).toBe('#3f6b57');
    expect(JSON.stringify(gallery)).toBe(before);
    // 자리가 그대로인 작품은 같은 객체를 돌려준다 (액자를 다시 그리지 않게)
    expect(shown.artworks[0]).toBe(gallery.artworks[0]);
  });

  it('꾸미는 사이 작품이 늘거나 줄어도 draft 가 어긋나지 않는다', () => {
    const gallery = makeGallery([0, 1, 2]);
    const draft = moveToSlot(draftOf(gallery), 'a1', 4); // a1:4, a2:1, a3:2

    // a2 를 내리고, 새 작품 a4 가 서버에서 4번 자리(이미 a1 을 옮겨 둔 곳)를 받은 경우
    const changed: Gallery = { ...gallery, artworks: [gallery.artworks[0], gallery.artworks[2], { ...gallery.artworks[1], id: 'a4', slot: 4 }] };
    const synced = syncDraft(draft, changed);
    expect(synced.slots).toEqual({ a1: 4, a3: 2, a4: 0 });
    expect(layoutRequestOf(draft, changed).slots).toEqual({ a1: 4, a3: 2, a4: 0 });
    // 달라진 것이 없으면 같은 객체를 돌려준다
    expect(syncDraft(synced, changed)).toBe(synced);
  });

  it('저장 요청은 고르지 않은 항목을 null 로 보내 테마 기본으로 되돌린다', () => {
    const gallery = makeGallery([2, 5], { frameStyle: 'gold', floorStyle: 'tile' });
    const draft = setDecorItem(setDecorItem(draftOf(gallery), 'frameStyle', null), 'wallColor', '#faf8f3');
    expect(layoutRequestOf(draft, gallery)).toEqual({ slots: { a1: 2, a2: 5 }, frameStyle: null, wallColor: '#faf8f3', floorStyle: 'tile' });
  });
});

describe('위에서 보기 카메라', () => {
  const room = { halfW: 7, halfD: 10, height: 5 };
  const none = { top: 0, right: 0, bottom: 0 };
  /** 바닥 위의 점이 화면에서 어디에 오는지 (-1~1, 화면 가운데가 0). 벽 윗단은 y = 방 높이 */
  const project = (cam: { x: number; y: number; z: number }, fov: number, aspect: number, p: { x: number; y: number; z: number }) => {
    const t = Math.tan((fov * Math.PI) / 360);
    const depth = cam.y - p.y;
    return { sx: (p.x - cam.x) / (depth * t * aspect), sy: -(p.z - cam.z) / (depth * t) };
  };

  it.each([
    ['데스크톱 가로 화면', 55, 16 / 9, { top: 0.08, right: 0.26, bottom: 0 }],
    ['휴대폰 세로 화면', 74, 375 / 812, { top: 0.09, right: 0, bottom: 0.34 }],
    ['정사각형에 가까운 화면', 62, 1, none],
  ])('%s: 방 전체가 가려지지 않는 영역에 들어온다', (_name, fov, aspect, insets) => {
    const cam = topViewCamera({ ...room, fov, aspect, insets, zoom: 1, panX: 0, panZ: 0 });
    expect(cam.y).toBeGreaterThan(room.height + 5);
    // 벽 윗단의 네 모서리가 모두 화면 안, 패널이 가리지 않는 곳에 있다
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const p = project(cam, fov, aspect, { x: sx * room.halfW, y: room.height, z: sz * room.halfD });
        expect(p.sx).toBeGreaterThanOrEqual(-1);
        expect(p.sx).toBeLessThanOrEqual(1 - insets.right * 2 + 1e-9);
        expect(p.sy).toBeLessThanOrEqual(1 - insets.top * 2 + 1e-9);
        expect(p.sy).toBeGreaterThanOrEqual(-1 + insets.bottom * 2 - 1e-9);
      }
    }
    // 방 가운데(벽 윗단 높이)는 가려지지 않는 영역의 가운데에 온다
    const center = project(cam, fov, aspect, { x: 0, y: room.height, z: 0 });
    expect(center.sx).toBeCloseTo(-insets.right, 5);
    expect(center.sy).toBeCloseTo(insets.bottom - insets.top, 5);
  });

  it('확대하면 가까워지고, 범위를 넘는 배율은 잘라 낸다', () => {
    const base = { ...room, fov: 55, aspect: 1.6, insets: none, panX: 0, panZ: 0 };
    const far = topViewCamera({ ...base, zoom: 1 });
    const near = topViewCamera({ ...base, zoom: 2 });
    expect(near.y).toBeLessThan(far.y);
    expect(near.y).toBeGreaterThan(room.height);
    expect(topViewCamera({ ...base, zoom: 0.1 }).y).toBe(far.y);
    expect(topViewCamera({ ...base, zoom: 99 }).y).toBe(topViewCamera({ ...base, zoom: 3.2 }).y);
  });

  it('화면을 끈 만큼 바닥이 따라 움직인다', () => {
    const fov = 55;
    const cam = topViewCamera({ ...room, fov, aspect: 1.5, insets: none, zoom: 1, panX: 0, panZ: 0 });
    // 화면 높이의 절반을 아래로 끌면 화면 세로 절반에 해당하는 거리만큼 위쪽(-Z)을 보게 된다
    const pan = topViewPan(0, 300, cam.y, fov, 600);
    expect(pan.x).toBeCloseTo(0);
    expect(pan.z).toBeCloseTo(-cam.y * Math.tan((fov * Math.PI) / 360), 5);
    expect(topViewPan(120, 0, cam.y, fov, 600).x).toBeLessThan(0);
  });
});
