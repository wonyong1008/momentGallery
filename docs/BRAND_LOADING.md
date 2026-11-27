# 아뜰(ATEL) 브랜드와 로딩·전환 화면

최종 수정: 2026-11-27 (세션 30, 0.18.0). 결정 D-178(브랜드)·D-179(로딩). 확인 절차는 `docs/TEST_PLAN.md` 의 AA.

## 1. 브랜드

| 항목 | 값 |
| --- | --- |
| 한글 이름 / 영문 이름 | 아뜰 / ATEL |
| 문구 | 모든 취향에는 공간이 있다. / Your Little Art World |
| 방향 | 미니멀·감성적·세련된 공간형 SNS (게임처럼 화려하거나 유아적인 것은 피한다) |

**바꾼 것**: 사용자에게 보이는 "Gallery Town"·"갤러리타운" 전부 — 페이지 제목, 왼쪽 위 이름, 광장 안내판·가로등 깃발(3D), 관리 화면, 안내 문구, 메일 제목·본문·보내는 이름, 운영팀 이름("아뜰 운영팀"), favicon, 설명·공유 미리보기 태그, 약관·처리방침 초안.
**바꾸지 않은 것**(내부 식별자): 패키지 이름 `@gallery-town/*`, DB·표 이름, 쿠키 `gt_session`, 환경 변수 이름, 메일 주소의 도메인(`gallery-town.local`), Compose 프로젝트 이름 `gallerytown`(바꾸면 볼륨 이름이 달라진다), localStorage 키.
**도메인**은 정해지지 않아 어디에도 적지 않았다. 공유 미리보기의 절대 주소는 빌드할 때 `PUBLIC_ORIGIN`(예: `https://example.com`)으로 주고, 없으면 `og:url` 을 빼고 그림은 상대 경로로 둔다.

### 디자인 토큰

정의는 `apps/web/src/brand/brand.ts` 의 `BRAND_COLORS` 한 곳. Vite 플러그인(`vite.config.ts` 의 `atelBrand`)이 index.html 의 `<style>` 에 CSS 변수로 넣는다.

| 변수 | 색 | 쓰임 |
| --- | --- | --- |
| `--atel-primary` | #49335E | 제목, 주요 단추 |
| `--atel-secondary` | #8370A7 | 보조 글자, 진행 막대의 시작 |
| `--atel-lavender` | #BD97C3 | 강조(`--brand` 가 이것을 가리킨다) |
| `--atel-peach` | #F7BCA7 | 따뜻한 강조(`--warm`), 진행 막대의 끝 |
| `--atel-background` | #F7F3ED | 로딩·오류 화면의 바탕 |
| `--atel-text` / `--atel-muted` | #44334F / #857689 | 본문 / 흐린 글자 |

기존 화면(어두운 유리 패널)의 강조색 `--brand`·`--warm` 을 민트·노랑에서 라벤더·복숭아로 바꿨다. 패널의 바탕·배치는 그대로다.

### 로고 에셋

모두 `brand.ts` 의 함수가 만든 것이고 `npm run brand:assets`(`scripts/brand-assets.mts`)가 `apps/web/public` 에 쓴다. **파일을 손으로 고치지 않는다** — `brand.ts` 를 고치고 다시 만든다.

| 파일 | 내용 |
| --- | --- |
| `brand/atel-logo-horizontal.svg` · `-dark.svg` | 가로형 (밝은 배경 / 어두운 배경) |
| `brand/atel-logo-vertical.svg` · `-dark.svg` | 세로형 |
| `brand/atel-symbol.svg` | 심볼만 |
| `brand/atel-symbol-animated.svg` | 움직이는 심볼 (별 반짝임·입구 빛, 움직임 줄이기 설정을 따른다) |
| `favicon.svg` | 세부를 뺀 심볼 |
| `brand/atel-icon-180·192·512.png`, `atel-icon-maskable-512.png` | 홈 화면 아이콘 (`manifest.webmanifest`, `apple-touch-icon`) |
| `brand/atel-share.png` | 공유 미리보기 1200×630 |

- 심볼은 요소마다 class 가 있어 따로 움직일 수 있다: `atel-arch`(입구) · `atel-sky` · `atel-glow`(밝아지는 빛) · `atel-inside`(전시관·액자) · `atel-ground` · `atel-star`.
- 글자(아뜰·ATEL)는 **글꼴에 기대지 않고 선으로 그렸다** — 기기마다 모양이 달라지지 않는다. 사용자가 준 로고 시안을 보고 코드로 다시 그린 것이라 시안의 글자 모양(획 끝의 삐침)과 똑같지는 않다.
- `manifest.webmanifest` 는 이름·아이콘만 정한다(`display: browser`). 서비스 워커·오프라인 동작은 없다.

## 2. 로딩·전환 설계

### 상황별 연출

