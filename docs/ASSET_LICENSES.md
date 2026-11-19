# 에셋 출처와 라이선스

최종 확인: 2026-11-19

## 원칙

1. 외부에서 가져오는 이미지·텍스처·3D 모델은 **CC0 라이선스가 확인된 것만** 씁니다. CC BY, Unsplash License, Pixabay License 등은 CC0 가 아니므로 쓰지 않습니다.
2. 검색 결과나 재배포 사이트의 표기가 아니라 **원 제공처의 라이선스 페이지**로 확인합니다. 확인할 수 없으면 쓰지 않고 직접 만든 것으로 대체합니다.
3. 제작자가 직접 공개하는 곳에서만 받습니다 (남의 작품을 가져다 CC0 로 올린 것을 피하기 위해).
4. 파일은 저장소에 포함해 외부 핫링크를 하지 않고, 용량을 줄여서 넣습니다.
5. 새 에셋을 추가하면 이 문서에 출처 URL·라이선스·확인 날짜를 기록합니다.

## 외부 에셋 (CC0)

모두 [Poly Haven](https://polyhaven.com) 의 텍스처입니다. 라이선스 근거: <https://polyhaven.com/license> — "Our assets are all licensed as CC0" (2026-11-19 확인). 상업적 이용 가능, 출처 표기 의무 없음.

원본 1K 디퓨즈 JPG 를 받아 `sips` 로 1024px · JPEG 품질 72 로 다시 저장했습니다. 위치: `apps/web/public/textures/`.

| 파일 | 용도 | 원본 | 용량 |
| --- | --- | --- | --- |
| `wood_floor.jpg` | 우드·다크·브릭 테마 바닥 | <https://polyhaven.com/a/wood_floor> | 268 KB |
| `laminate_floor_02.jpg` | 화이트·세이지 테마 바닥 | <https://polyhaven.com/a/laminate_floor_02> | 289 KB |
| `grey_plaster.jpg` | 다크 테마 벽 | <https://polyhaven.com/a/grey_plaster> | 593 KB |
| `red_brick_03.jpg` | 브릭 테마 벽 | <https://polyhaven.com/a/red_brick_03> | 583 KB |

품질 '낮음'에서는 이 파일들을 받지 않고 코드로 그린 무늬를 씁니다. (`concrete_wall_003` 도 받아 보았으나 얼룩이 심해 쓰지 않고 삭제했습니다.)

## 직접 만든 것 (외부 권리 없음)

| 대상 | 만드는 방법 | 위치 |
| --- | --- | --- |
| 운영자 전시관 작품 72점 (SVG) | 시드 기반 스크립트가 도형으로 그림 | `apps/web/scripts/generate-seed-art.mjs` → `apps/web/public/seed/` |
| 3D 모델 전부 (캐릭터, 건물, 게이트, 분수, 나무, 가구, 조명, 산, 구름) | three.js 기본 도형을 코드로 조합 | `apps/web/src/three/`, `apps/web/src/scenes/` |
| 무늬 텍스처 (돌바닥, 타일, 잔디, 마루, 기와, 회벽, 벽돌, 콘크리트) | 캔버스에 코드로 그림 | `apps/web/src/three/proceduralTextures.ts` |
| 간판·명패 글자 | 캔버스 + 시스템 글꼴 (폰트 파일 없음) | `apps/web/src/three/textTexture.ts` |
| 아이콘, 파비콘 | 직접 그린 SVG | `apps/web/src/ui/Hud.tsx`, `apps/web/public/favicon.svg` |

## 참고 자료 (제품에 포함되지 않음)

| 파일 | 용도 | 비고 |
| --- | --- | --- |
| `docs/design-references/outdoor-plaza.jpeg` | 야외 분위기 참고 | 프로젝트 소유자가 제공. 출처·라이선스 미확인이라 **참고용으로만** 두고, 앱에는 쓰지 않으며 화면을 그대로 베끼지 않습니다 |
| `docs/design-references/gallery-interior.jpeg` | 전시관 내부 분위기 참고 | 위와 같음 |

참고 이미지는 저장소가 공개로 바뀌거나 배포물에 포함될 경우 권리 문제가 생길 수 있으므로, 그 전에 삭제하거나 출처를 확인해야 합니다.

## 쓰지 않기로 한 것

- 캐릭터 GLB 모델: 지금의 캐릭터는 부위별 색을 인스턴스 단위로 바꾸는 구조(`CharacterCrowd`)라 커스터마이징과 NPC 군중 렌더링에 유리합니다. 외부 모델로 바꾸려면 스킨 메시 인스턴싱과 부위별 재질 분리가 필요해 이번 단계에서는 보류했습니다 (TODO).
