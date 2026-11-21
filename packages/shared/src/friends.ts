// 친구·차단·접속 상태·따라가기·초대 (D-147~D-149, D-154~D-156). 웹과 API 가 같은 규칙과 응답 모양을 쓴다.
//
// - 친구는 공개 ID(@아이디)로 찾아 요청을 보내고, 상대가 수락해야 맺어진다. 차단은 친구와 별개로 한쪽이 거는 것이다.
// - 다른 사람에게 보내는 것은 별명·공개 ID 와 관계의 ID(친구 관계·요청·차단 행의 ID)뿐이다 — 회원 ID·이메일은 보내지 않는다.
// - 접속 상태는 실시간 연결(WebSocket)이 있는지로 정한다. NPC·운영팀 계정은 친구가 될 수 없고 온라인으로 보이지 않는다.
// - 친구가 있는 곳은 Room 이름과 인스턴스(채널) 번호까지다. 따라가기·초대는 그 채널로 들어가는 1회용 입장권을 서버가 준다.
import type { CategoryId } from './index';
import type { RoomTarget } from './realtime';

export const FRIEND_RULES = {
  /** 친구 수 상한 (받는 쪽도 같다) */
  maxFriends: 300,
  /** 처리 전 보낸 요청의 수 상한 */
  maxOutgoing: 100,
  /** 요청 보내기: 한 회원이 한 시간·하루에 */
  requestsPerHour: 20,
  requestsPerDay: 50,
  /** 같은 사람에게 다시 보내기 (거절·취소 뒤 포함): 하루에 */
  samePairPerDay: 3,
  /** 차단: 한 회원이 한 시간에 */
  blocksPerHour: 30,
  /** 따라가기·초대에 주는 입장권의 유효 시간. 그 채널의 자리 하나를 이 동안 잡아 둔다 */
  ticketMs: 30_000,
  /** 초대의 유효 시간 */
  inviteMs: 2 * 60_000,
  /** 초대 보내기: 한 회원이 1분·한 시간에 */
  invitesPerMinute: 6,
  invitesPerHour: 60,
  /** 따라가기 요청: 한 회원이 1분에 */
  followsPerMinute: 20,
} as const;

/** 친구 요청을 보낸 사람 / 받은 사람에게 보이는 상대 */
export interface FriendUserDto {
  nickname: string;
  /** 공개 ID 를 지웠으면 null (요청은 공개 ID 가 있을 때만 보낼 수 있지만 나중에 지울 수 있다) */
  handle: string | null;
}

/** 친구가 있는 곳 (친구가 위치 공유를 켰을 때만) */
export interface FriendPlaceDto {
  kind: RoomTarget['kind'];
  /** 화면에 보일 이름: "메인 광장" · "사진 거리" · 전시관 제목 (볼 수 없는 전시관이면 "전시관") */
  label: string;
  /** 채널(Room 인스턴스) 번호, 1부터 */
  channel: number;
  /** 지금 그 채널로 따라갈 수 있는지. 아니면 그 이유 */
  followable: boolean;
  /**
   * private: 볼 수 없는 전시관(D-154, D-168) · full: 그 채널이 가득 참 ·
   * street: 친구가 전시 거리에 있음 — 거리는 사람마다 건물이 달라 따라가지 않는다(D-170). 친구가 전시관에 들어가면 같이 관람할 수 있다
   */
  blocked: null | 'private' | 'full' | 'street';
  /** 들어갈 수 있는 곳이면 그 Room (채널이 가득 찼을 때 "그 장소의 다른 채널로 가기"에 쓴다). 들어갈 수 없는 곳이면 null */
  room: RoomTarget | null;
}

export interface FriendDto {
  /** 친구 관계 ID (삭제·따라가기·초대에 쓴다) */
  id: string;
  user: FriendUserDto;
  since: string;
  /** 지금 실시간 연결이 있는지. 상대가 접속 상태를 숨겼으면 늘 false */
  online: boolean;
  /** 있는 곳. 오프라인이거나, 위치 공유를 껐거나, 아직 어느 장소에도 들어가지 않았으면 null */
  place: FriendPlaceDto | null;
}

