import type { ReactNode } from 'react';
import { CATEGORIES } from '../data/categories';
import { goTo } from '../game/nav';
import {
  AVATAR_BODY_TYPES,
  AVATAR_HAIR_STYLES,
  AVATAR_PALETTE,
  AVATAR_PARTS,
  BODY_TYPE_DEFAULT_HAIR,
  type AvatarBodyType,
  type AvatarColorPart,
  type AvatarHairStyle,
} from '@gallery-town/shared';
import { QUALITY_LEVELS, type QualityLevel } from '../game/quality';
import { saveAvatarToAccount, useAuth } from '../api/auth';
import { useGame, type PanelId } from '../store';
import { AccountPanel } from './AccountPanel';
import { AvatarPreview } from './AvatarPreview';
import type { Gallery } from '../data/types';
import { ExplorePanel, ProfilePanel, useCategoryCounts } from './ExplorePanel';
import { CommentThread } from './Social';

const TITLES: Record<PanelId, string> = {
  my: '내 전시관',
  explore: '전시관 탐색',
  topics: '주제 선택',
  character: '캐릭터 꾸미기',
  settings: '화면 설정',
  profile: '공개 프로필',
  guestbook: '방명록',
};

/** gallery: 지금 들어와 있는 전시관 (방명록 패널이 쓴다). 전시관 밖이면 null */
export function Panels({ gallery }: { gallery: Gallery | null }) {
  const panel = useGame((s) => s.panel);
  const setPanel = useGame((s) => s.setPanel);
  // 전시관을 나가면 방명록 패널은 닫는다
  if (!panel || (panel === 'guestbook' && !gallery)) return null;

  let body: ReactNode;
  if (panel === 'explore') body = <ExplorePanel />;
  else if (panel === 'topics') body = <TopicsPanel />;
  else if (panel === 'character') body = <CharacterPanel />;
  else if (panel === 'settings') body = <SettingsPanel />;
  else if (panel === 'profile') body = <ProfilePanel />;
  else if (panel === 'guestbook') body = <GuestbookPanel gallery={gallery!} />;
  else body = <AccountPanel />;

  return (
    <div className="panel-backdrop" onClick={() => setPanel(null)}>
      <section className={panel === 'guestbook' ? 'panel thread-panel' : 'panel'} role="dialog" aria-modal="true" aria-label={TITLES[panel]} onClick={(e) => e.stopPropagation()}>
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

/**
 * 전시관 방명록: 작품 댓글과 별개로 전시관 전체에 남기는 글 (D-114). 관람 화면의 메뉴에서 연다.
 * 글을 남기거나 읽는 것은 방문 수와 무관하다 (행동 이벤트를 보내지 않는다).
 */
function GuestbookPanel({ gallery }: { gallery: Gallery }) {
  const me = useAuth((s) => s.user);
  const source = useGame((s) => s.gallerySource);
  if (source !== 'server') return <p className="panel-note">서버에 연결되어 있을 때 방명록을 볼 수 있습니다.</p>;
  return (
    <>
      <p className="panel-note thread-intro">
        <strong>{gallery.title}</strong> 에 남기는 인사입니다. 작품마다의 감상은 작품을 크게 본 화면의 댓글에 남겨 주세요.
      </p>
      <CommentThread key={gallery.id} kind="guestbook" targetId={gallery.id} isOwner={me?.id === gallery.ownerId} onProfile={(handle) => useGame.getState().openProfile(handle)} />
    </>
  );
}

function TopicsPanel() {
  const counts = useCategoryCounts();
  return (
    <>
      <p className="panel-note">주제별 전시 거리로 바로 이동합니다.</p>
      <div className="topic-grid">
        {CATEGORIES.map((c) => (
          <button type="button" key={c.id} style={{ background: c.color }} onClick={() => goTo(`/street/${c.id}`)}>
            <strong>{c.name}</strong>
            <span>{counts ? `공개 전시관 ${counts[c.id] ?? 0}곳` : '\u00a0'}</span>
          </button>
        ))}
      </div>
      <button type="button" className="wide" onClick={() => goTo('/')}>
        메인 광장으로
      </button>
    </>
  );
}

const PART_LABELS: Record<AvatarColorPart, string> = {
  hairColor: '머리카락 색',
  topColor: '상의 색',
  pantsColor: '바지 색',
  shoesColor: '신발 색',
};
const BODY_LABELS: Record<AvatarBodyType, string> = { male: '남성형', female: '여성형' };
const HAIR_LABELS: Record<AvatarHairStyle, string> = { short: '짧은 머리', long: '긴 머리' };

function CharacterPanel() {
  const avatar = useGame((s) => s.avatar);
  const setAvatar = useGame((s) => s.setAvatar);
  return (
    <div className="avatar-editor">
      <AvatarPreview avatar={avatar} />
      <div className="avatar-parts">
        {/* 저장 결과는 스크롤하지 않아도 보이는 맨 위에 둔다 (실패를 놓치지 않게) */}
        <AvatarSaveStatus />
        <fieldset>
          <legend>기본형</legend>
          <div className="choices" role="radiogroup" aria-label="기본형">
            {AVATAR_BODY_TYPES.map((type) => (
              <button
                type="button"
                key={type}
                role="radio"
                aria-checked={avatar.bodyType === type}
                className={avatar.bodyType === type ? 'choice selected' : 'choice'}
                // 기본형을 바꾸면 그 기본형의 헤어스타일로 시작하고, 그 뒤에는 따로 바꿀 수 있다.
                onClick={() => type !== avatar.bodyType && setAvatar({ ...avatar, bodyType: type, hairStyle: BODY_TYPE_DEFAULT_HAIR[type] })}
              >
                {BODY_LABELS[type]}
              </button>
            ))}
          </div>
        </fieldset>
        <fieldset>
          <legend>헤어스타일</legend>
          <div className="choices" role="radiogroup" aria-label="헤어스타일">
            {AVATAR_HAIR_STYLES.map((style) => (
              <button
                type="button"
                key={style}
                role="radio"
                aria-checked={avatar.hairStyle === style}
                className={avatar.hairStyle === style ? 'choice selected' : 'choice'}
                onClick={() => setAvatar({ ...avatar, hairStyle: style })}
              >
                {HAIR_LABELS[style]}
              </button>
            ))}
          </div>
        </fieldset>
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
                  aria-label={`${PART_LABELS[part]} ${c}`}
                  aria-pressed={c === avatar[part]}
                  onClick={() => setAvatar({ ...avatar, [part]: c })}
                />
              ))}
            </div>
          </fieldset>
        ))}
      </div>
    </div>
  );
}

