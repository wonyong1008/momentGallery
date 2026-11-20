// 세워 둔 안내판(광장 안내 표지판, 빈 부지 안내판)의 치수. three.js 없이 계산하는 순수 로직이다.
// 원점은 판 가운데 아래의 바닥, 글자 면은 로컬 +Z (양면이면 -Z 에도).
//
// 지지대는 판의 양옆 바깥에 세운다. 판 앞이나 뒤에 세우면 글자를 가리기 때문이다
// (광장 안내판의 기둥이 글자 면보다 앞으로 튀어나와 문구를 가렸던 문제).

export interface SignBoardSpec {
  /** 판의 폭과 높이 (m) */
  width: number;
  height: number;
  /** 바닥에서 판 아랫변까지의 높이 */
  bottom: number;
}

/** 축에 나란한 상자: 가운데 좌표와 크기 */
export interface SignBox {
  x: number;
  y: number;
  z: number;
  w: number;
  h: number;
  d: number;
  /** Z축 회전 (지붕의 기울기) */
  tilt?: number;
}

export const SIGN = {
  /** 지지대의 굵기 */
  post: 0.16,
  /** 판의 두께 */
  boardDepth: 0.08,
  /** 판 가장자리에서 글자 면까지 남기는 나무 테두리 */
  frame: 0.1,
  /** 판 위로 지지대가 올라오는 길이, 그 위에 얹는 가로대의 높이와 깊이 */
  postRise: 0.08,
  beam: 0.12,
  beamDepth: 0.3,
  /** 지붕: 가로대 위에 맞배로 얹는 두 장의 널. 기울기(라디안)와 두께, 깊이 */
  roofTilt: 0.2,
  roofThickness: 0.07,
  roofDepth: 0.52,
  roofOverhang: 0.22,
  /** 글자 면이 판 표면에서 떠 있는 거리 (겹쳐서 깜빡이지 않을 만큼만) */
  textGap: 0.008,
};

export interface SignBoardParts {
  /** 판 */
  board: SignBox;
  /** 양옆 지지대 (바닥에서 가로대까지) */
  posts: SignBox[];
  /** 지지대 위를 잇는 가로대 */
  beam: SignBox;
  /** 지붕 널 두 장 */
  roof: SignBox[];
  /** 글자 면: 크기, 가운데 높이, 판 가운데에서 앞으로 나온 거리 */
  text: { w: number; h: number; y: number; z: number };
  /** 바닥에 닿는 범위의 절반 크기 (충돌체용: 지지대 바깥면까지) */
  footprint: { hw: number; hd: number };
  /** 가장 높은 곳 */
  top: number;
}

export function signBoardParts(spec: SignBoardSpec): SignBoardParts {
  const { width, height, bottom } = spec;
  const boardY = bottom + height / 2;
  const postTop = bottom + height + SIGN.postRise;
  const postX = width / 2 + SIGN.post / 2;
  const outer = width / 2 + SIGN.post;
  const beamY = postTop + SIGN.beam / 2;
  // 지붕 널: 가운데가 높고 양 끝이 처진다. 한 장이 절반 폭 + 처마를 덮는다.
  const halfSpan = outer + SIGN.roofOverhang;
  const roofLen = halfSpan / Math.cos(SIGN.roofTilt);
  const eaveY = postTop + SIGN.beam + SIGN.roofThickness / 2;
  const roof = [-1, 1].map((side) => ({
    x: (side * halfSpan) / 2,
    y: eaveY + (Math.tan(SIGN.roofTilt) * halfSpan) / 2,
    z: 0,
    w: roofLen,
    h: SIGN.roofThickness,
    d: SIGN.roofDepth,
    tilt: -side * SIGN.roofTilt,
  }));
  return {
    board: { x: 0, y: boardY, z: 0, w: width, h: height, d: SIGN.boardDepth },
    posts: [-1, 1].map((side) => ({ x: side * postX, y: postTop / 2, z: 0, w: SIGN.post, h: postTop, d: SIGN.post })),
    beam: { x: 0, y: beamY, z: 0, w: outer * 2 + 0.12, h: SIGN.beam, d: SIGN.beamDepth },
    roof,
    text: { w: width - SIGN.frame * 2, h: height - SIGN.frame * 2, y: boardY, z: SIGN.boardDepth / 2 + SIGN.textGap },
    footprint: { hw: outer, hd: SIGN.post / 2 },
    top: eaveY + Math.tan(SIGN.roofTilt) * halfSpan + SIGN.roofThickness,
  };
}

/** 광장 안내 표지판 */
export const INFO_SIGN: SignBoardSpec = { width: 3.5, height: 2, bottom: 0.95 };
/** 빈 부지의 "입주 준비 중" 안내판 */
export const LOT_SIGN: SignBoardSpec = { width: 3.5, height: 1.4, bottom: 1.05 };
