import type { ReactNode } from 'react';
import { CATEGORIES } from '../data/categories';
import { listGalleriesByCategory } from '../data/galleries';
import { goTo } from '../game/nav';
import { AVATAR_PALETTE, AVATAR_PARTS, type AvatarCustomization } from '@gallery-town/shared';
import { QUALITY_LEVELS, type QualityLevel } from '../game/quality';
import { useGame, type PanelId } from '../store';
import { AccountPanel } from './AccountPanel';

const TITLES: Record<PanelId, string> = {
  my: '내 전시관',
  explore: '전시관 탐색',
  topics: '주제 선택',
  character: '캐릭터 꾸미기',
  settings: '화면 설정',
};

export function Panels() {
  const panel = useGame((s) => s.panel);
  const setPanel = useGame((s) => s.setPanel);
  if (!panel) return null;

  let body: ReactNode;
  if (panel === 'explore') body = <ExplorePanel />;
  else if (panel === 'topics') body = <TopicsPanel />;
  else if (panel === 'character') body = <CharacterPanel />;
  else if (panel === 'settings') body = <SettingsPanel />;
  else body = <AccountPanel />;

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
  // 전시관 목록이 바뀌면 다시 그린다.
  useGame((s) => s.dataVersion);
  return (
    <>
      <p className="panel-note">전시관을 고르면 걸어가지 않고 바로 입장합니다.</p>
      {CATEGORIES.map((c) => (
        <div key={c.id} className="explore-group">
          <h3 style={{ color: c.color }}>{c.name}</h3>
          {listGalleriesByCategory(c.id).map((g) => (
            <button type="button" key={g.id} className="gallery-row" onClick={() => goTo(`/gallery/${g.id}`)}>
              <img src={g.coverImageUrl ?? undefined} alt="" loading="lazy" />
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
  useGame((s) => s.dataVersion);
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

const PART_LABELS: Record<keyof AvatarCustomization, string> = {
  hairColor: '머리카락',
  topColor: '상의',
  pantsColor: '바지',
  shoesColor: '신발',
};

function CharacterPanel() {
  const avatar = useGame((s) => s.avatar);
  const setAvatar = useGame((s) => s.setAvatar);
  return (
    <div className="avatar-editor">
      <AvatarPreview avatar={avatar} />
      <div className="avatar-parts">
        {AVATAR_PARTS.map((part) => (
          <fieldset key={part}>
            <legend>{PART_LABELS[part]}</legend>
            <div className="swatches">
              {AVATAR_PALETTE[part].map((c) => (
                <button
                  type="button"
                  key={c}
                  className={c === avatar[part] ? 'swatch selected' : 'swatch'}
                  style={{ background: c }}
                  aria-label={`${PART_LABELS[part]} 색 ${c}`}
                  aria-pressed={c === avatar[part]}
                  onClick={() => setAvatar({ ...avatar, [part]: c })}
                />
              ))}
            </div>
          </fieldset>
        ))}
        <p className="panel-note">고른 색은 바로 적용되고 이 브라우저에 저장됩니다. 로그인하면 계정에도 저장되어 다른 기기에서 같은 모습으로 나타납니다.</p>
      </div>
    </div>
  );
}

/** 고른 색을 바로 확인하는 2D 미리보기. 3D 캐릭터와 같은 비율로 그린다. */
function AvatarPreview({ avatar }: { avatar: AvatarCustomization }) {
  return (
    <svg className="avatar-preview" viewBox="0 0 120 170" role="img" aria-label="캐릭터 미리보기">
      <ellipse cx="60" cy="158" rx="34" ry="7" fill="rgba(0,0,0,0.28)" />
      {[46, 74].map((x) => (
        <g key={x}>
          <rect x={x - 9} y="112" width="18" height="38" rx="9" fill={avatar.pantsColor} />
          <ellipse cx={x} cy="152" rx="13" ry="7.5" fill={avatar.shoesColor} />
        </g>
      ))}
      <rect x="24" y="84" width="13" height="38" rx="6.5" fill={avatar.topColor} transform="rotate(12 30 86)" />
      <rect x="83" y="84" width="13" height="38" rx="6.5" fill={avatar.topColor} transform="rotate(-12 90 86)" />
      <circle cx="23" cy="122" r="7" fill="#ffd9b3" />
      <circle cx="97" cy="122" r="7" fill="#ffd9b3" />
      <rect x="35" y="72" width="50" height="58" rx="24" fill={avatar.topColor} />
      <circle cx="60" cy="46" r="34" fill="#ffd9b3" />
      <path d="M25 46a35 35 0 0 1 70 0c-6-10-16-15-35-15s-29 5-35 15z" fill={avatar.hairColor} />
      <ellipse cx="48" cy="52" rx="3.6" ry="5" fill="#2a2320" />
      <ellipse cx="72" cy="52" rx="3.6" ry="5" fill="#2a2320" />
    </svg>
  );
}

const QUALITY_ORDER: QualityLevel[] = ['low', 'medium', 'high'];

function SettingsPanel() {
  const quality = useGame((s) => s.quality);
  const setQuality = useGame((s) => s.setQuality);
  return (
    <>
      <p className="panel-note">그래픽은 이 기기에서 그려집니다. 움직임이 끊기면 품질을 낮춰 보세요.</p>
      <div className="quality-list" role="radiogroup" aria-label="그래픽 품질">
        {QUALITY_ORDER.map((level) => (
          <button type="button" key={level} role="radio" aria-checked={level === quality} className={level === quality ? 'quality selected' : 'quality'} onClick={() => setQuality(level)}>
            <strong>{QUALITY_LEVELS[level].label}</strong>
            <span>{QUALITY_LEVELS[level].hint}</span>
          </button>
        ))}
      </div>
    </>
  );
}
