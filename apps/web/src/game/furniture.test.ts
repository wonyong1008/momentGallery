// 가구·소품 배치: packages/shared 의 규칙(furniture.ts), 꾸미기 draft 의 가구 조작(decorate.ts), 전시관 배치·NPC 연동.
import { describe, expect, it } from 'vitest';
import {
  checkFurniture,
  checkPlacement,
  featuresWithFurniture,
  findFurnitureSpot,
  FRAME_SIZE_SPECS,
  framesForFurniture,
  FURNITURE_MAX_ITEMS,
  FURNITURE_SPECS,
  FURNITURE_TYPES,
  furnitureIssueText,
  furniturePassable,
  furnitureRect,
  normalizeFurniture,
  normalizeFurnitureItem,
  normalizeRotation,
  rectInside,
  rectsOverlap,
  ROOM_SIZE,
  validateFurniture,
  wallFeaturesOf,
  type FramePlacement,
  type FurnitureContext,
  type FurniturePlacement,
  type FurnitureType,
} from '@gallery-town/shared';
import { getGallery } from '../data/galleries';
import type { Gallery } from '../data/types';
import { isBlocked } from './collision';
import { applyDraft, draftOf, furnitureChanged, galleryFrames, isDirty, layoutRequestOf, moveFrame, newFurnitureAt, newFurnitureId, putFurniture, removeFurniture, rotatedFurniture, spotsFor } from './decorate';
import { buildGalleryLayout } from './layouts/galleryLayout';
import { NpcSim } from './npc/npcSim';

const empty: FurnitureContext = { frames: [] };
let seq = 0;
const item = (type: FurnitureType, x: number, z: number, rotation = 0, variant?: string): FurniturePlacement => ({ id: `f_test${++seq}`, type, x, z, rotation, ...(variant ? { variant } : {}) });
const frame = (wallId: FramePlacement['wallId'], x: number, size: FramePlacement['size'] = 'medium'): FramePlacement => ({ wallId, size, position: { x, y: FRAME_SIZE_SPECS[size].centerY }, rotation: 0 });
/** 안쪽 벽을 가로막는 소파 한 줄 (사이 0.15m, 양끝과 벽 사이 0.6m — 캐릭터가 지나갈 0.8m 가 남지 않는다) */
const sofaRow = () => [-5.55, -3.7, -1.85, 0, 1.85, 3.7, 5.55].map((x) => item('sofa', x, -5));

function makeGallery(opts: { artworks?: number; frames?: Record<string, FramePlacement>; furniture?: FurniturePlacement[]; theme?: Gallery['interiorTheme'] } = {}): Gallery {
  const artworks = Array.from({ length: opts.artworks ?? 0 }, (_, i) => ({ id: `a${i + 1}`, title: `작품 ${i + 1}`, description: '', kind: 'photo' as const, imageUrl: `/img/${i + 1}.webp`, slot: i, sortOrder: i }));
  const slots = Object.fromEntries(artworks.map((a) => [a.id, a.slot]));
  return {
    id: 'g_furn',
    ownerKey: 'u1',
    ownerName: '주인',
    title: '가구 시험',
    description: '',
    category: 'photo',
    interiorTheme: opts.theme ?? 'white',
    exterior: 'cottage',
    exteriorColor: '#f6e3c5',
    isPublic: true,
    visibility: 'public',
    isOperator: false,
    publishedAt: null,
    coverImageUrl: null,
    artworks,
    layout: {
      version: opts.frames ? 2 : 1,
      slots,
      ...(opts.frames ? { frames: opts.frames } : {}),
      ...(opts.furniture?.length ? { furniture: { version: 1 as const, items: opts.furniture } } : {}),
    },
    createdAt: '2026-11-20T00:00:00.000Z',
    commentsEnabled: true,
    guestbookEnabled: true,
    updatedAt: '2026-11-20T00:00:00.000Z',
  };
}

