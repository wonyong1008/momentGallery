# Gallery Town — 작업 안내

브라우저 기반 3D 소셜 전시관 로컬 MVP. 세션을 시작하면 먼저 `docs/PROGRESS.md`(현황·다음 우선순위)와 `docs/DECISIONS.md`(바꾸면 안 되는 결정)를 읽는다.

## 명령

- 실행: `npm run db:up` → `npm run dev:api`(8787) + `npm run dev`(5173). 처음이면 `cp .env.example .env`, `npm run db:migrate`, `npm run db:seed`.
- 작업 단위를 끝낼 때마다 `npm run typecheck:all && npm run test:all && npm run build` 를 모두 통과시킨다. API 테스트는 DB 컨테이너가 필요하다.
- 관리 화면(`/admin`)을 쓰려면 가입한 계정을 `npm run admin:grant -- <로그인 이메일>`(거두기 `admin:revoke`). 행동 이벤트 원본의 보존 기간 정리는 `npm run analytics:prune`(서버도 하루 한 번 한다).
- 스키마를 고치면 `npm run db:generate` 로 마이그레이션을 만들고 `npm run db:migrate`. 이미 커밋된 마이그레이션 파일은 고치지 않는다.
- `apps/web/src/data/seed/galleries.json` 을 고치면 `npm run db:seed`(DB 반영). 큐레이터 전시 30곳은 모두 CC0 사진·그림이다 (직접 그린 SVG 와 `seed:art` 는 없앴다). 사진을 더하거나 바꾸면 `photo-sources.json` 에 출처를 적고 `npm run seed:photos`(제공처에 CC0 를 다시 확인한 뒤 받아 크기별 WebP 로 만든다. 위키미디어 서버의 요청 제한 때문에 한 장에 10초쯤 걸린다).

## 지켜야 할 것

- 문서 갱신: 기능을 끝내면 `docs/PROGRESS.md`·`docs/TODO.md`·`docs/CHANGELOG.md` 를, API 가 바뀌면 `docs/API.md` 를 고치고, 결정이 생기면 `docs/DECISIONS.md` 에 번호를 붙여 추가한다. 테스트하지 않은 것은 완료로 적지 않는다.
- 지금은 로컬 개발 단계다. AWS 리소스 생성, 배포, CI/CD 는 사용자가 다시 지시할 때까지 하지 않는다 (D-024).
- 외부 에셋은 원 제공처에서 CC0 가 확인된 것만 쓰고 `docs/ASSET_LICENSES.md` 에 기록한다 (D-038). 전시 작품 이미지는 한 장씩 확인한다 (D-080): 위키미디어 공용은 파일 페이지가 CC0 이고 올린 사람의 자작("Own work")이며 제한 표시가 없는 것, 미술관은 작품 기록이 CC0 인 것(클리블랜드 미술관 Open Access). Unsplash·Pexels·Pixabay 라이선스, CC BY, "퍼블릭 도메인"으로만 표시된 것(NASA 등)은 CC0 가 아니다. 요청 제한(429)이나 봇 확인에 걸리면 간격을 늘려 기다리고 우회하지 않는다.
- 작품의 제목·설명에는 출처가 말하는 것만 적는다 (D-084). 사진 설명에 없는 장소 이름을 짐작해 붙이지 않는다.
- 비밀값을 저장소에 넣지 않는다. `.env` 는 Git 에서 제외되고 `.env.example` 에는 로컬 개발용 기본값만 둔다.
- NPC 는 실제 접속자로 위장하지 않는다 (D-089, D-119). NPC 머리 위에는 이름표를 그리지 않고(이름표·별명·공개 ID·접속 표시는 실제 사람의 것), 객체에는 항상 `actor: 'npc'` 를 둔다. 접속자 수를 보여 주게 되더라도 NPC 는 세지 않고, NPC 를 서버로 보내거나 회원 정보와 같은 자리에 담지 않는다. 식별이 필요하면 개발 모드에서 `?npcLabels`("이름 · NPC")나 콘솔의 `__npc.npcs` 를 쓴다.
- 3D 환경을 새로 만들거나 고칠 때의 품질 기준 (D-071): ① 물체끼리 부자연스럽게 겹치지 않는다 ② 글자는 잘리지 않고 읽힌다 ③ 건물·가구를 자연스럽게 놓는다 ④ 캐릭터 이동과 출입구 동선을 막지 않는다 ⑤ 카메라 시점·거리에 따라 중요한 글자나 출입구가 가리지 않는다 ⑥ 공중에 떠 있거나 바닥을 뚫는 물체가 없다 ⑦ 렌더링 성능을 유지한다. 고친 장면에서 `await __audit()` 와 `await __perf()`(전후)를 PC·모바일 크기에서 돌리고, 발견한 문제와 결과를 PROGRESS 에 적는다.
- 글자가 가릴 때 글자를 다른 물체보다 앞에 그리는 방식(깊이 검사 끄기, renderOrder)으로 해결하지 않는다. 가리는 모델의 위치와 구조를 고친다 (D-068).
- 그래픽 기준은 `docs/design-references/` 의 시안 — 캐릭터는 `gallery-town-avatar-reference.png`, 환경은 `gallery-town-environment-reference.png` (D-048). 상자만 쌓은 임시 그래픽을 결과물로 내지 않는다. 삼각형·드로우콜이 늘어나는 변경은 `__perf()` 로 전후를 재서 PROGRESS 에 적는다.

