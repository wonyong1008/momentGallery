// 꾸미기 패널의 가구·조명·장식 탭: 카탈로그에서 고르기, 놓기 전 미리 보기 조작(돌리기·옮기기·색), 놓은 가구 고치기·치우기.
// 바꾼 내용은 꾸미기 draft 에만 들어가고, 패널의 저장 버튼으로 액자·벽·바닥과 함께 저장된다.
import { FURNITURE_MAX_ITEMS, FURNITURE_SPECS, FURNITURE_TYPES, furnitureColor, furnitureIssueText, type FurnitureGroup, type FurnitureType } from '@gallery-town/shared';
import type { Gallery } from '../data/types';
import { input } from '../game/input';
import { useGame, type DecorState } from '../store';

/** 탭 이름과 그 탭에 나오는 묶음 */
export const FURNITURE_TABS: Record<FurnitureGroup, { label: string; note: string }> = {
  furniture: {
    label: '가구',
    note: '소파·의자·벤치에는 관람객(NPC)이 앉아 쉬어 갑니다.',
  },
  light: {
    label: '조명',
    note: '스탠드 조명은 갓이 은은하게 빛납니다. 작품 조명과 색은 바뀌지 않습니다.',
  },
  decor: { label: '장식', note: '화분과 조각으로 빈 곳을 채워 보세요.' },
};

/** 버튼으로 조금 옮길 때의 간격 (m) */
const NUDGE = 0.1;

/** 카탈로그 그림 (위에서 비스듬히 본 모양의 간단한 아이콘) */
export function FurnitureIcon({ type, color }: { type: FurnitureType; color?: string }) {
  const c = color ?? FURNITURE_SPECS[type].variants[0];
  const wood = '#8a5a3c';
  const leaf = '#5fae5c';
  switch (type) {
    case 'sofa':
      return (
        <svg viewBox="0 0 48 48" aria-hidden>
          <rect x="7" y="14" width="34" height="14" rx="5" fill={c} opacity="0.85" />
          <rect x="4" y="20" width="9" height="16" rx="4" fill={c} />
          <rect x="35" y="20" width="9" height="16" rx="4" fill={c} />
          <rect x="11" y="24" width="26" height="9" rx="3" fill={c} />
          <path d="M9 36v4M39 36v4" stroke={wood} strokeWidth="3" strokeLinecap="round" />
        </svg>
      );
    case 'armchair':
      return (
        <svg viewBox="0 0 48 48" aria-hidden>
          <rect x="12" y="10" width="24" height="18" rx="7" fill={c} />
          <rect x="8" y="20" width="8" height="16" rx="4" fill={c} />
          <rect x="32" y="20" width="8" height="16" rx="4" fill={c} />
          <rect x="15" y="25" width="18" height="9" rx="3" fill={c} />
          <path d="M11 36l-1 5M37 36l1 5" stroke={wood} strokeWidth="3" strokeLinecap="round" />
        </svg>
      );
    case 'longBench':
      return (
        <svg viewBox="0 0 48 48" aria-hidden>
          <rect x="4" y="20" width="40" height="7" rx="2" fill={c} />
          <rect x="9" y="27" width="4" height="13" rx="1" fill={c} />
          <rect x="35" y="27" width="4" height="13" rx="1" fill={c} />
          <rect x="11" y="33" width="26" height="2.5" fill={c} />
        </svg>
      );
    case 'roundTable':
      return (
        <svg viewBox="0 0 48 48" aria-hidden>
          <ellipse cx="24" cy="20" rx="17" ry="5.5" fill={c} />
          <rect x="22" y="21" width="4" height="17" fill={wood} />
          <ellipse cx="24" cy="40" rx="9" ry="2.5" fill={wood} />
          <path d="M27 18c0-4 1-7 1-9" stroke={leaf} strokeWidth="1.5" />
          <circle cx="28" cy="8" r="2.4" fill="#ef8fb4" />
        </svg>
      );
    case 'plantLarge':
      return (
        <svg viewBox="0 0 48 48" aria-hidden>
          <path d="M24 30C14 26 10 16 12 8c6 4 10 12 12 22zM24 30c10-4 14-14 12-22-6 4-10 12-12 22zM24 30c-2-8 0-18 0-24 3 6 3 16 0 24z" fill={leaf} />
          <path d="M15 30h18l-2 13H17z" fill={c} />
        </svg>
      );
    case 'plantSmall':
      return (
        <svg viewBox="0 0 48 48" aria-hidden>
          <circle cx="24" cy="21" r="10" fill={leaf} />
          <circle cx="16" cy="25" r="6" fill="#4f9a55" />
          <circle cx="32" cy="25" r="6" fill="#6dba63" />
          <path d="M15 29h18l-3 12H18z" fill={c} />
        </svg>
      );
    case 'floorLamp':
      return (
        <svg viewBox="0 0 48 48" aria-hidden>
          <circle cx="24" cy="12" r="11" fill={c} opacity="0.35" />
          <path d="M17 6h14l4 11H13z" fill={c} />
          <path d="M24 17v22" stroke="#c9a35a" strokeWidth="2.5" />
          <ellipse cx="24" cy="41" rx="8" ry="2.5" fill="#3d3a3a" />
        </svg>
      );
    case 'sculpture':
      return (
        <svg viewBox="0 0 48 48" aria-hidden>
          <rect x="15" y="26" width="18" height="16" rx="1.5" fill="#efe9df" />
          <rect x="13" y="24" width="22" height="3" rx="1" fill="#e2dbcf" />
          <circle cx="24" cy="18" r="5" fill={c} />
          <circle cx="24" cy="9" r="4.5" fill="none" stroke={c} strokeWidth="2.6" />
          <circle cx="24" cy="3.5" r="2" fill={c} />
        </svg>
      );
  }
}

