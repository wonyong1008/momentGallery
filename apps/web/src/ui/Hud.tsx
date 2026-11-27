import { BRAND } from '../brand/brand';
import { BrandSymbol } from './loading/BrandLogo';
import { useEffect, useState } from 'react';
import { copyText } from './copyText';
import { artworkImageUrl, type GallerySummaryDto } from '@gallery-town/shared';
import { api } from '../api/client';
import { recommendGalleries } from '../data/galleries';
import type { Gallery } from '../data/types';
import { exitGallery } from '../game/galleryExit';
import { goTo } from '../game/nav';
import { reconnectPresence, usePresence } from '../net/presence';
import { useFriends } from '../data/friends';
import { ChatDock } from './Chat';
import { FollowChip, InviteCards } from './Friends';
import { useGame, type PanelId } from '../store';
import { DecorateButton, DecoratePanel } from './DecoratePanel';

/** 메뉴 아이콘 (24x24 선 아이콘의 path) */
/** secondary: 좁은 터치 화면(520px 이하)에서는 "더보기" 안으로 접는 메뉴 — 누르는 자리를 44px 로 지키려고 (D-176) */
const MENU: { id: PanelId; label: string; icon: string; secondary?: boolean }[] = [
  { id: 'my', label: '내 전시관', icon: 'M4 11 12 4l8 7v9H4z M10 20v-6h4v6' },
  { id: 'explore', label: '탐색', icon: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14z M20 20l-4-4' },
  { id: 'friends', label: '친구', icon: 'M9 4a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7z M3 20c.8-3.6 3.2-5 6-5s5.2 1.4 6 5 M16 5.5a3 3 0 0 1 0 5.6 M18 15c1.6.6 2.6 2 3 4' },
  { secondary: true, id: 'topics', label: '주제', icon: 'M4 5h7v7H4z M13 5h7v7h-7z M4 14h7v6H4z M13 14h7v6h-7z' },
  { secondary: true, id: 'character', label: '캐릭터', icon: 'M12 4a4 4 0 1 0 0 8 4 4 0 0 0 0-8z M5 20c1-4 4-5 7-5s6 1 7 5' },
  { secondary: true, id: 'settings', label: '설정', icon: 'M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z M12 3v3 M12 18v3 M3 12h3 M18 12h3 M5.6 5.6l2.1 2.1 M16.3 16.3l2.1 2.1 M5.6 18.4l2.1-2.1 M16.3 7.7l2.1-2.1' },
];
/** 전시관 안에서만 메뉴에 붙는다: 전시관 전체에 남기는 방명록 (D-114) */
const MORE_ICON = 'M5 12h.01 M12 12h.01 M19 12h.01';
const GUESTBOOK_MENU = { id: 'guestbook' as PanelId, label: '방명록', icon: 'M6 4h11a2 2 0 0 1 2 2v14H8a2 2 0 0 1-2-2z M6 18a2 2 0 0 1 2-2h11 M10 8h5 M10 11h5' };

/** 화면 왼쪽 위의 서비스 이름: 심볼 + 아뜰 ATEL */
function BrandName() {
  return (
    <strong>
      <BrandSymbol size={15} decorative />
      {BRAND.nameKo} <em>{BRAND.nameEn}</em>
    </strong>
  );
}

interface Props {
  locationLabel: string;
  gallery: Gallery | null;
  touch: boolean;
}

export function Hud({ locationLabel, gallery, touch }: Props) {
  const setPanel = useGame((s) => s.setPanel);
  const [moreOpen, setMoreOpen] = useState(false);
  const prompt = useGame((s) => s.prompt);
  const blocked = useGame((s) => Boolean(s.lightbox || s.panel));
  const source = useGame((s) => s.gallerySource);
  // 꾸미기 모드에서는 메뉴·안내·전시관 카드를 치우고 꾸미기 패널만 둔다 (다른 곳으로 가다가 저장하지 않은 변경을 잃지 않게).
  const decorating = useGame((s) => Boolean(gallery && s.decor?.galleryId === gallery.id));
  // 받은 친구 요청과 초대 (메뉴의 친구 버튼에 수를 붙인다)
  const pending = useFriends((s) => (s.data?.incoming.length ?? 0) + s.invites.length);

  if (gallery && decorating) {
    return (
      <>
        <header className="hud-top">
          <div className="brand glass">
            <BrandName />
            <span>{locationLabel}</span>
          </div>
        </header>
        <DataNotice />
        <DecoratePanel gallery={gallery} />
      </>
    );
  }

  return (
    <>
      <header className="hud-top">
        <div className="brand glass">
          <BrandName />
          <span>{locationLabel}</span>
          {/* 광장·거리: 지금 같은 곳에 있는 실제 사람 수 (전시관은 아래 카드에 있다) */}
          {!gallery && <PresenceCount />}
        </div>
        <nav aria-label="주 메뉴" className="glass">
          {(gallery && source === 'server' ? [GUESTBOOK_MENU, ...MENU] : MENU).map((m) => (
            <button
              type="button"
              key={m.id}
              className={'secondary' in m && m.secondary ? 'nav-secondary' : undefined}
              onClick={() => setPanel(m.id)}
              aria-label={m.id === 'friends' && pending ? `${m.label} (새 요청·초대 ${pending})` : m.label}
              title={m.label}
            >
              <svg viewBox="0 0 24 24" aria-hidden>
                <path d={m.icon} />
              </svg>
              <span>{m.label}</span>
              {m.id === 'friends' && pending > 0 && <b className="count-badge">{pending}</b>}
            </button>
          ))}
          <button type="button" className="nav-more" aria-label="더보기 (주제·캐릭터·설정)" aria-expanded={moreOpen} title="더보기" onClick={() => setMoreOpen((v) => !v)}>
            <svg viewBox="0 0 24 24" aria-hidden>
              <path d={MORE_ICON} />
            </svg>
          </button>
        </nav>
        {moreOpen && (
          <>
            <div className="nav-more-backdrop" onClick={() => setMoreOpen(false)} />
            <div className="nav-more-menu glass" role="menu">
              {MENU.filter((m) => m.secondary).map((m) => (
                <button
                  type="button"
                  role="menuitem"
                  key={m.id}
                  onClick={() => {
                    setMoreOpen(false);
                    setPanel(m.id);
                  }}
                >
                  <svg viewBox="0 0 24 24" aria-hidden>
                    <path d={m.icon} />
                  </svg>
                  <span>{m.label}</span>
                </button>
              ))}
            </div>
          </>
        )}
      </header>

      <DataNotice />

      <FollowChip />
      <PresenceChip />
      <InviteCards />
      <ChatDock touch={touch} place={locationLabel} />
      {/* 좁은 화면에서는 작품을 가리지 않도록 접어 둔다 */}
      {gallery && <GalleryCard key={gallery.id} gallery={gallery} startOpen={!touch && window.innerWidth >= 1100} />}
      {gallery && <DecorateButton gallery={gallery} />}

      {prompt && !blocked && (
        <button type="button" className="prompt" onClick={prompt.action}>
          {!touch && <kbd>E</kbd>}
          <span className="prompt-label">{prompt.label}</span>
          {prompt.tag && <span className="prompt-tag">{prompt.tag}</span>}
        </button>
      )}

      {!touch && <p className="help">WASD·방향키 또는 바닥 클릭으로 이동 · Shift 달리기 · 드래그로 둘러보기 · 휠로 확대/축소 · E 상호작용</p>}
    </>
  );
}

/**
 * 실시간 연결에 대해 알릴 일이 있을 때만 뜨는 안내 (D-134, D-143): 같은 계정으로 다른 탭에서 들어와 이 탭이 밀려났을 때(다시 잇는 버튼),
 * 그 장소의 모든 방이 찼을 때, 서버와의 연결이 끊겨 다시 잇는 중일 때, 끝내 잇지 못했을 때(다시 연결 버튼), 서버의 답이 늦을 때 (D-145).
 * 평소에는 아무것도 띄우지 않는다.
 */
function PresenceChip() {
  const status = usePresence((s) => s.status);
  const attempts = usePresence((s) => s.attempts);
  const lagging = usePresence((s) => s.lagging);
  const follow = usePresence((s) => s.followIssue !== null || s.followed !== null);
  // 따라가기의 안내(FollowChip)가 먼저다
  if (follow) return null;
  if (status === 'replaced') {
    return (
      <p className="presence-chip glass" role="status">
        다른 탭에서 같은 곳에 들어와, 이 탭에서는 다른 사람이 보이지 않습니다.{' '}
        <button type="button" className="link" onClick={reconnectPresence}>
          여기서 다시 보기
        </button>
      </p>
    );
  }
  if (status === 'full') {
    return (
      <p className="presence-chip glass" role="status">
        지금은 사람이 많아 다른 사람의 모습이 보이지 않습니다. 자리가 나면 자동으로 이어집니다.
      </p>
    );
  }
  // 한 번 잠깐 끊긴 것은 알리지 않는다. 다시 잇지 못한 채 되풀이될 때(서버가 내려갔거나 네트워크가 끊김) 알린다
  if (status === 'retrying' && attempts >= 2) {
    return (
      <p className="presence-chip glass" role="status">
        실시간 연결이 끊겨 다시 잇는 중입니다. 그동안 다른 사람의 모습은 보이지 않습니다.
      </p>
    );
  }
  // 정해진 횟수만큼 다시 이어도 되지 않았다 (D-145). 드문드문 계속 해 보지만, 기다리지 않고 직접 다시 해 볼 수 있게 한다
  if (status === 'failed') {
    return (
      <p className="presence-chip glass" role="status">
        실시간 연결을 하지 못했습니다. 전시는 그대로 둘러볼 수 있고, 다른 사람의 모습은 보이지 않습니다.{' '}
        <button type="button" className="link" onClick={reconnectPresence}>
          다시 연결
        </button>
      </p>
    );
  }
  // 연결은 있는데 서버의 답이 늦다: 잠깐이면 곧 사라지고, 계속되면 위의 "다시 잇는 중"으로 넘어간다
  if (status === 'online' && lagging) {
    return (
      <p className="presence-chip glass" role="status">
        연결이 느립니다. 다른 사람의 움직임이 늦게 보일 수 있습니다.
      </p>
    );
  }
  return null;
}

/**
 * 지금 같은 곳(광장·거리·전시관)에 함께 있는 실제 사람 수 (D-134). 서버에 이어져 있고 나 말고 누군가 있을 때만 보인다.
 * 서버가 알려 준 연결만 센다(회원은 계정당 하나, 손님은 탭당 하나). NPC 는 세지 않는다. 누적 방문 수가 아니라 "지금"이다.
 * 사람이 많아 그 장소가 여러 방으로 나뉘었으면 몇 번째 방인지 함께 적는다 — 수는 같은 방에 있는 사람이다.
 */
function PresenceCount() {
  const online = usePresence((s) => s.status === 'online');
  const count = usePresence((s) => s.count);
  const instance = usePresence((s) => s.instance);
  if (!online) return null;
  // 채널(같은 장소의 방) 번호는 늘 보인다 — 친구를 따라가거나 초대할 때 어느 채널인지 알 수 있게 (D-155)
  return (
    <em className="presence-count" role="status" title="같은 장소도 사람이 많으면 채널로 나뉩니다. 수는 지금 이 채널에 접속해 있는 실제 사람입니다 (이름표가 없는 안내 캐릭터는 세지 않습니다)">
      <i aria-hidden className={count < 2 ? 'alone' : undefined} />
      {instance}채널{count >= 2 ? ` · 지금 ${count}명이 함께` : ''}
    </em>
  );
}

/**
 * 지금 보이는 전시관이 서버(DB)의 것이 아니거나 서버에 닿지 않을 때 알린다.
 * 예시 전시관을 실제 데이터로, 저장되지 않는 상태를 저장되는 상태로 오해하지 않게 하기 위함이다.
 */
function DataNotice() {
  const source = useGame((s) => s.gallerySource);
  const reachable = useGame((s) => s.serverReachable);
  let text: string | null = null;
  if (reachable === false) {
    text = source === 'example' ? '서버에 연결되지 않아 예시 전시관만 보여 드립니다. 로그인과 저장은 할 수 없습니다.' : '서버와 연결이 끊겼습니다. 다시 연결될 때까지 바꾼 내용은 저장되지 않습니다.';
  } else if (reachable === true && source === 'example') {
    text = '서버에 공개된 전시관이 없어 예시 전시관을 보여 드립니다.';
  }
  if (!text) return null;
  return (
    <p className="data-notice glass" role="status">
      <i aria-hidden />
      {text}
    </p>
  );
}

/** 이 전시관과 같은 주제의 다른 공개 전시관 (서버가 고른다). 서버에 닿지 않으면 예시 전시관에서 고른다 */
function useRelated(gallery: Gallery): { id: string; title: string; coverImageUrl: string | null }[] {
  const source = useGame((s) => s.gallerySource);
  const [items, setItems] = useState<GallerySummaryDto[] | null>(null);
  useEffect(() => {
    setItems(null);
    if (source !== 'server') return;
    let alive = true;
    void api
      .related(gallery.id, 3)
      .then((list) => alive && setItems(list))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [gallery.id, source]);
  return items ?? recommendGalleries(gallery, 3);
}

function GalleryCard({ gallery, startOpen }: { gallery: Gallery; startOpen: boolean }) {
  const [open, setOpen] = useState(startOpen);
  const [copied, setCopied] = useState(false);
  useGame((s) => s.dataVersion);
  const related = useRelated(gallery);

  const copyLink = async () => {
    if (!(await copyText(window.location.href))) return;
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  };

  return (
    <aside className="gallery-card glass">
      <button type="button" className="gallery-card-head" onClick={() => setOpen(!open)} aria-expanded={open}>
        <span>
          <strong>{gallery.title}</strong>
          <em>
            {/* 운영팀이 미리 꾸며 둔 전시는 회원의 전시와 구분해 알린다 */}
            {gallery.isOperator && <i className="curator-badge">큐레이터 전시</i>}
            만든 이 · {gallery.ownerName}
          </em>
          <PresenceCount />
        </span>
        <span aria-hidden>{open ? '▾' : '▸'}</span>
      </button>
      {open && (
        <div className="gallery-card-body">
          <p>{gallery.description}</p>
          <div className="row">
            <button type="button" className="primary" onClick={() => exitGallery(gallery)}>
              나가기
            </button>
            <button type="button" onClick={copyLink}>
              {copied ? '복사됨' : '링크 복사'}
            </button>
          </div>
          {gallery.visibility !== 'public' && (
            <p className="panel-note">
              {gallery.visibility === 'unlisted'
                ? '링크 공개 전시관입니다. 주소를 아는 사람만 들어올 수 있습니다.'
                : gallery.visibility === 'friends'
                  ? '친구 공개 전시관입니다. 만든 사람과 그 친구만 들어올 수 있습니다 — 링크를 받아도 친구가 아니면 볼 수 없습니다.'
                  : '비공개 전시관입니다. 나만 볼 수 있습니다.'}
            </p>
          )}
          <h3>다른 전시관 추천</h3>
          {related.map((g) => (
            <button type="button" key={g.id} className="gallery-row small" onClick={() => goTo(`/gallery/${g.id}`)}>
              <img src={g.coverImageUrl ? artworkImageUrl(g.coverImageUrl, 'thumb') : undefined} alt="" loading="lazy" />
              <span>
                <strong>{g.title}</strong>
              </span>
            </button>
          ))}
        </div>
      )}
    </aside>
  );
}