## 코드 구조 요점

- `packages/shared`: 주제·테마·팔레트·제한·DTO 의 단일 출처. 웹과 API 모두 여기서 가져온다. 목록을 한쪽에만 따로 적지 않는다.
- `apps/api`: `createApp({storage, mailer})`(app.ts)와 서버 기동(server.ts)이 분리되어 있고 테스트는 `app.request()` 로 부른다. 계층을 더 만들지 않는다 — 추상화는 `Storage`, `Mailer` 둘뿐.
  - 인증: 세션 쿠키 `gt_session`(HttpOnly, SameSite=Lax), DB 에는 토큰 해시만. 상태 변경 요청은 Origin 허용 목록 검사(app.ts). 로그인 실패는 계정 유무를 드러내지 않는다.
  - 이메일 인증: 전시관·작품을 만들고 고치는 라우트는 `requireVerified`(session.ts)를 쓴다 — 로그인 전 401, 인증 전 403 `EMAIL_NOT_VERIFIED`. 새 쓰기 라우트를 더할 때 `requireAuth` 로 충분한지(내 정보류) `requireVerified` 가 필요한지(남에게 보이는 콘텐츠) 정한다 (D-055). 메일로 보내는 토큰(인증·재설정)은 `randomToken()` 으로 만들고 DB 에는 `sha256Hex` 만 넣으며, 1회용·만료·요청 제한을 함께 둔다 (D-056).
  - 권한: 남의 것을 고치려 하면 비공개는 404, 공개는 403 (`galleryData.ts`).
  - `/api/artworks/:id/…` 와 `/api/galleries/:id/…` 아래에는 누구나 읽는 소셜 라우트(`routes/social.ts`)가 함께 있다. 이 경로의 라우터에 `app.use(requireVerified)` 처럼 한꺼번에 거는 미들웨어를 두지 않고 라우트마다 건다.
  - `gallery_layouts.layout_data`(JSONB)를 다시 쓸 때는 기존 값을 펼친 뒤 바꿀 것만 바꾼다 (`lib/frames.ts` 의 `rewriteLayout(기존, slots, frames)`). 필드를 골라 새로 만들면 꾸미기 설정이 지워지고, `version` 을 1 로 고정해 쓰면 액자 배치가 있는 전시관이 어긋난다 (D-065, D-073).
  - 업로드: `lib/images.ts` 가 실제 디코딩으로 형식을 확인하고 WebP 로 다시 인코딩한다. 파일은 `/api/files/*` 로만 제공.
  - 요청 로그: `lib/requestLog.ts` 가 요청마다 한 줄(메서드·경로·상태·시간)을 남긴다. 쿼리 문자열·헤더·본문은 로그에 넣지 않는다 (D-052). 테스트에서는 꺼진다.
  - CORS 는 켜지 않는다. 웹은 개발 서버의 `/api` 프록시로 같은 출처처럼 부른다 (D-026, D-054).
