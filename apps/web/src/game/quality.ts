// 기기 성능에 따른 그래픽 품질. 터치 기기(모바일)는 그림자 맵과 반사 바닥을 끄고 가볍게 그린다.
export const isTouch = typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches;

export const quality = {
  /** 실시간 그림자 (끄면 캐릭터 발밑에 둥근 그림자만 그린다) */
  shadows: !isTouch,
  /** 전시관 바닥 반사 */
  reflections: !isTouch,
  maxDpr: isTouch ? 1.5 : 2,
};
