// 친구 목록·받은 초대·따라가기 (D-147~D-156) 의 화면 쪽 자료.
// - 친구 목록은 서버에서 받는다. 서버가 "바뀌었다"고 알려 오면(요청을 받음·수락됨·끊김) 다시 받고, 친구 패널이 열려 있는 동안에는
//   친구의 접속 상태·있는 곳이 바뀌는 것을 보려고 20초마다 다시 받는다 (패널이 닫혀 있으면 묻지 않는다).
// - 초대는 실시간 연결로 온다. 2분 동안만 유효하고 한 번만 쓸 수 있다 (서버가 강제한다).
// - 따라가기·초대 수락: 서버가 준 1회용 입장권을 들고 그 장면으로 옮긴다. 그 채널에 들어가지 못하면 presence 가 알리고 다른 채널에 넣지 않는다.
import { create } from 'zustand';
import { JOIN_ERRORS, parseStreetAssignmentId, type CategoryId, type FriendDto, type FriendsDto, type InviteDto, type JoinTicketDto, type RoomTarget } from '@gallery-town/shared';
import { api, ApiError } from '../api/client';
import { useAuth } from '../api/auth';
import { goTo } from '../game/nav';
import { joinWithTicket, onSocialMessage } from '../net/presence';
import { recheckStreets } from './streets';

interface FriendsState {
  data: FriendsDto | null;
  loading: boolean;
  error: string;
  /** 받은 초대 (최근 것이 앞) */
  invites: InviteDto[];
  /** 잠깐 띄우는 안내 ("나래님이 초대를 수락했습니다") */
  notice: { text: string; at: number } | null;
  /** 따라가기·초대 수락을 처리하는 중인 대상 (버튼을 잠근다) */
  joining: string | null;
}

export const useFriends = create<FriendsState>(() => ({ data: null, loading: false, error: '', invites: [], notice: null, joining: null }));

let loadSeq = 0;
/** 친구 목록을 다시 받는다 (로그인하지 않았으면 비운다) */
export async function refreshFriends(): Promise<void> {
  if (!useAuth.getState().user) {
    useFriends.setState({ data: null, loading: false, error: '' });
    return;
  }
  const mine = ++loadSeq;
  useFriends.setState({ loading: true });
  try {
    const data = await api.friends();
    if (mine === loadSeq) useFriends.setState({ data, loading: false, error: '' });
  } catch (e) {
    if (mine === loadSeq) useFriends.setState({ loading: false, error: e instanceof ApiError ? e.message : '친구 목록을 받지 못했습니다.' });
  }
}

export function notify(text: string): void {
  useFriends.setState({ notice: { text, at: Date.now() } });
}

/** 받은 입장권으로 그 장면·그 채널로 옮긴다 */
async function enterWithTicket(dto: JoinTicketDto, retry: (() => void) | null): Promise<void> {
  const room = dto.room;
  // 거리는 사람마다 건물이 달라 따라가거나 부르지 않는다 (D-170) — 서버도 입장권을 주지 않는다
  if (room.kind === 'street') throw new ApiError(409, 'FRIEND_IN_STREET', JOIN_ERRORS.FRIEND_IN_STREET);
  joinWithTicket(room, dto.ticket, { label: dto.label, channel: dto.channel, retry });
  const path = room.kind === 'plaza' ? '/' : `/gallery/${encodeURIComponent(room.galleryId)}`;
  if (path !== window.location.pathname) goTo(path);
}

/** 친구가 있는 채널로 따라간다. 안 되면 이유를 돌려준다 (가득 참·위치 숨김 등 — 다른 채널로 옮기지 않는다) */
export async function followFriend(friend: Pick<FriendDto, 'id' | 'user'>): Promise<string | null> {
  useFriends.setState({ joining: friend.id });
  try {
    const dto = await api.follow(friend.id);
    await enterWithTicket(dto, () => void followFriend(friend));
    return null;
  } catch (e) {
    void refreshFriends();
    return e instanceof ApiError ? e.message : '따라가지 못했습니다. 잠시 후 다시 시도해 주세요.';
  } finally {
    useFriends.setState({ joining: null });
  }
}

/**
 * 친구가 있는 채널이 가득 찼을 때 "그 장소의 다른 채널로 가기": 입장권 없이 그 장소로 옮긴다 (자리가 있는 채널에 들어간다).
 * 사용자가 고른 것이므로 친구와 같은 채널이 아니라는 것을 화면이 이미 알렸다.
 */
export async function goToPlace(room: RoomTarget): Promise<string | null> {
  if (room.kind === 'street') {
    // 그 거리로 (내 구성으로) — 친구와 같은 건물은 아니다
    const category = parseStreetAssignmentId(room.assignmentId)?.category as CategoryId | undefined;
    if (!category) return '그 거리를 찾지 못했습니다.';
    goTo(`/street/${category}`);
  } else goTo(room.kind === 'plaza' ? '/' : `/gallery/${encodeURIComponent(room.galleryId)}`);
  return null;
}

/** 받은 초대를 수락한다 (그 채널로 옮긴다) */
export async function acceptInvite(invite: InviteDto): Promise<string | null> {
  useFriends.setState((s) => ({ joining: invite.id, invites: s.invites.filter((i) => i.id !== invite.id) }));
  try {
    await enterWithTicket(await api.acceptInvite(invite.id), null);
    return null;
  } catch (e) {
    const text = e instanceof ApiError ? e.message : '초대를 받아들이지 못했습니다.';
    notify(text);
    return text;
  } finally {
    useFriends.setState({ joining: null });
  }
}

export function declineInvite(invite: InviteDto): void {
  useFriends.setState((s) => ({ invites: s.invites.filter((i) => i.id !== invite.id) }));
  void api.declineInvite(invite.id).catch(() => {});
}

/** 앱이 뜰 때 한 번 건다: 실시간 알림(초대·친구 목록 변경)을 반영하고, 로그인 상태가 바뀌면 목록을 새로 받는다 */
export function wireFriends(): () => void {
  const offSocial = onSocialMessage((msg) => {
    if (msg.t === 'social') {
      void refreshFriends();
      // 친구를 끊거나 차단했으면 지금 거리에 서 있던 그 친구의 친구 공개 전시관을 내린다 (D-170)
      void recheckStreets();
    }
    else if (msg.t === 'invite') useFriends.setState((s) => ({ invites: [msg.invite, ...s.invites.filter((i) => i.id !== msg.invite.id)].slice(0, 5) }));
    else if (msg.t === 'inviteGone') useFriends.setState((s) => ({ invites: s.invites.filter((i) => i.id !== msg.id) }));
    else if (msg.t === 'inviteAnswer') notify(msg.accepted ? `${msg.name}님이 초대를 받아들였습니다.` : `${msg.name}님이 초대를 거절했습니다.`);
  });
  // 만료된 초대 카드를 치운다
  const sweep = window.setInterval(() => {
    const now = Date.now();
    if (useFriends.getState().invites.some((i) => i.expiresAt <= now)) useFriends.setState((s) => ({ invites: s.invites.filter((i) => i.expiresAt > now) }));
  }, 1000);
  let userId = useAuth.getState().user?.id ?? null;
  if (userId) void refreshFriends();
  const offAuth = useAuth.subscribe((s) => {
    const next = s.user?.id ?? null;
    if (next === userId) return;
    userId = next;
    useFriends.setState({ data: null, invites: [], error: '' });
    void recheckStreets();
    if (next) void refreshFriends();
  });
  return () => {
    offSocial();
    offAuth();
    window.clearInterval(sweep);
  };
}
