# 아키텍처

최종 수정: 2026-11-21 (0.15.0)

## 1. 전체 그림 (로컬 개발 환경)

```
브라우저 ─ 모든 3D 렌더링 · NPC 시뮬레이션 · 캐릭터 조작
   │  http://localhost:5173
   ▼
웹 개발 서버 (Vite)            apps/web
   │  정적 파일: 앱, 큐레이터 작품 WebP, CC0 텍스처
   │  /api/*  → 프록시
   ▼
API 서버 (Hono, Node.js)       apps/api      http://127.0.0.1:8787
   ├─ PostgreSQL 17            Docker        127.0.0.1:5432   사용자·세션·전시관·작품·배치
   ├─ 로컬 파일 저장소          apps/api/storage/uploads       올린 사진 (WebP)
   └─ Mailpit                  Docker        127.0.0.1:1025 / 8025   이메일 인증·비밀번호 재설정 메일 (실제 발송 없음)
```

서버는 3D 를 그리지 않습니다. 같은 전시관에 있는 실제 사용자의 위치는 API 서버가 WebSocket(`/api/realtime`)으로 중계합니다 (0.14.0, 5.12절). 배포(AWS 등)는 보류 중입니다 (D-024).

## 2. 기술 스택 (설치된 버전)

| 영역 | 구성 |
| --- | --- |
| 웹 | React 19.3 · TypeScript 7.0 · Vite 8.3 · three.js 0.187 · @react-three/fiber 9.8 · @react-three/drei 10.7 · zustand 5.1 · react-router-dom 7.18 |
| API | Hono 4.13 · @hono/node-server 2.1 · Zod 4.6 · Drizzle ORM 0.45 (drizzle-kit 0.31) · pg 8.23 · @node-rs/argon2 2.2 · sharp 0.35 · nodemailer 10.6 · tsx 4.23 |
| 공통 | npm workspaces (`apps/*`, `packages/*`) · Vitest 5.1 · PostgreSQL 17 (Docker Compose) |

## 3. 공용 패키지 (`packages/shared`)

주제 목록, 내부 테마·외관 목록, 외벽 색, 캐릭터 팔레트, 각종 제한(`LIMITS`), API 응답 타입(DTO)을 한 곳에 둡니다. 빌드 없이 TypeScript 소스를 웹(Vite)과 API(tsx)가 직접 가져다 씁니다. 서버의 입력 검증과 화면의 선택지가 같은 목록을 쓰므로 어긋날 수 없습니다.

`src/seed.ts` 는 **큐레이터 전시관 시드의 형식**(`SeedGallery`: 작품, 이미지 파일, 액자 배치와 꾸미기)과 그것을 푸는 함수(`seedFrames`, `seedImagePath`), 그리고 **작품 이미지의 크기별 주소**(`artworkImageUrl(주소, 'thumb'|'texture'|'full')`)입니다. DB 시드와 웹의 번들 예시가 같은 함수로 같은 JSON 을 읽습니다.

`src/framing.ts` 는 **액자 배치 규칙**입니다 (D-073~D-076). 전시관 방의 크기와 벽, 액자 크기 4종의 치수, 배치 하나가 벽에서 차지하는 사각형(`frameRect`), 걸 수 있는지의 판단(`checkPlacement` — 겹침·간격·벽 끝·높이·문·이름표·창), 가까운 빈 자리(`findSpot`), 걸 수 있는 자리 안내(`suggestSpots`), 저장된 배치를 지금의 작품·벽 구조에 맞춰 푸는 것(`resolveFrames` — 이전 형식 호환 포함)을 순수 함수로 둡니다. 웹은 꾸미기 화면과 3D 장면에서, API 는 저장할 때의 검증과 읽을 때의 풀기에 같은 함수를 씁니다.

`src/handle.ts` 는 **공개 사용자 ID(@handle) 규칙**입니다 (D-103): 정리(`normalizeHandle`), 저장할 수 없는 이유(`handleIssue` — 길이·글자·예약어), 검색어 정리(`handleQuery`). 웹의 입력 안내와 API 의 검증이 같은 함수를 씁니다.

`src/discovery.ts` 는 **전시관 발견 규칙**입니다 (D-099~D-102): 거리 부지 배정(`assignStreet`, 유형별 몫 `STREET_MIX`), 저장된 배정을 지금 볼 수 있는 전시관에 맞추기(`settleAssignment`), 탐색 목록(`discoverySectionsOf`), 기간·배정 ID, 관심 주제. 서버가 결과를 정하고, 서버에 닿지 않을 때 웹이 예시 데이터로 같은 함수를 돌립니다.

`src/spaces.ts` 와 `src/collision.ts` 는 **걸을 수 있는 곳의 정의**입니다 (D-140). `collision.ts` 는 원·회전 사각형 충돌 풀이(`resolveMovement`·`isBlocked`·`cameraClearance`)이고, `spaces.ts` 는 장면의 치수(`PLAZA`·`STREET_DIMS`·`BUILDING`)와 장면마다의 공간(`SceneSpace`: 범위·큰 장애물·세우지 않는 곳 — `plazaSpace()`·`streetSpace()`·`gallerySpace(가구)`), 그 안으로 밀어 넣기(`settleInSpace`), 입장 자리 고르기(`pickSpawn`, D-138)입니다. 웹의 배치 모듈이 같은 상수·함수로 충돌체를 만들고 실시간 서버가 같은 공간으로 이동을 검증합니다. `src/realtime.ts` 는 실시간의 규칙·메시지·보간입니다 (5.12절).

`src/furniture.ts` 는 **가구·소품의 카탈로그와 배치 규칙**입니다 (D-092~D-094). 종류 8종의 치수·색·앉는 자리(`FURNITURE_SPECS`), 저장 값 읽기(`normalizeFurniture`), 방에 원래 있는 기본 벤치·화분(`ROOM_FIXTURES`)과 출입구 통로, 둘 수 있는지(`checkFurniture` — 벽·기본 가구·출입구·작품 앞 감상 공간·겹침·통로), 전체 검증(`validateFurniture`), 가까운 빈 자리(`findFurnitureSpot`), 액자 규칙에 가구를 알려 주는 `featuresWithFurniture` 입니다. 회전된 사각형의 계산은 `src/geometry2d.ts` 에 있습니다.

## 4. 백엔드 (`apps/api`)

```
src/
  server.ts        기동 (저장소·메일러를 만들어 app 에 주입)
  app.ts           Hono 앱 조립: 요청 로그, 보안 헤더, Origin 검사, 본문 크기 제한, 상태 확인(/api/health), 세션 로딩, 라우트, 오류 변환
  env.ts           환경 변수 검증 (zod). 값이 없으면 docker-compose 기본값으로 동작
  session.ts       세션 쿠키 발급·확인·연장·삭제
  validation.ts    공용 zod 스키마 (packages/shared 의 목록 사용)
  galleryData.ts   GalleryDto 조립(보는 사람에 따라 숨긴 작품을 뺌), 열람·소유 검사
  discovery.ts     거리 배정·탐색·검색 (D-099~D-102)
  analytics.ts     행동 이벤트 기록·중복 거르기·일별 집계·보존 정리 (D-107, D-108, docs/ANALYTICS.md)
  admin.ts         관리자 화면의 통계·목록 조회와 작품 조치·신고 처리·감사 로그 (D-105~D-110)
  routes/          auth · me · galleries · artworks(신고 포함) · videos(YouTube 미리 확인) · files · discovery · users · events · admin
  realtime/        hub(Room 상태·규칙) · socket(WebSocket 연결 받기) — 5.12절
  lib/             crypto(Argon2id, 토큰) · images(sharp) · storage · mailer · rateLimit · slots · errors · requestLog
  db/              schema(Drizzle) · client(연결 풀) · migrate · seed · setRole(관리자 지정) · pruneAnalytics
drizzle/           마이그레이션 SQL (커밋 대상)
test/              통합 테스트 — 실제 PostgreSQL(`gallery_town_test`) 사용
```

계층을 더 두지 않았습니다. 추상화는 두 개뿐입니다.

- `Storage { put, get, delete }` — 지금은 로컬 디스크. 객체 저장소(S3 등)로 바꿀 때 이 구현만 교체.
- `Mailer { send }` — `SMTP_HOST` 가 있으면 SMTP(로컬은 Mailpit), 없으면 콘솔 출력. 개발 중에는 SMTP 발송이 실패하면 콘솔로 대신 출력한다.

DB 는 어디에 배포하든 PostgreSQL 을 유지합니다.

### 4.1 데이터 모델

```
users ─┬─< auth_identities        로그인 수단 (provider, provider_user_id, password_hash)
       ├─< sessions               id = 세션 토큰의 SHA-256
       ├─< password_reset_tokens  token_hash, expires_at, used_at
       ├─< email_verification_tokens  token_hash, email, expires_at, used_at
       └─< galleries >── categories
              ├─< artworks        kind(photo·youtube), image_path | video_id, sort_order
              ├── gallery_layouts layout_data (JSONB)
              │     └─< artwork_daily_stats  day, views, expands (작품 유효 조회·확대, D-108)
              │     └─< artwork_reports      신고 (작품이 지워지면 artwork_id = null, 제목은 남음, D-109)
              └─< gallery_daily_stats  day, impressions, visits, exits, dwell_seconds (D-101, D-107)
street_assignments                id = <주제>:<기간>, plan(JSONB) — 거리 부지 배정 (D-100)
analytics_events                  행동 이벤트 원본 — 집계된 것만, 방문자 해시, 외래 키 없음, 90일 (D-107)
analytics_salts                   날짜별 방문자 해시 소금 (이틀 뒤 삭제)
site_daily_stats                  날짜별 방문자 수(회원·비회원)·검색 수
admin_actions                     관리자 조치 이력 — 추가만 (트리거가 UPDATE·DELETE 거절, D-110)
friendships                       친구 관계·요청 — 두 사람 사이에 행 하나 (user_low < user_high, D-147)
user_blocks                       사용자 차단 (D-148)
chat_reports                      채팅 신고 증거 — 처리 90일 뒤 글 내용 삭제 (D-152)
user_restrictions                 운영자의 이용 제한 (chat) — 풀면 lifted_at (D-153)
```