describe('가구 카탈로그', () => {
  it('8종이 있고 가구·조명·장식 묶음을 모두 채운다', () => {
    expect(FURNITURE_TYPES).toHaveLength(8);
    const groups = new Set(FURNITURE_TYPES.map((t) => FURNITURE_SPECS[t].group));
    expect(groups).toEqual(new Set(['furniture', 'light', 'decor']));
  });

  it('앉는 자리는 가구의 점유 영역 안에 있고, 색 변형은 서로 다르다', () => {
    for (const type of FURNITURE_TYPES) {
      const spec = FURNITURE_SPECS[type];
      expect(new Set(spec.variants).size, type).toBe(spec.variants.length);
      for (const seat of spec.seats ?? []) {
        expect(Math.abs(seat.x)).toBeLessThan(spec.w / 2);
        expect(Math.abs(seat.z)).toBeLessThan(spec.d / 2);
      }
      if (spec.seats) expect(spec.seatY).toBeGreaterThan(0.3);
    }
  });
});

describe('가구 배치 읽기', () => {
  it('위치는 5cm, 회전은 15° 단위로 맞추고 기본 색·모르는 필드는 버린다', () => {
    expect(normalizeFurnitureItem({ id: 'f_abcd1', type: 'sofa', x: 1.234, z: -2.071, rotation: 97, variant: '#a9c8e8', extra: 1 })).toEqual({ id: 'f_abcd1', type: 'sofa', x: 1.25, z: -2.05, rotation: 90, variant: '#a9c8e8' });
    // 기본 색(첫 번째)은 적지 않는다
    expect(normalizeFurnitureItem({ id: 'f_abcd1', type: 'sofa', x: 0, z: 0, rotation: 0, variant: FURNITURE_SPECS.sofa.variants[0] })).toEqual({ id: 'f_abcd1', type: 'sofa', x: 0, z: 0, rotation: 0 });
    // 목록에 없는 색은 버린다 (기본 색으로 보인다)
    expect(normalizeFurnitureItem({ id: 'f_abcd1', type: 'sofa', x: 0, z: 0, rotation: 0, variant: '#000000' })?.variant).toBeUndefined();
    expect(normalizeRotation(-15)).toBe(345);
    expect(normalizeRotation(370)).toBe(15);
  });

  it('모르는 종류·잘못된 ID·방 밖 좌표는 읽지 않는다', () => {
    expect(normalizeFurnitureItem({ id: 'f_abcd1', type: 'piano', x: 0, z: 0, rotation: 0 })).toBeNull();
    expect(normalizeFurnitureItem({ id: 'bad id', type: 'sofa', x: 0, z: 0, rotation: 0 })).toBeNull();
    expect(normalizeFurnitureItem({ id: 'f_abcd1', type: 'sofa', x: 30, z: 0, rotation: 0 })).toBeNull();
    expect(normalizeFurnitureItem({ id: 'f_abcd1', type: 'sofa', x: Number.NaN, z: 0, rotation: 0 })).toBeNull();
  });

  it('가구가 없는 이전 전시관은 빈 목록이고, 같은 ID 는 앞의 것만, 최대 개수까지만 읽는다', () => {
    expect(normalizeFurniture(undefined)).toEqual([]);
    expect(normalizeFurniture({ version: 1 })).toEqual([]);
    const a = { id: 'f_same1', type: 'sofa', x: 0, z: 0, rotation: 0 };
    expect(normalizeFurniture({ version: 1, items: [a, { ...a, x: 2 }] })).toEqual([a]);
    const many = Array.from({ length: FURNITURE_MAX_ITEMS + 5 }, (_, i) => ({ id: `f_many${i}`, type: 'plantSmall', x: 0, z: 0, rotation: 0 }));
    expect(normalizeFurniture({ version: 1, items: many })).toHaveLength(FURNITURE_MAX_ITEMS);
  });
});

