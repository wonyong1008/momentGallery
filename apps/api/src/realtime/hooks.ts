// 실시간 서버에 알리는 자리 (D-137). 세션·전시관을 다루는 코드가 "끝났다·바뀌었다"를 알리면 실시간 서버가 그 연결을 정리한다.
// 이 파일은 아무것도 가져오지 않는다 — session.ts·라우트와 realtime/socket.ts 가 서로를 가져오지 않게 하는 이음매다.
// 실시간 서버가 붙기 전(테스트의 일부, CLI)에는 아무 일도 하지 않는다.
export const realtimeHooks = {
  /** 로그인 세션 하나가 끝났다 (로그아웃, 다시 로그인). 그 세션으로 맺은 연결을 끝낸다 */
  sessionEnded: (_sessionId: string): void => {},
  /** 그 회원의 세션들이 끝났다 (비밀번호 변경·재설정). keepSessionId 는 남겨 둔 세션 */
  userSessionsEnded: (_userId: string, _keepSessionId?: string | null): void => {},
  /** 전시관이 지워졌거나 공개 범위·가구가 바뀌었다. 볼 수 없게 된 사람을 내보내고 공간을 새로 읽는다 */
  galleryChanged: (_galleryId: string): void => {},
  /**
   * 전시관의 작품이 숨겨지거나(주인의 비공개, 관리자의 숨김·삭제 처리) 지워졌다 (D-144).
   * 그 전시관에 들어와 있는 사람의 브라우저가 전시관을 다시 받게 한다 — 이미 벽에 걸려 있던 작품이 화면에서 내려간다
   */
  galleryContentChanged: (_galleryId: string): void => {},
  /** 두 회원 사이의 차단이 생겼거나 풀렸다 (D-148). 서로의 채팅을 받지 않게 하고, 둘 사이의 초대를 거둔다 */
  blocksChanged: (_a: string, _b: string, _blocked: boolean): void => {},
  /** 운영자의 채팅 이용 제한이 걸리거나 풀렸다 (D-153). until 은 끝나는 시각(ms), 풀 때까지면 Infinity, 풀렸으면 null */
  chatRestrictionChanged: (_userId: string, _until: number | null): void => {},
  /** 두 회원의 친구 관계가 끝났다(끊기·차단, D-168). 두 사람의 친구 공개 전시관에 들어와 있는 사람의 권한을 다시 본다 */
  friendshipEnded: (_a: string, _b: string): void => {},
  /** 그 회원들의 친구 목록이 바뀌었다 (요청·수락·끊기). 연결된 브라우저가 목록을 다시 받게 알린다 (무엇이 바뀌었는지는 보내지 않는다) */
  friendsChanged: (_userIds: string[]): void => {},
  /** 그 회원이 이메일 인증을 마쳤다 (맺어 둔 연결에서 바로 채팅을 쓸 수 있게) */
  memberVerified: (_userId: string): void => {},
  /** 그 회원이 탈퇴했다 (D-173). 연결을 끝내고 입장권·초대·신고 확인용 채팅 글·차단 상태를 메모리에서 지운다 */
  accountDeleted: (_userId: string): void => {},
};