/** 놓으려는 가구나 고른 가구: 돌리기, 옮기기, 색, 놓기·취소·치우기 */
function FurnitureEditor({ gallery, decor }: { gallery: Gallery; decor: DecorState }) {
  const game = useGame.getState();
  const placing = decor.placing;
  const item = placing?.item ?? decor.draft.furniture.find((f) => f.id === decor.furnitureSelected);
  if (!item) return null;
  const spec = FURNITURE_SPECS[item.type];
  const issue = placing ? placing.issue : decor.furnitureIssue;
  const names = {
    artwork: (id: string) => gallery.artworks.find((a) => a.id === id)?.title || '제목 없음',
    furniture: (id: string) => {
      const f = decor.draft.furniture.find((x) => x.id === id);
      return f ? FURNITURE_SPECS[f.type].name : undefined;
    },
  };
  const current = furnitureColor(item);

  return (
    <section className="decor-frame" aria-label={placing ? '놓으려는 가구' : '고른 가구'}>
      <div className="decor-frame-head">
        <i className="furn-thumb">
          <FurnitureIcon type={item.type} color={current} />
        </i>
        <div>
          <strong>{spec.name}</strong>
          <span>
            {placing ? '놓을 자리를 고르는 중' : '놓은 가구'} · {spec.w}×{spec.d}m · {item.rotation}°
          </span>
        </div>
        <button
          type="button"
          className="decor-close"
          aria-label={placing ? '놓기 취소' : '고르기 취소'}
          title={placing ? '놓기 취소' : '고르기 취소'}
          onClick={() => (placing ? game.cancelFurniturePlacing() : game.selectFurniture(null))}
        >
          ✕
        </button>
      </div>

      {/* 상태와 놓기·취소·치우기는 이름 바로 아래에 둔다 (좁은 화면에서도 패널을 내리지 않고 누를 수 있게) */}
      {issue ? (
        <p className="decor-status blocked" role="alert">
          {furnitureIssueText(issue, names)}
        </p>
      ) : (
        <p className="decor-status" role="status">
          {placing ? '둘 수 있는 자리입니다. 바닥을 누르거나 초록색 가구를 끌어 옮기고 "여기에 놓기"를 누르세요.' : '가구를 끌어서 옮기거나 버튼으로 돌릴 수 있습니다.'}
        </p>
      )}

      <div className="row">
        {placing ? (
          <>
            <button type="button" className="primary" disabled={Boolean(placing.issue)} onClick={() => game.confirmFurniturePlacing()}>
              여기에 놓기
            </button>
            <button type="button" onClick={() => game.cancelFurniturePlacing()}>
              취소
            </button>
          </>
        ) : (
          <button type="button" className="danger" onClick={() => game.removeSelectedFurniture()}>
            치우기
          </button>
        )}
      </div>

      <div className="decor-field">
        <span id="furn-rotate">방향</span>
        <div className="decor-seg" role="group" aria-labelledby="furn-rotate">
          <button type="button" onClick={() => game.rotateFurniture(-90)} aria-label="왼쪽으로 90° 돌리기" title="왼쪽으로 90° (R)">
            ↺ 90°
          </button>
          <button type="button" onClick={() => game.rotateFurniture(-15)} aria-label="왼쪽으로 15° 돌리기" title="왼쪽으로 15° (Shift+R 은 오른쪽)">
            ↺ 15°
          </button>
          <button type="button" onClick={() => game.rotateFurniture(15)} aria-label="오른쪽으로 15° 돌리기" title="오른쪽으로 15° (Shift+R)">
            15° ↻
          </button>
          <button type="button" onClick={() => game.rotateFurniture(90)} aria-label="오른쪽으로 90° 돌리기" title="오른쪽으로 90° (R)">
            90° ↻
          </button>
        </div>
      </div>

      <div className="decor-field">
        <span id="furn-move">위치</span>
        <div className="decor-seg" role="group" aria-labelledby="furn-move">
          <button type="button" onClick={() => game.nudgeFurniture(-NUDGE, 0)} aria-label="왼쪽 벽 쪽으로 조금 옮기기">
            ◀
          </button>
          <button type="button" onClick={() => game.nudgeFurniture(0, -NUDGE)} aria-label="안쪽 벽 쪽으로 조금 옮기기">
            ▲
          </button>
          <button type="button" onClick={() => game.nudgeFurniture(0, NUDGE)} aria-label="문 쪽으로 조금 옮기기">
            ▼
          </button>
          <button type="button" onClick={() => game.nudgeFurniture(NUDGE, 0)} aria-label="오른쪽 벽 쪽으로 조금 옮기기">
            ▶
          </button>
        </div>
      </div>

      <div className="decor-field">
        <span id="furn-color">색</span>
        <div className="furn-colors" role="radiogroup" aria-labelledby="furn-color">
          {spec.variants.map((c) => (
            <button
              type="button"
              key={c}
              role="radio"
              aria-checked={current === c}
              aria-label={`색 ${c}`}
              className={current === c ? 'swatch selected' : 'swatch'}
              style={{ background: c }}
              onClick={() => game.setFurnitureVariant(c)}
            />
          ))}
        </div>
      </div>

    </section>
  );
}

