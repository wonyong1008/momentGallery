# 에셋 출처와 라이선스

최종 확인: 2026-11-20 (0.5.0 — 새로 들여온 외부 에셋 없음)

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
| `wood_floor.jpg` | 클래식·다크·브릭 테마 바닥, 꾸미기의 "짙은 원목" 바닥 | <https://polyhaven.com/a/wood_floor> | 268 KB |
| `laminate_floor_02.jpg` | 화이트·우드·세이지 테마 바닥, 꾸미기의 "밝은 원목" 바닥 | <https://polyhaven.com/a/laminate_floor_02> | 289 KB |
| `grey_plaster.jpg` | 다크 테마 벽 | <https://polyhaven.com/a/grey_plaster> | 593 KB |
| `red_brick_03.jpg` | 브릭 테마 벽 | <https://polyhaven.com/a/red_brick_03> | 583 KB |

품질 '낮음'에서는 이 파일들을 받지 않고 코드로 그린 무늬를 씁니다. (`concrete_wall_003` 도 받아 보았으나 얼룩이 심해 쓰지 않고 삭제했습니다.)

## 직접 만든 것 (외부 권리 없음)

| 대상 | 만드는 방법 | 위치 |
| --- | --- | --- |
| 운영자 전시관 작품 72점 (SVG) | 시드 기반 스크립트가 도형으로 그림 | `apps/web/scripts/generate-seed-art.mjs` → `apps/web/public/seed/` |
| 3D 모델 전부 (캐릭터와 머리카락·옷·신발, 건물, 게이트, 분수, 나무, 꽃, 화분, 가구, 조명, 산, 구름) | three.js 기본 도형을 코드로 변형·조합 | `apps/web/src/three/` (`avatarGeometry.ts`, `Fountain.tsx`, `Scenery.tsx`, `GalleryBuilding.tsx`), `apps/web/src/scenes/` |
| 그림 텍스처 (Gallery Town 깃발, 줄무늬 차양, 분수 물막, 전시관 창밖 풍경) | 캔버스에 코드로 그림 | `apps/web/src/three/proceduralTextures.ts` |
| 무늬 텍스처 (돌바닥, 타일, 잔디, 마루, 기와, 회벽, 벽돌, 콘크리트, 카펫) | 캔버스에 코드로 그림 | `apps/web/src/three/proceduralTextures.ts` |
| 간판·명패 글자 | 캔버스 + 시스템 글꼴 (폰트 파일 없음) | `apps/web/src/three/textTexture.ts` |
| 아이콘, 파비콘 | 직접 그린 SVG | `apps/web/src/ui/Hud.tsx`, `apps/web/public/favicon.svg` |

## 참고 자료 (제품에 포함되지 않음)

| 파일 | 용도 | 비고 |
| --- | --- | --- |
| `docs/design-references/outdoor-plaza.jpeg` | 야외 분위기 참고 | 프로젝트 소유자가 제공. 출처·라이선스 미확인이라 **참고용으로만** 두고, 앱에는 쓰지 않으며 화면을 그대로 베끼지 않습니다 |
| `docs/design-references/gallery-interior.jpeg` | 전시관 내부 분위기 참고 | 위와 같음 |
| `docs/design-references/gallery-town-avatar-reference.png` | 캐릭터 디자인 시안 (0.3.0 의 기준) | 위와 같음. 이미지 속 캐릭터를 그대로 옮긴 것이 아니라 비율·구성·색을 참고해 코드로 새로 만들었습니다 |
| `docs/design-references/gallery-town-environment-reference.png` | 마을·전시관 환경 디자인 시안 (0.3.0 의 기준) | 위와 같음 |
| `docs/design-references/current-character.png` | 이전 캐릭터 화면 캡처 | 이 프로젝트의 화면 |
| `docs/screenshots/0.3.0/*` | 0.3.0 결과 화면 캡처 | 이 프로젝트의 화면 |

참고 이미지는 저장소가 공개로 바뀌거나 배포물에 포함될 경우 권리 문제가 생길 수 있으므로, 그 전에 삭제하거나 출처를 확인해야 합니다.

## 쓰지 않기로 한 것

- 캐릭터 GLB 모델: 0.3.0 에서 캐릭터를 참고 이미지 수준으로 올릴 때도 외부 모델을 쓰지 않고 코드로 만들었습니다 (D-042). 체형·헤어스타일·부위별 색을 인스턴스 값으로 바꾸고 군중을 한 번에 그리는 구조(`CharacterCrowd`)를 유지하기 위해서입니다. 0.3.0 에서 새로 들여온 외부 에셋은 없습니다.