| 테이블 | 주요 열 | 제약·인덱스 |
| --- | --- | --- |
| `users` | id(uuid), email, nickname, handle, avatar(JSONB), role, email_verified_at | role ∈ user·operator·admin. **email 은 유일하지 않음**. handle(공개 ID, D-103) UNIQUE·소문자 CHECK, 기존 회원은 null |
| `auth_identities` | user_id, provider, provider_user_id, password_hash | UNIQUE(provider, provider_user_id), 인덱스(user_id) |
| `sessions` | id(토큰 해시), user_id, expires_at, last_seen_at, user_agent | 인덱스(user_id) |
| `password_reset_tokens` | token_hash, user_id, expires_at, used_at | — |
| `email_verification_tokens` | token_hash, user_id, email, expires_at, used_at | 인덱스(user_id). 회원당 최신 1개만 남김 |
| `categories` | id, slug, name, sort_order | UNIQUE(slug) |
| `galleries` | id(text), owner_id, title, description, category_id, theme, exterior, exterior_color, visibility, published_at | visibility ∈ public·unlisted·private (D-098). 인덱스(category_id, visibility), (owner_id), (visibility, published_at, id) |
| `artworks` | id(text), gallery_id, title, description, **kind**(photo·youtube, 0.13.0), image_path(사진만), **video_id**(영상만), sort_order, owner_hidden, moderation, moderation_reason, moderated_at | 인덱스(gallery_id, sort_order), (image_path). moderation ∈ none·hidden·removed (D-106) |
| `gallery_layouts` | gallery_id(PK), layout_data(JSONB), updated_at | — |
| `gallery_daily_stats` | gallery_id, day(date, 한국 시간), impressions, visits, exits, dwell_seconds | PK(gallery_id, day), 인덱스(day). 하루 한 행에 더함 |
| `artwork_daily_stats` | artwork_id, gallery_id, day, views, expands | PK(artwork_id, day), 인덱스(day), (gallery_id, day) — 나중에 주인용 작품별 통계 |
| `site_daily_stats` | day(PK), member_visitors, guest_visitors, searches | — |
| `analytics_events` | id(bigserial), occurred_at, day, type, gallery_id, artwork_id, visitor(해시), actor(member·guest), props(JSONB) | type·actor CHECK, 인덱스(visitor, type, gallery_id, occurred_at)(중복 확인), (day, type), (artwork_id, occurred_at) |
| `analytics_salts` | day(PK), salt | — |
| `artwork_reports` | id(uuid), artwork_id, gallery_id, artwork_title, reporter_id, reason, detail, status, handled_by, handled_at, resolution_note | reason·status CHECK, 처리 전(received·reviewing) (artwork_id, reporter_id) 부분 UNIQUE, 인덱스(status, created_at) |
| `admin_actions` | id(bigserial), admin_id, admin_name, target_type, target_id, target_label, action, before·after(JSONB), reason, created_at | 외래 키 없음(관리자 계정이 지워져도 남김), 추가만 하는 트리거 |
| `street_assignments` | id(text), category, period_start, period_end, plan(JSONB), created_at | 기간마다 주제당 한 행. 같은 ID 는 한 번만 저장 |
| `artwork_likes` (0.12.0) | artwork_id, user_id (둘이 기본 키), created_at | 작품 좋아요. 한 회원·한 작품에 하나. 수는 세어서 얻음 (D-112) |
| `comments` (0.12.0) | id(uuid), kind(artwork·guestbook), gallery_id, artwork_id(방명록은 null), author_id, body, deleted_at·deleted_by, moderation(none·hidden)·moderation_reason·moderated_at, created_at | 작품 댓글과 방명록 (D-113). 지운 글은 행을 남기고 표시만. 인덱스: (artwork_id, created_at, id), (gallery_id, kind, created_at, id), (author_id, created_at) |
| `comment_reports` (0.12.0) | id, comment_id(SET NULL), kind, gallery_id, artwork_id, comment_body·author_name(신고할 때의 내용), reporter_id, reason, detail, status, handled_by·handled_at·resolution_note | 댓글·방명록 신고 (D-117). 처리 전 (comment_id, reporter_id) 부분 유일 |
| `friendships` (0.16.0) | id(uuid), user_low, user_high, requested_by, status(pending·accepted), created_at, accepted_at | UNIQUE(user_low, user_high), CHECK(low < high, 요청자 ∈ 둘, accepted ⇔ accepted_at), 인덱스(user_high). 회원 삭제 시 CASCADE |
| `user_blocks` (0.16.0) | id(uuid), blocker_id, blocked_id, created_at | UNIQUE(쌍), CHECK(나를 차단 불가), 인덱스(blocked_id). CASCADE |
| `chat_reports` (0.16.0) | id, reporter_id·reported_user_id(SET NULL), reported_name·handle, room, channel, room_label, message_id, message_body, message_at, context(JSONB), reason, detail, status, handled_by·at, resolution_note, evidence_purged_at | 처리 전 (message_id, reporter_id) 부분 UNIQUE, reason·status CHECK |
| `user_restrictions` (0.16.0) | id, user_id, kind(chat), reason, ends_at(null = 풀 때까지), created_by, created_at, lifted_at, lifted_by | kind CHECK, 인덱스(user_id, kind) |
| `pending_file_deletions` (0.17.5) | key(PK, 저장소 키), attempts, last_attempt_at, created_at | 탈퇴한 회원의 지우지 못한 업로드 파일. 지우면 행을 뺀다 (D-173) |
| `reserved_handles` (0.17.5) | handle(PK), reserved_until, created_at | 탈퇴한 회원의 공개 ID 30일 예약. 회원과 잇지 않음, 기한 뒤 삭제 (D-175) |
| `carried_restrictions` (0.17.5) | email_hash(HMAC), kind, restriction_ends_at, expires_at | PK(email_hash, kind). 제한 중 탈퇴한 경우만, 제한이 끝날 때까지(풀 때까지면 임시 30일). 재가입 시 다시 걸고 삭제 (D-175) |

`galleries` 에는 0.12.0 에 `comments_enabled`·`guestbook_enabled`(기본 true)가, `users` 에는 0.16.0 에 `presence_visible`·`location_shared`(기본 true, D-149)가 더해졌습니다 (D-115).

외래 키는 대부분 `ON DELETE CASCADE` 입니다 (사용자를 지우면 전시관·작품·세션·일별 수가 함께 지워짐). 신고의 작품·신고자·처리자는 `SET NULL`, 행동 이벤트 원본과 감사 로그는 외래 키가 없습니다.

설계 메모:

- **사용자와 로그인 수단 분리** (D-027): 이메일 가입은 `provider='email'`, `provider_user_id=정규화한 이메일`. 나중에 Google·Kakao·Naver 를 같은 테이블에 추가합니다. 이메일이 같아도 계정을 자동으로 합치지 않습니다.
- **전시관 수 제한** (D-028): DB 제약이 아니라 트랜잭션 안에서 사용자 행을 잠그고 개수를 셉니다. `LIMITS.galleriesPerUser` 만 올리면 여러 개를 허용할 수 있습니다.
- **배치·꾸미기 데이터** (D-029, D-064, D-073): `layout_data = { version: 1 | 2, slots: { 작품ID: 번호 }, frames?: { 작품ID: 액자 배치 }, frameStyle?, wallColor?, floorStyle? }`. version 1 은 번호가 곧 자리(정해진 10곳), version 2 는 `frames` 가 작품마다 벽·위치·크기를 정하고 번호는 순서일 뿐입니다 (D-079). `frames` 를 다루는 계산은 `lib/frames.ts`(읽을 때 풀기, 다시 쓰기, 저장 전 검증)에 있고 규칙은 공용 패키지의 것을 씁니다. 응답의 `artworks[].slot` 은 여기서 풀어 줍니다. 꾸미기 항목은 선택 필드라 없으면 내부 테마의 기본 모습이고, 읽을 때 공용 목록에 있는 값만 내보냅니다(`normalizeDecor`). `layout_data` 를 다시 쓰는 경로는 모두 기존 값을 보존합니다 (D-065).
- **image_path**: `/` 로 시작하면 웹의 정적 파일(운영자 시드), 아니면 저장소 키.
- theme·exterior 는 CHECK 제약 없이 API 경계에서 검증합니다 (테마 추가에 마이그레이션이 필요 없도록).

#### 회원 탈퇴 (0.17.5, D-173)

`apps/api/src/account.ts`. 회원을 가리키는 외래 키는 모두 `cascade`(회원의 것) 또는 `set null`(신고처럼 남겨야 하는 운영 기록)이라 **계정 행 하나를 지우는 것**으로 정리한다 — 회원을 가리키는 표를 새로 만들면 이 둘 가운데 하나를 꼭 정한다(외래 키 없이 회원 ID 를 적는 표는 `admin_actions`·`friendships.requested_by` 뿐). 순서: 비밀번호 확인 → 트랜잭션(계정 행 `for update` → 그 회원의 전시관 `for update` → 파일 키를 `pending_file_deletions` 에 → `delete users`) → 확정 뒤 훅(`userSessionsEnded`·`accountDeleted`·`galleryChanged`·`friendsChanged`)과 추천 메모리 정리(`forgetRecommendViewer`) → 파일 삭제(실패분은 행으로 남아 `server.ts` 가 켤 때·1시간마다 `processFileDeletions`). DB 가 실패하면 파일·메모리를 건드리기 전에 끝난다. 같은 트랜잭션에서 (D-175) 공개 ID 를 `reserved_handles` 에 30일 예약하고(`PATCH /me` 가 `handleReserved` 로 확인), 걸려 있는 이용 제한이 있으면 이메일 HMAC(`withdrawnEmailHash`, 키 `ACCOUNT_HASH_SECRET`)을 `carried_restrictions` 에 남기고(가입이 `reapplyCarriedRestrictions` 로 읽고 지움), 신고에 적힌 이름을 "탈퇴한 회원"으로 바꾼다(`minimizeReports`). 기한이 지난 예약·기록은 `purgeWithdrawalHolds`(켤 때·하루 한 번).