/** 한 묶음(가구·조명·장식)의 탭 내용 */
export function FurnitureTab({ gallery, decor, group }: { gallery: Gallery; decor: DecorState; group: FurnitureGroup }) {
  const game = useGame.getState();
  const count = decor.draft.furniture.length;
  const full = count >= FURNITURE_MAX_ITEMS;
  const editing = decor.placing ?? decor.furnitureSelected;
  const types = FURNITURE_TYPES.filter((t) => FURNITURE_SPECS[t].group === group);
  return (
    <>
      {editing ? <FurnitureEditor gallery={gallery} decor={decor} /> : <p className="panel-note">{FURNITURE_TABS[group].note} 고르면 화면 가운데 가까운 빈 곳에 미리 보기가 놓입니다.</p>}
      <div className="furn-grid" role="group" aria-label={FURNITURE_TABS[group].label}>
        {types.map((type) => {
          const spec = FURNITURE_SPECS[type];
          const placed = decor.draft.furniture.filter((f) => f.type === type).length;
          const active = decor.placing?.item.type === type;
          return (
            <button
              type="button"
              key={type}
              className={active ? 'furn-card selected' : 'furn-card'}
              aria-pressed={active}
              disabled={full && !active}
              title={full ? `가구는 ${FURNITURE_MAX_ITEMS}개까지 둘 수 있습니다` : `${spec.name} 놓기`}
              onClick={() => game.startFurniturePlacing(type, { ...input.decorFocus })}
            >
              <FurnitureIcon type={type} />
              <strong>{spec.name}</strong>
              <span>
                {spec.w}×{spec.d}m{placed > 0 ? ` · ${placed}개` : ''}
              </span>
            </button>
          );
        })}
      </div>
      <p className={full ? 'decor-count full' : 'decor-count'}>
        놓은 가구·소품 {count} / {FURNITURE_MAX_ITEMS}
      </p>
    </>
  );
}