| 상황 | 연출 | 종류(`kind`) |
| --- | --- | --- |
| 최초 접속 | 브랜드 첫 화면 (심볼·아뜰·ATEL·진행 막대·문구·슬로건). 끝나면 심볼이 커지며 걷힌다 | `boot` |
| 전시관 입장 (거리·광장의 문, 탐색, 같이 관람하기) | 전시 포스터: 대표 작품을 건 액자, 제목, 주인, 소개, 진행 막대. 최소 0.9초 | `gallery` |
| 내 전시관 입장 | 같은 포스터에 "MY ATEL"·"내 전시관", 문구 "나만의 공간을 준비하고 있어요." | `gallery` |
| 친구 공개 전시관 | 주인 이름 옆에 "친구 공개 전시" | `gallery` |
| 다른 거리로 | 거리 이름과 그 주제의 색. 최소 0.65초 | `street` |
| 전시관 퇴장, 광장으로, 입장 취소 뒤 복귀 | 짧은 페이드(덮기 0.22초 + 걷기 0.26초). 0.7초 넘게 걸릴 때만 심볼과 가는 막대가 나타난다 | `fade` |
| 주소로 바로 연 전시관 | 최초 접속 화면 뒤 바로 그 전시관 (포스터를 한 번 더 띄우지 않는다) | `boot` |
| 광장 위의 패널 주소(`/u/…`, 메일 링크) | 로딩 없음 (같은 장면) | — |
| 꾸미기 모드 진입 | 패널이 0.26초 동안 떠오름 (받을 것이 없어 로딩 화면은 없다) | — |
| 실패 | 오류 화면: 까닭 + 다시 시도 / 이전 화면으로 / 메인 광장으로 | `error` |

### 상태

`apps/web/src/loadingState.ts` 의 zustand 저장소 하나(`useLoading`). 규칙은 `game/loading.ts` 의 순수 함수.

| 단계(`phase`) | 뜻 |
| --- | --- |
| `idle` | 아직 아무것도 시작하지 않음 |
| `initializing` | 화면을 덮는 중(이동 전 0.22초) 또는 앱이 뜨는 중 |
| `loading` | 자료·장면을 준비하는 중 |
| `transitioning` | 준비가 끝나 로딩 화면을 걷는 중 |
| `ready` | 장면이 보인다 |
| `error` | 준비하지 못했다 (`notFound`·`revoked`·`network`·`scene`) |
| `cancelled` | 사용자가 그만두었거나 이동이 붙잡혔다(저장하지 않은 꾸미기) |

- 로딩마다 번호(`token`)와 가려는 장면(`sceneKey`)이 있다. **다른 장면의 보고·끝난 로딩의 보고는 버린다** — 입장을 취소하고 다른 곳으로 간 뒤 늦게 도착한 응답이 새 화면에 섞이지 않는다.
- 로딩 화면이 떠 있는 동안 `goTo` 는 무시된다(연속 클릭·문 두 곳 번갈아 누르기 → 이동 하나). 캐릭터 입력은 잠기고(`input.locked`) 아래 화면은 `inert`·`aria-busy`.
- 뒤로·앞으로 가기처럼 장면이 먼저 바뀐 경우는 App 이 `ensureLoading` 으로 화면을 바로 덮고 시작한다.

### 실제 진행률

시간으로 꾸며 내지 않는다. 끝난 단계의 몫을 더한 값이고(`TASK_WEIGHTS`), 문구도 같은 단계에서 고른다.

| 단계 | 누가 알리나 | boot | gallery | street | fade |
| --- | --- | --- | --- | --- | --- |
| `app` 번들 실행·화면 구성 | App 이 뜰 때 | 0.10 | — | — | — |
| `session` 로그인 상태 확인 | `useAuth.ready` | 0.15 | — | — | — |
| `data` 광장 대표 전시관 / 거리 구성 / 전시관 자료 | `SceneReady` 의 `ready` | 0.20 | 0.30 | 0.40 | 0.30 |
| `renderer` WebGL 렌더러 | Canvas `onCreated` | 0.10 | — | — | — |
| `scene` 장면을 만들어 3프레임을 실제로 그림(셰이더 컴파일 포함) | `SceneReady` 의 `useFrame` | 0.25 | 0.35 | 0.35 | 0.50 |
| `images` 작품·건물 표지·바닥과 벽의 사진 텍스처 | `game/assetLoads.ts` 집계 | 0.20 | 0.35 | 0.25 | 0.20 |

- 이 프로젝트에는 받아 오는 3D 모델이 없다(건물·캐릭터·가구 모두 코드로 만든다) — "모델 로딩"·"캐릭터 에셋"은 `scene` 단계에 들어 있다.
- 그림은 받기 시작한 수와 끝난 수를 세어 비율로 올린다(`useImageTexture`·`photoTexture` 가 알린다). **6초까지만 기다린다** — 그림 하나가 늦는다고 입장을 붙잡지 않고, 그림은 들어간 뒤에도 이어서 뜬다.
- 번들을 받는 동안(앱이 뜨기 전)은 진행률을 알 수 없어 막대가 흐르기만 한다(indeterminate). 앱이 뜨면 같은 막대가 실제 값으로 바뀐다.
- 12초가 지나도 끝나지 않으면 "평소보다 오래 걸리고 있어요"와 돌아갈 길이 나온다. 가려진 탭은 3D 가 돌지 않아 끝나지 않으므로 다시 보일 때부터 잰다.