### 4.2 인증과 보안

| 항목 | 구현 |
| --- | --- |
| 비밀번호 | Argon2id 해시만 저장. 8~128자 |
| 세션 | 무작위 32바이트 토큰을 쿠키로, DB 에는 SHA-256 만. HttpOnly · SameSite=Lax · 30일 · 절반 이하로 남으면 연장. 운영 환경에서는 Secure |
| CSRF | SameSite=Lax + 상태 변경 요청의 Origin 허용 목록 검사. CORS 미사용 |
| 계정 유무 노출 방지 | 로그인 실패는 한 가지 응답, 없는 계정에도 해시 검증 시간을 씀. 재설정 요청은 항상 204 |
| 재설정 토큰 | 해시 저장, 30분, 1회용, 새 요청 시 이전 것 삭제. 성공하면 모든 세션 삭제, 이메일도 인증 처리 (D-058) |
| 이메일 인증 | 가입 시 메일 발송. 토큰은 해시 저장, 24시간, 1회용, 재발송 시 이전 것 삭제, 발급 당시 주소에 묶임. 재발송은 로그인 필요·회원당 1분 1번·1시간 5번 (D-056) |
| 인증 전 제한 | 전시관·작품 쓰기는 `requireVerified` — 로그인 전 401, 인증 전 403 `EMAIL_NOT_VERIFIED` (D-055) |
| 비밀번호 변경 | 다른 세션 모두 삭제 |
| 요청 제한 | 가입·로그인·재설정: IP 당 분당 10회, IP+이메일 당 5회 (프로세스 메모리) |
| 권한 | 쓰기는 로그인 필요(401), 전시관·작품 쓰기는 이메일 인증도 필요(403). 남의 것: 비공개 404, 공개 403. 운영자 전시관은 수정 불가 |
| 업로드 | 8MB 제한, 실제 디코딩으로 형식 확인, WebP 재인코딩(메타데이터 제거), 무작위 키, 전시관당 10장 |
| 비공개 이미지 | `/api/files/*` 가 요청마다 전시관 공개 범위·주인·작품 상태(사용자 비공개·관리자 숨김·삭제 처리)·관리자 여부를 확인. 공개 이미지도 `no-cache` + ETag (D-111) |
| 관리자 | `/api/admin/*` 는 `requireAdmin`(role = admin). 관리자를 만드는 API 없음 — `npm run admin:grant`. 조치는 사유 필수, 감사 로그는 추가만 (D-105, D-110) |
| 행동 이벤트 | 브라우저는 종류·ID 만 보내고 시각·체류·방문자·중복은 서버가 정함. 입장 기록이 있어야 작품 이벤트를 받음. IP·이메일·회원 ID 는 원본에 넣지 않음 (D-107, D-108) |
| 신고 | 인증 회원만, 처리 전 중복 DB 로 막음, 한 시간 10건·하루 30건 (D-109) |
| 입력 검증 | 모든 본문을 zod 로 검증. ID 는 허용 문자만 통과 |
| DB 연결 | 연결이 끊겨도 프로세스가 죽지 않고 다음 요청에서 다시 연결. `/api/health` 가 DB 에 질의해 보고 닿지 않으면 503 (D-053) |
| 요청 로그 | 요청마다 메서드·경로·상태·걸린 시간 한 줄. 쿼리 문자열·헤더·본문은 남기지 않음 (D-052) |

배포 전에 손봐야 할 것은 [TODO.md](TODO.md) "배포 전 보안" 에 있습니다 (프록시 뒤 IP 판별, 요청 제한 저장소 공유, 이메일 인증 등).

### 4.3 시드

운영자(큐레이터) 전시관 30곳은 `apps/web/src/data/seed/galleries.json` 하나에서 나옵니다. 30곳 모두 CC0 사진·그림과 `layout`(액자 배치·벽 색·바닥·액자, version 2)을 가집니다 (처음 12곳의 직접 그린 SVG 는 CC0 작품으로 바꾸고 생성 스크립트와 함께 없앴습니다). `runSeed()` 는 배치를 회원의 꾸미기와 같은 규칙으로 검증하고(`seedLayoutData`), 어긋나면 멈춥니다. 사진의 출처는 `photo-sources.json` 에 있고 `npm run seed:photos`(`apps/api/scripts/build-seed-photos.mjs`)가 제공처에 라이선스를 다시 확인한 뒤 받아 크기별 WebP 로 `apps/web/public/seed/<전시관>/` 에 만듭니다 (D-080~D-082).

`npm run db:seed` 는 주제 6개, 운영자 계정(로그인 수단이 없어 로그인 불가), 운영자 전시관 30곳과 작품 231점을 upsert 합니다. 운영자 전시관의 배치(`layout_data`)는 시드가 덮어씁니다. 원본은 `apps/web/src/data/seed/galleries.json` 하나이며 웹의 번들 시드와 같은 파일입니다. 여러 번 실행해도 중복되지 않고 사용자 데이터는 건드리지 않습니다.

## 5. 프론트엔드 (`apps/web`)

```
src/
  main.tsx, App.tsx    진입점. 경로 → 장면, Canvas, HUD, 시작 시 세션·전시관 로딩
  store.ts             UI·설정 상태(zustand): 안내, 확대 보기, 패널, 캐릭터 외형, 품질, dataVersion, 꾸미기 모드(decor)
  loadingState.ts      로딩·장면 전환 상태(zustand) — 규칙은 game/loading.ts, 화면은 ui/loading/* (D-179, docs/BRAND_LOADING.md)
  brand/brand.ts       아뜰(ATEL) 이름·문구·색 토큰·로고 SVG·첫 화면 마크업의 단일 출처 (D-178)
  api/                 client(fetch 래퍼) · auth(로그인 상태)
  data/                types · categories · galleries(전시관 캐시) · seed/galleries.json
  game/                collision · input · controls · nav · galleryExit · quality · playerState · rng · decorate(꾸미기 임시 상태·액자 옮기기·위에서 보기 카메라 계산)
                       artworkAspects(작품 사진의 비율 기억)
                       textLayout(3D 글자를 판 안에 앉히기: 줄 나눔·줄임) · signboard(세워 둔 안내판의 치수)
    layouts/           plaza / street / gallery 의 좌표·충돌체·NPC 경로. common 의 facadeProps 가 건물 앞 기둥·화분·입간판·간판의 자리
    npc/               npcSim(상태 머신·계획) · nav(길 찾기) · looks(이름·외형) · population(인원·개발용 이름표 거리)
    timeAgo.ts         댓글 시각("3분 전")과 수 줄이기
  three/               Player · DecorCamera · CharacterCrowd · NpcCrowd · GalleryBuilding · Gate · Scenery · Instanced
                       TextPlane · SignBoard · textTexture · proceduralTextures · useSurface · useImageTexture
  dev/textAudit.ts     개발 모드 전용 점검(`__audit()`): 글자 면이 잘리거나 가리는지. 배포 번들에 들어가지 않음
  scenes/              PlazaScene · StreetScene · GalleryScene · galleryThemes
  ui/                  Hud(전시관 안에서 방명록 메뉴) · Panels(방명록 패널) · AccountPanel(작품 숨기기·운영 조치 안내·댓글/방명록 받기 설정) · DecoratePanel
                       Lightbox(확대 이벤트·신고·좋아요/댓글/조회 수·댓글 패널) · Social(수 줄, 글 목록·쓰기·지우기·신고, 키보드 높이) · Joystick
  admin/               관리자 화면 /admin — AdminApp(로그인·권한 확인·메뉴·목록·조치 확인 창) · TrendChart(날짜별 막대) · admin.css.
                       데이터 라우터의 lazy 경로라 관람 화면 번들에 들어가지 않음
```

### 5.1 데이터 흐름