/** 고른 모습이 어디에 저장됐는지. 계정 저장이 실패하면 숨기지 않고 알린다. */
function AvatarSaveStatus() {
  const loggedIn = useAuth((s) => Boolean(s.user));
  const sync = useAuth((s) => s.avatarSync);
  if (!loggedIn) return <p className="panel-note">고른 모습은 바로 적용되고 이 브라우저에 저장됩니다. 로그인하면 계정에도 저장되어 다른 기기에서 같은 모습으로 나타납니다.</p>;
  if (sync === 'failed') {
    return (
      <p className="form-error" role="alert">
        계정에 저장하지 못했습니다. 지금 모습은 이 브라우저에만 남아 있습니다.{' '}
        <button type="button" className="link" onClick={() => saveAvatarToAccount(useGame.getState().avatar)}>
          다시 저장
        </button>
      </p>
    );
  }
  return (
    <p className="panel-note" role="status">
      {sync === 'saving' ? '계정에 저장하는 중…' : sync === 'saved' ? '계정에 저장했습니다. 다른 기기에서도 같은 모습으로 나타납니다.' : '고른 모습은 바로 적용되고 계정에 저장됩니다.'}
    </p>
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
      {/* 마을의 관람객 캐릭터에는 이름표가 없다 (D-119). 실제 접속자가 아님을 여기서 알린다 */}
      <p className="panel-note">마을과 전시관을 거니는 관람객 캐릭터는 분위기를 위한 안내 캐릭터이며, 실제로 접속한 다른 사람이 아닙니다.</p>
    </>
  );
}
