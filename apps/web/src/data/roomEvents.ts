// 실시간 서버가 Room 에 대해 알려 온 것을 화면의 자료에 반영한다 (D-144, D-146).
// net/presence.ts 는 연결과 Room 만 알고, 전시관 목록·거리 배정은 이쪽이 고친다.
import { onRoomGone, onRoomRefresh } from '../net/presence';
import { getGallery, recheckGallery, revokeGallery } from './galleries';
import { refreshStreets, streetRefused } from './streets';

/** 앱이 뜰 때 한 번 건다. 돌려주는 함수로 뗀다 */
export function wireRoomEvents(): () => void {
  const offGone = onRoomGone((room) => {
    if (room.kind === 'gallery') {
      // 볼 수 없게 된 전시관: 장면을 내리고, 그 전시관이 서 있던 거리의 배정도 다시 받는다 (서버가 그 자리를 다른 전시관으로 채운다)
      const category = getGallery(room.galleryId)?.category;
      if (revokeGallery(room.galleryId) && category) refreshStreets([category]);
    } else if (room.kind === 'street') streetRefused(room.assignmentId);
  });
  const offRefresh = onRoomRefresh((room) => {
    if (room.kind === 'gallery') void recheckGallery(room.galleryId);
  });
  return () => {
    offGone();
    offRefresh();
  };
}