- 시작할 때 `data/galleries.ts` 는 번들된 운영자 시드로 채워져 있고, 서버에서는 **광장의 대표 전시관(`GET /api/plaza`)과 거리 배정 6개(`GET /api/streets/:category`, `data/streets.ts`)만** 받아 더합니다. 모든 공개 전시관을 한꺼번에 받지 않습니다 (D-102). 탐색 패널(`ui/ExplorePanel.tsx`)은 `GET /api/discovery`·`GET /api/explore` 로 한 쪽씩 받고, 전시관 안의 추천은 `GET /api/galleries/:id/related`. API 가 없으면 시드로 같은 규칙(`assignStreet`, `discoverySectionsOf`)을 돌려 계속 동작합니다 (D-033).
- **공개 사용자** (D-103): 탐색 → 검색의 "사용자 @아이디"가 `GET /api/users?q=`, 결과나 `/u/<공개 ID>` 주소가 공개 프로필 패널(`ui/ExplorePanel.tsx` 의 `ProfilePanel`, store 의 `profileHandle`)을 열고 `GET /api/users/:handle` 로 그 사람의 전체 공개 전시관을 받습니다. 공개 ID 는 "내 프로필"에서 정합니다.
- **발견** (D-099~D-102): 고르는 규칙은 `packages/shared/src/discovery.ts` 의 순수 함수, 후보·수 모으기와 배정 저장은 `apps/api/src/discovery.ts`. 거리 배정은 (주제, 6시간) 마다 서버가 한 번 정해 `street_assignments` 에 저장하고, 웹은 받은 배정을 기간이 끝날 때까지 쓴다(거리에 있는 동안 건물이 바뀌지 않음). 거리에 들어가면 `POST /streets/assignments/:id/views`(실제 노출), 남의 전시관에 들어가면 `POST /galleries/:id/visits`(실제 방문). 관심 주제는 `data/interests.ts`(localStorage)에만 두고 탐색 목록 요청에만 붙인다 — 거리·광장 배정은 모두에게 같다.
- **행동 이벤트** (D-107, D-108): `GalleryScene` 이 들어갈 때 `gallery_enter`, 떠날 때(장면 바꾸기·`pagehide`) `gallery_exit`(sendBeacon) 를 보내고, `ArtViewTracker`(캔버스 안, 0.25초마다)가 `game/artViewing.ts` 로 정면 감상 3초를 재어 `artwork_view` 를 보냅니다. `Lightbox` 가 연 작품마다 `artwork_expand`. 주인·예시 데이터일 때는 보내지 않고, 서버가 다시 거릅니다. NPC 는 이 경로가 없습니다.
- **주인용 응답**: 내 전시관에 들어가면 `fetchGallery` 로 숨긴 작품과 운영 조치 안내가 담긴 응답으로 바꿔 둡니다 (거리·광장에서 받은 것은 공개용). 삭제 처리된 작품은 빈 액자 그림으로 보입니다.
- 목록에 없는 전시관 주소(방금 만든 것, 내 비공개 전시관)는 `GET /api/galleries/:id` 로 따로 받습니다. 없으면 "찾을 수 없음".
- 전시관을 만들거나 고치면 캐시에 반영하고 `dataVersion` 을 올립니다. 거리의 부지, 건물 간판, 전시관 내부가 이 값을 보고 다시 그려집니다.
- **예시와 서버 데이터의 구분** (D-060): `store.ts` 의 `gallerySource`(example·server)와 `serverReachable` 로 지금 보이는 전시관의 출처와 연결 상태를 알고, 예시를 보여 주거나 연결이 끊긴 동안 화면 위에 안내를 띄웁니다 (`ui/Hud.tsx` 의 `DataNotice`). `api/client.ts` 가 모든 요청의 결과로 `serverReachable` 을 갱신하고(연결 실패·5xx 는 false), 끊긴 동안 `App.tsx` 가 15초마다 다시 시도합니다.
- **저장 실패 표시** (D-061): 폼은 서버 응답을 받은 뒤에만 화면에 반영하고 실패하면 오류 문구를 보여 줍니다. 캐릭터 외형은 먼저 화면·localStorage 에 적용한 뒤 계정에 저장하므로, 저장 결과(`api/auth.ts` 의 `avatarSync`)를 꾸미기 화면에 보여 줍니다. 저장 요청이 401 이면 로그인 화면으로 바꿉니다.
- 로그인 상태는 `api/auth.ts`. 세션 쿠키는 HttpOnly 라 자바스크립트는 사용자 정보만 가집니다. 이메일 인증 전(`user.emailVerified === false`)에는 "내 전시관" 패널이 전시관 폼 대신 인증 안내를 보여 줍니다. 메일의 링크(`/verify-email`, `/reset-password`)로 들어오면 광장 위에 패널이 열려 토큰을 처리합니다.
- 캐릭터 외형: 비회원은 localStorage, 로그인하면 계정의 외형을 받아 적용하고, 바꿀 때마다 `PATCH /api/me` 로 저장합니다. 가입할 때는 지금 외형을 함께 보냅니다 (D-035).

### 5.2 장면과 라우팅

`/admin/*` 은 데이터 라우터에서 따로 받는 관리자 화면(3D 없음)이고, 나머지 경로가 아래의 장면입니다.

경로가 곧 장면입니다: `/` 광장, `/street/{category}` 거리, `/gallery/{id}` 전시관. `<Canvas>` 는 하나이고 장면 컴포넌트를 경로를 key 로 교체해 이전 장면의 리소스를 해제합니다. 캔버스 안에서는 `game/nav.ts` 로 이동합니다.

### 5.3 좌표와 레이아웃

Y 가 위, 바닥은 XZ. `yaw = 0` → +Z. 장면의 모든 수치는 `game/layouts/*` 가 만들고 단위 테스트로 검증합니다.

- 광장: 반지름 30. 둘레 12자리 중 짝수는 거리 입구, 홀수는 주제 대표 전시관. 그 사이에 돌 화단 12개.
- 거리: 폭 14, 길이 71. 부지 8개에 서버의 거리 배정(추천 2 · 새로 공개 2 · 새롭게 발견 2 · 큐레이터 2, 모자라면 큐레이터로 채움)대로 건물이 섭니다 (D-099, D-100). 배정이 비운 부지는 화단(`VacantLot`).
- 광장의 대표 전시관 6곳은 주제마다 지금 거리 배정의 첫 부지입니다. 바뀌면 `buildPlazaLayout()` 으로 충돌체·NPC 자리를 다시 만듭니다.
- 전시관: 14×20×5 방. 액자는 벽 네 면 위의 배치(`FramePlacement`: 벽, 벽을 따라간 위치, 높이, 크기)에 걸립니다. 방의 크기·벽 좌표·배치 규칙은 `packages/shared/src/framing.ts` 가 정의하고(서버와 함께 쓰기 위한 예외, D-074) `game/layouts/galleryLayout.ts` 가 그것으로 월드 좌표(`frameSpot`)·감상 자리·NPC 경로를 만듭니다. 이전 형식의 전시관은 예전 자리 10곳(`FRAME_SLOTS`)에 걸립니다. 테마가 달라도 방의 구조는 같고, 안쪽 벽의 창만 테마에 따라 있습니다.

### 5.4 이동·충돌·카메라

물리 엔진 없이 2D 원/회전 사각형 충돌 (풀이는 `packages/shared/src/collision.ts` — 실시간 서버도 같은 것을 씁니다, D-140). 이동은 카메라 기준이고 걷는 동안 카메라가 캐릭터 방향으로 따라 돕니다(뒤로 걸을 때 제외). 카메라는 벽·건물에 가리면 당겨 오고, 세로로 긴 화면에서는 시야각을 넓힙니다.

### 5.5 전시관 꾸미기 모드 (D-062~D-067, D-073~D-078, D-092~D-097)

주인이 자기 전시관 안에서 켜는 모드입니다. 관람 모드의 장면(`GalleryScene`)을 그대로 쓰고 그 위에 임시 상태를 입혀 미리 보여 줍니다.

```
ui/DecoratePanel ──(고르기·크기·벽·위치)──▶ store.decor { galleryId, draft, selected, view, features,
3D 화면 (액자·카드 끌기, 자리 누르기) ──▶              pendingSize, swapping, issue, drag }
        │                                      │  game/decorate.ts (순수 함수) → packages/shared framing.ts (배치 규칙)
        │ 저장: PUT /galleries/:id/layout       ▼
        ▼                              GalleryScene: draft.frames (+ 끄는 중인 임시 자리) → 액자·조명·바닥 카드
  upsertGallery(응답) → dataVersion ↑           applyDecor(테마, 꾸미기 항목) → 벽·바닥·액자
```

- **임시 상태** `draft = { slots, frames, furniture, frameStyle?, wallColor?, floorStyle? }` 는 `game/decorate.ts` 의 순수 함수로만 만들고 바꿉니다 (`draftOf`, `syncDraft`, `setDecorItem`, `resizeFrame`, `moveFrame`, `moveFrameToWall`, `nudgeFrame`, `swapFrames`, `setFrameStyleOf`, `isDirty`, `applyDraft`, `layoutRequestOf`). `frames` 에는 언제나 모든 작품의 배치가 들어 있습니다. 액자를 바꾸는 함수는 걸 수 없는 자리면 draft 를 그대로 돌려주고 이유(`PlacementIssue`)를 함께 줍니다 — 다른 작품을 밀어내지 않습니다. 저장하면 서버 응답으로 전시관 캐시를 바꾸고 draft 를 그 값으로 다시 맞춥니다. 실패하면 draft 는 그대로 두고 오류를 보여 줍니다.
- **저장된 배치 읽기**: `galleryFrames(gallery)` 가 이전 형식(번호)과 새 형식(`frames`)을 같은 모양(작품 ID → 배치)으로 풀어 줍니다. 관람 모드의 장면, 충돌체·NPC 경로, 꾸미기의 시작 상태가 모두 이 값을 씁니다.
- **액자 그리기**: `ArtFrame` 이 배치의 크기에 맞춰 테두리 두께·깊이, 명패, 벽 조명을 정합니다 (`FRAME_SIZE_SPECS`, 장면의 `FRAME_LOOK`). 사진은 `fitImage` 로 비율을 지킨 채 맞춥니다. 레일의 스포트라이트와 바닥의 빛 웅덩이는 배치에서 만들어 InstancedMesh 로 그립니다 (크게 2개, 메인 3개). 액자가 걸린 자리의 기둥·목재 패널·벽등은 그리지 않습니다 (`freeBays`, D-076).
- **옮기기** (D-077): ① 고른 액자나 바닥 카드를 누른 채 끌면 `FrameDragger` 가 포인터가 가리키는 벽 위의 점(위에서 보기에서는 가장 가까운 벽)을 계산해 `store.dragDecorTo` 로 임시 자리를 보여 주고, 놓으면 걸 수 있는 자리일 때만 옮깁니다. 끄는 동안 `input.dragLock` 이 시점·화면 이동을 멈춥니다. ② 고른 작품을 걸 수 있는 자리는 `spotsFor`(→ `suggestSpots`)가 계산해 `SpotMarker` 로 그립니다 — 누르면 그 자리로. ③ 패널의 버튼(크기·벽·방향·높이)도 같은 스토어 동작을 씁니다. 크기를 바꿀 수 없으면 `pendingSize` 로 두고 그 크기의 자리를 고르게 합니다.
- **사진 비율**: 장면이 사진을 불러오면 `game/artworkAspects.ts` 에 적어 두고, 액자를 옮기거나 크기를 바꿀 때 배치의 `aspect` 로 넣어 세로형 사진이 자리를 덜 차지하게 합니다.
- **테마에 덧입히기**: `scenes/galleryThemes.ts` 의 `applyDecor(theme, decor)` 가 고른 항목만 바꾼 테마 설정을 돌려줍니다 (`FRAME_STYLE_SETTINGS`, `FLOOR_STYLE_SETTINGS`). 작품마다 고른 액자 스타일(`frames[id].frameStyle`)은 `ArtFrame` 이 그 위에 입힙니다.
- **카메라**: 꾸미기 중에는 `Player` 가 멈추고(`paused`) `three/DecorCamera` 가 카메라를 맡습니다. 위에서 보기의 높이·중심은 `topViewCamera()` 가 시야각·화면 비율·패널이 가리는 비율(`input.insets`, 패널이 잼)로 계산해 방 전체가 가려지지 않는 영역에 들어오게 합니다. 화면을 끌고 확대하는 입력은 `input.lookMode` 에 따라 시점 회전(orbit) 또는 화면 이동(pan)이 됩니다.
- **자리 표시**: 위에서 보기에서는 작품마다 그 자리 앞 바닥에 카드(`FloorCard`, 크기는 액자 크기를 따름)를 눕혀 보여 줍니다. 카드의 그림은 벽 액자와 같은 텍스처를 씁니다.
- **모드의 시작과 끝**: `ui/DecoratePanel.tsx` 의 `useDecorMode` 가 지금 있는 전시관에 맞춰 모드를 열고(패널에서 요청한 경우) 다른 곳으로 가면 끝냅니다. 버튼은 주인(이메일 인증 완료)에게만 보이고(`canDecorate`), 권한은 서버가 저장할 때 다시 확인합니다.
- **저장하지 않은 변경 보호** (D-078): `DecoratePanel` 이 `useBlocker` 로 다른 경로로 가는 이동(뒤로 가기 포함)을 붙잡고 저장·버리기·계속을 묻습니다. 그래서 라우터는 데이터 라우터(`main.tsx` 의 `createBrowserRouter`)입니다. 새로 고침·탭 닫기는 `useDecorMode` 의 `beforeunload` 가 맡습니다.
- 충돌체와 NPC 의 감상 자리는 저장된 배치(액자·가구)를 따릅니다. 꾸미는 동안에는 NPC 를 숨기고(D-097), 저장하면 새 배치의 자리로 다시 계산됩니다 (5.7).