describe('가구 배치 규칙', () => {
  it('벽 밖이나 벽 장식에 붙은 자리는 안 된다 (벽에서 0.22m 띄움)', () => {
    expect(checkFurniture(item('sofa', 6.5, -6), [], empty)?.code).toBe('wall');
    // 90° 돌리면 폭이 깊이가 되어 같은 자리에 들어간다
    expect(checkFurniture(item('sofa', 6.3, -6, 90), [], empty)).toBeNull();
    expect(checkFurniture(item('sofa', 6.3, -6, 45), [], empty)?.code).toBe('wall');
  });

  it('방 가운데의 기본 벤치, 모서리 화분, 출입구 통로에는 둘 수 없다', () => {
    expect(checkFurniture(item('armchair', 0, -3.2), [], empty)?.code).toBe('fixture');
    expect(checkFurniture(item('plantSmall', -6.2, -9.2), [], empty)?.code).toBe('fixture');
    expect(checkFurniture(item('roundTable', 0, 8), [], empty)?.code).toBe('door');
    expect(checkFurniture(item('roundTable', 0.5, 5.2), [], empty)?.code).toBe('door');
    expect(checkFurniture(item('roundTable', 3, 7), [], empty)).toBeNull();
  });

  it('작품 앞의 감상 공간(액자와 명패 폭 × 감상 자리 뒤까지)에는 둘 수 없다', () => {
    const ctx: FurnitureContext = { frames: [['a1', frame('back', 0)]] };
    expect(checkFurniture(item('sofa', 0, -8.5), [], ctx)).toEqual({ code: 'artwork', artworkId: 'a1' });
    // 감상 자리(벽에서 2.4m) 바로 뒤도 감상 공간이다
    expect(checkFurniture(item('plantSmall', 0, -7.45), [], ctx)?.code).toBe('artwork');
    // 액자 옆의 벽 앞은 된다
    expect(checkFurniture(item('plantLarge', 3, -9.2), [], ctx)).toBeNull();
    // 큰 작품일수록 감상 공간이 깊다
    const hero: FurnitureContext = { frames: [['h', frame('left', 0, 'hero')]] };
    expect(checkFurniture(item('longBench', -3.6, 0, 90), [], hero)?.code).toBe('artwork');
    expect(checkFurniture(item('longBench', -2.4, 0, 90), [], hero)).toBeNull();
  });

  it('다른 가구와 겹치거나 5cm 보다 가까우면 안 된다 (회전한 모양 그대로 본다)', () => {
    const sofa = item('sofa', -4, -2);
    expect(checkFurniture(item('armchair', -4, -2), [sofa], empty)).toEqual({ code: 'overlap', furnitureId: sofa.id });
    // 소파 오른쪽 끝(-3.15)에서 2cm
    expect(checkFurniture(item('plantSmall', -2.88, -2), [sofa], empty)?.code).toBe('overlap');
    expect(checkFurniture(item('plantSmall', -2.8, -2), [sofa], empty)).toBeNull();
    // 45° 돌린 소파는 모서리가 튀어나온다
    const turned = item('sofa', -4, 1.5, 45);
    // 돌리지 않은 소파의 앞쪽 끝(z 1.93)보다 바깥이지만, 45° 돌린 소파의 모서리(-4.3, 2.4)에 걸린다
    expect(rectsOverlap(furnitureRect(turned), furnitureRect(item('plantSmall', -4.3, 2.55)))).toBe(true);
    expect(checkFurniture(item('plantSmall', -4.3, 2.55), [turned], empty)?.code).toBe('overlap');
    expect(checkFurniture(item('plantSmall', -4.3, 2.55), [item('sofa', -4, 1.5)], empty)).toBeNull();
  });

  it('작품 앞까지 가는 길(0.8m)이 막히는 배치는 안 된다', () => {
    const row = sofaRow();
    const ctx: FurnitureContext = { frames: [['a1', frame('back', 0)]] };
    // 작품이 없으면(닿아야 할 곳이 문뿐이면) 막혀도 된다
    expect(furniturePassable(row, empty)).toBe(true);
    expect(furniturePassable(row, ctx)).toBe(false);
    expect(checkFurniture(row[6]!, row.slice(0, 6), ctx)?.code).toBe('path');
    // 벽 쪽 하나를 빼서 길을 열면 지나갈 수 있다
    expect(furniturePassable(row.slice(1), ctx)).toBe(true);
  });

  it('validateFurniture: 개수·자리·겹침·통로를 모두 보고 처음 걸리는 가구를 알려 준다', () => {
    const plants = Array.from({ length: FURNITURE_MAX_ITEMS + 1 }, (_, i) => item('plantSmall', -5 + (i % 6) * 1.2, -2 + Math.floor(i / 6) * 1.2));
    expect(validateFurniture(plants, empty)?.issue.code).toBe('limit');
    expect(validateFurniture(plants.slice(0, FURNITURE_MAX_ITEMS), empty)).toBeNull();
    const a = item('sofa', 4, 0);
    const b = item('sofa', 4.3, 0.2);
    expect(validateFurniture([a, b], empty)).toEqual({ furnitureId: b.id, issue: { code: 'overlap', furnitureId: a.id } });
    expect(validateFurniture(sofaRow(), { frames: [['a1', frame('back', 0)]] })?.issue.code).toBe('path');
  });

  it('이유는 사용자에게 보여 줄 문장으로 바뀐다', () => {
    expect(furnitureIssueText({ code: 'artwork', artworkId: 'a1' }, { artwork: () => '수련' })).toContain('「수련」');
    expect(furnitureIssueText({ code: 'overlap', furnitureId: 'f_x' }, { furniture: () => '2인용 소파' })).toContain('2인용 소파');
    expect(furnitureIssueText({ code: 'limit' })).toContain(String(FURNITURE_MAX_ITEMS));
  });

  it('findFurnitureSpot: 막힌 자리에서 가장 가까운 둘 수 있는 자리를 찾는다', () => {
    const found = findFurnitureSpot(item('sofa', 0, -3.2), [], empty)!;
    expect(found).not.toBeNull();
    expect(checkFurniture(found, [], empty)).toBeNull();
    expect(Math.hypot(found.x, found.z + 3.2)).toBeLessThan(1.5);
  });

  it('모든 종류는 어떤 방향으로 돌려도 점유 영역이 회전을 따라간다', () => {
    for (const type of FURNITURE_TYPES) {
      for (const rotation of [0, 15, 90, 135]) {
        const at = findFurnitureSpot(item(type, 3, -2, rotation), [], empty)!;
        expect(at, `${type} ${rotation}`).not.toBeNull();
        expect(rectInside(furnitureRect(at), -ROOM_SIZE.halfW, ROOM_SIZE.halfW, -ROOM_SIZE.halfD, ROOM_SIZE.halfD)).toBe(true);
      }
    }
  });
});

