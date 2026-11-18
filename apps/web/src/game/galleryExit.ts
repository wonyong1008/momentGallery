import type { Gallery } from '../data/types';
import { findLotOfGallery } from './layouts/streetLayout';
import { getReturnPoint, goTo } from './nav';

/**
 * 전시관에서 나간다. 걸어서 들어왔다면 들어온 건물 앞으로,
 * 공유 링크로 바로 들어왔다면 그 전시관이 있는 주제 거리의 건물 앞으로 간다.
 */
export function exitGallery(gallery: Gallery): void {
  const back = getReturnPoint(gallery.id);
  if (back) {
    goTo(back.path, back.spawn);
    return;
  }
  goTo(`/street/${gallery.category}`, findLotOfGallery(gallery)?.spawn);
}