#### 가구·소품 (D-092~D-097)

```
packages/shared/furniture.ts  FURNITURE_SPECS(카탈로그) · checkFurniture · validateFurniture · featuresWithFurniture
        │                                  (벽·기본 가구·출입구·감상 공간·겹침·통로 0.8m·15개)
        ▼
store.decor { draft.furniture, placing(미리 보기), furnitureSelected, furnitureDrag, furnitureIssue }
        │  game/decorate.ts: newFurnitureAt · putFurniture · removeFurniture · rotated/moved/recoloredFurniture
        ▼
GalleryScene → three/FurnitureLayer (종류 × 갈래 InstancedMesh, 미리 보기, 바닥 테두리, 조명 빛 번짐)
             → FurnitureDragger (바닥 평면 광선 → dragFurnitureTo)
             → buildGalleryLayout(…, furniture): 충돌체 · 가구 둘레 지점 · 앉는 자리 → Player · NpcCrowd
```

- 저장 형식: `layout_data.furniture = { version: 1, items: [{ id, type, x, z, rotation, variant? }] }`. 화면(`layoutRequestOf`)은 가구를 바꿨을 때만 `furniture` 를 보냅니다. 서버는 받은 목록 전체와 그때의 액자 배치로 `validateFurniture` 를 돌립니다.
- 가구가 바뀔 때마다 `store` 의 `withDraft` 가 `decor.features` 에 가구의 점유 영역(`floorItems`)을 넣어, 액자 옮기기·"여기에 걸기"가 가구 앞을 피합니다 (D-094).
- 모델(`three/furnitureModels.ts`)은 종류마다 base(정점 색)·tint(정점 명암 × 인스턴스 색)·glow(조명을 받지 않는 갓) 지오메트리를 합쳐 두고, 장면 안에서 쓰는 곳이 있는 동안만 참조 수로 유지한 뒤 dispose 합니다. 재질은 `FurnitureLayer` 하나가 만들어 모든 종류에 줍니다.
- 꾸미는 동안에는 NPC 를 그리지 않고(`NpcCrowd` 를 내림), 관람 모드로 돌아오면 저장된 가구 기준의 배치로 다시 시작합니다.

### 5.6 캐릭터

플레이어와 NPC 모두 `CharacterCrowd` 가 같은 모델과 같은 애니메이션으로 그립니다.

- **모델** (`three/avatarGeometry.ts`): 외부 파일 없이 코드로 만듭니다. 관절 단위 조각 8종 — 머리(얼굴 포함), 속눈썹, 짧은 머리, 긴 머리, 몸통(후드티), 팔, 허벅지, 정강이+신발 — 을 각각 지오메트리 하나로 합쳐 두고 조각마다 InstancedMesh 하나로 그립니다. 인원과 무관하게 드로우콜은 무리당 8번입니다.
- **색**: 한 조각에 여러 색이 섞여 있으므로 정점마다 "고정색 / 인스턴스 색 A / 인스턴스 색 B" 와 밝힘 정도를 적어 두고(`aMix`), 캐릭터마다 A·B 를 넣습니다 (예: 정강이 조각의 A = 바지, B = 신발). 재질은 모든 조각이 하나를 함께 씁니다 (D-043).
- **외형 값**: `AvatarCustomization` = 체형, 헤어스타일, 색 4가지. 체형은 조각의 배율(어깨 폭, 팔다리 굵기)과 속눈썹 유무로, 헤어스타일은 어느 머리카락 조각을 그릴지로 반영합니다. 전부 인스턴스별 값이라 모델을 다시 만들지 않고 다른 캐릭터에 영향도 없습니다.
- **애니메이션**: 매 프레임 캐릭터마다 뿌리 → 몸통 → 머리·팔, 뿌리 → 허벅지 → 정강이 순으로 행렬을 계산합니다. 대기(호흡, 고개·팔의 작은 움직임)와 걷기(팔다리 교차, 무릎 접힘, 골반 오르내림, 어깨 비틀림)를 걸음 세기(`stride`)로 섞습니다. 걸음 수와 크기는 이동 속도에서 계산합니다 (`game/gait.ts`). 선택 값으로 앉은 정도(`sit`, `seatY`), 고개 방향(`headYaw`, `headPitch`), 나타난 정도(`fade` — 재질이 화면의 점을 솎아 옅게 그림)를 받습니다. 지금은 NPC 만 씁니다.
- **비용 줄이기** (D-046): 화면 밖은 계산 생략, 먼 캐릭터는 팔다리 애니메이션 생략, 쓰지 않는 헤어스타일·속눈썹은 그리지 않음, 그림자 조각 제한, 품질에 따라 NPC 그림자 단순화와 NPC 수 축소.
- 꾸미기 화면의 미리보기(`ui/AvatarPreview.tsx`)는 작은 캔버스에 같은 `CharacterCrowd` 를 그립니다.

### 5.7 NPC 관람객 (D-085~D-090)

지금 보고 있는 장면의 NPC 만 브라우저에서 시뮬레이션합니다. 서버는 관여하지 않고 LLM 도 쓰지 않습니다.

```
game/layouts/*  ── SceneLayout { kind, waypoints, spots, keepClear, colliders, bounds }
                        │  spots: view(작품) · look(건물·창) · rest(분수) · sit(벤치) · door · gate
                        ▼
game/npc/nav.ts ── NavGraph: 지점 그래프 + 자리 → 가장 짧은 길 → 곧게 지르기 → 오른쪽으로 비켜 걷기
                        ▼
game/npc/npcSim.ts ── NpcSim.update(dt, 플레이어 위치): 계획(plan) → WALK → 자리의 행동 → IDLE → …
                        ▼
three/NpcCrowd.tsx ── CharacterCrowd(위치·자세·옅어짐). 이름표는 그리지 않음 (개발 모드 ?npcLabels 에서만 "이름 · NPC")
```

