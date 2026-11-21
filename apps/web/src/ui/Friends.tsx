// 친구 패널·받은 초대 카드·따라가기 안내·공개 프로필의 친구 버튼 (D-147~D-156).
// 다른 사람의 정보는 별명·@아이디만 보인다. 친구가 있는 곳은 상대가 위치 공유를 켰을 때만, 들어갈 수 있는 곳만 따라갈 수 있다.
import { useEffect, useState } from 'react';
import { JOIN_ERRORS, roomBaseOf, type BlockDto, type FriendDto, type FriendRelationDto, type InviteDto, type PrivacyDto, type PublicUserDto } from '@gallery-town/shared';
import { api, ApiError } from '../api/client';
import { useAuth } from '../api/auth';
import { acceptInvite, declineInvite, followFriend, goToPlace, notify, refreshFriends, useFriends } from '../data/friends';
import { dismissFollowed, enterAnyChannel, usePresence } from '../net/presence';
import { useGame } from '../store';

const errText = (e: unknown, fallback: string) => (e instanceof ApiError ? e.message : fallback);
/** 장소와 채널: 긴 전시관 제목 뒤에 채널 번호가 붙어 제목의 일부처럼 읽히지 않게 가운뎃점으로 나눈다 */
const channelOf = (label: string, channel: number) => `${label} · ${channel}채널`;
const who = (u: { nickname: string; handle: string | null }) => (u.handle ? `${u.nickname} (@${u.handle})` : u.nickname);

/** 친구 패널: @아이디로 찾아 요청, 받은·보낸 요청, 친구 목록(접속 상태·있는 곳·따라가기·초대), 차단 목록, 공개 설정 */
export function FriendsPanel() {
  const me = useAuth((s) => s.user);
  const data = useFriends((s) => s.data);
  const error = useFriends((s) => s.error);
  const [tab, setTab] = useState<'friends' | 'blocks' | 'privacy'>('friends');

  // 패널이 열려 있는 동안만 친구의 접속 상태·있는 곳을 다시 받는다 (닫혀 있으면 묻지 않는다)
  useEffect(() => {
    if (!me) return;
    void refreshFriends();
    const t = window.setInterval(() => void refreshFriends(), 20_000);
    return () => window.clearInterval(t);
  }, [me]);

  if (!me) {
    return (
      <>
        <p className="panel-note">로그인하면 공개 ID(@아이디)로 친구를 찾아 요청을 보내고, 친구가 있는 채널로 따라가거나 초대할 수 있습니다.</p>
        <button type="button" className="primary wide" onClick={() => useGame.getState().setPanel('my')}>
          로그인하기
        </button>
      </>
    );
  }
  return (
    <div className="friends">
      <div className="seg" role="tablist" aria-label="친구 메뉴">
        {(
          [
            ['friends', '친구'],
            ['blocks', '차단'],
            ['privacy', '공개 설정'],
          ] as const
        ).map(([id, label]) => (
          <button type="button" key={id} role="tab" aria-selected={tab === id} className={tab === id ? 'selected' : ''} onClick={() => setTab(id)}>
            {label}
          </button>
        ))}
      </div>
      {tab === 'friends' && (
        <>
          {!me.handle && <p className="thread-note warn">친구 요청을 보내려면 먼저 "내 전시관 → 내 프로필"에서 공개 ID(@아이디)를 정해 주세요. 받은 요청은 지금도 수락할 수 있습니다.</p>}
          {!me.emailVerified && <p className="thread-note warn">이메일 인증을 마쳐야 친구 요청을 보내고 받을 수 있습니다.</p>}
          <AddFriend />
          {error && (
            <p className="form-error" role="alert">
              {error}
            </p>
          )}
          {data && data.incoming.length > 0 && (
            <section>
              <h3>받은 친구 요청 {data.incoming.length}</h3>
              {data.incoming.map((r) => (
                <RequestRow key={r.id} id={r.id} user={r.user} incoming />
              ))}
            </section>
          )}
          <section>
            <h3>친구 {data ? data.friends.length : ''}</h3>
            {!data ? <p className="panel-note">불러오는 중…</p> : data.friends.length === 0 ? <p className="panel-note">아직 친구가 없습니다. 위에서 @아이디로 찾아 보세요.</p> : data.friends.map((f) => <FriendRow key={f.id} f={f} />)}
          </section>
          {data && data.outgoing.length > 0 && (
            <section>
              <h3>보낸 요청 {data.outgoing.length}</h3>
              {data.outgoing.map((r) => (
                <RequestRow key={r.id} id={r.id} user={r.user} />
              ))}
            </section>
          )}
        </>
      )}
      {tab === 'blocks' && <BlockList />}
      {tab === 'privacy' && <PrivacySettings />}
    </div>
  );
}

