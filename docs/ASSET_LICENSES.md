# 에셋 출처와 라이선스

최종 확인: 2026-11-20 (0.7.0 — 큐레이터 전시의 사진·그림 159점 추가)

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

## 큐레이터 전시의 작품 이미지 (CC0, 0.7.0)

새 큐레이터 전시관 18곳의 작품 159점입니다. **이미지 하나하나를 원 제공처에서 확인**했고(D-080), 받은 날은 모두 2026-11-20 입니다.

| 제공처 | 수 | 라이선스 확인 근거 |
| --- | --- | --- |
| [위키미디어 공용](https://commons.wikimedia.org) | 130점 | 파일마다 공용 API(`prop=imageinfo&iiprop=extmetadata`)로 그 파일 페이지의 값을 읽어 ① `License` 가 `cc0` ② `Credit` 이 "Own work"(올린 사람이 직접 만든 것) ③ `Restrictions`(상표·초상 등 제한 표시)가 비어 있음을 확인. 검색은 구조화 데이터의 라이선스 = CC0(`haswbstatement:P275=Q6938433`)로 좁혔지만 검색 결과의 표시는 믿지 않고 파일 페이지를 다시 읽음 |
| [클리블랜드 미술관 Open Access](https://www.clevelandart.org/open-access) | 29점 | 미술관의 공개 API(`openaccess-api.clevelandart.org/api/artworks/<id>`)가 돌려주는 작품 기록의 `share_license_status` 가 `CC0` 임을 확인. 미술관이 권리자로서 직접 CC0 로 공개한 이미지 |

- **확인은 두 번 합니다.** 고를 때 한 번, 그리고 이미지를 받는 스크립트(`npm run seed:photos`, `apps/api/scripts/build-seed-photos.mjs`)가 받기 직전에 같은 API 로 다시 확인해 CC0 가 아니면 멈춥니다. 출처 목록은 `apps/web/src/data/seed/photo-sources.json` (제공처, 파일·작품 페이지 주소, 만든 이, 확인한 날).
- **저장소에 넣은 것**은 줄여서 다시 인코딩한 WebP 세 가지 크기(긴 변 1600·1024·360px, 메타데이터 제거)이고 위치는 `apps/web/public/seed/<전시관 ID>/`. 받은 원본은 넣지 않습니다 (`apps/web/.seed-cache/`, Git 제외).
- **쓰지 않은 것**: 시카고 미술관 API (봇 확인 뒤에 있어 우회하지 않음), Unsplash·Pexels·Pixabay (자체 라이선스), NASA 등 "퍼블릭 도메인"으로만 표시된 이미지 (CC0 아님), 공용의 CC0 파일 가운데 올린 사람의 자작이 아닌 것(다른 사이트에서 가져온 것), 설명이 엉뚱한 계정이 올린 것, 제프 쿤스의 조형물처럼 사진은 CC0 여도 찍힌 대상에 저작권이 있는 것, 상표가 크게 드러난 사진, 사람 얼굴이 중심인 사진.
- **주의해서 고른 주제**: 클래식카는 엠블럼을 크게 찍은 사진과 번호판이 중심인 사진을 뺐습니다 (남은 사진에도 작은 엠블럼·번호판은 보입니다). 서울 야경은 자작 CC0 로 확인된 것이 한 사람(Syced)의 사진뿐이라 그것만 썼습니다 — 스카이라인 사진은 올린 사람의 자작이 아니어서 제외했습니다. 서울 사진의 설명에는 원본에 적힌 것("Seoul by night") 이상의 장소 이름을 붙이지 않았습니다.
- CC0 는 표기 의무가 없어 화면에는 라이선스를 적지 않습니다. 작품 설명에는 만든 이와 제공처만 적습니다 (D-084).

### 이미지별 원본

#### 호쿠사이와 히로시게 (`ukiyoe-masters`) — 10점

| 파일 | 작품 (전시 제목) | 원본 | 만든 이 | 제공처 |
| --- | --- | --- | --- | --- |
| `1.webp` | 맑은 아침의 시원한 바람 (붉은 후지) | [South Wind, Clear Sky, from Thirty-Six Views of Mount Fuji](https://clevelandart.org/art/1930.189) (early 1830s) | Katsushika Hokusai (Japanese, 1760–1849) | 클리블랜드 미술관 |
| `2.webp` | 가이 지방 미사카 호수의 수면 | [Thirty-Six Views of Mt. Fuji:  The Surface of Lake Misaka in Kai Province](https://clevelandart.org/art/1985.325) (early 1830s) | Katsushika Hokusai (Japanese, 1760–1849) | 클리블랜드 미술관 |
| `3.webp` | 쇼노의 소나기 | [Driving Rain at Shōno, from Fifty-Three Stations of the Tokaidō](https://clevelandart.org/art/1948.306) (1833) | Utagawa Hiroshige (Japanese, 1797–1858) | 클리블랜드 미술관 |
| `4.webp` | 오하시 다리와 아타케의 소나기 | [Sudden Shower over Shin-Ōhashi Bridge and Atake, from One Hundred Famous Views of Edo](https://clevelandart.org/art/1921.318) (1857) | Utagawa Hiroshige (Japanese, 1797–1858) | 클리블랜드 미술관 |
| `5.webp` | 료고쿠의 불꽃놀이 | [Fireworks at Ryōgoku, from the series One Hundred Views of Famous Places in Edo](https://clevelandart.org/art/1940.986) (1858) | Utagawa Hiroshige (Japanese, 1797–1858) | 클리블랜드 미술관 |
| `6.webp` | 메구로의 북 다리와 석양 언덕 | [Meguro Drum Bridge and Sunset Hill, from One Hundred Views of Famous Places in Edo](https://clevelandart.org/art/1924.971) (1857) | Utagawa Hiroshige (Japanese, 1797–1858) | 클리블랜드 미술관 |
| `7.webp` | 달맞이 곶 | [The Moon-Viewing Promontory, from One Hundred Views of Famous Places in Edo](https://clevelandart.org/art/1985.320) (1857) | Utagawa Hiroshige (Japanese, 1797–1858) | 클리블랜드 미술관 |
| `8.webp` | 기소 가도의 오노 폭포 | [Ono Waterfall on the Kiso Road (from the series a Tour of Waterfalls in the Provinces)](https://clevelandart.org/art/1916.1137) (early 1830s) | Katsushika Hokusai (Japanese, 1760–1849) | 클리블랜드 미술관 |
| `9.webp` | 간바라의 밤눈 | [Evening Snow at Kambara (number sixteen of the series Fifty-three Stations of the Tokaido)](https://clevelandart.org/art/1985.317) (1833) | Utagawa Hiroshige (Japanese, 1797–1858) | 클리블랜드 미술관 |
| `10.webp` | 오카자키의 야하기 다리 | [Yahagi Bridge at Okazaki (Station 39),  From the series Fifty-Three Stations of the Tokaido](https://clevelandart.org/art/1916.939) (1833) | Utagawa Hiroshige (Japanese, 1797–1858) | 클리블랜드 미술관 |

#### 인상주의의 빛 (`impressionist-light`) — 9점

| 파일 | 작품 (전시 제목) | 원본 | 만든 이 | 제공처 |
| --- | --- | --- | --- | --- |
| `1.webp` | 수련 (아가판투스) | [Water Lilies (Agapanthus)](https://clevelandart.org/art/1960.81) (c. 1915–26) | Claude Monet (French, 1840–1926) | 클리블랜드 미술관 |
| `2.webp` | 앙티브의 정원사 집 | [Gardener's House at Antibes](https://clevelandart.org/art/1916.1044) (1888) | Claude Monet (French, 1840–1926) | 클리블랜드 미술관 |
| `3.webp` | 푸르빌의 썰물 | [Low Tide at Pourville, near Dieppe, 1882](https://clevelandart.org/art/1947.196) (1882) | Claude Monet (French, 1840–1926) | 클리블랜드 미술관 |
| `4.webp` | 생마메스, 루앙 운하 | [Saint-Mammès, Loing Canal](https://clevelandart.org/art/1961.262) (1885) | Alfred Sisley (French, 1840–1899) | 클리블랜드 미술관 |
| `5.webp` | 퐁투아즈의 수문 | [The Lock at Pontoise](https://clevelandart.org/art/1990.7) (1872) | Camille Pissarro (French, 1830–1903) | 클리블랜드 미술관 |
| `6.webp` | 큰 플라타너스 (생레미의 도로 공사) | [The Large Plane Trees (Road Menders at Saint-Rémy)](https://clevelandart.org/art/1947.209) (1889) | Vincent van Gogh (Dutch, 1853–1890) | 클리블랜드 미술관 |
| `7.webp` | 생트빅투아르 산 | [Mount Sainte-Victoire](https://clevelandart.org/art/1958.21) (c. 1904) | Paul Cezanne (French, 1839–1906) | 클리블랜드 미술관 |
| `8.webp` | 알피유 산의 두 그루 포플러 | [Two Poplars in the Alpilles near Saint-Rémy](https://clevelandart.org/art/1958.32) (1889) | Vincent van Gogh (Dutch, 1853–1890) | 클리블랜드 미술관 |
| `9.webp` | 꽃병의 장미 | [Roses in a Vase](https://clevelandart.org/art/1941.14) (c. 1890) | Pierre-Auguste Renoir (French, 1841–1919) | 클리블랜드 미술관 |

#### 세계 도시의 밤 (`world-city-lights`) — 8점

| 파일 | 작품 (전시 제목) | 원본 | 만든 이 | 제공처 |
| --- | --- | --- | --- | --- |
| `1.webp` | 빅토리아 하버의 밤 | [Hong Kong Harbour 9.jpg](https://commons.wikimedia.org/wiki/File:Hong_Kong_Harbour_9.jpg) | Wilfredor | 위키미디어 공용 |
| `2.webp` | 샤토 프롱트낙 | [Chateau Frontenac illuminated at night in Quebec City.jpg](https://commons.wikimedia.org/wiki/File:Chateau_Frontenac_illuminated_at_night_in_Quebec_City.jpg) | Wilfredor | 위키미디어 공용 |
| `3.webp` | 세체니 다리 | [Széchenyi Chain Bridge in Budapest at night.jpg](https://commons.wikimedia.org/wiki/File:Sz%C3%A9chenyi_Chain_Bridge_in_Budapest_at_night.jpg) | Wilfredor | 위키미디어 공용 |
| `4.webp` | 프라이스 빌딩 | [Price Building illuminated at night in Quebec City.jpg](https://commons.wikimedia.org/wiki/File:Price_Building_illuminated_at_night_in_Quebec_City.jpg) | Wilfredor | 위키미디어 공용 |
| `5.webp` | 덴버의 야경 | [DenverNightCityscape.jpg](https://commons.wikimedia.org/wiki/File:DenverNightCityscape.jpg) | Raysonho @ Open Grid Scheduler / Scalable Grid Engine | 위키미디어 공용 |
| `6.webp` | 나카노시마의 밤 | [Osaka Nakanoshima 2026 yoru 02.jpg](https://commons.wikimedia.org/wiki/File:Osaka_Nakanoshima_2026_yoru_02.jpg) | Sakai Yayoi | 위키미디어 공용 |
| `7.webp` | 불 밝힌 사장교 | [New bridge.jpg](https://commons.wikimedia.org/wiki/File:New_bridge.jpg) | Vanshiikaa | 위키미디어 공용 |
| `8.webp` | 토론토 스카이라인 | [Toronto Skyline at night 2024-08-23.jpg](https://commons.wikimedia.org/wiki/File:Toronto_Skyline_at_night_2024-08-23.jpg) | TheWxResearcher | 위키미디어 공용 |

#### 꽃의 초상 (`flower-portraits`) — 10점

| 파일 | 작품 (전시 제목) | 원본 | 만든 이 | 제공처 |
| --- | --- | --- | --- | --- |
| `1.webp` | 가자니아 | [Gazania krebsiana, Quebec city, Quebec, Canada 131.jpg](https://commons.wikimedia.org/wiki/File:Gazania_krebsiana,_Quebec_city,_Quebec,_Canada_131.jpg) | Wilfredor | 위키미디어 공용 |
| `2.webp` | 붉은 튤립과 꽃등에 | [Big red tulips with small hoverfly.jpg](https://commons.wikimedia.org/wiki/File:Big_red_tulips_with_small_hoverfly.jpg) | W.carter | 위키미디어 공용 |
| `3.webp` | 포트메이리언의 튤립 | [Tulips at Portmeirion.JPG](https://commons.wikimedia.org/wiki/File:Tulips_at_Portmeirion.JPG) | Lawsonstu | 위키미디어 공용 |
| `4.webp` | 해바라기 | [Helianthus annuus L, Tiffany, Helianthe annuel - Tournesol, Plante annuelle. Jardin universitaire Roger-Van den Hende 41.jpg](https://commons.wikimedia.org/wiki/File:Helianthus_annuus_L,_Tiffany,_Helianthe_annuel_-_Tournesol,_Plante_annuelle._Jardin_universitaire_Roger-Van_den_Hende_41.jpg) | Wilfredor | 위키미디어 공용 |
| `5.webp` | 흰 파피오페딜룸 | [Paphiopedilum delenatii var album, 2015-03-13, Phipps Conservatory.jpg](https://commons.wikimedia.org/wiki/File:Paphiopedilum_delenatii_var_album,_2015-03-13,_Phipps_Conservatory.jpg) | Cbaile19 | 위키미디어 공용 |
| `6.webp` | 금잔화 위의 노랑나비 | [Catopsilia pomona 3 by kadavoor.jpg](https://commons.wikimedia.org/wiki/File:Catopsilia_pomona_3_by_kadavoor.jpg) | Jeevan Jose, Kerala, India | 위키미디어 공용 |
| `7.webp` | 금잔화 위의 커먼 제저벨 | [Common Jezebel Delias eucharis by kadavoor 3.jpg](https://commons.wikimedia.org/wiki/File:Common_Jezebel_Delias_eucharis_by_kadavoor_3.jpg) | Jeevan Jose, Kerala, India | 위키미디어 공용 |
| `8.webp` | 햇살 속의 푸른 방가지똥 | [Common Blue-Sow-Thistle in a patch of sunlight.jpg](https://commons.wikimedia.org/wiki/File:Common_Blue-Sow-Thistle_in_a_patch_of_sunlight.jpg) | W.carter | 위키미디어 공용 |
| `9.webp` | 튤립의 속 | [Tulip reproduction closeup.jpg](https://commons.wikimedia.org/wiki/File:Tulip_reproduction_closeup.jpg) | Terry.grignon | 위키미디어 공용 |
| `10.webp` | 요요기의 벚꽃 | [Cherry blossom in Yoyogi 2.jpg](https://commons.wikimedia.org/wiki/File:Cherry_blossom_in_Yoyogi_2.jpg) | Syced | 위키미디어 공용 |

#### 고요한 순간 (`quiet-moods`) — 9점

| 파일 | 작품 (전시 제목) | 원본 | 만든 이 | 제공처 |
| --- | --- | --- | --- | --- |
| `1.webp` | 안개 속의 호수 | [Lake at Dürrensteinalm with fog 2022-08-06 01.jpg](https://commons.wikimedia.org/wiki/File:Lake_at_D%C3%BCrrensteinalm_with_fog_2022-08-06_01.jpg) | Leonhard Lenz | 위키미디어 공용 |
| `2.webp` | 빗속의 붉은 부표 | [Red buoy in Loddebo in the rain 1.jpg](https://commons.wikimedia.org/wiki/File:Red_buoy_in_Loddebo_in_the_rain_1.jpg) | W.carter | 위키미디어 공용 |
| `3.webp` | 눈과 안개의 호수 | [Oscawana Lake under snow and fog March 2023.jpg](https://commons.wikimedia.org/wiki/File:Oscawana_Lake_under_snow_and_fog_March_2023.jpg) | Reconrabbit | 위키미디어 공용 |
| `4.webp` | 살얼음 위의 가랑비 | [Light rain on thin ice at Holma mill pond.jpg](https://commons.wikimedia.org/wiki/File:Light_rain_on_thin_ice_at_Holma_mill_pond.jpg) | W.carter | 위키미디어 공용 |
| `5.webp` | 안개 낀 연못의 아침 | [Shortwood Common lake and fog.jpg](https://commons.wikimedia.org/wiki/File:Shortwood_Common_lake_and_fog.jpg) | DanielMichaelPerry | 위키미디어 공용 |
| `6.webp` | 야자수 실루엣 | [Phoenix canariensis in silhouette at sunset Palm Lakes Resort Ballina NSW L1030170.jpg](https://commons.wikimedia.org/wiki/File:Phoenix_canariensis_in_silhouette_at_sunset_Palm_Lakes_Resort_Ballina_NSW_L1030170.jpg) | John Robert McPherson | 위키미디어 공용 |
| `7.webp` | 금빛 구름 | [Archontophoenix alexandrae in silhouette at sunset Heinrich Gerns Park Wavell Heights P1410251.jpg](https://commons.wikimedia.org/wiki/File:Archontophoenix_alexandrae_in_silhouette_at_sunset_Heinrich_Gerns_Park_Wavell_Heights_P1410251.jpg) | John Robert McPherson | 위키미디어 공용 |
| `8.webp` | 붉은 해 | [Sunset silhouette at mandarmani.jpg](https://commons.wikimedia.org/wiki/File:Sunset_silhouette_at_mandarmani.jpg) | Anupamchatterjee88 | 위키미디어 공용 |
| `9.webp` | 보랏빛 저녁 | [Sunset over Trommekilen from Norrkila 6.jpg](https://commons.wikimedia.org/wiki/File:Sunset_over_Trommekilen_from_Norrkila_6.jpg) | W.carter | 위키미디어 공용 |

#### 바다와 해변 (`shores`) — 8점

| 파일 | 작품 (전시 제목) | 원본 | 만든 이 | 제공처 |
| --- | --- | --- | --- | --- |
| `1.webp` | 저녁의 파라솔 | [Parasols, Evening, Beach, Rincon de la Victoria, Andalusia, Spain.jpg](https://commons.wikimedia.org/wiki/File:Parasols,_Evening,_Beach,_Rincon_de_la_Victoria,_Andalusia,_Spain.jpg) | Jebulon | 위키미디어 공용 |
| `2.webp` | 코모스 만 | [Komos site baie Crète.jpg](https://commons.wikimedia.org/wiki/File:Komos_site_baie_Cr%C3%A8te.jpg) | Jebulon | 위키미디어 공용 |
| `3.webp` | 푸앵트 뒤 오크의 해안선 | [Coast line from Pointe du Hoc.jpg](https://commons.wikimedia.org/wiki/File:Coast_line_from_Pointe_du_Hoc.jpg) | Jebulon | 위키미디어 공용 |
| `4.webp` | 루비 비치의 바위와 파도 | [Ruby Beach rocks and waves.jpg](https://commons.wikimedia.org/wiki/File:Ruby_Beach_rocks_and_waves.jpg) | Ron Clausen | 위키미디어 공용 |
| `5.webp` | 케이프 네딕의 바다 | [Sea view - Cliff House Maine - Cape Neddick, Maine - DSC04463.jpg](https://commons.wikimedia.org/wiki/File:Sea_view_-_Cliff_House_Maine_-_Cape_Neddick,_Maine_-_DSC04463.jpg) | Daderot | 위키미디어 공용 |
| `6.webp` | 후안 그리에고의 일몰 | [Juan Griego Sunset.jpg](https://commons.wikimedia.org/wiki/File:Juan_Griego_Sunset.jpg) | Wilfredor | 위키미디어 공용 |
| `7.webp` | 풀리캇 해변의 파도 | [Pulicat beach waves.jpg](https://commons.wikimedia.org/wiki/File:Pulicat_beach_waves.jpg) | Bharmitha Selvaraj | 위키미디어 공용 |
| `8.webp` | 코르코바도의 해변 | [Corcovado National Park, Costa RIca 02.jpg](https://commons.wikimedia.org/wiki/File:Corcovado_National_Park,_Costa_RIca_02.jpg) | Bernard Gagnon | 위키미디어 공용 |

#### 건축의 선 (`lines-of-architecture`) — 9점

| 파일 | 작품 (전시 제목) | 원본 | 만든 이 | 제공처 |
| --- | --- | --- | --- | --- |
| `1.webp` | 바티칸 박물관의 나선 계단 | [Spiral staircase in the Vatican Museums from bottom 02.jpg](https://commons.wikimedia.org/wiki/File:Spiral_staircase_in_the_Vatican_Museums_from_bottom_02.jpg) | Wilfredor | 위키미디어 공용 |
| `2.webp` | 성 삼위일체 대성당 | [Cathedral of the Holy Trinity, Quebec city, Canada 001.jpg](https://commons.wikimedia.org/wiki/File:Cathedral_of_the_Holy_Trinity,_Quebec_city,_Canada_001.jpg) | Wilfredor | 위키미디어 공용 |
| `3.webp` | 세인트 메리 대성당의 신랑 | [St Marys Cathedral Nave Edinburgh.jpg](https://commons.wikimedia.org/wiki/File:St_Marys_Cathedral_Nave_Edinburgh.jpg) | Michael D Beckwith | 위키미디어 공용 |
| `4.webp` | 케크 센터의 나선 계단 | [Spiral Staircase, Keck Center (U.S. National Academies).jpg](https://commons.wikimedia.org/wiki/File:Spiral_Staircase,_Keck_Center_(U.S._National_Academies).jpg) | Jorge Mendoza | 위키미디어 공용 |
| `5.webp` | 나선 계단, 세로로 | [Spiral Staircase, Keck Center (U.S. National Academies) (Portrait View).jpg](https://commons.wikimedia.org/wiki/File:Spiral_Staircase,_Keck_Center_(U.S._National_Academies)_(Portrait_View).jpg) | Jorge Mendoza | 위키미디어 공용 |
| `6.webp` | 샐퍼드 대성당의 추모 예배당 | [Salford Cathedral Memorial Chapel.jpg](https://commons.wikimedia.org/wiki/File:Salford_Cathedral_Memorial_Chapel.jpg) | Michael D Beckwith | 위키미디어 공용 |
| `7.webp` | 붉은 계단 | [Babcock Theatre Building, Stairs and Glass, Billings MT, 2026.jpg](https://commons.wikimedia.org/wiki/File:Babcock_Theatre_Building,_Stairs_and_Glass,_Billings_MT,_2026.jpg) | Chevsapher | 위키미디어 공용 |
| `8.webp` | 인스브루크 구시가의 저녁 | [Herzog-Friedrich-Straße in Innsbruck's Historic Old Town, Austria.jpg](https://commons.wikimedia.org/wiki/File:Herzog-Friedrich-Stra%C3%9Fe_in_Innsbruck%27s_Historic_Old_Town,_Austria.jpg) | Wilfredor | 위키미디어 공용 |
| `9.webp` | 파울리스타 대로의 창 | [Building in Paulista Avenue 09.jpg](https://commons.wikimedia.org/wiki/File:Building_in_Paulista_Avenue_09.jpg) | Wilfredor | 위키미디어 공용 |

#### 강아지 친구들 (`dog-friends`) — 8점

| 파일 | 작품 (전시 제목) | 원본 | 만든 이 | 제공처 |
| --- | --- | --- | --- | --- |
| `1.webp` | 복서 강아지 | [Boxer dog in iran.jpg](https://commons.wikimedia.org/wiki/File:Boxer_dog_in_iran.jpg) | Mostafameraji | 위키미디어 공용 |
| `2.webp` | 래브라도 리트리버의 옆얼굴 | [Portrait of a labrador retriever.jpg](https://commons.wikimedia.org/wiki/File:Portrait_of_a_labrador_retriever.jpg) | Dktue | 위키미디어 공용 |
| `3.webp` | 복서의 초상 | [A pure and female Boxer dog in Iran 11.jpg](https://commons.wikimedia.org/wiki/File:A_pure_and_female_Boxer_dog_in_Iran_11.jpg) | Mostafameraji | 위키미디어 공용 |
| `4.webp` | 숲속의 골든 리트리버 | [Golden Retriever adult.jpg](https://commons.wikimedia.org/wiki/File:Golden_Retriever_adult.jpg) | Johan Spaedtke | 위키미디어 공용 |
| `5.webp` | 코끝 | [Boxer (dog) In Iran, Mostafa Meraji 01.jpg](https://commons.wikimedia.org/wiki/File:Boxer_(dog)_In_Iran,_Mostafa_Meraji_01.jpg) | Mostafameraji | 위키미디어 공용 |
| `6.webp` | 나뭇가지를 문 골든 리트리버 | [Golden Retriever Chewing A Stick.jpg](https://commons.wikimedia.org/wiki/File:Golden_Retriever_Chewing_A_Stick.jpg) | Cheetyuh | 위키미디어 공용 |
| `7.webp` | 잠든 래브라도 강아지 | [Labrador Retriever Chocolate puppy 05.jpg](https://commons.wikimedia.org/wiki/File:Labrador_Retriever_Chocolate_puppy_05.jpg) | Jacek Proszyk | 위키미디어 공용 |
| `8.webp` | 물을 터는 골든 리트리버 | [Golden Retriever shaking off water.jpg](https://commons.wikimedia.org/wiki/File:Golden_Retriever_shaking_off_water.jpg) | W.carter | 위키미디어 공용 |

#### 숲과 초원의 동물 (`wild-moments`) — 8점

| 파일 | 작품 (전시 제목) | 원본 | 만든 이 | 제공처 |
| --- | --- | --- | --- | --- |
| `1.webp` | 도토리를 먹는 다람쥐 | [Squirrel eating nut in grass.png](https://commons.wikimedia.org/wiki/File:Squirrel_eating_nut_in_grass.png) | TylerMascola | 위키미디어 공용 |
| `2.webp` | 가지 위의 회색 다람쥐 | [Squirrel on a Branch.jpg](https://commons.wikimedia.org/wiki/File:Squirrel_on_a_Branch.jpg) | Tfbybyhf | 위키미디어 공용 |
| `3.webp` | 숲속의 노루 | [Roe deer in Brastad 1.jpg](https://commons.wikimedia.org/wiki/File:Roe_deer_in_Brastad_1.jpg) | W.carter | 위키미디어 공용 |
| `4.webp` | 산길에서 만난 여우 | [Leonardo Petolicchio.jpg](https://commons.wikimedia.org/wiki/File:Leonardo_Petolicchio.jpg) | Leonardo P30 | 위키미디어 공용 |
| `5.webp` | 코끼리 가족 | [Elephant Family in Tanzania.jpg](https://commons.wikimedia.org/wiki/File:Elephant_Family_in_Tanzania.jpg) | Floodmfx | 위키미디어 공용 |
| `6.webp` | 날아가는 큰박쥐 | [Flying Indian fox.jpg](https://commons.wikimedia.org/wiki/File:Flying_Indian_fox.jpg) | Trikansh sharma | 위키미디어 공용 |
| `7.webp` | 아기 여우 | [Baby Fox.jpg](https://commons.wikimedia.org/wiki/File:Baby_Fox.jpg) | Andrei.st1 | 위키미디어 공용 |
| `8.webp` | 초원의 코끼리 | [Elephant at Murchison falls National Park.jpg](https://commons.wikimedia.org/wiki/File:Elephant_at_Murchison_falls_National_Park.jpg) | Rebeccananonof | 위키미디어 공용 |

#### 작은 새들 (`small-birds`) — 8점

| 파일 | 작품 (전시 제목) | 원본 | 만든 이 | 제공처 |
| --- | --- | --- | --- | --- |
| `1.webp` | 검은딱새 | [Molting Black Phoebe (Sayornis nigricans) perched on a branch.jpg](https://commons.wikimedia.org/wiki/File:Molting_Black_Phoebe_(Sayornis_nigricans)_perched_on_a_branch.jpg) | Saiquaticlifeform | 위키미디어 공용 |
| `2.webp` | 볕을 쬐는 뱀목가마우지 | [Perched Sunning Anhinga.jpg](https://commons.wikimedia.org/wiki/File:Perched_Sunning_Anhinga.jpg) | Serebit | 위키미디어 공용 |
| `3.webp` | 애나벌새 | [Anna's hummingbird, 2023-03-31.jpg](https://commons.wikimedia.org/wiki/File:Anna%27s_hummingbird,_2023-03-31.jpg) | Laurel Wreath of Victors | 위키미디어 공용 |
| `4.webp` | 담황벌새 | [Leucippus fallax.jpg](https://commons.wikimedia.org/wiki/File:Leucippus_fallax.jpg) | Wilfredor | 위키미디어 공용 |
| `5.webp` | 소나무 위의 벌새 | [Hummingbird in a pine tree.jpg](https://commons.wikimedia.org/wiki/File:Hummingbird_in_a_pine_tree.jpg) | JoyD Smiths PTMr8 | 위키미디어 공용 |
| `6.webp` | 물총새 | [Common Kingfisher Muyyam 2.jpg](https://commons.wikimedia.org/wiki/File:Common_Kingfisher_Muyyam_2.jpg) | Sneha Forestry | 위키미디어 공용 |
| `7.webp` | 습지 앞의 검은댕기해오라기 | [Perched Green Heron.jpg](https://commons.wikimedia.org/wiki/File:Perched_Green_Heron.jpg) | Serebit | 위키미디어 공용 |
| `8.webp` | 흰목물총새 | [White-throated kingfisher, Sultanpur.jpg](https://commons.wikimedia.org/wiki/File:White-throated_kingfisher,_Sultanpur.jpg) | Veganbhumika | 위키미디어 공용 |

#### 색과 형태 (`color-and-form`) — 10점

| 파일 | 작품 (전시 제목) | 원본 | 만든 이 | 제공처 |
| --- | --- | --- | --- | --- |
| `1.webp` | 눈 속의 사육제 | [Carnival in the Snow](https://clevelandart.org/art/1969.46) (1923) | Paul Klee (German, 1879–1940) | 클리블랜드 미술관 |
| `2.webp` | 빨강, 노랑, 파랑의 구성 | [Composition with Red, Yellow, and Blue](https://clevelandart.org/art/1967.215) (1927) | Piet Mondrian (Dutch, 1872–1944) | 클리블랜드 미술관 |
| `3.webp` | 전쟁의 신 | [God of War](https://clevelandart.org/art/1992.278) (1937) | Paul Klee (German, 1879–1940) | 클리블랜드 미술관 |
| `4.webp` | 구성 | [Composition](https://clevelandart.org/art/1992.277) (1924) | Otto Freundlich (German, 1878–1943) | 클리블랜드 미술관 |
| `5.webp` | 바다의 바위 | [Rock at Sea](https://clevelandart.org/art/2009.269) (1920–22) | Raymond Jonson (American, 1891–1982) | 클리블랜드 미술관 |
| `6.webp` | 국화 | [Chrysanthemum](https://clevelandart.org/art/1958.38) (1906–42) | Piet Mondrian (Dutch, 1872–1944) | 클리블랜드 미술관 |
| `7.webp` | 국회의사당의 화재, 1834년 10월 16일 | [The Burning of the Houses of Lords and Commons, 16 October 1834](https://clevelandart.org/art/1942.647) (1835) | Joseph Mallord William Turner (British, 1775–1851) | 클리블랜드 미술관 |
| `8.webp` | 오르페우스 | [Orpheus](https://clevelandart.org/art/1926.25) (c. 1903–10) | Odilon Redon (French, 1840–1916) | 클리블랜드 미술관 |
| `9.webp` | 꽃병 | [Vase of Flowers](https://clevelandart.org/art/1958.46) (1916) | Odilon Redon (French, 1840–1916) | 클리블랜드 미술관 |
| `10.webp` | 종소리, 비 내리는 겨울밤 | [Church Bells Ringing, Rainy Winter Night](https://clevelandart.org/art/1949.544) (December 1917) | Charles Burchfield (American, 1893–1967) | 클리블랜드 미술관 |

#### 오래된 물건들 (`old-things`) — 9점

| 파일 | 작품 (전시 제목) | 원본 | 만든 이 | 제공처 |
| --- | --- | --- | --- | --- |
| `1.webp` | 1940년대의 타자기 | [Woodstock typewriter, 1940s, daylight.jpg](https://commons.wikimedia.org/wiki/File:Woodstock_typewriter,_1940s,_daylight.jpg) | Cbaile19 | 위키미디어 공용 |
| `2.webp` | 작가의 타자기 | [Typewriter of Franz Hohler.jpg](https://commons.wikimedia.org/wiki/File:Typewriter_of_Franz_Hohler.jpg) | Hadi | 위키미디어 공용 |
| `3.webp` | 나팔 축음기 | [Antique HMV gramophone- phonograph- record player.jpg](https://commons.wikimedia.org/wiki/File:Antique_HMV_gramophone-_phonograph-_record_player.jpg) | Amitbalani | 위키미디어 공용 |
| `4.webp` | 진공관 라디오 | [Old Philips radio at the Den Hartog Ford museum pic2.JPG](https://commons.wikimedia.org/wiki/File:Old_Philips_radio_at_the_Den_Hartog_Ford_museum_pic2.JPG) | Alf van Beem | 위키미디어 공용 |
| `5.webp` | 프랑스의 옛 라디오 | [Old radio receiver in France, pic2.JPG](https://commons.wikimedia.org/wiki/File:Old_radio_receiver_in_France,_pic2.JPG) | Alf van Beem | 위키미디어 공용 |
| `6.webp` | 회중시계의 속 | [Franklin Institute pocket watch, March 2018.jpg](https://commons.wikimedia.org/wiki/File:Franklin_Institute_pocket_watch,_March_2018.jpg) | Jason Zhang | 위키미디어 공용 |
| `7.webp` | 링컨의 회중시계 | [Abraham Lincoln's pocket watch and fob, c. 1850, etched in 1861 by watchmaker Jonathan Dillon in Washington, DC - National Museum of American History - DSC06153.JPG](https://commons.wikimedia.org/wiki/File:Abraham_Lincoln%27s_pocket_watch_and_fob,_c._1850,_etched_in_1861_by_watchmaker_Jonathan_Dillon_in_Washington,_DC_-_National_Museum_of_American_History_-_DSC06153.JPG) | Daderot | 위키미디어 공용 |
| `8.webp` | 낡은 책 네 권 | [Old Books 04.JPG](https://commons.wikimedia.org/wiki/File:Old_Books_04.JPG) | Ch. Maderthoner | 위키미디어 공용 |
| `9.webp` | 책등 | [Old Books 03.JPG](https://commons.wikimedia.org/wiki/File:Old_Books_03.JPG) | Ch. Maderthoner | 위키미디어 공용 |

#### 서울의 밤 (`seoul-night`) — 8점

| 파일 | 작품 (전시 제목) | 원본 | 만든 이 | 제공처 |
| --- | --- | --- | --- | --- |
| `1.webp` | 불 밝힌 누각 | [Seoul by night 11.jpg](https://commons.wikimedia.org/wiki/File:Seoul_by_night_11.jpg) | Syced | 위키미디어 공용 |
| `2.webp` | 등불이 켜진 골목 | [Seoul by night 4.jpg](https://commons.wikimedia.org/wiki/File:Seoul_by_night_4.jpg) | Syced | 위키미디어 공용 |
| `3.webp` | 골목 안쪽 | [Seoul by night 10.jpg](https://commons.wikimedia.org/wiki/File:Seoul_by_night_10.jpg) | Syced | 위키미디어 공용 |
| `4.webp` | 간판의 불빛 | [Seoul signs by night 13.jpg](https://commons.wikimedia.org/wiki/File:Seoul_signs_by_night_13.jpg) | Syced | 위키미디어 공용 |
| `5.webp` | 네온의 거리 | [Seoul signs by night 12.jpg](https://commons.wikimedia.org/wiki/File:Seoul_signs_by_night_12.jpg) | Syced | 위키미디어 공용 |
| `6.webp` | 밤의 궁궐 마당 | [Seoul by night 7.jpg](https://commons.wikimedia.org/wiki/File:Seoul_by_night_7.jpg) | Syced | 위키미디어 공용 |
| `7.webp` | 어둠 속의 전각 | [Seoul by night 8.jpg](https://commons.wikimedia.org/wiki/File:Seoul_by_night_8.jpg) | Syced | 위키미디어 공용 |
| `8.webp` | 전각의 정면 | [Seoul by night 6.jpg](https://commons.wikimedia.org/wiki/File:Seoul_by_night_6.jpg) | Syced | 위키미디어 공용 |

#### 클래식카의 시간 (`classic-cars`) — 8점

| 파일 | 작품 (전시 제목) | 원본 | 만든 이 | 제공처 |
| --- | --- | --- | --- | --- |
| `1.webp` | 은빛 그릴 | [Antique automobile - Napier, NZ - DSC05630.jpg](https://commons.wikimedia.org/wiki/File:Antique_automobile_-_Napier,_NZ_-_DSC05630.jpg) | Daderot | 위키미디어 공용 |
| `2.webp` | 하늘색 세단 | [Antique automobile - Napier, NZ - DSC05629.jpg](https://commons.wikimedia.org/wiki/File:Antique_automobile_-_Napier,_NZ_-_DSC05629.jpg) | Daderot | 위키미디어 공용 |
| `3.webp` | 자줏빛 핫로드 | [Antique automobile - Napier, NZ - DSC05631.jpg](https://commons.wikimedia.org/wiki/File:Antique_automobile_-_Napier,_NZ_-_DSC05631.jpg) | Daderot | 위키미디어 공용 |
| `4.webp` | 박물관의 옛 자동차들 | [Antique vehicles - Collings Foundation - Massachusetts - DSC07140.jpg](https://commons.wikimedia.org/wiki/File:Antique_vehicles_-_Collings_Foundation_-_Massachusetts_-_DSC07140.jpg) | Daderot | 위키미디어 공용 |
| `5.webp` | 노란 택시 | [Tons Classic Car verhuur Taxi pic5.JPG](https://commons.wikimedia.org/wiki/File:Tons_Classic_Car_verhuur_Taxi_pic5.JPG) | AlfvanBeem | 위키미디어 공용 |
| `6.webp` | 흰색 세단 | [Vintage Sedan.jpg](https://commons.wikimedia.org/wiki/File:Vintage_Sedan.jpg) | Lkabs | 위키미디어 공용 |
| `7.webp` | 잉골슈타트의 올드타이머 | [Oldtimer in Ingolstadt.jpg](https://commons.wikimedia.org/wiki/File:Oldtimer_in_Ingolstadt.jpg) | Christian-wittmann-1964 | 위키미디어 공용 |
| `8.webp` | 운전석 | [Adler Trumf Junior Zandvoort int.jpg](https://commons.wikimedia.org/wiki/File:Adler_Trumf_Junior_Zandvoort_int.jpg) | AlfvanBeem | 위키미디어 공용 |

#### 공원과 정원 (`gardens-and-ponds`) — 9점

| 파일 | 작품 (전시 제목) | 원본 | 만든 이 | 제공처 |
| --- | --- | --- | --- | --- |
| `1.webp` | 모래 위의 물결 | [Portland Japanese Garden - HCP - October 15, 2022 - 041.jpg](https://commons.wikimedia.org/wiki/File:Portland_Japanese_Garden_-_HCP_-_October_15,_2022_-_041.jpg) | Vulturesong | 위키미디어 공용 |
| `2.webp` | 가을의 평정 | [Flat Garden - Portland Japanese Garden - Portland, Oregon - DSC08354.jpg](https://commons.wikimedia.org/wiki/File:Flat_Garden_-_Portland_Japanese_Garden_-_Portland,_Oregon_-_DSC08354.jpg) | Daderot | 위키미디어 공용 |
| `3.webp` | 연못가의 소나무 | [Japanese Garden of Expo’70 Commemorative Park.jpg](https://commons.wikimedia.org/wiki/File:Japanese_Garden_of_Expo%E2%80%9970_Commemorative_Park.jpg) | Bindyeyes | 위키미디어 공용 |
| `4.webp` | 생각하는 정원 | [Spirited Garden 06.jpg](https://commons.wikimedia.org/wiki/File:Spirited_Garden_06.jpg) | Bernard Gagnon | 위키미디어 공용 |
| `5.webp` | 다이센 공원의 일본 정원 | [The Japanese Garden in Daisen Park.jpg](https://commons.wikimedia.org/wiki/File:The_Japanese_Garden_in_Daisen_Park.jpg) | Sakai Yayoi | 위키미디어 공용 |
| `6.webp` | 연못 위의 나무다리 | [Bushy Park, Woodland Gardens, Triss's pond bridge.jpg](https://commons.wikimedia.org/wiki/File:Bushy_Park,_Woodland_Gardens,_Triss%27s_pond_bridge.jpg) | AndyScott | 위키미디어 공용 |
| `7.webp` | 다리 끝의 정자 | [Pavilion at the end of a bridge over the pond under a stormy sky, Lan Su Chinese Garden.jpg](https://commons.wikimedia.org/wiki/File:Pavilion_at_the_end_of_a_bridge_over_the_pond_under_a_stormy_sky,_Lan_Su_Chinese_Garden.jpg) | Z3lvs | 위키미디어 공용 |
| `8.webp` | 연못가의 단풍나무 | [Japanese maple beside the pond and a wooden bridge, Lan Su Chinese Garden.jpg](https://commons.wikimedia.org/wiki/File:Japanese_maple_beside_the_pond_and_a_wooden_bridge,_Lan_Su_Chinese_Garden.jpg) | Z3lvs | 위키미디어 공용 |
| `9.webp` | 양치식물 사이의 길 | [Pathway - Chengdu Botanical Garden - Chengdu, China - DSC03237.JPG](https://commons.wikimedia.org/wiki/File:Pathway_-_Chengdu_Botanical_Garden_-_Chengdu,_China_-_DSC03237.JPG) | Daderot | 위키미디어 공용 |

#### 별과 달의 밤하늘 (`night-sky`) — 10점

| 파일 | 작품 (전시 제목) | 원본 | 만든 이 | 제공처 |
| --- | --- | --- | --- | --- |
| `1.webp` | 하트 성운 (IC 1805) | [IC1805 12Ha 88OIII PSP.jpg](https://commons.wikimedia.org/wiki/File:IC1805_12Ha_88OIII_PSP.jpg) | Patricebaumelle | 위키미디어 공용 |
| `2.webp` | 오리온 대성운 (M42) | [Orion Nebula (M42) – Brod, Dragash – Long-Exposure DSLR Astrophotography.jpg](https://commons.wikimedia.org/wiki/File:Orion_Nebula_(M42)_%E2%80%93_Brod,_Dragash_%E2%80%93_Long-Exposure_DSLR_Astrophotography.jpg) | Astroclubkosova | 위키미디어 공용 |
| `3.webp` | 용골자리 에타 성운 | [Nebulosa Carina.jpg](https://commons.wikimedia.org/wiki/File:Nebulosa_Carina.jpg) | Simiestroi | 위키미디어 공용 |
| `4.webp` | 하트와 영혼 성운 | [Heart and soul nebula.jpg](https://commons.wikimedia.org/wiki/File:Heart_and_soul_nebula.jpg) | Taavi Niittee | 위키미디어 공용 |
| `5.webp` | 상현달 | [Moon in Tõrva.png](https://commons.wikimedia.org/wiki/File:Moon_in_T%C3%B5rva.png) | Taavi Niittee | 위키미디어 공용 |
| `6.webp` | 피오르 위의 은하수 | [Stars and Milky Way over Åbyfjorden 4.jpg](https://commons.wikimedia.org/wiki/File:Stars_and_Milky_Way_over_%C3%85byfjorden_4.jpg) | W.carter | 위키미디어 공용 |
| `7.webp` | 별이 비친 바다 | [Stars and Milky Way over Åbyfjorden 2.jpg](https://commons.wikimedia.org/wiki/File:Stars_and_Milky_Way_over_%C3%85byfjorden_2.jpg) | W.carter | 위키미디어 공용 |
| `8.webp` | 후두와 별의 궤적 | [Hoodoo Startrail.jpg](https://commons.wikimedia.org/wiki/File:Hoodoo_Startrail.jpg) | kissmykumbaya | 위키미디어 공용 |
| `9.webp` | 북극성 둘레의 별 궤적 | [Star stack Star trail.jpg](https://commons.wikimedia.org/wiki/File:Star_stack_Star_trail.jpg) | Youniverse Multiverse | 위키미디어 공용 |
| `10.webp` | 보름달을 지나는 우주정거장 | [International Space Station Full Moon Transit.jpg](https://commons.wikimedia.org/wiki/File:International_Space_Station_Full_Moon_Transit.jpg) | Dylan O'Donnell | 위키미디어 공용 |

#### 나무와 숲 (`trees-and-forest`) — 8점

| 파일 | 작품 (전시 제목) | 원본 | 만든 이 | 제공처 |
| --- | --- | --- | --- | --- |
| `1.webp` | 자이언트 세쿼이아 | [Sequoia Trees at Sequoia National Park.jpg](https://commons.wikimedia.org/wiki/File:Sequoia_Trees_at_Sequoia_National_Park.jpg) | Daniel G. Rego | 위키미디어 공용 |
| `2.webp` | 야블라니차 산의 가을 숲 | [Шумата на планина Јабланица во Есен 1.jpg](https://commons.wikimedia.org/wiki/File:%D0%A8%D1%83%D0%BC%D0%B0%D1%82%D0%B0_%D0%BD%D0%B0_%D0%BF%D0%BB%D0%B0%D0%BD%D0%B8%D0%BD%D0%B0_%D0%88%D0%B0%D0%B1%D0%BB%D0%B0%D0%BD%D0%B8%D1%86%D0%B0_%D0%B2%D0%BE_%D0%95%D1%81%D0%B5%D0%BD_1.jpg) | Sentimentalna | 위키미디어 공용 |
| `3.webp` | 키 큰 나무 사이의 가을 길 | [Autumn Forest Path with Tall Trees.jpg](https://commons.wikimedia.org/wiki/File:Autumn_Forest_Path_with_Tall_Trees.jpg) | Vovogov90 | 위키미디어 공용 |
| `4.webp` | 벨리츠의 단풍 길 | [Beelitz-Heilstätten 20261018 01.jpg](https://commons.wikimedia.org/wiki/File:Beelitz-Heilst%C3%A4tten_20261018_01.jpg) | NutzerAusBerlin | 위키미디어 공용 |
| `5.webp` | 가문비 숲의 어린 너도밤나무 | [Young beech in spruce forest.jpg](https://commons.wikimedia.org/wiki/File:Young_beech_in_spruce_forest.jpg) | W.carter | 위키미디어 공용 |
| `6.webp` | 낙엽이 깔린 길 | [Forest path during autumn.jpg](https://commons.wikimedia.org/wiki/File:Forest_path_during_autumn.jpg) | Paxxen | 위키미디어 공용 |
| `7.webp` | 햇빛 속의 단풍잎 | [Maple leaf on trail in sunlight, Willow Tree Farm 2026-10-03.jpg](https://commons.wikimedia.org/wiki/File:Maple_leaf_on_trail_in_sunlight,_Willow_Tree_Farm_2026-10-03.jpg) | Peter Cooper Jr. | 위키미디어 공용 |
| `8.webp` | 이끼 낀 운무림 | [Mossy cloud forest.jpg](https://commons.wikimedia.org/wiki/File:Mossy_cloud_forest.jpg) | Javith Dulnita | 위키미디어 공용 |

#### 산과 호수 (`peaks-and-lakes`) — 10점

| 파일 | 작품 (전시 제목) | 원본 | 만든 이 | 제공처 |
| --- | --- | --- | --- | --- |
| `1.webp` | 베르니나 산군 | [The Bernina group seen from Val Languard.jpg](https://commons.wikimedia.org/wiki/File:The_Bernina_group_seen_from_Val_Languard.jpg) | Esb | 위키미디어 공용 |
| `2.webp` | 크로다 데이 토니 | [Croda dei Toni 2024.07 5.jpg](https://commons.wikimedia.org/wiki/File:Croda_dei_Toni_2024.07_5.jpg) | Tomzawa | 위키미디어 공용 |
| `3.webp` | 구름에 싸인 봉우리 | [Croda dei Toni 2024.07 2.jpg](https://commons.wikimedia.org/wiki/File:Croda_dei_Toni_2024.07_2.jpg) | Tomzawa | 위키미디어 공용 |
| `4.webp` | 구름 사이의 암봉 | [Croda dei Toni 2024.07 1.jpg](https://commons.wikimedia.org/wiki/File:Croda_dei_Toni_2024.07_1.jpg) | Tomzawa | 위키미디어 공용 |
| `5.webp` | 우즐 호수 | [Ouzel Lake Montana.jpg](https://commons.wikimedia.org/wiki/File:Ouzel_Lake_Montana.jpg) | Whubsch | 위키미디어 공용 |
| `6.webp` | 산중 호수로 가는 길 | [The Beaten Path in Montana.jpg](https://commons.wikimedia.org/wiki/File:The_Beaten_Path_in_Montana.jpg) | Whubsch | 위키미디어 공용 |
| `7.webp` | 체르크니차 호수 | [Lake Cerknica, view from Otoski gric observation deck 05.jpg](https://commons.wikimedia.org/wiki/File:Lake_Cerknica,_view_from_Otoski_gric_observation_deck_05.jpg) | Ajznponar | 위키미디어 공용 |
| `8.webp` | 코빌리차 봉 | [View to the mountain peak Kobilica with ice cliffs, Shar Mountain, North Macedonia.jpg](https://commons.wikimedia.org/wiki/File:View_to_the_mountain_peak_Kobilica_with_ice_cliffs,_Shar_Mountain,_North_Macedonia.jpg) | Делфина | 위키미디어 공용 |
| `9.webp` | 불러드 산과 빙하호 | [Bullard Mountain, Mendenhall Valley, Alaska.jpg](https://commons.wikimedia.org/wiki/File:Bullard_Mountain,_Mendenhall_Valley,_Alaska.jpg) | Thomson200 | 위키미디어 공용 |
| `10.webp` | 체피노 계곡의 빛줄기 | [Chepino Valley Landscape.jpg](https://commons.wikimedia.org/wiki/File:Chepino_Valley_Landscape.jpg) | Nannoyani | 위키미디어 공용 |

## 직접 만든 것 (외부 권리 없음)

| 대상 | 만드는 방법 | 위치 |
| --- | --- | --- |
| 운영자 전시관 12곳의 작품 72점 (SVG) | 시드 기반 스크립트가 도형으로 그림 | `apps/web/scripts/generate-seed-art.mjs` → `apps/web/public/seed/` |
| 3D 모델 전부 (캐릭터와 머리카락·옷·신발, 건물, 게이트, 분수, 나무, 꽃, 화분, 가구, 조명, 산, 구름) | three.js 기본 도형을 코드로 변형·조합 | `apps/web/src/three/` (`avatarGeometry.ts`, `Fountain.tsx`, `Scenery.tsx`, `GalleryBuilding.tsx`), `apps/web/src/scenes/` |
| 전시관 가구·소품 8종 (소파, 안락의자, 긴 벤치, 원형 테이블, 큰·작은 화분, 스탠드 조명, 조각 진열대) — 0.9.0 | three.js 기본 도형을 코드로 조합·정점 색으로 칠함. 외부 모델·텍스처를 쓰지 않음. 꾸미기 패널의 가구 그림도 직접 그린 SVG | `apps/web/src/three/furnitureModels.ts`, `apps/web/src/ui/FurniturePanel.tsx` |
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