- **자리** (`NpcSpot`): 배치 모듈이 만듭니다. `(x, z)` 는 서는 곳, `face` 는 바라보는 곳, `inner` 는 앉는 곳(벤치) 또는 문 안쪽, `group` 은 같은 대상의 묶음(같은 작품의 좌우 자리, 같은 건물의 문과 구경 자리). `keepClear` 는 멈춰 서지 않는 곳(안내판 앞, 플레이어가 들어서는 자리, 전시관에서는 작품마다 한가운데 앞)입니다.
- **길 찾기** (`NavGraph`): 야외는 배치가 정한 지점 사이의 길을 그대로 쓰고 자리를 곧게 갈 수 있는 가까운 지점 셋에 붙입니다. 전시관은 방이 작고 자리가 액자 배치에 따라 달라지므로 서로 곧게 갈 수 있는 모든 쌍을 잇습니다. 다른 자리나 `keepClear` 를 거치는 길에는 비용을 더해 통로를 고르게 합니다. 길은 계획을 세울 때 한 번만 찾습니다.
- **상태**: IDLE(잠깐 서 있음 → 다음 계획) · WALK · LOOK_AROUND(고개와 몸을 돌려 둘러봄) · LOOK_AT_ART(작품·건물을 봄) · REST(분수 앞) · SIT(앉기 → 머물기 → 일어서기) · ENTER(문 안쪽으로 걸어가며 옅어짐) · AWAY(장면에 없음) · EXIT(문 안쪽에서 걸어 나옴).
- **계획**: 마을은 무게를 둔 추첨(산책·건물 구경·분수·벤치·둘러보기·입장·다른 거리)에 NPC 의 성격을 곱하고, 전시관은 "아직 보지 않은 작품 가운데 가까운 것"을 고르다가 볼 만큼(2~6점, NPC 마다 다름) 보면 문으로 갑니다. 자리는 한 명만 잡습니다(`reserved`). 플레이어가 서 있는 자리는 고르지 않고, 가던 자리에 플레이어가 서면 포기합니다.
- **걷기**: 길의 점을 차례로 따라가고 충돌 계산을 하지 않습니다. 가까운 캐릭터(플레이어 포함)가 있으면 옆으로 비키고, 그렇게 길에서 벗어난 구간에서만 `resolveMovement` 로 장애물을 피합니다.
- **전시관의 감상 자리** (`artViewSpots`, D-087): 5.3 의 감상 자리(액자 한가운데 앞)는 플레이어의 것이고, NPC 는 같은 거리에서 명패 폭 바깥 좌우에 섭니다. 가구·모서리·문 앞 통로·다른 작품의 명패를 읽는 시선(`blocksPlaqueView`)에 걸리는 쪽은 만들지 않습니다. 배치가 바뀌면 `NpcSim.setStage` 가 길과 자리를 새로 만들고 NPC 는 서 있던 곳에서 이어서 움직입니다.
- **입장·퇴장** (D-088): 마을에서는 들어간 NPC 가 같은 문으로 돌아오고, 전시관에서는 나간 NPC 가 이름·외형·성격을 다시 받아 새 관람객으로 들어옵니다. 모든 전시관의 안을 따로 돌리지 않습니다.
- **그리기**: `NpcCrowd` 가 매 프레임 `far`(카메라 뒤이거나 캐릭터 세부 표시 거리 밖)를 정해 주면 시뮬레이션은 그런 NPC 를 4프레임에 한 번, 밀린 시간만큼 갱신합니다. 이름표는 그리지 않습니다 (D-119). 개발용 이름표(`?npcLabels`)를 켰을 때만 이름마다 텍스처 하나를 만들어 두고 장면을 떠날 때 버립니다.
- **실제 접속자와의 구분** (D-089, D-119): NPC 는 `actor: 'npc'` 이고 접속자 수에 넣지 않으며 서버로 보내지 않습니다. 머리 위에 이름표를 그리지 않습니다 — 이름표는 실제 사람의 것이라, 나중에 다른 접속자가 보이게 되면 이름표가 있는 쪽이 사람입니다. NPC 의 `name` 은 식별용 값일 뿐 화면에 나오지 않고(개발 모드 `?npcLabels` 에서만 "이름 · NPC"), 회원의 별명·공개 ID 와 같은 자리에 쓰지 않습니다. 설정 패널에 관람객 캐릭터가 실제 접속자가 아니라는 안내가 있습니다.

### 5.8 그래픽

| 공간 | 방향 |
| --- | --- |
| 야외 | 둥글고 부드러운 "Cozy Stylized". 그라데이션 하늘, 설산, 둥근 구름과 나무, 벚나무, 둥근 돌 화단과 꽃밭, 분홍빛 돌바닥, 3단 분수, 깃발 가로등, 파스텔 벽·주제색 지붕·아치 문·줄무늬 차양의 건물 |
| 실내 | 사진 기반 재질(CC0)과 조명 연출. 레일 조명과 스포트라이트, 천장보, 벽·바닥의 빛, 반사 바닥, 화분, 원목 벤치. 테마에 따라 아치 창, 목재 패널, 허리 패널, 벽등, 샹들리에 |

내부 테마 7종은 `scenes/galleryThemes.ts` 의 설정값입니다: 우드 갤러리(새 전시관의 기본), 화이트 갤러리, 클래식 갤러리, 다크 로프트, 콘크리트 모던, 세이지 살롱, 브릭 스튜디오.

야외의 색과 밝기는 `game/environment.ts` 의 시간대·계절 설정에서 가져옵니다 (`useEnvironment()`). 하늘, 안개, 햇빛, 간접광, 구름, 가로등 빛, 잔디·잎·꽃 색, 흩날리는 조각, 산 색이 여기에 있습니다. 지금은 낮·봄으로 고정입니다 (D-047). 톤 매핑은 Neutral 입니다 (D-049).

건물 정면의 세부는 재질별로 합친 지오메트리 5개로 그리고 건물 양식별로 한 번만 만들어 공유합니다 (D-050).

### 5.9 품질 단계와 성능

| | 낮음 | 보통 | 높음 |
| --- | --- | --- | --- |
| 해상도 배율 상한 | 1.25 | 1.5 | 2 |
| 안티앨리어싱 | 끔 | 켬 | 켬 |
| 그림자 맵 | 없음 (발밑 둥근 그림자) | 1024 | 2048 |
| 전시관 바닥 반사 | 끔 | 끔 | 켬 |
| 사진 재질 텍스처 | 끔 (코드로 그린 무늬) | 켬 | 켬 |
| 실내 점광원 | 없음 | 3개 | 3개 |
| 건물 세부 표시 거리 | 30m | 40m | 48m |
| 캐릭터 애니메이션 거리 (이보다 먼 NPC 는 드문드문 갱신) | 18m | 26m | 30m |
| 배경 나무·꽃 | 55% | 80% | 100% |
| NPC 수 (광장 · 거리 · 전시관) | 8 · 4 · 1~2 | 12 · 6 · 1~3 | 14 · 7 · 1~4 |
| NPC 그림자 | 발밑 둥근 그림자 | 발밑 둥근 그림자 | 그림자 맵 |
| 흩날리는 꽃잎 | 없음 | 있음 | 있음 |

기본값은 터치 기기 낮음, 코어 4개 이하이거나 메모리 4GB 이하인 PC 는 보통, 그 외 높음이며 설정에서 바꿀 수 있습니다. 프레임이 계속 떨어지면 해상도 배율을 1로 낮춥니다. 특정 프레임을 보장하지는 않습니다.

| 기법 | 구현 |
| --- | --- |
| InstancedMesh | 캐릭터 전원(조각 8종), 나무·가로등(빛 번짐·깃발 포함)·벤치·꽃·화단, 구름, 분수 물줄기, 꽃잎, 실내의 보·기둥·패널·몰딩·레일·조명 기구·빛 웅덩이·화분 |
| 병합 | 설산과 언덕 전체, 분수의 돌·수면·물막, 건물 정면의 세부(재질별 5개), 캐릭터 조각, 화분 |
| 리소스 재사용 | 무늬·사진 텍스처를 (종류, 반복)별로 한 번만 만들어 전 장면에서 공유 |
| 텍스처 크기 제한 | 작품 1024px, 건물 외벽의 대표 이미지 512px, 사진 재질 1024px |
| 거리 기반 상세도 | 건물 세부, 캐릭터 애니메이션·이름표, 가까운 나무와 먼 나무의 잎 덩어리 |
| 화면 밖 생략 | 화면 밖 캐릭터의 행렬 계산을 건너뛰고 숨김 |
| 지연 로딩 | 전시관 내부·작품·사진 재질은 입장할 때 로드. 관리자 화면 코드(31KB)는 `/admin` 에서만 |
| 그림자 제한 | 그림자를 만드는 조명은 장면당 1개. 캐릭터는 일부 조각만, 꽃·건물 소품은 그림자를 드리우지 않음 |
| 해제 | 장면 교체 시 dispose |

측정값은 [PROGRESS.md](PROGRESS.md) 에 있습니다.

### 5.10 좋아요·댓글·방명록 (0.12.0, D-112~D-120)

```
packages/shared/src/social.ts   COMMENT_RULES(길이·한도) · normalizeCommentBody · commentIssue · DTO · 신고 사유
apps/api/src/social.ts          requireArtworkTarget(볼 수 있는 작품인지) · artworkSocial · setLike · listComments · createComment · deleteComment · reportComment
apps/api/src/routes/social.ts   /api/artworks/:id/social·like·comments, /api/galleries/:id/guestbook, /api/comments/:id(+reports)
apps/api/src/admin.ts           listAdminComments · moderateComment · listCommentReports · updateCommentReport
apps/web/src/ui/Social.tsx      ArtworkStats(하트·말풍선·눈) · CommentThread(목록·더 보기·쓰기·지우기·신고) · useKeyboardInset
```

- **권한이 지나는 곳은 둘**: 작품은 `requireArtworkTarget`(전시관 `canView` + 작품 정상 공개, 주인만 예외), 전시관은 `requireViewableGallery`. 좋아요·댓글·방명록의 읽기와 쓰기가 모두 여기를 지납니다.
- **수는 세어서 얻습니다**: 좋아요 수·댓글 수를 적어 두는 열이 없습니다. `GET /artworks/:id/social` 이 질의 한 번으로 좋아요·댓글·조회 수와 내가 눌렀는지를 줍니다.
- **화면**: 작품 상세(확대 보기)에 하트·말풍선·눈과 수만 보이고, 말풍선을 눌러야 댓글 패널이 열립니다 — 넓은 화면은 작품 오른쪽, 900px 이하는 아래에서 올라오는 시트. 방명록은 전시관 안에서 메뉴에 생기는 "방명록" 패널. 둘 다 `CommentThread` 하나를 씁니다. 3D 장면에는 아무것도 더하지 않습니다(드로우콜·삼각형 변화 없음).
- **조회 수 읽는 순서**: 확대 이벤트(`artwork_expand`)의 답을 받은 뒤에 `social` 을 읽어, 방금 연 것까지 조회 수에 담깁니다.
- **입력과 캐릭터 조작**: 입력창은 TEXTAREA 라 `game/controls.ts` 의 `isTyping` 이 이동·E·방향키 단축키를 넘기고, 확대 보기·패널이 열린 동안 `input.locked` 로 이동이 잠겨 있습니다.
- **화면 키보드**: `useKeyboardInset` 이 `visualViewport` 로 키보드가 가린 높이를 CSS 변수 `--kb` 에 넣고, 확대 보기·패널·댓글 시트가 그만큼 위에서 끝납니다.

### 5.11 영상 작품 — YouTube 임베드 (0.13.0, D-121~D-127)