/** @아이디 검색과 친구 요청 */
function AddFriend() {
  const [q, setQ] = useState('');
  const [results, setResults] = useState<PublicUserDto[]>([]);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const text = q.trim().replace(/^@/, '');
    if (text.length < 2) {
      setResults([]);
      return;
    }
    let alive = true;
    const t = window.setTimeout(() => {
      api
        .searchUsers(text)
        .then((list) => alive && setResults(list.slice(0, 5)))
        .catch(() => alive && setResults([]));
    }, 250);
    return () => {
      alive = false;
      window.clearTimeout(t);
    };
  }, [q]);
  const send = async (handle: string) => {
    setBusy(true);
    setMsg(null);
    try {
      const r = await api.sendFriendRequest(handle);
      setMsg({ ok: true, text: r.relation === 'friends' ? `@${handle} 님과 친구가 되었습니다.` : `@${handle} 님에게 친구 요청을 보냈습니다.` });
      setQ('');
      void refreshFriends();
    } catch (e) {
      setMsg({ ok: false, text: errText(e, '요청을 보내지 못했습니다.') });
    } finally {
      setBusy(false);
    }
  };
  return (
    <form
      className="add-friend"
      onSubmit={(e) => {
        e.preventDefault();
        const handle = q.trim().replace(/^@/, '');
        if (handle) void send(handle);
      }}
    >
      <label>
        <span>@아이디로 친구 찾기</span>
        <div className="row">
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="@아이디" maxLength={21} autoComplete="off" autoCapitalize="none" spellCheck={false} />
          <button type="submit" className="primary" disabled={busy || !q.trim()}>
            요청
          </button>
        </div>
      </label>
      {results.length > 0 && (
        <ul className="add-friend-results">
          {results.map((u) => (
            <li key={u.handle}>
              <button type="button" className="user-row" onClick={() => useGame.getState().openProfile(u.handle)}>
                <i aria-hidden>{u.nickname.slice(0, 1)}</i>
                <span>
                  <strong>{u.nickname}</strong>
                  <em>@{u.handle}</em>
                </span>
              </button>
              <button type="button" disabled={busy} onClick={() => void send(u.handle)}>
                요청
              </button>
            </li>
          ))}
        </ul>
      )}
      {msg && (
        <p className={msg.ok ? 'panel-note' : 'form-error'} role={msg.ok ? 'status' : 'alert'}>
          {msg.text}
        </p>
      )}
    </form>
  );
}

function RequestRow({ id, user, incoming }: { id: string; user: { nickname: string; handle: string | null }; incoming?: boolean }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setErr('');
    try {
      await fn();
      await refreshFriends();
    } catch (e) {
      setErr(errText(e, '처리하지 못했습니다.'));
      setBusy(false);
    }
  };
  return (
    <div className="friend-row">
      <Avatar name={user.nickname} />
      <span className="friend-name">
        <strong>{user.nickname}</strong>
        <em>{user.handle ? `@${user.handle}` : '공개 ID 없음'}</em>
        {err && <em className="form-error">{err}</em>}
      </span>
      <span className="friend-actions">
        {incoming ? (
          <>
            <button type="button" className="primary" disabled={busy} onClick={() => void act(() => api.answerFriendRequest(id, true))}>
              수락
            </button>
            <button type="button" disabled={busy} onClick={() => void act(() => api.answerFriendRequest(id, false))}>
              거절
            </button>
          </>
        ) : (
          <button type="button" disabled={busy} onClick={() => void act(() => api.cancelFriendRequest(id))}>
            취소
          </button>
        )}
      </span>
    </div>
  );
}

function Avatar({ name, online }: { name: string; online?: boolean }) {
  return (
    <i className={online ? 'friend-avatar online' : 'friend-avatar'} aria-hidden>
      {name.slice(0, 1)}
    </i>
  );
}