describe('가구와 액자', () => {
  it('가구가 놓인 감상 공간 앞에는 액자를 걸 수 없다 (가구를 모르면 그대로)', () => {
    const sofa = item('sofa', 0, -8.4);
    const p = frame('back', 0);
    expect(checkPlacement(p, [], featuresWithFurniture({ window: false }, [sofa]))).toEqual({ code: 'furniture' });
    expect(checkPlacement(p, [], { window: false })).toBeNull();
    expect(checkPlacement(frame('back', 4), [], featuresWithFurniture({ window: false }, [sofa]))).toBeNull();
  });

  it('이전 형식 전시관의 감상 공간은 슬롯 번호의 자리 10곳에서 나온다', () => {
    const gallery = makeGallery({ artworks: 3 });
    const frames = framesForFurniture({ artworkIds: gallery.artworks.map((a) => a.id), slots: gallery.layout.slots, features: wallFeaturesOf(gallery.interiorTheme) });
    expect(frames.map(([id, p]) => [id, p.wallId, p.position.x])).toEqual([
      ['a1', 'back', -3.5],
      ['a2', 'back', 3.5],
      ['a3', 'left', -6],
    ]);
  });
});

describe('꾸미기 draft 의 가구', () => {
  it('저장된 가구에서 시작하고, 놓기·옮기기·치우기 뒤 바뀐 것만 저장 요청에 담는다', () => {
    const saved = item('sofa', -4, 2);
    const gallery = makeGallery({ artworks: 2, furniture: [saved] });
    let draft = draftOf(gallery);
    expect(draft.furniture).toEqual([saved]);
    expect(isDirty(draft, gallery)).toBe(false);
    // 가구를 바꾸지 않은 저장은 furniture 를 보내지 않는다 (액자·벽 색만 바꾸는 저장이 가구를 건드리지 않게)
    expect(layoutRequestOf(draft, gallery)).not.toHaveProperty('furniture');

    const lamp = newFurnitureAt(draft, 'floorLamp', { x: 4, z: 2 });
    expect(lamp.issue).toBeNull();
    draft = putFurniture(draft, lamp.item).draft;
    expect(draft.furniture).toHaveLength(2);
    expect(isDirty(draft, gallery)).toBe(true);
    expect(layoutRequestOf(draft, gallery).furniture).toEqual([saved, lamp.item]);

    // 돌려서 벽을 넘으면 바꾸지 않고 이유를 준다
    const blocked = putFurniture(draft, { ...draft.furniture[0]!, x: -6.3, rotation: 0 });
    expect(blocked.issue?.code).toBe('wall');
    expect(blocked.draft).toBe(draft);
    draft = putFurniture(draft, rotatedFurniture(draft.furniture[0]!, 90)).draft;
    expect(draft.furniture[0]!.rotation).toBe(90);

    // 모두 치우면 null 로 보낸다
    draft = removeFurniture(removeFurniture(draft, saved.id), lamp.item.id);
    expect(layoutRequestOf(draft, gallery).furniture).toBeNull();
    expect(furnitureChanged(draft, gallery)).toBe(true);
  });

  it('미리 보기 화면(applyDraft)에 가구가 들어가고, 가구가 없으면 furniture 가 없다', () => {
    const gallery = makeGallery({ artworks: 1 });
    let draft = draftOf(gallery);
    expect(applyDraft(gallery, draft).layout.furniture).toBeUndefined();
    draft = putFurniture(draft, item('armchair', 3, 3)).draft;
    expect(applyDraft(gallery, draft).layout.furniture?.items).toHaveLength(1);
  });

  it('겹치는 자리·최대 개수를 넘는 새 가구는 draft 에 들어가지 않는다', () => {
    const gallery = makeGallery();
    let draft = draftOf(gallery);
    const first = item('sofa', 3, 0);
    draft = putFurniture(draft, first).draft;
    expect(putFurniture(draft, item('sofa', 3.2, 0)).issue).toEqual({ code: 'overlap', furnitureId: first.id });
    const full = { ...draft, furniture: Array.from({ length: FURNITURE_MAX_ITEMS }, (_, i) => item('plantSmall', -5 + (i % 6) * 1.2, -2 + Math.floor(i / 6) * 1.2)) };
    expect(newFurnitureAt(full, 'plantSmall', { x: 4, z: 6 }).issue?.code).toBe('limit');
    expect(putFurniture(full, item('plantSmall', 4, 6)).issue?.code).toBe('limit');
  });

  it('새 가구는 화면 가운데에서 가장 가까운 빈 곳에 놓이고, ID 는 서로 다르다', () => {
    const gallery = makeGallery({ artworks: 4 });
    const draft = draftOf(gallery);
    const placed = newFurnitureAt(draft, 'sofa', { x: 0, z: -3.2 });
    expect(placed.issue).toBeNull();
    expect(checkFurniture(placed.item, [], { frames: Object.entries(draft.frames) })).toBeNull();
    const ids = new Set(Array.from({ length: 200 }, () => newFurnitureId()));
    expect(ids.size).toBe(200);
    for (const id of ids) expect(id).toMatch(/^f_[A-Za-z0-9]{10}$/);
  });

  it('가구 앞으로는 액자를 옮길 수 없고, "여기에 걸기" 자리에도 나오지 않는다', () => {
    const frames = { a1: frame('back', -3.5), a2: frame('left', 0) };
    const sofa = item('sofa', 3.5, -8.6);
    const gallery = makeGallery({ artworks: 2, frames, furniture: [sofa] });
    const draft = draftOf(gallery);
    const features = featuresWithFurniture(wallFeaturesOf(gallery.interiorTheme), draft.furniture);
    expect(moveFrame(draft, 'a1', { wallId: 'back', x: 3.5 }, features).issue).toEqual({ code: 'furniture' });
    const spots = spotsFor(draft, 'a1', features);
    expect(spots.length).toBeGreaterThan(0);
    for (const s of spots) expect(checkPlacement(s, [], features)).toBeNull();
    // 저장된 배치를 읽을 때는 가구 때문에 액자를 옮기지 않는다
    expect(galleryFrames(gallery).a1).toEqual(frames.a1);
  });
});

