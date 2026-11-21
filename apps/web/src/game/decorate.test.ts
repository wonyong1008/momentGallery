import { describe, expect, it } from 'vitest';
import { FRAME_SIZE_SPECS, legacyPlacement, validateFrames, wallFeaturesOf, type FramePlacement } from '@gallery-town/shared';
import type { Gallery } from '../data/types';
import {
  applyDraft,
  draftOf,
  framesChanged,
  galleryFrames,
  isDirty,
  layoutRequestOf,
  moveFrame,
  moveFrameToWall,
  nudgeFrame,
  placementAt,
  resizeFrame,
  setDecorItem,
  setFrameStyleOf,
  spotsFor,
  swapFrames,
  syncDraft,
  topViewCamera,
  topViewPan,
} from './decorate';

function makeGallery(slots: number[], layout: Partial<Gallery['layout']> = {}, interiorTheme: Gallery['interiorTheme'] = 'wood'): Gallery {
  const artworks = slots.map((slot, i) => ({ id: `a${i + 1}`, title: `작품 ${i + 1}`, description: '', kind: 'photo' as const, imageUrl: `/img/${i + 1}.webp`, slot, sortOrder: i }));
  return {
    id: 'g_test',
    ownerKey: 'u1',
    ownerName: '주인',
    title: '테스트 전시관',
    description: '',
    category: 'photo',
    interiorTheme,
    exterior: 'cottage',
    exteriorColor: '#f6e3c5',
    isPublic: true,
    visibility: 'public',
    isOperator: false,
    publishedAt: null,
    coverImageUrl: null,
    artworks,
    layout: { version: 1, slots: Object.fromEntries(artworks.map((a) => [a.id, a.slot])), ...layout },
    createdAt: '2026-11-20T00:00:00.000Z',
    commentsEnabled: true,
    guestbookEnabled: true,
    updatedAt: '2026-11-20T00:00:00.000Z',
  };
}

const wood = wallFeaturesOf('wood');
const white = wallFeaturesOf('white');
const legacy = (slot: number) => legacyPlacement(slot)!;
const frame = (wallId: FramePlacement['wallId'], size: FramePlacement['size'], x: number, y = FRAME_SIZE_SPECS[size].centerY): FramePlacement => ({ wallId, size, position: { x, y }, rotation: 0 });