```
packages/shared/src/media.ts      ARTWORK_KINDS · parseYouTubeVideoId(주소 → 영상 ID) · youtubeEmbedUrl/ThumbUrl/WatchUrl · VIDEO_ASPECT · 플레이어 오류 → 안내
apps/api/src/lib/youtube.ts       createYouTubeLookup: oEmbed 로 "있는지·퍼갈 수 있는지" 확인 (앱에는 videos 함수로 주입, 테스트에서는 바꿔 끼움)
apps/api/src/routes/galleries.ts  POST /:id/artworks — multipart 는 사진, JSON 은 영상. 둘 다 insertArtwork(한도·자리·배치)
apps/api/src/routes/videos.ts     GET /api/videos/youtube/lookup (등록 화면의 미리 확인)
apps/api/src/analytics.ts         recordVideoPlay → artwork_daily_stats.plays
apps/web/src/three/useImageTexture.ts  useFrameTexture(…, videoId): 썸네일 320×180 ↔ 가까이 1280×720
apps/web/src/scenes/GalleryScene.tsx   ArtFrame: 영상이면 16:9 고정 + 재생 표시 판 (playBadgeTexture)
apps/web/src/ui/VideoPlayer.tsx   감상 패널의 플레이어: iframe 하나, IFrame API 로 재생 시작·오류만 듣기, 정리
apps/web/src/ui/Lightbox.tsx      영상이면 <img> 자리에 VideoPlayer, 출처·권리 안내, video_play 보고
apps/web/src/ui/AccountPanel.tsx  작품 올리기: 사진 / YouTube 영상 (VideoForm)
```

- **데이터**: 작품 한 행이 유형(`kind`)과 그 유형의 원본(`image_path` 또는 `video_id`)을 갖고 DB 의 check 가 어긋난 조합을 막습니다. 배치(`layout_data`)는 작품 ID 만 가리키므로 유형을 모릅니다 — 액자 크기 4종·겹침·문·창·가구 규칙이 그대로 적용됩니다.
- **3D 에는 iframe 이 없습니다**: 벽의 영상 액자는 사진 액자와 같은 메시에 썸네일 텍스처, 그리고 재생 표시 판 하나(+드로우콜 1)입니다. 전시관에 들어와 돌아다니는 동안 브라우저는 `i.ytimg.com` 의 썸네일만 받고 `youtube.com` 의 스크립트·플레이어는 받지 않습니다.
- **플레이어의 수명**: 패널을 열 때 iframe 을 만들고(자동 재생 없음), 처음 한 번 IFrame API 스크립트를 받습니다. 닫기·다른 작품으로 넘기기·장면 이동(`App.tsx` 가 경로가 바뀌면 확대 보기를 닫음)에서 `stopVideo` → `destroy` → iframe 제거. 모듈에 "지금 떠 있는 플레이어의 정리 함수" 하나를 두어 둘이 동시에 있을 수 없습니다.
- **권한과 숨김**: 영상 ID 는 `loadGalleries(where, viewer)` 가 만드는 응답에만 실립니다. 숨긴 영상은 주인이 아닌 사람의 응답에 없으므로 장면·패널·소셜·이벤트가 한꺼번에 막힙니다 (썸네일은 우리 서버를 지나지 않아 파일 라우트로는 막을 수 없습니다).
- **배포할 때**: 플레이어는 어느 사이트에서 임베드했는지(Referer)를 요구합니다. HTML 을 주는 서버가 `Referrer-Policy: no-referrer` 를 보내면 오류 153 이 납니다 — `strict-origin-when-cross-origin`(브라우저 기본값)으로 둡니다. CSP 를 넣게 되면 `frame-src https://www.youtube-nocookie.com`, `script-src https://www.youtube.com`, `img-src https://i.ytimg.com` 을 허용해야 합니다.

### 5.12 실시간 멀티플레이 (0.14.0 전시관, 0.15.0 광장·거리, 0.15.1 안정성, D-129~D-146)

```
브라우저 A ──WebSocket /api/realtime (탭마다 하나)──┐
브라우저 B ──────────────────────────────────────┤  apps/api 프로세스 (HTTP 서버와 같은 포트)
   enter {room} → welcome | denied                │   realtime/socket.ts  연결 받기(Origin · 세션 쿠키 · 주소별 한도), 입장마다 권한 확인
   move → (100ms 틱) → state                      │   realtime/hub.ts     Room(광장 · 거리 배정 · 전시관) × 방(인스턴스) → 들어온 연결들, 중계
                                                  │   realtime/hooks.ts   세션·전시관이 바뀌었음을 알리는 훅 (라우트 → 실시간)
                                                  └─  (DB 는 입장할 때와 60초마다의 세션·전시관·거리 배정 확인에만)

packages/shared/src/realtime.ts   규칙(REALTIME_RULES) · Room(RoomTarget) · 메시지와 검증(parseClientMessage) · 이동 제한(limitMove) · 보간(MotionTrack) · 따라가기(followPose)
packages/shared/src/spaces.ts     장면의 공간(SceneSpace) · 안으로 밀기(settleInSpace) · 입장 자리(pickSpawn)
packages/shared/src/collision.ts  충돌 풀이 (웹의 이동과 서버의 검증이 같은 함수)
apps/api/src/realtime/hub.ts      Room·방 상태와 규칙. 전송 수단·DB 를 모른다 (Transport = send·close 두 함수)
apps/api/src/realtime/socket.ts   ws 서버: upgrade 확인, 입장 권한(authorize), 심장 박동, 틱·재확인 타이머
apps/web/src/net/presence.ts      연결 하나(모듈) · Room 바꾸기(setRoom, usePresenceRoom) · 연결 살피기와 다시 잇기 · 보내기 · 받은 움직임 쌓기. usePresence(상태·인원·방 번호·느림)
apps/web/src/data/roomEvents.ts   서버가 Room 에 대해 알려 온 것(볼 수 없게 된 전시관 · 내용이 바뀐 전시관 · 받지 않는 거리 배정)을 화면의 자료에 반영
apps/web/src/three/RemotePlayers.tsx  다른 사용자 그리기: CharacterCrowd + 이름표 스프라이트, 보간·걸음·나타남, 표시 인원 제한
apps/web/src/game/playerState.ts  playerPosition · playerMotion · playerWarp(서버가 정한 자리로 옮기기) · playerPlaced(시작 자리에 놓였는지)
apps/api/scripts/realtime-bots.mjs  확인용 봇 (npm run rt:bots)
```