function FriendRow({ f }: { f: FriendDto }) {
  const joining = useFriends((s) => s.joining === f.id);
  const inRoom = usePresence((s) => s.status === 'online');
  const myRoom = usePresence((s) => (s.status === 'online' ? s.room : null));
  const myChannel = usePresence((s) => s.instance);
  const [err, setErr] = useState('');
  const [sent, setSent] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const follow = async () => {
    setErr('');
    const e = await followFriend(f);
    if (e) setErr(e);
  };
  const invite = async () => {
    setErr('');
    try {
      await api.invite(f.id);
      setSent(true);
      window.setTimeout(() => setSent(false), 4000);
    } catch (e) {
      setErr(errText(e, '초대하지 못했습니다.'));
    }
  };
  const remove = async () => {
    try {
      await api.removeFriend(f.id);
      await refreshFriends();
    } catch (e) {
      setErr(errText(e, '친구를 끊지 못했습니다.'));
    }
  };
  const place = f.place;
  // 이미 그 채널에 함께 있으면 따라가기는 같은 곳에 다시 들어가는 것뿐이다
  const together = Boolean(place?.room && myRoom === roomBaseOf(place.room) && myChannel === place.channel);
  return (
    <div className="friend-row">
      <Avatar name={f.user.nickname} online={f.online} />
      <span className="friend-name">
        <button type="button" className="link" onClick={() => f.user.handle && useGame.getState().openProfile(f.user.handle)} disabled={!f.user.handle}>
          <strong>{f.user.nickname}</strong>
        </button>
        <em>
          {f.user.handle ? `@${f.user.handle} · ` : ''}
          {!f.online ? '오프라인' : place ? `${place.kind === 'gallery' ? '관람 중' : '온라인'} · ${channelOf(place.label, place.channel)}` : '온라인'}
        </em>
        {together && <em className="together">지금 같은 채널에 함께 있습니다</em>}
        {place && place.blocked === 'full' && <em className="warn">그 채널이 가득 찼습니다</em>}
        {place && place.blocked === 'street' && <em className="hint">전시 거리는 사람마다 보이는 건물이 달라 따라가지 않아요. 친구가 전시관에 들어가면 같이 관람할 수 있습니다</em>}
        {err && (
          <em className="form-error" role="alert">
            {err}
          </em>
        )}
        {sent && <em role="status">초대를 보냈습니다 (2분 동안 유효)</em>}
      </span>
      <span className="friend-actions">
        {f.online && place?.followable && !together && (
          <button type="button" className="primary" disabled={joining} onClick={() => void follow()} title={place.kind === 'gallery' ? '친구가 관람 중인 전시관의 같은 채널로 들어갑니다' : '친구가 있는 광장 채널로 갑니다'}>
            {place.kind === 'gallery' ? '같이 관람하기' : '따라가기'}
          </button>
        )}
        {f.online && place && !place.followable && place.blocked === 'full' && (
          <>
            <button type="button" disabled={joining} onClick={() => void follow()} title="자리가 났는지 다시 확인합니다">
              다시 시도
            </button>
            {place.room && (
              <button type="button" onClick={() => void goToPlace(place.room!).then((e) => e && setErr(e))} title="친구와 다른 채널에 들어갑니다">
                다른 채널로 가기
              </button>
            )}
          </>
        )}
        {f.online && inRoom && !together && !myRoom?.startsWith('street:') && (
          <button type="button" onClick={() => void invite()} title="지금 내가 있는 채널로 초대합니다">
            초대
          </button>
        )}
        {confirm ? (
          <>
            <button type="button" className="danger" onClick={() => void remove()}>
              끊기
            </button>
            <button type="button" onClick={() => setConfirm(false)}>
              그대로
            </button>
          </>
        ) : (
          <button type="button" className="icon-btn" aria-label={`${f.user.nickname} 친구 끊기`} title="친구 끊기" onClick={() => setConfirm(true)}>
            ⋯
          </button>
        )}
      </span>
    </div>
  );
}

function BlockList() {
  const [list, setList] = useState<BlockDto[] | null>(null);
  const [err, setErr] = useState('');
  const load = () =>
    api
      .blocks()
      .then(setList)
      .catch((e: unknown) => setErr(errText(e, '차단 목록을 받지 못했습니다.')));
  useEffect(() => {
    void load();
  }, []);
  return (
    <section>
      <p className="panel-note">차단한 사람과는 서로 친구 요청·초대를 주고받을 수 없고 서로의 채팅이 보이지 않습니다. 상대에게는 알리지 않습니다. 운영팀의 이용 제한과는 별개입니다.</p>
      {err && <p className="form-error">{err}</p>}
      {!list ? (
        <p className="panel-note">불러오는 중…</p>
      ) : list.length === 0 ? (
        <p className="panel-note">차단한 사람이 없습니다.</p>
      ) : (
        list.map((b) => (
          <div className="friend-row" key={b.id}>
            <Avatar name={b.user.nickname} />
            <span className="friend-name">
              <strong>{b.user.nickname}</strong>
              <em>{b.user.handle ? `@${b.user.handle}` : '공개 ID 없음'}</em>
            </span>
            <span className="friend-actions">
              <button
                type="button"
                onClick={() =>
                  void api
                    .unblock(b.id)
                    .then(load)
                    .catch((e: unknown) => setErr(errText(e, '해제하지 못했습니다.')))
                }
              >
                차단 해제
              </button>
            </span>
          </div>
        ))
      )}
    </section>
  );
}

