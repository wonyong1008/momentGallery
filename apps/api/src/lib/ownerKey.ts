// 공개 응답에 담는 "주인" 가명 (D-164). 회원 내부 ID(UUID)를 내보내지 않으면서 화면이 내 전시관인지 알 수 있게 한다.
// UUID v4 는 122비트 무작위라 해시에서 되돌릴 수 없다. 접두어로 다른 용도의 해시와 섞이지 않게 한다.
import { createHash } from 'node:crypto';

export const ownerKeyOf = (userId: string): string => createHash('sha256').update(`gallery-town:owner:${userId}`).digest('base64url').slice(0, 22);