- **Room** (D-139, D-141): 메인 광장(`plaza`), 주제별 전시 거리(`street:<거리 배정 ID>`), 전시관(`gallery:<ID>`). 거리의 Room 이 배정 ID 라서 같은 Room 의 사람은 같은 건물을 봅니다 — 6시간 경계를 넘긴 사람은 보던 배정의 Room 에 남고 새로 온 사람은 새 배정의 Room 에 들어갑니다(서버는 지금·바로 앞 기간의 저장된 배정만 받음). 한 Room 은 30명에서 다음 방으로 나뉩니다(D-142). 사람이 없는 방은 바로 없어집니다.
- **연결 하나, Room 만 바꾸기** (D-141): 장면 컴포넌트가 `usePresenceRoom(room)` 으로 "여기에 있다"를 알립니다. `presence` 는 연결이 없으면 맺고, 있으면 같은 연결에 `enter` 를 보냅니다(서버는 앞의 Room 에서 바로 뺌). 장면이 바뀌는 사이의 `leave` 는 한 박자 미뤄 다음 장면의 `enter` 가 대신하게 합니다. 입장은 내 캐릭터가 그 장면의 시작 자리에 놓인 뒤(`playerPlaced`)에 보냅니다. 답은 요청 번호(`seq`)로 짝을 맞춰, 그사이 다른 곳으로 갔으면 버립니다.
- **권한은 들어갈 때마다 서버가 봅니다** (D-131, D-137, D-141): 회원이면 세션이 살아 있는지, 전시관이면 `canView`, 거리면 배정이 저장된 지금·앞 기간의 것인지. 로그아웃·로그인·비밀번호 변경·재설정은 라우트가 `realtimeHooks` 를 불러 끝난 세션의 연결을 닫고, 훅이 불리지 않는 변화(만료·삭제)는 60초마다의 재확인이 정리합니다. 브라우저는 `session` 으로 닫히면 지금의 쿠키로 바로 다시 잇습니다.
- **신원은 서버가 정합니다** (D-130): 연결을 받을 때 세션 쿠키로 회원을 찾고, 없으면 손님 이름을 붙입니다. 클라이언트 메시지에서 읽는 것은 Room·외형·위치뿐입니다. 다른 사람에게는 Room 에 들어올 때마다 새로 만든 ID 가 갑니다.
- **입장 자리** (D-138): 브라우저가 서려는 자리를 보내면 허브가 `pickSpawn` 으로 다른 사람과 0.95m 이상 떨어진 걸을 수 있는 자리를 골라 돌려주고, 브라우저는 `playerWarp` 로 내 캐릭터를 옮깁니다.
- **이동 검증** (D-140): 허브는 Room 마다 `SceneSpace` 를 들고 `limitMove(space, 이전, 다음, 지난 시간)` 으로 속도를 제한한 뒤 장애물 밖으로 밉니다. 전시관의 공간은 입장할 때 DB 의 가구 배치로 만들고, 주인이 가구를 저장하면 `galleryChanged` 훅으로 갱신합니다.
- **보내는 쪽**: `Player` 가 매 프레임 `playerPosition`·`playerMotion` 을 적고, `presence` 의 타이머가 100ms 마다 읽어 달라졌을 때만 보냅니다. 서 있으면 아무것도 보내지 않습니다. 탭이 가려지면(3D 루프가 멈춤) 서 있는 것으로 알립니다.
- **받는 쪽** (D-132, D-143): `state` 의 위치를 사람마다 `MotionTrack` 에 쌓고(React 상태 아님), `RemotePlayers` 가 매 프레임 "서버 시각 − 200ms" 의 모습을 물어 그리는 자리가 그것을 따라가게 합니다(`followPose` — 몰려온 메시지에도 튀지 않음). 캐릭터는 내 캐릭터·NPC 와 같은 인스턴스 메시라 인원과 무관하게 드로우콜이 같고, 이름표만 보이는 사람에 하나씩 듭니다. 품질 단계에 따라 가까운 순서로 8·16·30명까지만 그립니다(D-142). 화면(React)은 사람이 들어오고 나갈 때만 다시 그려집니다.
- **NPC 와의 관계** (D-136): NPC 는 여전히 `NpcSim` 이 이 브라우저에서만 돌립니다(광장·거리·전시관 모두). `RemotePlayers` 가 그려진 자리를 `remotePoints` 에 적어 두면 `NpcCrowd` 가 `sim.update(dt, player, remotePoints)` 로 넘겨 NPC 가 실제 사용자도 비켜 걷습니다. 서버는 NPC 를 모르고 인원 표시에도 없습니다.
- **끊김** (D-143, D-145): 끊기면(닫힘 알림, 또는 살펴보니 죽어 있음) 1·2·4·8·15·15초(±15%) 간격으로 다시 잇고 있던 Room 으로 돌아갑니다(새 ID 를 받고, 서버는 같은 회원·같은 탭의 이전 입장을 정리해 한 사람이 둘로 보이지 않음). 두 번 넘게 실패하면 화면에 안내를 띄우고, 여섯 번 안 되면 `failed`("다시 연결" 버튼, 그 뒤로는 60초에 한 번 + 네트워크·탭·서버가 돌아왔을 때 `kickPresence`). 다른 탭에 밀려났으면(`replaced`) 다시 들어가지 않고 "여기서 다시 보기"를 줍니다.
- **볼 수 없게 된 전시관** (0.15.1, D-144): 공개 범위가 바뀌거나 지워지면 라우트가 `realtimeHooks.galleryChanged` 를 부르고, 허브가 그 Room 의 사람을 다시 확인해 볼 수 없게 된 사람에게 `denied {seq, reason: 'gone', room}` 을 보냅니다. `presence` 는 번호와 Room 이름이 지금 있으려는 곳과 같을 때만 따르고(`deniedApplies`), 듣는 쪽(`data/roomEvents.ts`)에 알립니다 → `revokeGallery` 가 전시관을 목록에서 빼고 `store.galleryLost` 가 확대 보기·영상 플레이어·방명록·안내·꾸미기를 닫고 `lostGalleries` 에 적습니다 → `App` 의 경로가 `revoked` 가 되어 `GalleryScene` 이 내려가고(텍스처 해제, Room 에서 나옴) 안내 화면이 뜹니다. 표시는 그 주소에 있는 동안만 두고, 다른 곳으로 갔다 오면 서버에 새로 묻습니다. 작품 하나가 숨겨지거나 지워진 경우는 `galleryContentChanged` → `refresh {room}` → `recheckGallery` 가 전시관을 자기 권한으로 다시 받아 벽과 확대 보기를 맞춥니다. **막는 것은 서버입니다**(`canView`·`loadGalleries`·파일 라우트) — 브라우저 쪽은 이미 그려 둔 것을 치울 뿐입니다. 입장 확인 중에 권한이 바뀌는 틈은 `socket.ts` 의 `accessEpoch` 로 닫습니다(바뀌었으면 다시 확인).
- **연결 살피기** (0.15.1, D-145): 두 방향이 따로입니다. 서버 → 브라우저는 프로토콜의 ping 프레임(20초, 답이 없으면 끊음 — 반쯤 끊긴 연결이 Room 에 남지 않게). 브라우저 → 서버는 메시지 `ping`/`pong` — 브라우저의 WebSocket API 로는 ping 프레임을 보낼 수도 볼 수도 없기 때문입니다. `presence` 는 연결마다 `LinkMonitor`(`packages/shared`, 시각을 밖에서 받는 순수 클래스)를 두고 1초마다 살핍니다: 4초 조용하면 묻고, 8초면 `lagging`, 16초면 그 연결을 놓고(핸들러·타이머를 떼고 `close()` — 닫힘을 기다리지 않음) 다시 잇습니다. 타이머는 모두 `timers` 한 객체에 두어 같은 것을 두 번 걸지 않고 `__rt.debug()` 로 볼 수 있습니다.
- **거리 배정의 경계** (D-139, D-146): 허브는 Room 을 시간으로 없애지 않습니다 — 마지막 사람이 나가거나 끊길 때만. 60초 재확인은 세션과 전시관만 봅니다. 그래서 거리에 있던 사람은 기간이 여러 번 바뀌어도 보던 배정의 Room 에 남고, 옛 배정으로 새로 들어오는 것만 `authorize` 가 막습니다. 시각은 `attachRealtime(server, { now })` 로 넣을 수 있어 테스트가 경계를 기다리지 않고 넘깁니다.
- **여러 서버로 나눌 때**: 허브의 Room 상태와 중계를 공용 저장소·발행/구독으로 옮기면 되고 클라이언트의 메시지는 그대로입니다 (지금은 서버 한 대, Redis 없음).
- **한계**: 서버가 아는 장애물은 큰 것뿐입니다(작은 소품은 웹에서만 막음). 사람끼리는 통과합니다. 방(인스턴스)을 고르거나 합치지 않습니다. 볼 수 없게 된 전시관은 화면에서 내리지만 이미 내려받아 그렸던 것(브라우저 메모리, 화면 캡처)과 YouTube 가 직접 주는 영상 썸네일까지 되돌릴 수는 없습니다. 전시관 주인이 꾸미기를 저장해도 들어와 있는 방문자의 화면은 새로 고칠 때까지 그대로입니다(가구의 서버 쪽 장애물만 바로 바뀜).

### 5.13 친구·따라가기·초대·Room 채팅 (0.16.0, D-147~D-156)

설계 전체는 [FRIENDS_CHAT.md](FRIENDS_CHAT.md).

- **어디에 있나**: 규칙·DTO 는 `packages/shared/src/friends.ts`(친구·초대·입장권·오류 코드)와 `chat.ts`(채팅 한도·다듬기·신고 사유·이용 제한 기간). API 는 `apps/api/src/friends.ts`(친구·차단·공개 설정·따라가기·초대)와 `chatModeration.ts`(채팅 신고·관리자 처리·이용 제한·증거 정리), 라우트 `routes/friends.ts`(`/api` 에 붙고 미들웨어는 라우트마다), 관리자 라우트는 `routes/admin.ts`. 실시간은 기존 `realtime/hub.ts`(입장권·초대·채팅·회원 상태)와 `socket.ts`(연결을 받을 때 차단·제한을 읽음, `memberStateOf`). 웹은 `data/friends.ts`(친구 목록·초대·따라가기 이동)·`data/chat.ts`(채널의 글, 안 읽은 수)·`net/presence.ts`(입장권·`prefer`·채팅 보내기·알림 전달)·`ui/Friends.tsx`·`ui/Chat.tsx`, 관리 화면은 `admin/AdminApp.tsx` 의 "채팅 신고" 탭·"이용 제한".
- **서버 메모리에만 있는 것**: 접속 상태(연결), 입장권(30초), 초대(2분), 채널마다 최근 채팅 100개(15분, 서버 전체 2만 개까지)와 받은 회원 목록. 서버를 다시 켜면 사라지고 브라우저가 다시 이으면 온라인이 됩니다. DB 에 있는 것은 친구·차단·공개 설정·신고·제한뿐입니다.
- **정확한 채널**: Room 은 여전히 `<이름>#<인스턴스>` 입니다. 따라가기는 서버가 친구가 있는 인스턴스를 찾아 입장권을 만들고, 입장(`enter.ticket`)은 그 인스턴스에만 들어갑니다(`moved`·`full`·`expired` 면 거절, 다른 인스턴스를 고르지 않음). 입장권이 잡은 자리는 `roomWithSpace` 가 빈 자리로 세지 않습니다. 다시 들어갈 때의 `prefer` 는 "있고 자리가 있으면" 만 따르는 힌트입니다. 브라우저는 입장권을 그 Room 의 입장에만 붙이고(다른 Room 의 입장에서는 버리지 않음) 만료는 서버가 판단합니다. 거리는 Room 이 `street:<배정 ID>` 라서, 친구를 따라 받은 배정을 들어갈 때까지 붙들어 둡니다(`data/streets.ts` 의 `pinStreet`·`pinnedUntil`) — 앞 기간의 배정에 남아 있는 친구와 같은 Room 에 들어가기 위해서입니다 (0.16.1, D-157).
- **채팅 경로**: 이동(`move`)은 방의 100ms 틱으로 묶고, 채팅은 받은 즉시 그 인스턴스의 다른 사람에게 보냅니다(차단 관계면 빼고). 웹은 채팅을 React 상태(`useChat`)에 넣지만 그 상태를 읽는 것은 채팅 창뿐이라 3D 장면은 다시 그려지지 않습니다. 다른 사람의 움직임은 여전히 모듈 객체(`remotePlayers`)입니다.
- **권한**: 들어갈 권한은 따라가기·초대를 받을 때와 실제로 들어갈 때(`authorize`) 두 번 봅니다. 친구라서 생기는 권한은 없습니다 — 위치 공유는 광장·거리·전체 공개 전시관만 알리고(D-154), 비공개 전시관은 초대할 수 없습니다.

## 6. 앞으로

- 실시간 다음 단계: 감정 표현, 1:1 메시지, 접속 상태의 실시간 갱신, 여러 서버로 나누기(허브의 Room·입장권·초대·채팅 기록을 공용 저장소로). 광장·거리·전시관의 접속과 이동 동기화는 5.12절, 친구·채팅은 5.13절. 프로토콜은 [API.md](API.md).
- 배포: DB 는 PostgreSQL 유지, 이미지는 `Storage` 구현 교체. 비용 검토는 [AWS_COST.md](AWS_COST.md) (DB 선택이 바뀌어 다시 계산해야 함).