describe('꾸미기 draft', () => {
  it('전시관의 저장된 모습에서 시작하고, 처음에는 바뀐 것이 없다', () => {
    const gallery = makeGallery([0, 3, 7], { frameStyle: 'gold', wallColor: '#2f3a5f' });
    const draft = draftOf(gallery);
    expect(draft).toEqual({ slots: { a1: 0, a2: 3, a3: 7 }, frames: { a1: legacy(0), a2: legacy(3), a3: legacy(7) }, furniture: [], frameStyle: 'gold', wallColor: '#2f3a5f' });
    expect(isDirty(draft, gallery)).toBe(false);
    expect(applyDraft(gallery, draft).artworks).toEqual(gallery.artworks);
  });

  it('이전 형식(자리 번호만 있는 전시관)은 예전 자리 10곳에 보통 크기로 풀린다', () => {
    const gallery = makeGallery([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
    const frames = galleryFrames(gallery);
    expect(Object.keys(frames)).toEqual(gallery.artworks.map((a) => a.id));
    gallery.artworks.forEach((a) => expect(frames[a.id]).toEqual(legacy(a.slot)));
    // 같은 전시관 객체에는 같은 결과를 돌려준다 (장면을 다시 그리지 않게)
    expect(galleryFrames(gallery)).toBe(frames);
  });

  it('새 형식으로 저장된 배치는 그대로 읽는다', () => {
    const frames = { a1: frame('back', 'hero', 0), a2: { ...frame('left', 'small', -2, 3.2), frameStyle: 'gold' as const, aspect: 0.75 } };
    const gallery = makeGallery([0, 1], { version: 2, frames }, 'white');
    expect(galleryFrames(gallery)).toEqual(frames);
    expect(isDirty(draftOf(gallery), gallery)).toBe(false);
  });

  it('목록에 없는 꾸미기 값은 버린다 (테마 기본 모습)', () => {
    const gallery = makeGallery([0], { frameStyle: 'neon' as never, wallColor: '#123456', floorStyle: 'lava' as never });
    expect(draftOf(gallery)).toEqual({ slots: { a1: 0 }, frames: { a1: legacy(0) }, furniture: [] });
  });

  it('꾸미기 항목을 바꾸고 null 로 되돌린다', () => {
    const gallery = makeGallery([0]);
    let draft = setDecorItem(draftOf(gallery), 'wallColor', '#a5403c');
    draft = setDecorItem(draft, 'floorStyle', 'walnut');
    draft = setDecorItem(draft, 'frameStyle', 'white');
    expect(isDirty(draft, gallery)).toBe(true);
    expect(applyDraft(gallery, draft).layout).toEqual({ version: 2, slots: { a1: 0 }, frames: { a1: legacy(0) }, wallColor: '#a5403c', floorStyle: 'walnut', frameStyle: 'white' });

    draft = setDecorItem(draft, 'wallColor', null);
    draft = setDecorItem(draft, 'floorStyle', null);
    draft = setDecorItem(draft, 'frameStyle', null);
    expect(draft).toEqual({ slots: { a1: 0 }, frames: { a1: legacy(0) }, furniture: [] });
    expect(isDirty(draft, gallery)).toBe(false);
  });

  it('미리 보기는 원래 전시관을 바꾸지 않는다', () => {
    const gallery = makeGallery([0, 1]);
    const before = JSON.stringify(gallery);
    const moved = moveFrame(draftOf(gallery), 'a2', { wallId: 'right', x: 6 }, wood);
    expect(moved.issue).toBeNull();
    const shown = applyDraft(gallery, setDecorItem(moved.draft, 'wallColor', '#3f6b57'));
    expect(shown.layout.frames?.a2).toMatchObject({ wallId: 'right', position: { x: 6, y: 2.25 } });
    expect(shown.layout.wallColor).toBe('#3f6b57');
    expect(JSON.stringify(gallery)).toBe(before);
    // 작품 객체는 그대로다 (사진을 다시 불러오지 않게)
    expect(shown.artworks[0]).toBe(gallery.artworks[0]);
  });

  it('꾸미는 사이 작품이 늘거나 줄어도 draft 가 어긋나지 않는다', () => {
    const gallery = makeGallery([0, 1, 2]);
    // a1 을 오른쪽 벽 가운데(예전 5번 자리)로 옮겨 둔다
    const draft = moveFrame(draftOf(gallery), 'a1', { wallId: 'right', x: 0 }, wood).draft;

    // a2 를 내리고, 새 작품 a4 가 서버에서 5번 자리(a1 을 옮겨 둔 곳)를 받은 경우
    const changed: Gallery = { ...gallery, artworks: [gallery.artworks[0], gallery.artworks[2], { ...gallery.artworks[1], id: 'a4', slot: 5 }] };
    const synced = syncDraft(draft, changed);
    expect(Object.keys(synced.frames).sort()).toEqual(['a1', 'a3', 'a4']);
    expect(synced.frames.a1).toBe(draft.frames.a1);
    // 새 작품은 겹치지 않는 자리에 걸린다
    expect(validateFrames(synced.frames, wood)).toBeNull();
    expect(synced.slots).toEqual({ a1: 0, a3: 2, a4: 5 });
    // 달라진 것이 없으면 같은 객체를 돌려준다
    expect(syncDraft(synced, changed)).toBe(synced);
  });

  it('저장 요청은 고르지 않은 항목을 null 로 보내 테마 기본으로 되돌린다', () => {
    const gallery = makeGallery([2, 5], { frameStyle: 'gold', floorStyle: 'tile' });
    const draft = setDecorItem(setDecorItem(draftOf(gallery), 'frameStyle', null), 'wallColor', '#faf8f3');
    // 액자를 건드리지 않은 이전 형식 전시관은 frames 를 보내지 않는다 (이전 형식으로 남는다)
    expect(layoutRequestOf(draft, gallery)).toEqual({ slots: { a1: 2, a2: 5 }, frameStyle: null, wallColor: '#faf8f3', floorStyle: 'tile' });
  });

  it('액자를 바꾸면 저장 요청에 모든 작품의 배치가 실린다', () => {
    const gallery = makeGallery([0, 1]);
    const draft = resizeFrame(draftOf(gallery), 'a1', 'small', wood, 1.5).draft;
    expect(framesChanged(draft, gallery)).toBe(true);
    const request = layoutRequestOf(draft, gallery);
    expect(Object.keys(request.frames ?? {})).toEqual(['a1', 'a2']);
    expect(request.frames?.a1).toMatchObject({ wallId: 'back', size: 'small', position: { x: -3.5, y: 2.1 }, aspect: 1.5 });
    expect(request.frames?.a2).toEqual(legacy(1));
    // 이미 새 형식으로 저장된 전시관은 바꾸지 않아도 배치를 보낸다
    const saved = makeGallery([0, 1], { version: 2, frames: request.frames });
    expect(layoutRequestOf(draftOf(saved), saved).frames).toEqual(request.frames);
  });
});

describe('액자 크기 바꾸기', () => {
  it('자리가 넉넉하면 그 자리에서 크기만 바뀌고, 높이는 그 크기의 기본 높이가 된다', () => {
    const gallery = makeGallery([4]); // 왼쪽 벽 가운데
    const draft = draftOf(gallery);
    for (const size of ['small', 'large', 'hero'] as const) {
      const result = resizeFrame(draft, 'a1', size, wood);
      expect(result.issue).toBeNull();
      expect(result.draft.frames.a1).toMatchObject({ wallId: 'left', size, position: { x: 0, y: FRAME_SIZE_SPECS[size].centerY } });
      expect(isDirty(result.draft, gallery)).toBe(true);
    }
    // 같은 크기를 다시 고르면 바뀌는 것이 없다
    expect(resizeFrame(draft, 'a1', 'medium', wood).draft).toBe(draft);
  });

  it('옆 작품과 겹치면 바꾸지 않고 이유를 알려 준다 (다른 작품을 덮어쓰지 않는다)', () => {
    const gallery = makeGallery([2, 4]); // 왼쪽 벽 안쪽·가운데
    // 가운데 작품을 메인 크기로 키운다 (양옆에 여유가 있어 그 자리에서 된다)
    const draft = resizeFrame(draftOf(gallery), 'a2', 'hero', wood).draft;
    expect(draft.frames.a2.size).toBe('hero');
    // 그 옆 작품까지 메인 크기로 키우면 메인 작품끼리의 간격(0.8m)이 나오지 않는다
    const result = resizeFrame(draft, 'a1', 'hero', wood);
    expect(result.issue).toEqual({ code: 'overlap', artworkId: 'a2' });
    expect(result.draft).toBe(draft);
    // 큰 크기까지는 그 자리에서 된다
    expect(resizeFrame(draft, 'a1', 'large', wood).issue).toBeNull();
    // 메인 크기를 걸 수 있는 다른 자리는 있다 (양옆 벽. 안쪽 벽은 창, 문 쪽 벽은 문 때문에 안 된다)
    const spots = spotsFor(draft, 'a1', wood, { size: 'hero' }).filter((s) => s.wallId === 'right');
    expect(spots.length).toBeGreaterThan(0);
    expect(spotsFor(draft, 'a1', wood, { size: 'hero' }).every((s) => s.size === 'hero' && (s.wallId === 'left' || s.wallId === 'right'))).toBe(true);
    // 그 자리를 고르면 크기와 자리가 함께 바뀐다
    const placed = moveFrame(draft, 'a1', { wallId: spots[0].wallId, x: spots[0].position.x, y: spots[0].position.y }, wood, { size: 'hero' });
    expect(placed.issue).toBeNull();
    expect(placed.draft.frames.a1).toMatchObject({ wallId: 'right', size: 'hero' });
    expect(placed.draft.frames.a2).toBe(draft.frames.a2);
  });

  it('벽 끝에 가까운 액자를 키우면 벽 안쪽으로 당겨진다', () => {
    const gallery = makeGallery([0]);
    const near = moveFrame(draftOf(gallery), 'a1', { wallId: 'left', x: 7.5 }, wood).draft;
    const result = resizeFrame(near, 'a1', 'hero', wood);
    expect(result.issue).toBeNull();
    expect(result.draft.frames.a1.position.x).toBeLessThan(7.5);
    expect(validateFrames(result.draft.frames, wood)).toBeNull();
  });
});

describe('액자 옮기기', () => {
  it('같은 벽에서 옮기고, 다른 벽으로도 옮긴다', () => {
    const gallery = makeGallery([0, 1]);
    const draft = draftOf(gallery);
    const along = moveFrame(draft, 'a1', { wallId: 'back', x: -4.5 }, wood);
    expect(along.issue).toBeNull();
    expect(along.draft.frames.a1.position).toEqual({ x: -4.5, y: 2.25 });

    const other = moveFrameToWall(draft, 'a1', 'left', wood);
    expect(other.issue).toBeNull();
    expect(other.draft.frames.a1).toMatchObject({ wallId: 'left', position: { x: 0, y: 2.25 } });
  });

  it('다른 액자와 겹치는 자리로는 옮기지 않는다. snap 을 주면 가까운 빈 자리에 붙인다', () => {
    const gallery = makeGallery([0, 1], {}, 'white');
    const draft = draftOf(gallery);
    const blocked = moveFrame(draft, 'a1', { wallId: 'back', x: 3 }, white);
    expect(blocked.issue).toEqual({ code: 'overlap', artworkId: 'a2' });
    expect(blocked.draft).toBe(draft);

    // a2 의 왼쪽 끝(1.98)에서 간격(0.25)과 반폭(1.52)을 뺀 0.21 → 0.2 가 가장 가까운 자리
    const near = placementAt(draft, 'a1', { wallId: 'back', x: 0.6 }, white, { snap: 0.6 });
    expect(near?.issue).toBeNull();
    expect(near?.placement.position.x).toBeCloseTo(0.2, 5);
    // 가까운 곳에 빈 자리가 없으면 원래 가려던 자리와 이유를 돌려준다 (화면이 빨갛게 보여 준다)
    const far = placementAt(draft, 'a1', { wallId: 'back', x: 3.5 }, white, { snap: 0.6 });
    expect(far?.issue).toEqual({ code: 'overlap', artworkId: 'a2' });
  });

  it('문·창·이름표를 가리는 자리와 벽 밖으로는 옮기지 않는다', () => {
    const gallery = makeGallery([4]);
    const draft = draftOf(gallery);
    expect(moveFrame(draft, 'a1', { wallId: 'front', x: 0 }, wood).issue).toEqual({ code: 'door' });
    expect(moveFrame(draft, 'a1', { wallId: 'back', x: 0 }, wood).issue).toEqual({ code: 'window' });
    // 창이 없는 테마에서는 안쪽 벽 가운데에 걸 수 있다
    expect(moveFrame(draft, 'a1', { wallId: 'back', x: 0 }, white).issue).toBeNull();
    // 벽 끝을 넘는 위치는 벽 안으로 당겨진다
    const edge = moveFrame(draft, 'a1', { wallId: 'left', x: 30 }, wood);
    expect(edge.issue).toBeNull();
    expect(edge.draft.frames.a1.position.x).toBe(7.5);
    // 문 쪽 벽에는 문을 피해 양옆에만 걸린다
    const door = moveFrameToWall(draft, 'a1', 'front', wood);
    expect(door.issue).toBeNull();
    expect(Math.abs(door.draft.frames.a1.position.x)).toBeGreaterThan(2.8);
  });

  it('조금씩 옮기다 막히면 멈추고 이유를 알려 준다', () => {
    const gallery = makeGallery([0, 1], {}, 'white');
    let draft = draftOf(gallery);
    let last = nudgeFrame(draft, 'a1', 0.25, 0, white);
    for (let i = 0; i < 40 && !last.issue; i++) {
      draft = last.draft;
      last = nudgeFrame(draft, 'a1', 0.25, 0, white);
    }
    expect(last.issue).toEqual({ code: 'overlap', artworkId: 'a2' });
    expect(validateFrames(draft.frames, white)).toBeNull();
    // 위로는 천장 몰딩 아래까지만
    let up = draft;
    for (let i = 0; i < 40; i++) up = nudgeFrame(up, 'a1', 0, 0.1, white).draft;
    expect(up.frames.a1.position.y).toBe(3.25);
    expect(nudgeFrame(up, 'a1', 0, 0.1, white).issue).toEqual({ code: 'high' });
  });

  it('두 작품의 자리를 바꾼다. 크기는 작품을 따라가고, 맞지 않으면 바꾸지 않는다', () => {
    const gallery = makeGallery([4, 5, 0]); // 왼쪽 벽 가운데, 오른쪽 벽 가운데, 안쪽 벽 왼쪽
    let draft = resizeFrame(draftOf(gallery), 'a1', 'hero', wood).draft;
    const swapped = swapFrames(draft, 'a1', 'a2', wood);
    expect(swapped.issue).toBeNull();
    expect(swapped.draft.frames.a1).toMatchObject({ wallId: 'right', size: 'hero', position: { x: 0, y: 2.75 } });
    expect(swapped.draft.frames.a2).toMatchObject({ wallId: 'left', size: 'medium', position: { x: 0 } });
    expect(validateFrames(swapped.draft.frames, wood)).toBeNull();

    // 메인 크기는 창 옆 자리(안쪽 벽 왼쪽)에 들어가지 않는다
    draft = swapped.draft;
    const blocked = swapFrames(draft, 'a1', 'a3', wood);
    expect(blocked.issue).toEqual({ code: 'window' });
    expect(blocked.blocked).toBe('a1');
    expect(blocked.draft).toBe(draft);
  });

  it('작품마다 액자 스타일을 따로 정하고 되돌린다', () => {
    const gallery = makeGallery([0, 1]);
    const draft = draftOf(gallery);
    const gold = setFrameStyleOf(draft, 'a1', 'gold');
    expect(gold.frames.a1.frameStyle).toBe('gold');
    expect(gold.frames.a2).toBe(draft.frames.a2);
    expect(isDirty(gold, gallery)).toBe(true);
    const back = setFrameStyleOf(gold, 'a1', null);
    expect(back.frames.a1).toEqual(legacy(0));
    expect(isDirty(back, gallery)).toBe(false);
    expect(setFrameStyleOf(draft, 'a1', null)).toBe(draft);
  });

  it('걸 수 있는 자리 안내는 모두 실제로 걸 수 있는 자리다', () => {
    const gallery = makeGallery([0, 1, 2, 3, 4, 5]);
    const draft = draftOf(gallery);
    for (const size of ['small', 'medium', 'large', 'hero'] as const) {
      const spots = spotsFor(draft, 'a1', wood, { size });
      for (const spot of spots) expect(moveFrame(draft, 'a1', { wallId: spot.wallId, x: spot.position.x, y: spot.position.y }, wood, { size }).issue).toBeNull();
    }
    // 작은 액자는 큰 액자보다 걸 곳이 많다
    expect(spotsFor(draft, 'a1', wood, { size: 'small' }).length).toBeGreaterThan(spotsFor(draft, 'a1', wood, { size: 'large' }).length);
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