- `apps/web/src/game/` 은 three.js·React 없이 동작하는 순수 로직이고 단위 테스트 대상이다. 장면의 좌표·충돌체·NPC 경로와 NPC 자리는 `game/layouts/*` 에서만 정의한다.
- NPC (D-085~D-090): 배치(`SceneLayout`)의 `spots`(view·look·rest·sit·door·gate)가 NPC 가 찾아가는 자리이고 `keepClear` 는 멈춰 서지 않는 곳이다. 벤치·건물·문·액자를 더하거나 옮기면 그 배치 모듈에서 자리도 함께 만든다 (`benchSeats`, `facadeSpots`, `artViewSpots`). 행동은 `game/npc/npcSim.ts`(상태 9가지 + 계획), 길은 `game/npc/nav.ts`, 이름·외형은 `game/npc/looks.ts`(플레이어의 팔레트에서 고른다), 인원과 이름표 거리는 `game/npc/population.ts`. 그리는 쪽은 `three/NpcCrowd.tsx` 하나다. 전시관의 감상 자리는 액자 한가운데 앞(플레이어의 자리)과 명패를 읽는 시선을 비켜 둔다 — 자리 규칙을 고치면 `layouts.test.ts` 의 "명패로 가는 시선을 막지 않는다"·"감상 자리가 유효하다" 테스트를 본다. NPC 행동을 고치면 `npcSim.test.ts` 의 장시간 테스트(장애물 안으로 들어가지 않음, 겹쳐 서지 않음)가 지켜지는지 본다. 걷는 동안 충돌 계산을 매 프레임 하지 않는다 — 길을 장애물 밖으로 내고, 밀려난 구간에서만 푼다 (D-086).
- 화면 키보드: `ui/Social.tsx` 의 `useKeyboardInset` 이 키보드가 가린 높이를 CSS 변수 `--kb` 에 넣는다. 아래에 입력창이 붙는 대화 상자·시트는 이 값만큼 위에서 끝나게 한다 (`.panel-backdrop`, `.lightbox`, `.comments-pane`).
- 3D 글자는 `three/TextPlane.tsx`(벽·판에 붙이는 글자 면)나 `three/SignBoard.tsx`(지지대로 세워 둔 안내판)로만 만든다. 글자를 판 안에 앉히는 계산은 `game/textLayout.ts` 가 한다 (줄 나눔 → 줄임 → 마지막에만 말줄임표, D-069). 길어질 수 있는 글자(전시관·작품 제목, 별명)에는 `wrap`·`wrapSub` 와 여백(`padX`)을 준다. 안내판의 지지대는 판 양옆에 세운다 — 치수는 `game/signboard.ts`.
- 건물 정면 앞에 놓는 것(현관 기둥, 화분, 입간판, 제목 간판)의 자리는 `game/layouts/common.ts` 의 `facadeProps(양식)` 에서만 정한다. `three/GalleryBuilding.tsx` 의 모양과 광장·거리의 충돌체(`facadeColliders`)가 같은 값을 쓴다 (D-070). 클래식 양식은 벽 앞에 기둥이 있으므로 기둥 뒤에 글자를 두지 않는다.
- 전시관 내부에서 방의 가운데 줄(x = 0)에는 천장등이 달려 있고 문 위에 이름표가 있다. 이 줄에 매다는 것은 이름표를 가리지 않는 높이로 둔다 (D-072).
- 큐레이터(운영자) 전시관은 시드 JSON 의 `layout` 으로 꾸민다 (D-082). 회원과 같은 배치 규칙·같은 팔레트만 쓰고, 시드를 넣을 때와 웹 테스트(`data/galleries.test.ts`)가 `validateFrames` 로 검증한다. 작품 이미지의 주소는 `artworkImageUrl(주소, 'thumb'|'texture'|'full')` 로 고른다 — 목록은 thumb, 3D 액자는 `three/useImageTexture.ts` 의 `useFrameTexture`(거리에 따라 바꿈), 크게 보기는 full (D-081).
- 전시관 데이터는 `data/galleries.ts` 를 통해서만 읽고 쓴다. 번들 시드로 시작해 서버가 고른 것(광장 `GET /plaza`, 거리 배정, 들어간 전시관)만 받아 더하고, 바뀌면 `dataVersion` 이 올라가 장면이 다시 그려진다. **공개 전시관 전체를 한꺼번에 받지 않는다** — 목록은 `GET /discovery`·`GET /explore`(커서)로 한 쪽씩 (D-102).
- 공개 사용자 ID(@handle, D-103): 규칙은 `packages/shared/src/handle.ts` 한 곳(소문자로 저장, 예약어). 다른 사람에게 보내는 사용자 정보는 `PublicUserDto`(공개 ID·별명·수)뿐 — 이메일·내부 ID·인증 상태를 담는 새 응답을 만들지 않는다. 기존 회원의 공개 ID 를 자동으로 만들지 않는다. 운영팀 계정은 사용자 검색·프로필에 나오지 않는다.
- 공개 범위는 `public`·`unlisted`·`private` 셋이고 서버가 강제한다 (D-098). 볼 수 있는지는 `galleryData.ts` 의 `canView` 한 곳 — 새 라우트도 이것을 쓴다. 거리·탐색·검색·추천에 나오는 것은 **전체 공개이고 작품이 한 점 이상 걸린** 전시관뿐이다(`apps/api/src/discovery.ts` 의 `discoverable`). 처음 공개한 시각 `published_at` 은 한 번만 정하고 다시 쓰지 않는다.
- 전시관 발견 (D-099~D-102): 고르는 규칙은 `packages/shared/src/discovery.ts`(순수 함수, 비율·기간은 `STREET_MIX`·`DISCOVERY_SETTINGS`), DB 에서 후보·수를 모으고 배정을 저장하는 것은 `apps/api/src/discovery.ts`. 거리 배정은 (주제, 6시간)마다 서버가 한 번 정해 `street_assignments` 에 저장하고 같은 ID 는 누구에게나 같다 — 웹(`data/streets.ts`)은 받은 배정을 기간 동안 그대로 쓰고 거리에 있는 동안 건물을 바꾸지 않는다. **개인화(관심 주제, `data/interests.ts`)는 탐색 목록에만 쓰고 거리·광장 배정에는 쓰지 않는다.** 노출·방문은 실제 이벤트만 `gallery_daily_stats` 에 세고 화면·응답에 내보내지 않는다(주인·NPC·시드 제외). 큐레이터 전시관은 회원 줄에 섞지 않고 "큐레이터 전시" 표시를 유지한다.
- 관리자 (D-105~D-111): 권한은 `users.role = 'admin'` 하나이고 `/api/admin/*` 는 모두 `requireAdmin`(session.ts). **관리자를 만들거나 역할을 바꾸는 API, 조치 이력(`admin_actions`)을 고치거나 지우는 API 를 만들지 않는다** (이력 표는 DB 트리거가 UPDATE·DELETE 를 거절한다). `operator` 는 큐레이터 전시관을 가진 로그인 불가 시스템 계정이라 관리자가 아니다. 조회·조치는 `apps/api/src/admin.ts`, 화면은 `apps/web/src/admin/`(데이터 라우터의 lazy 경로, 3D 없음, 자동 폴링 없음). 관리자 목록은 한 쪽(최대 50)씩만 읽는다.
- 작품 공개 상태 (D-106): 주인의 `owner_hidden` 과 관리자의 `moderation`(none·hidden·removed)을 따로 두고 `artworkStatusOf`(packages/shared/src/admin.ts)로 합친다 — 관리자의 것이 앞선다. 주인이 아닌 사람에게 가는 응답은 `loadGalleries(where, viewer)` 가 정상 공개 작품만 담는다(숨긴 작품은 제목·주소도 보내지 않는다). 새 공개 응답·목록·발견 쿼리는 `visibleArtworkSql` 로 거른다. 이미지 라우트(`routes/files.ts`)는 요청마다 작품 상태까지 확인하고 공개 이미지도 오래 캐시하지 않는다(D-111).
- 좋아요·댓글·방명록 (D-112~D-120): 로직은 `apps/api/src/social.ts`, 라우트는 `routes/social.ts`, 규칙·DTO 는 `packages/shared/src/social.ts`, 화면은 `apps/web/src/ui/Social.tsx`(작품 댓글과 방명록이 `CommentThread` 하나를 쓴다). 작품 댓글과 방명록은 한 표 `comments`(`kind`)다. **읽기·쓰기 모두 `requireArtworkTarget`(전시관 `canView` + 작품 정상 공개) 또는 `requireViewableGallery` 를 지나게 한다** — 새 소셜 라우트도 같다. 작성자는 세션의 회원이고 응답의 작성자는 별명·공개 ID 뿐이다. 좋아요·댓글 수는 적어 두지 않고 센다(보이는 글 = `visibleCommentSql`: 지우지 않았고 관리자가 숨기지 않은 것). 지우기는 행을 남기고 표시만, 관리자는 숨김·다시 보이기만 한다(사유 필수, `admin_actions`). 주인이 댓글·방명록을 꺼도(`comments_enabled`·`guestbook_enabled`) 글을 지우지 않는다. 글은 `normalizeCommentBody` 로 다듬어 글자 그대로 저장하고 화면은 글자로만 그린다 — `dangerouslySetInnerHTML` 을 쓰지 않는다. **소셜 기능은 행동 이벤트(`record*`)를 부르지 않는다**(방문·조회 수와 별개). 댓글 내용을 3D 장면에 그리지 않는다.
- 행동 이벤트 (D-107, D-108, 기준은 `docs/ANALYTICS.md`): 기록은 `apps/api/src/analytics.ts` 의 `record*` 만 쓴다 — 집계에 들어가는 이벤트만 원본에 쓰고 같은 트랜잭션에서 일별 수를 올린다. 브라우저가 보낸 값은 종류와 ID 만 믿고, 주인·운영 계정·시드·NPC 는 세지 않는다. 원본에 IP·이메일·회원 ID 를 넣지 않는다(방문자는 날마다 바뀌는 해시). 통계 날짜는 한국 시간(`statsDay`). 웹의 작품 유효 조회는 `game/artViewing.ts`(정면 3초)와 `GalleryScene` 의 `ArtViewTracker`. 수는 관리자 API 에만 내보낸다 — 예외는 작품의 유효 조회 수 합계 하나(`GET /artworks/:id/social` 의 `viewCount`, D-120).
- 캔버스(R3F) 안에서는 라우터 훅을 쓰지 않는다. 장면 전환은 `game/nav.ts`.
- 저장 실패를 숨기지 않는다. 서버 응답을 받기 전에 화면에 먼저 반영하는 값(지금은 캐릭터 외형)은 저장 결과를 화면에 보여 준다 (`api/auth.ts` 의 `avatarSync`). 예시 데이터를 보여 주는 중인지와 서버 연결 상태는 `store.ts` 의 `gallerySource`·`serverReachable` 이고 `api/client.ts` 가 갱신한다 (D-060, D-061).
- 매 프레임 바뀌는 값은 모듈 객체(`game/input.ts`, `game/playerState.ts`), UI·설정 상태는 zustand(`store.ts`), 로그인 상태는 `api/auth.ts`.
- 캐릭터는 플레이어·NPC 모두 `three/CharacterCrowd.tsx`(관절 단위 조각별 InstancedMesh), 모델은 `three/avatarGeometry.ts`(코드로 만든 것, 치수는 `game/characterDims.ts`). 색·체형·헤어스타일은 인스턴스별 값으로만 바꾼다 — 캐릭터마다 재질이나 지오메트리를 만들지 않는다. 걸음 빠르기는 `game/gait.ts`. 자세(앉기 `sit`·`seatY`, 고개 `headYaw`·`headPitch`)와 나타난 정도(`fade`)도 캐릭터 상태의 값이다. 재질에 인스턴스 속성을 더하면 `customProgramCacheKey` 의 값을 바꾼다 (같은 키로 이전 셰이더가 재사용된다).
- 외형 항목(체형, 헤어스타일, 팔레트)을 늘릴 때는 `packages/shared` 의 목록에 더한다. 서버가 같은 목록으로 검증하고, 저장된 값이 남아 있으므로 팔레트 색은 빼지 않는다.
- 품질 단계에 따라 달라지는 것은 `game/quality.ts` 의 설정값을 `useQuality()` 로 읽어 쓴다. 기기를 직접 판별하는 코드를 흩어 놓지 않는다.
- 야외의 색·밝기(하늘, 햇빛, 잎·꽃 색 등)는 `game/environment.ts` 의 시간대·계절 설정을 `useEnvironment()` 로 읽어 쓴다. 장면 코드에 색을 직접 적지 않는다.
- 전시관 내부 테마는 `scenes/galleryThemes.ts` 의 설정으로만 구분한다. 테마를 추가하려면 `packages/shared` 의 `INTERIOR_THEMES` 와 이 파일에 항목을 더한다.
- 액자 배치 (D-073~D-079): 액자의 자리는 `FramePlacement`(벽·벽을 따라간 위치·높이·크기)이고, 걸 수 있는지의 규칙(겹침·간격·벽 끝·높이·문·창)은 `packages/shared/src/framing.ts` 한 곳에만 둔다 — 웹과 API(`lib/frames.ts`)가 같은 함수를 쓴다. 저장된 배치는 `resolveFrames`(웹은 `game/decorate.ts` 의 `galleryFrames`)로 읽는다: 이전 형식(`layout.version` 1, 번호 = 자리 10곳)과 새 형식(version 2, `frames`)을 같은 모양으로 풀어 준다. 이전 형식 데이터를 변환해서 다시 쓰지 않는다. 액자 크기를 늘리거나 치수를 바꾸면 `game/framing.test.ts` 의 "예전 자리 10곳이 모든 테마에서 유효" 테스트가 지켜지는지 본다. 창이 있는 테마를 더하면 `WINDOW_THEMES` 에도 더한다.
- 전시관 꾸미기 (D-062~D-067, D-077~D-078): 저장 전 임시 상태는 `store.ts` 의 `decor.draft` 이고 `game/decorate.ts` 의 순수 함수로만 만들고 바꾼다. 액자를 바꾸는 함수는 걸 수 없으면 draft 를 그대로 돌려주고 이유를 준다 (다른 작품을 밀어내지 않는다). 저장하지 않은 변경이 있으면 `ui/DecoratePanel.tsx` 의 `useBlocker` 가 이동을 붙잡는다 — 라우터는 데이터 라우터(`main.tsx`)여야 한다. 화면은 `ui/DecoratePanel.tsx`, 카메라는 `three/DecorCamera.tsx`(꾸미는 동안 `Player` 는 `paused`), 모습은 `galleryThemes.ts` 의 `applyDecor` 가 테마에 덧입힌다. 꾸미기 항목(액자·벽 색·바닥)을 늘릴 때는 `packages/shared` 의 목록·`GalleryDecor`·`DECOR_KEYS`, API 의 `layoutSchema`(routes/galleries.ts), `galleryThemes.ts` 의 설정에 함께 더한다. 벽 색도 팔레트라 빼지 않는다.
- 가구·소품 (D-092~D-097): 종류의 치수·색·앉는 자리는 `packages/shared/src/furniture.ts` 의 `FURNITURE_SPECS`(카탈로그)에만 두고, 전시관에는 `layout_data.furniture = { version: 1, items }`(인스턴스 ID·종류·x·z·회전·색)만 저장한다. 둘 수 있는지는 같은 파일의 `checkFurniture`·`validateFurniture` 한 곳에서 정하고 웹과 API 가 같이 쓴다(벽·기본 벤치와 화분 `ROOM_FIXTURES`·출입구 통로·작품 앞 감상 공간 `artZone`·겹침·0.8m 통로·15개). 가구를 더하면 `FURNITURE_TYPES`·`FURNITURE_SPECS`, 모델(`three/furnitureModels.ts`, 점유 영역 밖으로 나가지 않게), 아이콘(`ui/FurniturePanel.tsx` 의 `FurnitureIcon`)을 함께 더하고 색 목록에서 색을 빼지 않는다. 액자 규칙은 `featuresWithFurniture` 로 가구를 받는다 — 편집·자동 배치에서는 가구 앞을 피하고, 저장된 배치를 읽을 때(`resolveFrames`, `galleryFrames`)는 가구를 넘기지 않는다. 가구는 종류 × 갈래마다 InstancedMesh 로 그리고 가구마다 재질·광원을 만들지 않는다. 앉는 자리는 `furnitureSeats`(galleryLayout)가 기존 `sit` 자리로 만든다.
- 텍스처가 로드된 뒤 재질에 `map` 을 끼워 넣을 때는 재질에 `key` 를 주어 새로 만든다 (D-014).
- 방향 규약: `yaw = 0` 이 +Z, `yaw = π/2` 가 +X. 건물·액자의 정면은 로컬 +Z.