function PrivacySettings() {
  const [p, setP] = useState<PrivacyDto | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    api
      .privacy()
      .then(setP)
      .catch((e: unknown) => setErr(errText(e, '설정을 받지 못했습니다.')));
  }, []);
  const save = async (next: Partial<PrivacyDto>) => {
    setErr('');
    try {
      setP(await api.setPrivacy(next));
    } catch (e) {
      setErr(errText(e, '저장하지 못했습니다.'));
    }
  };
  if (!p) return <p className="panel-note">{err || '불러오는 중…'}</p>;
  return (
    <section className="privacy">
      <label className="toggle">
        <input type="checkbox" checked={p.presenceVisible} onChange={(e) => void save({ presenceVisible: e.target.checked })} />
        <span>
          <strong>친구에게 접속 상태 보이기</strong>
          <em>끄면 친구에게 늘 오프라인으로 보이고, 친구가 나를 따라오거나 초대할 수 없습니다.</em>
        </span>
      </label>
      <label className="toggle">
        <input type="checkbox" checked={p.locationShared} onChange={(e) => void save({ locationShared: e.target.checked })} disabled={!p.presenceVisible} />
        <span>
          <strong>친구에게 있는 장소·채널 보이기</strong>
          <em>켜 두면 친구가 내가 있는 채널로 따라올 수 있습니다. 링크 공개·비공개 전시관에 있을 때는 켜 두어도 장소 이름을 알리지 않고 따라올 수 없습니다.</em>
        </span>
      </label>
      {err && <p className="form-error">{err}</p>}
      <p className="panel-note">다른 사람에게는 별명과 @아이디만 보입니다. 이메일과 계정 정보는 보이지 않습니다.</p>
    </section>
  );
}

/** 받은 초대 카드와 잠깐 띄우는 안내. 작품 확대·영상 감상 중에는 띄우지 않는다 (플레이어 위에 아무것도 덮지 않는다) */
export function InviteCards() {
  const invites = useFriends((s) => s.invites);
  const notice = useFriends((s) => s.notice);
  const joining = useFriends((s) => s.joining);
  const covered = useGame((s) => Boolean(s.lightbox || s.decor));
  const [, tick] = useState(0);
  useEffect(() => {
    if (!invites.length && !notice) return;
    const t = window.setInterval(() => tick((n) => n + 1), 1000);
    return () => window.clearInterval(t);
  }, [invites.length, notice]);
  useEffect(() => {
    if (!notice) return;
    const t = window.setTimeout(() => useFriends.setState({ notice: null }), 5000);
    return () => window.clearTimeout(t);
  }, [notice]);
  if (covered || (!invites.length && !notice)) return null;
  return (
    <div className="invite-stack" aria-live="polite">
      {notice && <p className="invite-card glass small">{notice.text}</p>}
      {invites.map((inv) => (
        <InviteCard key={inv.id} inv={inv} busy={joining === inv.id} />
      ))}
    </div>
  );
}

function InviteCard({ inv, busy }: { inv: InviteDto; busy: boolean }) {
  const left = Math.max(0, Math.ceil((inv.expiresAt - Date.now()) / 1000));
  return (
    <div className="invite-card glass" role="alertdialog" aria-label={`${inv.from.nickname}님의 초대`}>
      <p>
        <strong>{who(inv.from)}</strong>님이 <strong>{inv.place.label}</strong> · {inv.place.channel}채널로 초대했습니다.
      </p>
      <div className="row">
        <button type="button" className="primary" disabled={busy} onClick={() => void acceptInvite(inv)}>
          수락
        </button>
        <button type="button" disabled={busy} onClick={() => declineInvite(inv)}>
          거절
        </button>
        <em>{left}초</em>
      </div>
    </div>
  );
}

