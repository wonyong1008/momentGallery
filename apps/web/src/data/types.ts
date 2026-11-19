// 전시관 자료 구조는 백엔드와 공유한다 (packages/shared).
import type { ArtworkDto, GalleryDto } from '@gallery-town/shared';

export type { AvatarCustomization, CategoryId, ExteriorStyle, InteriorTheme } from '@gallery-town/shared';
export type Gallery = GalleryDto;
export type Artwork = ArtworkDto;

export interface Category {
  id: import('@gallery-town/shared').CategoryId;
  name: string;
  streetName: string;
  color: string;
}