## 검증 요령

- 관리자·통계를 확인할 때: 확인용 계정은 `qa-*@example.test` 처럼 실제 데이터와 구분해 만들고 `npm run admin:grant` 로 관리자를 지정한다. 이벤트는 개발 DB 의 `analytics_events`(원본)와 `gallery_daily_stats`·`artwork_daily_stats`·`site_daily_stats`(집계)가 같은 수인지 본다. 관리자·주인 계정의 행동은 세지 않으므로 관람 이벤트는 다른 회원이나 로그아웃 상태로 만든다. 작품 정면 3초 감상은 `__gt.input.moveTarget` 으로 감상 자리에 세우고 `camYaw` 를 작품 쪽으로 돌린다. 끝나면 확인용 계정(cascade)·`analytics_events` 의 그 전시관 행·`uploads` 폴더를 지운다 — `admin_actions` 는 트리거가 막으므로 지울 때만 `alter table … disable trigger` 후 다시 켠다.
- 거리 배정·탐색을 확인할 때: `await (await fetch('/api/streets/photo')).json()` 의 `lots` 와 화면의 건물이 같은지, 거리에 들어가면 `POST /api/streets/assignments/<id>/views` 가 나가는지 본다. 로컬의 검증용 회원 전시관이 있으면 그 주제 거리에 "새로 공개"로 선다.
- 개발 모드 콘솔: `__gt`(플레이어 위치·입력·스토어 — 가구는 `__gt.store.getState().decor` 의 `draft.furniture`·`placing`·`furnitureSelected`, 패널 버튼과 같은 동작은 `startFurniturePlacing`·`moveFurnitureGhost`·`rotateFurniture`·`confirmFurniturePlacing`), `__gl`(렌더러), `await __perf()`(FPS·드로우콜·텍스처 메모리), `await __audit()`(글자 면 점검), `__npc`(지금 장면의 NPC 시뮬레이션: `__npc.npcs` 의 `state`·`lastPlan`·`goal`, `__npc.stage.spots`).
- `__audit()` 는 장면 안의 글자 면마다 `fit`(줄인 배율·줄 수·`truncated`)과, 그 앞 여러 자리에서 쏜 광선이 다른 물체에 막힌 비율(`blockedPct`, 정면만은 `frontBlockedPct`)과 막은 물체(`blockedBy`)를 돌려준다. 걸어 다닐 수 있는 범위만 보려면 `inside: { minX, maxX, minZ, maxZ }`, 실내에서 멀리까지 보려면 `dists: [2, 4, 7, 10, 14, 18], heights: [1.4, 2.3, 3]` 을 준다. 전시관 안의 `inside` 는 카메라가 갈 수 있는 곳(`{ minX: -6.7, maxX: 6.7, minZ: -9.7, maxZ: 9.7 }`)으로 준다 — 벽면(±7, ±10)까지 넣으면 액자 뒤에 놓인 시점이 섞여 가림이 있는 것처럼 나온다 (D-091). NPC 는 기본으로 빼고 재며, `npcs: true` 를 주면 지금 서 있는 NPC 가 가리는 정도가 `blockedBy.NPC` 로 나온다. 멀리 있는 건물은 세부(간판)를 그리지 않으므로 가까이 간 뒤에 잰다. 캐릭터를 옮길 때는 `__gt.input.moveTarget = { x, z }`(걸어감), 시점은 `__gt.input.camYaw`·`camPitch`·`camDist`.
- 주소를 바꾸지 않고 장면만 바꾸려면 콘솔에서 `history.pushState({}, '', '/gallery/<id>'); dispatchEvent(new PopStateEvent('popstate'))`. 페이지를 새로 고치지 않으므로 콘솔에 정의해 둔 것이 남는다.
- 5173·8787 포트를 다른 세션의 개발 서버가 쓰고 있으면 `preview_start {name}` 은 실패한다. 그 서버가 이 저장소에서 떠 있는 것이면(`lsof -a -p <pid> -d cwd`) `preview_start {url: "http://localhost:5173/"}` 로 그대로 붙어 쓴다.
- 메일 확인: 로컬 메일은 Mailpit(<http://127.0.0.1:8025>, API 는 `/api/v1/messages`)이 받는다. `.env` 에 `SMTP_HOST=127.0.0.1` 이 있어야 하고, 없으면 API 서버 콘솔에 출력된다. API 테스트의 `signUp()` 은 이메일 인증까지 끝난 회원을 돌려준다 (인증 전 상태는 `signUp(app, {}, { verified: false })`).
- 브라우저 콘솔에서 앱 모듈을 잘못된 주소로 `import()` 하면 모듈이 하나 더 생겨 로그인 상태 처리(401 처리기 등)가 엉킨다. 검증은 화면 조작과 `__gt` 로 한다.
- API·DB 확인: `curl http://127.0.0.1:8787/api/health` → `{"status":"ok","db":"ok"}` (DB 에 닿지 않으면 503). `.claude/launch.json` 에 `web`(5173)과 `api`(8787) 실행 구성이 있다.
- 임시로 저장소를 하나 더 클론해 Docker 를 올릴 때는 폴더 이름을 다르게 한다. Compose 프로젝트·볼륨 이름이 폴더 이름에서 오므로 같으면 개발용 볼륨을 함께 쓰게 되고, 포트(5432·1025·8025)가 겹치므로 원래 스택을 먼저 내려야 한다.
- 위에서 보기에서 방 테두리처럼 보이는 곳은 벽 윗면이다(원근 때문에 바닥보다 바깥에 그려짐). 가구 미리 보기를 옮길 때는 바닥 안쪽을 누른다.
- 브라우저 창이 숨겨져 있으면 프레임이 돌지 않아 캔버스 초기화와 FPS 측정이 안 된다(초당 1~2프레임, 로딩 화면에 오래 머묾). 창을 띄운 상태에서 확인한다. Claude 데스크톱 앱의 내장 브라우저라면 미리보기 창을 화면에 띄운 뒤(show_pane preview) `requestAnimationFrame` 이 초당 60번 도는지 먼저 본다.
- NPC 의 특정 행동(앉기, 입장)은 기다리면 나오지만 오래 걸린다. 장시간·경우의 수 검증은 `game/npc/npcSim.test.ts`(Node 에서 수 분 분량을 1초 안에 돌린다)로 하고, 브라우저에서는 `__npc.npcs` 로 상태를 찾아 그쪽으로 걸어가 모습만 확인한다. 내 캐릭터가 화면 한가운데에 있어 보려는 NPC 를 가리므로 `__gt.input.camYaw` 를 대상 방향에서 0.3 쯤 틀어 본다. 화면 캡처를 파일로 남길 때는 `__gl.domElement.toDataURL()` 을 `requestAnimationFrame` 안에서 부른다 (그리기 버퍼가 프레임이 끝나면 비워진다).
- zsh 에서 `GID`, `UID` 는 예약 변수라 스크립트 변수명으로 쓰면 안 된다.
- 소셜 기능을 확인할 때: 댓글 입력 중 캐릭터가 움직이지 않는지는 실제 키 입력(브라우저 도구의 type·key) 뒤에 `__gt.player` 좌표와 `__gt.input.keys` 로 본다. 화면 키보드는 에뮬레이션에서 뜨지 않으므로 `document.documentElement.style.setProperty('--kb', '336px')` 로 자리만 확인한다(실기기는 따로). 페이지 나누기를 보려면 댓글을 DB 에 직접 넣는다(API 는 분당 5건). 끝나면 확인용 계정(cascade)과 `comment_reports`(그 전시관)·`admin_actions`·이벤트를 지운다 — 확인용 회원이 거리를 지나가며 남긴 다른 전시관의 노출(`gallery_impression`)과 `site_daily_stats` 의 방문자 수도 되돌린다.
- R3F 는 다시 그릴 때 빠진 재질 속성에 0 을 넣어 둘 수 있다(예: 건물 양식이 바뀌어 `map` 이 빠진 재질의 `map === 0`). 재질의 `map` 을 읽는 개발 도구는 텍스처인지 확인한다 (`mat.map?.userData?.fit`).
- 브라우저 검증 중 `localStorage.clear()` 를 쓰지 않는다. 내장 브라우저에 남아 있는 캐릭터 외형·그래픽 품질 설정까지 지워진다. 비회원 상태를 만들려면 필요한 키(`gallery-town:avatar` 등)만 지운다.
- 터치 기기인지는 페이지를 열 때 한 번 정한다 (`game/quality.ts` 의 `isTouch`). 모바일 크기로 에뮬레이션한 채 연 페이지는 PC 크기로 되돌려도 터치로 남아 조작 안내("E" 키 표시, 아래쪽 도움말)가 숨겨진다. PC 화면을 확인하기 전에 새로 고친다.
- 브라우저 뒤로 가기 경고(꾸미기의 `useBlocker`)는 앱 안에서 이동해 들어온 뒤에 시험한다 (광장 → "내 전시관" 패널의 "꾸미기"). 주소를 직접 열어 들어온 상태의 뒤로 가기는 문서 자체가 바뀌는 것이라 `beforeunload` 만 걸리고, 내장 브라우저에서는 그 대화 상자가 뜨지 않는다.
- 꾸미기 모드를 브라우저로 확인하는 중에 `three/Player.tsx`·`game/input.ts`·`game/artworkAspects.ts` 처럼 컴포넌트가 아닌 것도 내보내는(또는 컴포넌트가 없는) 파일을 고치면 Vite 가 페이지를 통째로 새로 고쳐 저장하지 않은 꾸미기 내용과 모드가 사라진다 (버그가 아니다). 꾸미기 상태는 `__gt.store.getState().decor`, 카메라 입력은 `__gt.input`(`lookMode`, `topZoom`, `insets`)으로 본다.
- 개발 모드에서 `/?time=sunset&season=autumn` 처럼 주소에 붙이면 다른 시간대·계절 설정을 볼 수 있다.
- 브라우저 콘솔에서 앱의 모듈을 `import()` 로 불러 검증할 때는 `performance.getEntriesByType('resource')` 에 보이는 실제 주소(`?t=` 포함)를 써야 한다. 주소가 다르면 모듈이 하나 더 만들어져 앱과 상태를 공유하지 않는다.