export interface FriendRequestDto {
  /** 요청 ID (수락·거절·취소에 쓴다) */
  id: string;
  user: FriendUserDto;
  createdAt: string;
}

export interface FriendsDto {
  friends: FriendDto[];
  incoming: FriendRequestDto[];
  outgoing: FriendRequestDto[];
}

/** 공개 프로필에서 본 나와 그 사람의 관계 */
export type FriendRelation = 'self' | 'none' | 'friends' | 'outgoing' | 'incoming' | 'blocked';
export interface FriendRelationDto {
  relation: FriendRelation;
  /** friends·outgoing·incoming 이면 그 관계(요청)의 ID, blocked 면 차단 ID */
  id: string | null;
}

export interface BlockDto {
  /** 차단 ID (해제에 쓴다) */
  id: string;
  user: FriendUserDto;
  createdAt: string;
}

/** 접속 상태·위치 공개 설정 (친구에게만 보이는 것들) */
export interface PrivacyDto {
  /** 친구에게 내가 온라인인지 보인다. 끄면 늘 오프라인으로 보인다 */
  presenceVisible: boolean;
  /** 친구에게 내가 있는 장소·채널이 보이고 따라올 수 있다. 끄면 온라인만 보인다 (초대는 보낼 수 있다) */
  locationShared: boolean;
}

/**
 * 따라가기·초대를 받아들였을 때 받는 것: 들어갈 Room·채널과 1회용 입장권.
 * 브라우저는 그 장면으로 옮긴 뒤 입장(`enter`)에 ticket 을 붙인다 — 서버가 그 채널에만 넣고, 안 되면 다른 채널에 넣지 않고 알린다.
 */
export interface JoinTicketDto {
  room: RoomTarget;
  channel: number;
  ticket: string;
  label: string;
  /** 거리면 그 주제 (화면이 거리 배정 ID 로 건물을 받아 둔다) */
  category: CategoryId | null;
  expiresAt: string;
}

/** 실시간으로 받는 초대 */
export interface InviteDto {
  id: string;
  from: FriendUserDto;
  place: { kind: RoomTarget['kind']; label: string; channel: number };
  expiresAt: number;
}

/** 따라가기·초대 수락이 안 되는 이유 (HTTP 409 의 code) */
export const JOIN_ERRORS = {
  FRIEND_OFFLINE: '친구가 지금 접속해 있지 않습니다.',
  LOCATION_HIDDEN: '친구가 위치 공유를 꺼 두었습니다.',
  FRIEND_NOWHERE: '친구가 아직 어느 장소에도 들어가지 않았습니다.',
  FRIEND_MOVED: '친구가 방금 다른 곳으로 이동했습니다. 친구 목록에서 다시 확인해 주세요.',
  NOT_IN_PLACE: '먼저 광장·거리·전시관에 들어가 있어야 친구를 초대할 수 있습니다.',
  CHANNEL_FULL: '친구가 있는 채널이 가득 찼습니다.',
  PLACE_PRIVATE: '친구가 있는 곳은 지금 들어갈 수 없는 곳입니다.',
  FRIEND_IN_STREET: '친구가 전시 거리를 걷는 중입니다. 거리는 사람마다 보이는 건물이 달라 따라갈 수 없어요 — 친구가 전시관에 들어가면 같이 관람할 수 있습니다.',
  INVITE_IN_STREET: '전시 거리에서는 친구를 부를 수 없습니다 (사람마다 보이는 건물이 다릅니다). 전시관에 들어가 초대해 주세요.',
  INVITE_EXPIRED: '초대가 만료되었습니다.',
  INVITER_MOVED: '초대한 친구가 그 채널을 떠났습니다.',
} as const;
export type JoinError = keyof typeof JOIN_ERRORS;

/** 화면에 보일 장소 이름 (전시관 제목은 서버가 넣는다) */
export function placeLabel(kind: RoomTarget['kind'], categoryName?: string | null, galleryTitle?: string | null): string {
  if (kind === 'plaza') return '메인 광장';
  if (kind === 'street') return categoryName ? `${categoryName} 거리` : '전시 거리';
  return galleryTitle ?? '전시관';
}
