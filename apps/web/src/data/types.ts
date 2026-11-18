export type CategoryId = 'photo' | 'illustration' | 'travel' | 'pets' | 'family' | 'free';
export type InteriorTheme = 'white' | 'wood' | 'dark';
export type ExteriorStyle = 'classic' | 'modern' | 'cottage';

export interface Category {
  id: CategoryId;
  name: string;
  streetName: string;
  color: string;
}

export interface Artwork {
  id: string;
  title: string;
  description: string;
  imageUrl: string;
  /** 전시관 내부의 액자 슬롯 번호 (galleryLayout.FRAME_SLOTS 인덱스) */
  slot: number;
}

export interface Gallery {
  /** 변경되지 않는 고유 ID. 공유 URL `/gallery/{id}` 에 그대로 쓰인다. */
  id: string;
  title: string;
  category: CategoryId;
  description: string;
  ownerName: string;
  exterior: ExteriorStyle;
  exteriorColor: string;
  interiorTheme: InteriorTheme;
  isPublic: boolean;
  /** 운영자가 만든 기본 전시관 여부 */
  isOperator: boolean;
  coverImageUrl: string;
  artworks: Artwork[];
}
