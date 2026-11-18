import type { ReactNode } from 'react';
import { CATEGORIES } from '../data/categories';
import { listGalleriesByCategory } from '../data/galleries';
import { goTo } from '../game/nav';
import { SHIRT_COLORS, useGame, type PanelId } from '../store';

const TITLES: Record<PanelId, string> = {
  my: '내 전시관',
  explore: '전시관 탐색',
  topics: '주제 선택',
  character: '캐릭터 설정',
};

export function Panels() {
  const panel = useGame((s) => s.panel);
  const setPanel = useGame((s) => s.setPanel);
  if (!panel) return null;

  let body: ReactNode;
  if (panel === 'explore') body = <ExplorePanel />;
  else if (panel === 'topics') body = <TopicsPanel />;
  else if (panel === 'character') body = <CharacterPanel />;
  else body = <MyGalleryPanel />;

  return (
    <div className="panel-backdrop" onClick={() => setPanel(null)}>
      <section className="panel" role="dialog" aria-modal="true" aria-label={TITLES[panel]} onClick={(e) => e.stopPropagation()}>
        <header>
          <h2>{TITLES[panel]}</h2>
          <button type="button" onClick={() => setPanel(null)} aria-label="닫기">
            ✕
          </button>
        </header>
        <div className="panel-body">{body}</div>
      </section>
    </div>
  );
}

function ExplorePanel() {
  return (
    <>
      <p className="panel-note">전시관을 고르면 걸어가지 않고 바로 입장합니다.</p>
      {CATEGORIES.map((c) => (
        <div key={c.id} className="explore-group">
          <h3 style={{ color: c.color }}>{c.name}</h3>
          {listGalleriesByCategory(c.id).map((g) => (
            <button type="button" key={g.id} className="gallery-row" onClick={() => goTo(`/gallery/${g.id}`)}>
              <img src={g.coverImageUrl} alt="" loading="lazy" />
              <span>
                <strong>{g.title}</strong>
                <em>{g.description}</em>
              </span>
            </button>
          ))}
        </div>
      ))}
    </>
  );
}

function TopicsPanel() {
  return (
    <>
      <p className="panel-note">주제별 전시 거리로 바로 이동합니다.</p>
      <div className="topic-grid">
        {CATEGORIES.map((c) => (
          <button type="button" key={c.id} style={{ background: c.color }} onClick={() => goTo(`/street/${c.id}`)}>
            <strong>{c.name}</strong>
            <span>전시관 {listGalleriesByCategory(c.id).length}곳</span>
          </button>
        ))}
      </div>
      <button type="button" className="wide" onClick={() => goTo('/')}>
        메인 광장으로
      </button>
    </>
  );
}

function CharacterPanel() {
  const shirt = useGame((s) => s.shirt);
  const setShirt = useGame((s) => s.setShirt);
  return (
    <>
      <p className="panel-note">옷 색을 고르세요. 이 브라우저에 저장됩니다.</p>
      <div className="swatches">
        {SHIRT_COLORS.map((c) => (
          <button
            type="button"
            key={c}
            className={c === shirt ? 'swatch selected' : 'swatch'}
            style={{ background: c }}
            aria-label={`옷 색 ${c}`}
            aria-pressed={c === shirt}
            onClick={() => setShirt(c)}
          />
        ))}
      </div>
    </>
  );
}

function MyGalleryPanel() {
  return (
    <>
      <p>내 전시관 만들기는 아직 열리지 않았습니다.</p>
      <p className="panel-note">
        로그인, 사진 업로드, 액자 배치는 다음 개발 단계(Phase 4)에서 추가됩니다. 지금은 로그인 없이 광장과 운영자 전시관 12곳을 둘러볼 수 있습니다.
      </p>
      <button type="button" className="wide" onClick={() => useGame.getState().setPanel('explore')}>
        전시관 둘러보기
      </button>
    </>
  );
}