describe('전시관 배치와 NPC', () => {
  it('가구는 충돌체가 되고, 키 큰 가구만 카메라를 막는다', () => {
    const sofa = item('sofa', -4, 2, 90);
    const lamp = item('floorLamp', 4, 2);
    const layout = buildGalleryLayout([], undefined, { window: false }, [sofa, lamp]);
    expect(isBlocked(-4, 2.7, 0.1, layout.colliders, layout.bounds)).toBe(true);
    // 90° 돌린 소파는 X 로 얇다
    expect(isBlocked(-4 + 0.6, 2, 0.1, layout.colliders, layout.bounds)).toBe(false);
    const furn = layout.colliders.slice(-2);
    expect(furn.map((c) => c.low)).toEqual([true, false]);
  });

  it('소파·의자·벤치에 앉는 자리가 생기고, 다가서는 자리는 막혀 있지 않다. 지점은 가구 안에 없다', () => {
    const items = [item('sofa', -4, 2, 90), item('armchair', 4, -1, 270), item('longBench', 3.5, 5.5, 180), item('plantLarge', -5, -1)];
    const layout = buildGalleryLayout([], undefined, { window: false }, items);
    const seats = layout.spots.filter((s) => s.kind === 'sit' && s.group.startsWith('furniture:'));
    expect(seats).toHaveLength(5);
    for (const s of seats) {
      expect(isBlocked(s.x, s.z, 0.3, layout.colliders, layout.bounds)).toBe(false);
      expect(s.seatY).toBeGreaterThan(0.4);
    }
    // 소파는 +X 를 보고(90°) 앉는다
    const sofaSeat = seats.find((s) => s.group === `furniture:${items[0]!.id}`)!;
    expect(sofaSeat.yaw).toBeCloseTo(Math.PI / 2);
    expect(sofaSeat.x).toBeGreaterThan(-4);
    for (const w of layout.waypoints) expect(isBlocked(w.x, w.z, 0.4, layout.colliders, layout.bounds)).toBe(false);
  });

  it('기본 벤치 앞이 가구로 막히면 그 앉는 자리는 쓰지 않는다', () => {
    const before = buildGalleryLayout([], undefined, { window: false }).spots.filter((s) => s.group === 'bench:0').length;
    const after = buildGalleryLayout([], undefined, { window: false }, [item('plantSmall', -0.7, -4.2)]).spots.filter((s) => s.group === 'bench:0').length;
    expect(before).toBe(2);
    expect(after).toBe(1);
  });

  it('가구를 여러 개 둔 시드 전시관에서 4분간: NPC 가 가구 안으로 들어가지 않고, 가구에 앉기도 한다', () => {
    let satOnFurniture = 0;
    for (const id of ['impressionist-light', 'seoul-night', 'flower-portraits']) {
      const gallery = getGallery(id)!;
      const frames = galleryFrames(gallery);
      const ctx: FurnitureContext = { frames: Object.entries(frames) };
      const wanted: [FurnitureType, number, number, number][] = [
        ['sofa', 0, 0.2, 0],
        ['armchair', -2.4, 4.2, 135],
        ['longBench', 2.6, -6, 0],
        ['plantLarge', -5.6, -4.5, 0],
        ['floorLamp', 5.4, 4, 0],
        ['roundTable', -2.4, 2.8, 0],
        ['sculpture', 2.5, 3.8, 0],
      ];
      const items: FurniturePlacement[] = [];
      for (const [type, x, z, rot] of wanted) {
        const at = findFurnitureSpot(item(type, x, z, rot), items, ctx, 3);
        if (at) items.push(at);
      }
      expect(items.length, id).toBeGreaterThanOrEqual(5);
      expect(validateFurniture(items, ctx), id).toBeNull();
      const layout = buildGalleryLayout(gallery.artworks, frames, wallFeaturesOf(gallery.interiorTheme), items);
      const sim = new NpcSim(layout, 4, 21);
      for (let i = 0; i < 240 * 30; i++) {
        sim.update(1 / 30);
        if (i % 4 !== 0) continue;
        for (const n of sim.npcs) {
          if (n.hidden || n.state === 'ENTER' || n.state === 'EXIT') continue;
          if (n.sit > 0) {
            if (layout.spots[n.goal]?.group.startsWith('furniture:') && n.state === 'SIT') satOnFurniture++;
            continue;
          }
          expect(isBlocked(n.x, n.z, 0.25, layout.colliders, layout.bounds), `${id}: ${n.name} (${n.state}) ${n.x.toFixed(2)},${n.z.toFixed(2)}`).toBe(false);
        }
      }
    }
    expect(satOnFurniture).toBeGreaterThan(0);
  });
});
