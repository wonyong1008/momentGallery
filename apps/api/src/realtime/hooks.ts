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
};