### 깜빡임 없는 첫 화면

첫 화면은 index.html 에 들어 있는 HTML·CSS 다(`brand.ts` 의 `splashHtml`·`splashCss`, 인라인 스크립트·style 속성 없음 — 운영 CSP 그대로 동작). 앱은 그 요소를 **새로 만들지 않고 이어받아** 문구와 막대만 바꾸고(`ui/loading/splash.ts`), 끝나면 걷은 뒤 요소를 지운다. 스크립트를 받지 못하면 20초 뒤 CSS 만으로 "새로 고침" 안내가 나타난다.

### 권한

입장 포스터는 **이 브라우저가 이미 받은 전시관 자료**로만 만든다(받았다는 것은 서버가 볼 권한을 확인했다는 뜻). 목록에 없는 전시관은 빈 액자와 "전시관으로 가는 길"만 보이다가, 서버가 자료를 주면 채우고 404 면 오류 화면으로 간다. 없는 전시관과 볼 수 없는 전시관은 같은 안내다.

## 3. 구성

| 파일 | 역할 |
| --- | --- |
| `apps/web/src/brand/brand.ts` | 이름·문구·색·로고 SVG·첫 화면 마크업·head 태그 (문자열만) |
| `apps/web/vite.config.ts` 의 `atelBrand` | index.html 에 토큰·첫 화면·태그를 넣는다 |
| `scripts/brand-assets.mts` | 로고 파일을 만든다 (`npm run brand:assets`) |
| `apps/web/src/game/loading.ts` | 단계·몫·문구·최소 시간·오류 문구 (순수) |
| `apps/web/src/game/assetLoads.ts` | 받는 중인 그림 수 (순수) |
| `apps/web/src/loadingState.ts` | 상태 저장소와 타이머: `startLoading`·`reportTask`·`failLoading`·`cancelLoading`·`ensureLoading`·`retryLoading` |
| `apps/web/src/game/nav.ts` | `goTo`(덮은 뒤 이동)·`cancelTransition`·`enterGallery` |
| `apps/web/src/three/SceneReady.tsx` | 장면이 준비된 것을 알린다 (장면마다 하나) |
| `apps/web/src/ui/loading/LoadingLayer.tsx` | 포스터·거리 이름·페이드·오류 화면·진행 막대 |
| `apps/web/src/ui/loading/splash.ts` | 첫 화면을 이어받아 움직인다 |
| `apps/web/src/ui/loading/BrandLogo.tsx` | `BrandSymbol`·`BrandLogo` |

요청서의 이름과의 대응: InitialSplashScreen = index.html 의 `#atel-splash` + `splash.ts`, GalleryLoadingScreen·StreetLoadingScreen·SceneTransition·LoadingProgress·LoadingErrorScreen = `LoadingLayer.tsx` 안의 것들, LoadingProvider·useLoading·useSceneTransition = `loadingState.ts`(Provider 없이 저장소 하나)와 `nav.ts`.

## 4. 성능

- 로딩 화면은 HTML·CSS·SVG 뿐이다. 영상·GIF·애니메이션 라이브러리 없음, 새 의존성 없음. 움직임은 transform·opacity 만.
- index.html: 9.66 kB(gzip 3.63 kB) — 첫 화면이 별도 요청 없이 뜬다. 심볼 SVG 2.4 kB, 로고 SVG 3 kB.
- 포스터의 대표 작품은 목록용 작은 파일(360px WebP, `artworkImageUrl(…, 'thumb')`) — 거리·광장의 건물이 이미 받은 주소라 대부분 캐시에서 온다. 새 API 호출 없음.
- 끝나면 로딩 화면의 요소를 지운다(첫 화면은 DOM 에서 제거, 나머지는 unmount) — 남는 애니메이션·타이머 없음.
- 3D 장면: 추가된 것은 프레임마다 값 몇 개를 비교하는 `SceneReady` 하나(준비가 끝나면 바로 반환). 메시·재질·드로우콜은 늘지 않았다. 측정은 PROGRESS 세션 30.

## 5. 알려진 제약

- 움직임 줄이기(`prefers-reduced-motion`)는 CSS 규칙만 확인했다 — 내장 브라우저에서 그 설정을 흉내 낼 수 없어 화면으로는 못 봤다.
- 실기기(iOS Safari 의 노치·홈 막대, 저사양 Android)에서는 못 봤다.
- 느린 네트워크는 서버를 멈추고 켜는 것과 로딩 화면을 붙잡는 개발 도구(`?loadHold=`)로 봤다. 브라우저의 속도 제한(3G 흉내)으로는 못 봤다.
- 대표 작품은 서버가 "자리 번호가 가장 앞선 공개 작품"으로 정한다. 주인이 고르는 기능은 없다.
- 입장 포스터의 주인은 별명만 나온다 — 전시관 응답(`GalleryDto`)에 공개 ID(@아이디)가 없다.
- 저장하지 않은 꾸미기가 이동을 붙잡았을 때 로딩 화면을 내리는 길(`cancelLoading`)은 코드만 바꿨고 화면으로는 다시 확인하지 않았다.
