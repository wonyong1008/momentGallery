// NPC 의 이름과 외형. 플레이어의 커스터마이징과 같은 목록(체형·헤어스타일·팔레트)에서 고르고, 이미 있는 NPC 와 덜 닮은 조합을 택한다.
import { AVATAR_BODY_TYPES, AVATAR_HAIR_STYLES, AVATAR_PALETTE, type AvatarBodyType, type AvatarHairStyle } from '@gallery-town/shared';

export interface NpcLook {
  bodyType: AvatarBodyType;
  hairStyle: AvatarHairStyle;
  shirt: string;
  pants: string;
  skin: string;
  hair: string;
  shoes: string;
}

export const NPC_NAMES = ['미나', '준호', '소리', '태오', '하린', '도윤', '유나', '지후', '보라', '현우', '다온', '서준', '나래', '은호', '채아', '로이', '세아', '이든', '가온', '루다', '시우', '아라', '한결', '예솔'];
/** 피부색은 플레이어가 고르는 항목이 아니라 여기서만 정한다 */
const SKINS = ['#ffdcc0', '#f6cfa8', '#e6b58c', '#c98f66'];
const CANDIDATES = 7;

const pick = <T>(rng: () => number, list: readonly T[]): T => list[Math.floor(rng() * list.length)];

function randomLook(rng: () => number): NpcLook {
  const bodyType = pick(rng, AVATAR_BODY_TYPES);
  // 헤어스타일은 체형과 따로 정해진다 (대체로 어울리는 쪽, 가끔 반대)
  const usual = bodyType === 'female' ? 'long' : 'short';
  const hairStyle = rng() < 0.78 ? usual : (AVATAR_HAIR_STYLES.find((h) => h !== usual) ?? usual);
  const shirt = pick(rng, AVATAR_PALETTE.topColor);
  // 상의와 같은 색의 바지는 한 덩어리로 보여 피한다
  const pantsOptions = AVATAR_PALETTE.pantsColor.filter((c) => c !== shirt);
  return { bodyType, hairStyle, shirt, pants: pick(rng, pantsOptions), skin: pick(rng, SKINS), hair: pick(rng, AVATAR_PALETTE.hairColor), shoes: pick(rng, AVATAR_PALETTE.shoesColor) };
}

/** 두 외형이 얼마나 닮았는지. 멀리서도 눈에 띄는 상의 색과 머리(모양·색)에 큰 값을 준다 */
export function lookSimilarity(a: NpcLook, b: NpcLook): number {
  return (a.shirt === b.shirt ? 4 : 0) + (a.hair === b.hair ? 2 : 0) + (a.hairStyle === b.hairStyle && a.bodyType === b.bodyType ? 1 : 0) + (a.pants === b.pants ? 1.5 : 0) + (a.shoes === b.shoes ? 0.5 : 0);
}

/** 이미 있는 외형들과 가장 덜 닮은 후보를 고른다 */
export function makeLook(rng: () => number, others: readonly NpcLook[]): NpcLook {
  let best = randomLook(rng);
  let bestScore = Infinity;
  for (let i = 0; i < CANDIDATES; i++) {
    const cand = i === 0 ? best : randomLook(rng);
    let score = 0;
    let worst = 0;
    for (const o of others) {
      const s = lookSimilarity(cand, o);
      score += s;
      worst = Math.max(worst, s);
    }
    // 한 명과 아주 닮은 것(쌍둥이)을 여러 명과 조금씩 닮은 것보다 더 피한다
    const total = score + worst * 3;
    if (total < bestScore) {
      best = cand;
      bestScore = total;
    }
  }
  return best;
}

/** 지금 장면에 없는 이름을 고른다 */
export function makeName(rng: () => number, taken: readonly string[]): string {
  const free = NPC_NAMES.filter((n) => !taken.includes(n));
  return pick(rng, free.length > 0 ? free : NPC_NAMES);
}