/** 따라가기·초대로 친구의 채널에 들어갔을 때의 안내, 들어가지 못했을 때의 선택 (다른 채널로 몰래 넣지 않는다, D-155) */
export function FollowChip() {
  const issue = usePresence((s) => s.followIssue);
  const followed = usePresence((s) => s.followed);
  useEffect(() => {
    if (!followed) return;
    const t = window.setTimeout(dismissFollowed, 4500);
    return () => window.clearTimeout(t);
  }, [followed]);
  if (issue) {
    const where = issue.label ? channelOf(issue.label, issue.channel) : '친구가 있는 채널';
    const text =
      issue.reason === 'full'
        ? `${JOIN_ERRORS.CHANNEL_FULL.replace('채널이', `채널(${where})이`)} 지금은 아무 채널에도 들어가지 않았습니다.`
        : issue.reason === 'moved'
          ? `친구가 ${where}을 떠났습니다. 지금은 아무 채널에도 들어가지 않았습니다.`
          : '따라가기·초대의 시간이 지났습니다. 지금은 아무 채널에도 들어가지 않았습니다.';
    return (
      <p className="presence-chip glass follow-chip" role="alert">
        {text}{' '}
        {issue.retry && (
          <button type="button" className="link" onClick={issue.retry}>
            다시 시도
          </button>
        )}{' '}
        <button type="button" className="link" onClick={enterAnyChannel}>
          다른 채널로 입장
        </button>
      </p>
    );
  }
  if (followed)
    return (
      <p className="presence-chip glass" role="status">
        친구가 있는 {channelOf(followed.label, followed.channel)}에 들어왔습니다.
      </p>
    );
  return null;
}

/** 공개 프로필의 친구 버튼: 관계에 따라 요청·취소·수락·거절·끊기, 그리고 차단·해제 */
export function ProfileFriendActions({ handle }: { handle: string }) {
  const me = useAuth((s) => s.user);
  const [rel, setRel] = useState<FriendRelationDto | null>(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirmBlock, setConfirmBlock] = useState(false);
  const load = () =>
    api
      .relation(handle)
      .then(setRel)
      .catch(() => setRel(null));
  useEffect(() => {
    setRel(null);
    if (me) void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [handle, me?.id]);
  if (!me)
    return (
      <p className="panel-note">
        로그인하면 친구 요청을 보낼 수 있습니다.{' '}
        <button type="button" className="link" onClick={() => useGame.getState().setPanel('my')}>
          로그인
        </button>
      </p>
    );
  if (!rel || rel.relation === 'self') return null;
  const act = async (fn: () => Promise<unknown>, done?: string) => {
    setBusy(true);
    setErr('');
    try {
      await fn();
      await load();
      void refreshFriends();
      if (done) notify(done);
    } catch (e) {
      setErr(errText(e, '처리하지 못했습니다.'));
    } finally {
      setBusy(false);
      setConfirmBlock(false);
    }
  };
  const id = rel.id ?? '';
  return (
    <div className="profile-actions">
      <div className="row">
        {rel.relation === 'none' && (
          <button type="button" className="primary" disabled={busy} onClick={() => void act(() => api.sendFriendRequest(handle))}>
            친구 요청
          </button>
        )}
        {rel.relation === 'outgoing' && (
          <button type="button" disabled={busy} onClick={() => void act(() => api.cancelFriendRequest(id))}>
            요청 취소 (보냄)
          </button>
        )}
        {rel.relation === 'incoming' && (
          <>
            <button type="button" className="primary" disabled={busy} onClick={() => void act(() => api.answerFriendRequest(id, true))}>
              친구 요청 수락
            </button>
            <button type="button" disabled={busy} onClick={() => void act(() => api.answerFriendRequest(id, false))}>
              거절
            </button>
          </>
        )}
        {rel.relation === 'friends' && <span className="friend-badge">친구</span>}
        {rel.relation === 'blocked' ? (
          <button type="button" disabled={busy} onClick={() => void act(() => api.unblock(id), '차단을 풀었습니다.')}>
            차단 해제
          </button>
        ) : confirmBlock ? (
          <>
            <button type="button" className="danger" disabled={busy} onClick={() => void act(() => api.block({ handle }), `@${handle} 님을 차단했습니다.`)}>
              차단하기
            </button>
            <button type="button" onClick={() => setConfirmBlock(false)}>
              그만두기
            </button>
          </>
        ) : (
          <button type="button" disabled={busy} onClick={() => setConfirmBlock(true)}>
            차단
          </button>
        )}
      </div>
      {confirmBlock && <p className="panel-note">차단하면 친구 관계와 요청이 지워지고, 서로의 채팅·초대가 닿지 않습니다. 상대에게 알리지 않습니다.</p>}
      {err && (
        <p className="form-error" role="alert">
          {err}
        </p>
      )}
    </div>
  );
}
