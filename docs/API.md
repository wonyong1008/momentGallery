# API 명세

최종 수정: 2026-11-21 (0.15.0). `apps/api` 에 구현되어 있고 통합 테스트(`apps/api/test`)로 검증됩니다.

## 공통

- 기본 경로 `/api`, JSON, UTF-8. 로컬 주소 `http://127.0.0.1:8787`. 웹 개발 서버(5173)가 `/api` 를 이쪽으로 넘겨주므로 브라우저에서는 같은 출처입니다.
- **인증**: 로그인하면 세션 쿠키 `gt_session` 을 받습니다 (HttpOnly, SameSite=Lax, Path=/, 30일, 운영 환경에서는 Secure). 남은 수명이 절반 아래로 내려가면 자동으로 연장됩니다. 아래 표에서 🔒 는 로그인 필요. 전시관·작품을 만들고 고치는 요청은 이메일 인증까지 필요합니다 (아래 "이메일 인증").
- **CSRF**: `POST·PUT·PATCH·DELETE` 요청에 `Origin` 헤더가 있으면 `WEB_ORIGIN` 목록에 있어야 합니다. 아니면 403. CORS 는 켜져 있지 않습니다.
- **본문 크기**: JSON 은 64KB, 이미지 업로드는 8MB 까지.
- **오류 형식**: `{ "error": { "code": "…", "message": "한국어 설명" } }`

| 코드 | 상태 | 뜻 |
| --- | --- | --- |
| `BAD_REQUEST` | 400 | 입력값이 올바르지 않음 (현재 비밀번호가 틀린 경우 포함) |
| `INVALID_TOKEN` | 400 | 재설정·인증 링크가 만료됐거나 이미 사용됨 |
| `UNAUTHORIZED` | 401 | 로그인 필요 |
| `INVALID_CREDENTIALS` | 401 | 이메일 또는 비밀번호가 틀림 (어느 쪽인지 구분하지 않음) |
| `FORBIDDEN` | 403 | 남의 공개 전시관·작품 수정, 허용되지 않은 출처, 관리자가 아닌 회원의 관리자 API |
| `EMAIL_NOT_VERIFIED` | 403 | 이메일 인증 전의 회원이 전시관·작품을 만들거나 고치려 함 |
| `NOT_FOUND` | 404 | 없음. **남의 비공개 전시관도 404** (존재를 드러내지 않음) |
| `EMAIL_TAKEN` | 409 | 이미 가입된 이메일 |
| `ALREADY_VERIFIED` | 409 | 이미 인증한 회원이 인증 메일을 다시 요청함 |
| `GALLERY_LIMIT` | 409 | 전시관 수 제한 초과 (지금은 회원당 1개) |
| `ARTWORK_LIMIT` | 409 | 작품 수 제한 초과 (전시관당 10점) |
| `SLOT_TAKEN` | 409 | 업로드 때 지정한 자리에 이미 작품이 있음 |
| `PAYLOAD_TOO_LARGE` | 413 | 본문·이미지가 너무 큼 |
| `UNSUPPORTED_MEDIA_TYPE` | 415 | JPEG·PNG·WebP 가 아님 (파일 내용으로 판단) |
| `ALREADY_REPORTED` | 409 | 처리 전인 같은 신고가 이미 있음 |
| `NO_CHANGE` | 409 | 관리자 조치·신고 상태가 이미 그 값임 |
| `COMMENTS_DISABLED` · `GUESTBOOK_DISABLED` | 403 | 주인이 작품 댓글(방명록)을 받지 않는 전시관에 글을 쓰려 함 |
| `DUPLICATE_COMMENT` | 409 | 같은 곳에 같은 글을 다시 쓰거나 같은 글을 여러 곳에 되풀이함 |
| `ARTWORK_UNAVAILABLE` | 409 | 숨긴 작품에 (주인이) 좋아요·댓글을 남기려 함 |
| `RATE_LIMITED` | 429 | 요청이 너무 잦음 |
| `INTERNAL` | 500 | 서버 오류 |

자료 구조(`UserDto`, `GalleryDto`, `ArtworkDto`, `AvatarCustomization`, `GalleryLayoutData`)와 허용 값(주제, 내부 테마, 외관, 외벽 색, 캐릭터 팔레트, 길이 제한)은 `packages/shared/src/index.ts` 가 기준입니다.

- **회원 ID 를 내보내지 않음 (D-103, D-164, 0.17.1)**: `GalleryDto` 에는 주인의 회원 ID(UUID) 대신 가명 `ownerKey` 만 있습니다(0.17.0 까지의 `ownerId` 는 없어짐). 같은 주인의 전시관은 같은 값이고, 회원 ID 로 되돌릴 수 없습니다.
- **접속 주소 (D-163)**: 요청 한도·WebSocket 연결 수·비회원 방문자 구분은 실제 클라이언트 주소로 셉니다. `TRUSTED_PROXIES` 에 든 프록시에서 온 요청만 `X-Forwarded-For` 를 오른쪽부터 읽고, 그 밖의 요청의 헤더는 무시합니다.

## 인증

| 메서드 · 경로 | 요청 | 응답 |
| --- | --- | --- |
| `POST /auth/signup` | `{email, password, nickname, avatar?}` | 201 `{user}` + 세션 쿠키 (`user.emailVerified` 는 false). 인증 메일을 보냄. 409 `EMAIL_TAKEN` |
| `POST /auth/login` | `{email, password}` | 200 `{user}` + 세션 쿠키. 401 `INVALID_CREDENTIALS` |
| `POST /auth/logout` | — | 204 (세션 삭제) |
| `GET /auth/session` | — | `{user}` 또는 `{user: null}` |
| `POST /auth/password-reset/request` | `{email}` | 항상 204 (가입 여부를 알려주지 않음). 가입된 주소면 30분짜리 링크를 메일로 보냄. 계정마다 시간당 3통·하루 10통 — 넘으면 메일·새 링크 없이 같은 204 (D-162) |
| `POST /auth/password-reset/confirm` | `{token, newPassword}` | 204. 그 사용자의 모든 세션이 끊기고, 이메일도 인증된 것으로 처리됨. 400 `INVALID_TOKEN` |
| `POST /auth/email-verification/confirm` | `{token}` | 204. 로그인하지 않은 브라우저에서도 됨. 400 `INVALID_TOKEN` |
| `POST /auth/email-verification/resend` 🔒 | — | 204 (새 링크 발송, 이전 링크는 무효). 409 `ALREADY_VERIFIED`, 429 |

- 비밀번호 8~128자, 별명 2~20자, 이메일은 소문자로 정규화합니다. `avatar` 는 `{bodyType, hairStyle, hairColor, topColor, pantsColor, shoesColor}` 이고 생략하면 기본 외형입니다. 색 네 가지는 팔레트 값이어야 하고, `bodyType`(`male`·`female`)과 `hairStyle`(`short`·`long`)은 생략하면 기본값으로 채우되 목록에 없는 값이면 400 입니다. 응답의 `avatar` 에는 항상 여섯 값이 모두 들어 있습니다. `UserDto` 는 `{id, email, nickname, handle, avatar, emailVerified, isAdmin, ownerKey, createdAt}` 입니다 (본인에게만). `ownerKey` 는 내 전시관의 `GalleryDto.ownerKey` 와 같은 가명입니다.
- 비밀번호는 Argon2id 해시로만 저장합니다.
- 요청 제한: 가입·로그인·재설정 요청은 IP 당 분당 10회, IP+이메일 당 분당 5회.
- 재설정 링크: `{WEB_ORIGIN 의 첫 주소}/reset-password?token=…`. 새로 요청하면 이전 링크는 무효가 되고, 링크는 한 번만 쓸 수 있습니다.

### 이메일 인증

- 가입하면 `{요청한 출처}/verify-email?token=…` 링크가 담긴 메일을 보냅니다 — 요청의 `Origin` 이 `WEB_ORIGIN` 목록에 있으면 그 주소, 없으면 첫 주소(D-159, 재설정 메일도 같음). 웹의 그 페이지가 토큰을 `POST /auth/email-verification/confirm` 으로 보냅니다.
- 토큰: 256비트 무작위 값, DB 에는 SHA-256 만 저장, 24시간, 한 번만 사용. 다시 보내면 이전 링크는 쓸 수 없습니다. 토큰을 발급한 뒤 계정의 이메일이 달라졌다면 그 토큰으로는 인증되지 않습니다.
- 요청 제한: 다시 보내기는 회원당 1분에 1번·1시간에 5번, 확인은 IP 당 분당 10번.
- 메일 발송이 실패해도 가입은 됩니다. 로그인한 뒤 다시 보내기로 복구합니다.
- **인증 전의 회원이 할 수 있는 것**: 로그인·로그아웃, 둘러보기, 내 정보 조회, 별명·캐릭터 외형 저장, 비밀번호 변경·재설정, 인증 메일 다시 받기.
- **할 수 없는 것** (403 `EMAIL_NOT_VERIFIED`): `POST·PATCH·DELETE /galleries…`, `PUT /galleries/:id/layout`, `POST /galleries/:id/artworks`, `PATCH·DELETE /artworks/:id`. 로그인하지 않았으면 401 이 먼저입니다.

## 내 정보 🔒

| 메서드 · 경로 | 요청 | 응답 |
| --- | --- | --- |
| `GET /me` | — | `UserDto` |
| `PATCH /me` | `{nickname?, avatar?, handle?}` | `UserDto` (`handle`: 공개 ID, 위 "공개 사용자". 409 `HANDLE_TAKEN` — 다른 회원이 쓰는 ID, 그리고 탈퇴한 회원의 ID 는 30일 동안(D-175). 두 경우 같은 응답) |
| `POST /me/password` | `{currentPassword, newPassword}` | 204. 이 브라우저를 뺀 다른 세션이 모두 끊김 |
| `GET /me/galleries` | — | `{galleries: GalleryDto[]}` (공개·비공개 모두) |
| `POST /me/withdraw` | `{password}` | 204 + 세션 쿠키 삭제 (`Max-Age=0`). **회원 탈퇴** (0.17.5, D-173) — 지금 로그인한 계정만(본문의 다른 ID 는 무시). 400 비밀번호 틀림·빈 본문, 401 로그인 전(탈퇴 뒤의 옛 쿠키 포함), 403 허용되지 않은 출처, 409 `ADMIN_CANNOT_WITHDRAW`(관리자 — 권한을 먼저 거둠), 429 회원별 분당 10번. 같은 계정의 요청이 겹치면 뒤의 것도 204(한 번만 지움). 지우는 것·남는 것은 D-173, 결정 대기 항목은 D-174 |

탈퇴하면: 그 회원의 모든 세션과 실시간 연결이 끝나고(`bye session`), 그 회원의 전시관(공개 범위 무관)·작품·파일·댓글·방명록·좋아요·친구 관계·차단이 지워집니다. 그 전시관 Room 에 있던 사람은 `denied {reason: 'gone'}`, 친구·요청 상대는 `social {kind: 'friends'}`, 받은 초대는 `inviteGone`. 이후 그 전시관·작품 이미지·프로필(`/users/:handle`)은 모두 404, 탐색·검색·광장·거리 구성(이미 받아 둔 visitId 를 다시 받는 것 포함)에서 빠집니다. 공개 ID 는 30일 동안 예약됩니다. 이용 제한 중에 탈퇴한 이메일로 `POST /auth/signup` 하면 응답은 같고(201) 남은 제한이 새 계정에 걸립니다(D-175).

## 공개 사용자 (0.10.0, D-103)

로그인하지 않아도 쓸 수 있습니다. 응답에는 공개 ID·별명·전시관 요약만 들어 있고 이메일·내부 ID·인증 상태는 없습니다. 공개 ID 가 없는 회원과 운영팀 계정은 나오지 않습니다.

| 메서드 · 경로 | 요청 | 응답 |
| --- | --- | --- |
| `GET /users?q=<검색어>` | `q`: @아이디 앞부분 (맨 앞 @ 는 떼고 소문자로, 소문자·숫자·_ 가 아닌 글자가 있으면 빈 결과) | `{users: PublicUserDto[]}` 최대 10명, 정확히 같은 ID 가 먼저. `PublicUserDto = {handle, nickname, publicGalleryCount}` |
| `GET /users/:handle` | — | `PublicProfileDto = {handle, nickname, publicGalleryCount, galleries: GallerySummaryDto[]}` 그 사람의 **전체 공개** 전시관 (최근에 공개한 것부터, 작품이 없는 것도 포함). 링크 공개·비공개는 빠짐. 없으면 404 |

- 공개 ID 는 `PATCH /me` 의 `handle` 로 정합니다 (위 "내 정보"). 영문 소문자로 시작하는 3~20자(소문자·숫자·_), 앞의 `@`·공백은 떼고 소문자로 저장합니다. 예약어(`admin`, `gallerytown`, `curator` 등)·형식 오류는 400, 이미 쓰는 ID(대소문자 무관)는 409 `HANDLE_TAKEN`, `null` 이면 지웁니다. 한 시간에 10번까지 바꿀 수 있습니다.
- 웹 주소 `/u/<공개 ID>` 는 광장 위에 그 사람의 공개 프로필을 띄웁니다.

## 주제

`GET /categories` → `{categories: [{slug, name}]}`

## 전시관

| 메서드 · 경로 | 요청 | 응답 |
| --- | --- | --- |
| `GET /galleries?category=<slug>` | — | `{galleries: GalleryDto[]}` 전체 공개 전시관 전부. **호환용 — 화면은 쓰지 않습니다** (아래 "발견"의 목록을 쓰세요) |
| `GET /galleries/:id` | — | `GalleryDto`. 전체 공개·링크 공개는 누구나, 비공개는 주인만 (그 외 404). 주인이 아니면 숨긴 작품은 빠진 채로 옵니다 (아래 "작품") |
| `POST /galleries` 🔒 | `{title, description, category, interiorTheme, exterior, exteriorColor, visibility?}` | 201 `GalleryDto`. 409 `GALLERY_LIMIT`. `visibility` 를 빼면 전체 공개 |
| `PATCH /galleries/:id` 🔒 | 위 필드 중 일부, `commentsEnabled?`, `guestbookEnabled?` | `GalleryDto`. 남의 전체·링크 공개 전시관 403, 비공개 404 |
| `POST /galleries/:id/visits` | — | 204. 이 전시관에 들어온 것 (`POST /events` 의 `gallery_enter` 와 같음, 이전 클라이언트용) |
| `GET /galleries/:id/related?limit=3` | — | `{items: GallerySummaryDto[]}` 같은 주제의 다른 전체 공개 전시관 (모자라면 다른 주제). 볼 수 없는 전시관이면 404 |
| `DELETE /galleries/:id` 🔒 | — | 204. 작품과 저장된 이미지 파일도 삭제 |
| `PUT /galleries/:id/layout` 🔒 | `{slots?: {작품ID: 번호}, frames?: {작품ID: 액자 배치}, furniture?: 가구 배치[], frameStyle?, wallColor?, floorStyle?}` | `GalleryDto`. 전시관 꾸미기 저장 (아래 "꾸미기"). 걸 수 없는 배치·둘 수 없는 가구는 400 |

- 전시관 ID 는 바뀌지 않습니다. 운영자 전시관은 `world-landscapes` 같은 이름, 사용자 전시관은 `g_` + 무작위 12자.
- `title` 1~40자, `description` 0~300자. `interiorTheme` 은 `wood·white·classic·dark·concrete·sage·brick`, `exterior` 는 `classic·modern·cottage`, `exteriorColor` 는 지정된 파스텔 8색 중 하나.
- 운영자 전시관은 시스템 계정 소유라 API 로 고칠 수 없습니다 (403).
- **공개 범위** `visibility` (0.10.0, D-098): `public`(전체 공개 — 거리·탐색·검색·추천에 나옴) · `friends`(친구 공개, 0.17.2·D-168 — 주인과 수락된 친구만. 친구가 아니면 404, 목록에는 안 나오고 친구가 보는 `GET /users/:handle` 에만 `friendsOnly: true` 로) · `unlisted`(링크 공개 — 주소를 아는 사람은 들어옴, 목록에는 안 나옴) · `private`(비공개 — 주인만). 이전 클라이언트의 `isPublic`(true = public, false = private)도 받고, 둘 다 오면 `visibility` 가 우선입니다. 응답의 `isPublic` 은 `visibility === 'public'` 입니다.
- `commentsEnabled`·`guestbookEnabled` (0.12.0, D-115): 작품 댓글·방명록을 받는지. 기본 true, 만들 때도 보낼 수 있습니다. 꺼도 기존 글은 지워지지 않고 방문자에게만 가려집니다 (아래 "좋아요·댓글·방명록").
- `publishedAt`: 처음 전체 공개한 시각. 수정하거나 내렸다 다시 공개해도 바뀌지 않습니다. 한 번도 전체 공개하지 않았으면 `null`.

## 발견 (0.10.0, D-099~D-102)

전시 거리의 건물, 광장의 대표 전시관, 탐색 패널의 목록. 모두 **전체 공개이고 작품이 한 점 이상 걸린** 전시관만 나옵니다. 로그인은 필요 없습니다.

| 메서드 · 경로 | 요청 | 응답 |
| --- | --- | --- |
| `POST /streets/:category/visits` | — | 201 `StreetVisitDto { visitId, category, room, lots: [{index, reason, gallery}] }` — **거리에 들어올 때마다 그 사람에게 새로 뽑은 구성** (0.17.3, D-170). 인기 2·신규 2·발견 2·큐레이터 1·친구 1(`reason`: featured·new·discover·curator·friends), 자리 무작위, 같은 전시관 한 번. 친구 몫은 수락된 친구의 전체·친구 공개 전시관. `room` 은 실시간 Room 키(`<주제>:<기간>`, 구성과 무관). 분당 30번을 넘으면 그 거리의 직전 구성을 다시 줌. 서버 메모리에 2시간(사람마다 5개), DB 에 쓰지 않음 |
| `GET /streets/visits/:visitId` | — | 그 구성을 **지금 권한으로 다시 걸러** 줌 (친구를 끊었거나 비공개가 된 것은 빠짐). 그 구성을 받은 사람만, 아니면 404 |
| `POST /streets/visits/:visitId/views` | — | 204. 거리에 들어가 그 구성의 건물을 본 것(실제 노출 `gallery_impression`). 서버가 준 구성의 전시관만, 한 방문에 한 번, 같은 방문자·전시관 6시간에 한 번, 자기 전시관·운영 계정 제외. 남의 visitId 404 |
| `GET /streets/:category` | — | (0.17.2 까지의 v1, 오래 열린 탭용 — 0.17.3 웹은 쓰지 않음) `StreetAssignmentDto` 지금 기간(UTC 6시간)의 공용 거리 배정 |
| `GET /streets/assignments/:id` | `id` = `<주제>:<기간>` (예 `photo:20261120T06`, `:` 는 인코딩) | 같은 배정. 저장되지 않은 지난 기간·잘못된 ID 는 404 |
| `POST /streets/assignments/:id/views` | — | (v1) 204. 그 배정의 건물을 본 것 |
| `GET /plaza` | — | `{galleries: GalleryDto[]}` 광장의 대표 전시관: 주제마다 하나, **사람마다·요청마다 새로 고름** (0.17.3, 전체 공개만, 최근 본 것은 피함). 분당 120번 |
| `GET /discovery?topics=photo,pets` | `topics`(선택, 최대 3개): 이 브라우저가 기억한 관심 주제 | `DiscoveryDto` `{periodKey, sections: {topic, recommended, fresh, discover, curator}, counts}`. 목록마다 최대 6곳, 한 전시관은 한 목록에만 |
| `GET /explore?category=&q=&cursor=&limit=12` | `q` 제목 검색(최대 40자, 대소문자 무시, `%`·`_` 는 글자 그대로), `limit` 1~30 | `GalleryPageDto` `{items: GallerySummaryDto[], nextCursor}` 최신 공개순. 다음 쪽은 `nextCursor` 를 그대로 넘깁니다 (없으면 끝). 잘못된 커서 400. `q` 가 있는 첫 쪽은 검색 1번(`gallery_search`)으로 셉니다 |

```json
{
  "id": "photo:20261120T06",
  "category": "photo",
  "periodStart": "2026-11-20T06:00:00.000Z",
  "periodEnd": "2026-11-20T12:00:00.000Z",
  "lots": [{ "index": 0, "reason": "new", "gallery": { "id": "g_…", "…": "GalleryDto" } }]
}
```

- **부지 8곳의 몫** (`STREET_MIX`): 추천(`featured`) 2 · 새로 공개(`new`, 공개 14일 안) 2 · 새롭게 발견(`discover`, 최근 7일 노출이 적은 순) 2 · 큐레이터(`curator`) 2. 못 채운 자리는 다른 회원 전시관 → 큐레이터 전시관으로 채우고, 그래도 남으면 그 부지는 비어 있습니다 (`lots` 에 없음). 같은 전시관은 한 거리에 한 번만.
- 배정된 전시관이 그 사이 비공개·링크 공개가 되거나 지워지면, 저장해 둔 예비 후보로 같은 순서로 채워 돌려줍니다 (모두에게 같은 결과).
- `GallerySummaryDto` = `{id, title, description, category, ownerName, isOperator, exterior, exteriorColor, coverImageUrl, artworkCount, publishedAt, createdAt}` (작품·배치 없음).
- 노출·방문 수는 응답에 내보내지 않습니다. 같은 사람의 되풀이는 서버 메모리에서 거르고(노출 6시간, 방문 30분), 접속 주소는 DB·로그에 남기지 않습니다.

### 꾸미기 (`PUT /galleries/:id/layout`)

주인이 전시관 안에서 바꾼 액자 배치(크기·벽·위치), 가구·소품, 액자·벽·바닥을 저장합니다. `gallery_layouts.layout_data`(JSONB)에 들어가고 `GalleryDto.layout` 으로 누구에게나 내려갑니다.

| 필드 | 값 | 생략하면 | `null` 이면 |
| --- | --- | --- | --- |
| `slots` | `{작품ID: 0~9}` | 지금 번호 유지 | (허용 안 함) |
| `frames` | `{작품ID: 액자 배치}` (아래) | 지금 배치 유지 | 지워서 이전 형식(정해진 자리 10곳)으로 |
| `frameStyle` | `black·wood·gold·white` | 그대로 | 지워서 테마의 액자로 |
| `wallColor` | 정해진 14색 중 하나 (`WALL_COLORS`) | 그대로 | 지워서 테마의 벽으로 |
| `floorStyle` | `oak·walnut·tile·concrete·carpet` | 그대로 | 지워서 테마의 바닥으로 |
| `furniture` | 가구 배치의 배열 (아래, 최대 15개). **보낸 목록이 전체 목록**이 됩니다 | 지금 가구 유지 | 모두 치움 |

- 보낸 항목만 바뀝니다. 아무 항목도 없으면 400.
- `slots` 를 보낼 때: 빠진 작품은 빈 자리 중 가장 앞에 배정합니다. 이 전시관에 없는 작품·중복된 자리·범위 밖 자리는 400.
- 목록에 없는 색·스타일은 400 입니다 (임의의 문자열을 저장하지 않습니다).
- 주인만 저장할 수 있습니다: 로그인 전 401, 이메일 인증 전 403 `EMAIL_NOT_VERIFIED`, 남의 공개 전시관 403 `FORBIDDEN`, 남의 비공개 전시관 404.
- 응답의 `layout` 은 `{version: 1 | 2, slots, frames?, furniture?, frameStyle?, wallColor?, floorStyle?}`. 가구가 없는 전시관(0.8.0 이전 포함)은 `furniture` 가 없습니다. 고르지 않은 항목은 빠져 있고 화면은 내부 테마(`interiorTheme`)의 기본 모습을 씁니다.

#### 액자 배치 (`frames`, layout version 2)

```json
{ "wallId": "left", "size": "hero", "position": { "x": 0, "y": 2.75 }, "rotation": 0, "frameStyle": "gold", "aspect": 1.778 }
```

| 필드 | 값 |
| --- | --- |
| `wallId` | `back`(안쪽 벽, z = −10) · `left`(x = −7) · `right`(x = 7) · `front`(문 쪽 벽, z = 10) |
| `size` | `small`(그림 최대 1.2×0.9m) · `medium`(2.4×1.8m) · `large`(3.0×2.2m) · `hero`(4.4×2.6m) |
| `position.x` | 벽을 따라간 위치(m). 안쪽·문 쪽 벽에서는 월드 X, 왼쪽·오른쪽 벽에서는 월드 Z. 5cm 단위로 맞춥니다 |
| `position.y` | 그림 가운데의 높이(m) |
| `rotation` | 벽면 위의 기울기(도). 지금은 0 만 받습니다 (생략 가능) |
| `frameStyle` | (선택) 이 작품만의 액자 스타일. 없으면 전시관의 `frameStyle` |
| `aspect` | (선택) 사진의 가로/세로 비율. 벽에서 차지하는 자리를 사진 모양에 맞춰 잡습니다. 없으면 그 크기의 가장 넓은 자리 |

- **version 1 과 2**: `frames` 를 한 번도 저장하지 않은 전시관은 `version: 1` 이고 응답에 `frames` 가 없습니다 — 작품은 `artworks[].slot` 번호의 예전 자리 10곳에 보통 크기로 걸립니다. `frames` 를 저장하면 `version: 2` 가 되고 응답의 `frames` 에 **모든 작품**의 배치가 들어옵니다. 읽는 쪽은 `packages/shared` 의 `resolveFrames` 로 두 형식을 같은 모양으로 풉니다.
- **보낸 작품의 배치만 바뀝니다.** 빠진 작품은 저장된 배치를 그대로 두고, 배치가 없던 작품은 번호의 예전 자리(막혀 있으면 가까운 빈 자리)에 겁니다.
- **검증** (`packages/shared/src/framing.ts`, 화면과 같은 규칙): 액자끼리 겹치거나 최소 간격보다 가까움, 벽 끝·높이 제한을 벗어남, 문·이름표·창을 가림 → 400. 메시지에 어느 작품이 왜 안 되는지 들어 있습니다. 이 전시관에 없는 작품, 목록에 없는 벽·크기·스타일도 400.
- version 2 에서 `slots` 는 작품의 순서(대표 사진)만 정합니다. 액자는 움직이지 않습니다.
- 내부 테마를 바꾸면(`PATCH /galleries/:id` 의 `interiorTheme`) 벽 구조가 달라질 수 있습니다(`wood`·`sage` 는 안쪽 벽 가운데에 창). 걸 수 없게 된 액자는 서버가 가까운 빈 자리로 옮겨 저장합니다.

#### 가구·소품 (`furniture`, 0.9.0)

```json
{ "id": "f_9RhGiNYEQl", "type": "sofa", "x": -5.9, "z": -2.4, "rotation": 105, "variant": "#b9d8a8" }
```

| 필드 | 값 |
| --- | --- |
| `id` | 인스턴스 ID. `f_` + 영문·숫자 4~24자, 전시관 안에서 겹치지 않음 (화면이 만든다) |
| `type` | `sofa`(2인용 소파) · `armchair`(안락의자) · `longBench`(긴 벤치) · `roundTable`(원형 테이블) · `plantLarge`(큰 화분) · `plantSmall`(작은 화분) · `floorLamp`(스탠드 조명) · `sculpture`(조각 진열대) |
| `x`, `z` | 가구 가운데의 바닥 위치(m, 방 가운데가 원점, 문은 +Z). 5cm 단위로 맞춥니다 |
| `rotation` | 회전(도). 15° 단위로 맞추고 0~345 로 저장합니다. 0 이면 정면(앉는 쪽)이 문 쪽(+Z)을 봅니다 |
| `variant` | (선택) 그 종류의 색 목록(`FURNITURE_SPECS[type].variants`) 중 하나. 기본 색이면 저장하지 않습니다 |

- 응답과 DB 에는 `layout.furniture = { version: 1, items: [...] }` 로 들어갑니다. 이 `version` 은 가구 데이터 형식의 버전이고 액자 형식의 `layout.version` 과 따로 갑니다.
- 종류별 치수·색·앉는 자리는 `packages/shared/src/furniture.ts` 의 `FURNITURE_SPECS`(공통 카탈로그)에 있고, 전시관에는 인스턴스마다 위의 값만 저장합니다.
- **검증** (`validateFurniture`, 화면과 같은 규칙) → 400, 메시지에 어느 가구가 왜 안 되는지 들어 있습니다:
  - 벽에서 0.22m 안쪽을 벗어남 (벽 기둥·걸레받이), 방 가운데의 기본 벤치·모서리 화분과 겹침, 출입구에서 입장 자리까지의 통로(가운데 폭 3.2m, z 4.3m 부터 문까지)
  - 작품 앞의 **감상 공간**(액자와 명패 폭 + 좌우 0.1m × 벽에서 감상 자리 뒤 0.4m 까지: 작게 2.3 · 보통 2.8 · 크게 3.4 · 메인 4.2m). 이전 형식 전시관은 슬롯 번호의 자리 10곳으로 계산합니다
  - 다른 가구와 겹침(5cm 간격, 회전한 모양 그대로), 16개 이상, 같은 ID, 모르는 종류·색, 방 밖 좌표
  - **통로**: 문에서 모든 작품의 감상 자리까지 0.8m 폭의 길이 남아야 합니다 (가구가 없어도 닿지 않는 곳은 보지 않음)
- 가구를 보내지 않는 저장(벽 색만, 액자만)과 작품 올리기는 가구를 그대로 둡니다. 액자나 순서를 바꾸는 저장에서도 가구 전체를 다시 검사합니다 — 가구가 놓인 감상 공간 앞으로 액자를 옮기면 400 입니다.
- 새 작품을 올릴 때(version 2)와 테마를 바꿔 액자를 옮길 때는 가구가 놓인 감상 공간 앞을 피해 겁니다. 저장된 배치를 **읽을 때는** 가구 때문에 액자를 옮기지 않습니다.
- DB 에 잘못 들어간 가구 값(모르는 종류·형식)은 읽을 때 걸러 냅니다.

## 작품

| 메서드 · 경로 | 요청 | 응답 |
| --- | --- | --- |
| `GET /galleries/:id/artworks` | — | `{artworks: ArtworkDto[]}` |
| `POST /galleries/:id/artworks` 🔒 (사진) | multipart: `image`(파일), `title`, `description`, `slot?` | 201 `ArtworkDto`(`kind: 'photo'`). 409 `ARTWORK_LIMIT` / `SLOT_TAKEN` / `NO_WALL_SPACE`, 413, 415, 429(회원마다 분당 20장·시간당 200장, D-162) |
| `POST /galleries/:id/artworks` 🔒 (YouTube 영상, 0.13.0) | JSON: `{kind: 'youtube', url, title, description?, slot?}` | 201 `ArtworkDto`(`kind: 'youtube'`, `video`) + `videoCheck`(`ok`·`unknown`). 400 `INVALID_VIDEO_URL`, 422 `VIDEO_NOT_FOUND` / `VIDEO_NOT_EMBEDDABLE`, 409 `VIDEO_DUPLICATE` / `ARTWORK_LIMIT` / `SLOT_TAKEN` / `NO_WALL_SPACE` |
| `GET /videos/youtube/lookup?url=` 🔒 (0.13.0) | — | `{videoId, status: ok·not_found·not_embeddable·unknown, title?, channel?}`. 이메일 인증 필요(403), 주소가 틀리면 400 `INVALID_VIDEO_URL`, 분당 20번 |
| `PATCH /artworks/:id` 🔒 | `{title?, description?, sortOrder?, slot?, hidden?}` | `ArtworkDto`. `slot` 을 이미 쓰는 번호로 바꾸면 두 작품의 번호가 서로 바뀜. `hidden: true` = 사용자 비공개(나만 보기), `false` = 다시 공개 — 관리자가 숨긴 작품은 풀리지 않음 |
| `POST /artworks/:id/reports` 🔒 | `{reason: copyright·inappropriate·privacy·spam·other, detail?(500자)}` | 201 `{id, status, createdAt}`. 이메일 인증 필요(403), 볼 수 없는 작품 404, 내 작품 400, 처리 전 같은 신고 409 `ALREADY_REPORTED`, 한 시간 10건·하루 30건 429. 신고만으로 숨겨지지 않음 |
| `DELETE /artworks/:id` 🔒 | — | 204. 이미지 파일도 삭제 |

- `title` 1~60자, `description` 0~300자, `slot` 0~9 (전시관 안에서 겹치지 않음). `slot` 을 생략하면 빈 번호 중 가장 앞.
- `slot` 은 이전 형식(layout version 1) 전시관에서는 액자의 자리(정해진 10곳)이고, 액자를 따로 배치한 전시관(version 2)에서는 작품의 순서일 뿐입니다 — 액자는 `PUT /galleries/:id/layout` 의 `frames` 로 옮깁니다. version 2 전시관에 작품을 올리면 서버가 빈 자리를 찾아 겁니다 (그 번호의 예전 자리 → 가까운 빈 자리 → 작은 액자). 어디에도 걸 수 없으면 409 `NO_WALL_SPACE`. 작품을 지우면 그 배치도 함께 지워집니다.
- **업로드 처리**: 파일 이름과 Content-Type 을 믿지 않고 실제로 디코딩해 JPEG·PNG·WebP 인지 확인합니다. EXIF 방향을 반영한 뒤 긴 변 1600px 이하의 WebP 로 다시 인코딩해 저장하므로 촬영 위치 같은 메타데이터가 남지 않습니다. 저장 이름은 서버가 만든 무작위 값입니다.
- `imageUrl`: 운영자 작품은 웹의 정적 경로(`/seed/…`), 올린 작품은 `/api/files/galleries/<전시관ID>/<무작위>.webp`, **영상 작품은 YouTube 의 썸네일 주소**(`https://i.ytimg.com/vi/<영상ID>/mqdefault.jpg`, 320×180).
- **작품 유형** (0.13.0, D-121~D-127): 모든 `ArtworkDto` 에 `kind`(`photo`·`youtube`)가 있고, 영상이면 `video: {provider: 'youtube', videoId}` 가 함께 옵니다. 사진과 영상은 같은 목록·같은 한도(10점)·같은 `slot`·같은 `PUT /galleries/:id/layout` 의 `frames` 를 씁니다. 0.12.0 까지의 작품은 모두 `photo` 입니다 (응답에 필드가 더해졌을 뿐 기존 필드는 그대로).
- **영상 등록**: `url` 은 `youtube.com/watch?v=…`·`youtu.be/…`·`youtube.com/shorts/…`·`youtube.com/embed/…`·`youtube.com/live/…`(스킴·`www.`·`m.`·뒤의 쿼리는 있어도 됨) 또는 영상 ID 11자. 입력 전체가 주소 하나여야 합니다 — iframe 코드, `javascript:` 같은 다른 스킴, 비슷한 이름의 호스트, 사용자 정보·포트가 든 주소, 재생 목록·채널은 400. 서버는 영상 ID 만 저장하고(받은 주소는 버림) 영상 파일·썸네일을 받지 않습니다. 저장하기 전에 YouTube 의 oEmbed 로 영상이 있는지·다른 사이트에서 재생할 수 있는지 확인합니다 — 확인하지 못하면(YouTube 에 닿지 않음) 등록을 받고 `videoCheck: 'unknown'` 으로 알립니다. 같은 영상을 한 전시관에 두 번 걸 수 없습니다. 16:9 로 자리를 잡습니다(version 2 전시관의 `frames[id].aspect = 1.778`).
- 영상 작품의 `PATCH`·`DELETE`·신고·공개 상태는 사진과 같습니다. 영상 자체는 바꿀 수 없습니다(내리고 다시 겁니다). 숨긴 영상은 주인이 아닌 사람의 응답에 담기지 않고(영상 ID 도), 삭제 처리된 영상은 주인의 응답에서도 `video` 가 빠집니다.
- **공개 상태** (0.11.0, D-106): 정상 공개 · 사용자 비공개(`hidden`) · 관리자 숨김 · 삭제 처리. **주인에게 가는 응답**(`GET /galleries/:id`, `/me/galleries`, 작품을 고친 응답)에만 `status`(`active`·`owner_hidden`·`admin_hidden`·`removed`)와 `moderationReason` 이 붙고, 삭제 처리된 작품의 `imageUrl` 은 빈 액자 그림(`/moderation/removed.svg`)입니다. **다른 사람에게 가는 모든 응답**(전시관·거리·광장·탐색·검색·추천·공개 프로필)에서는 정상 공개가 아닌 작품이 빠지고, 대표 이미지와 `artworkCount` 도 정상 공개 작품만 셉니다. 남은 작품의 `slot`·`frames` 는 그대로입니다.
- 큐레이터 전시의 사진(`/seed/<전시관>/<이름>.webp`)은 같은 이름으로 `<이름>.tex.webp`(1024px)와 `<이름>.thumb.webp`(360px)가 함께 있습니다. 응답에는 큰 파일(1600px)의 주소만 실리고, 화면은 `packages/shared` 의 `artworkImageUrl(주소, 'thumb' | 'texture' | 'full')` 로 쓰임새에 맞는 주소를 얻습니다. 그 밖의 이미지는 같은 함수가 원래 주소를 돌려줍니다.

## 좋아요·댓글·방명록 (0.12.0, D-112~D-120)

읽기는 로그인 없이 됩니다. 모든 요청이 전시관의 공개 범위와 작품의 공개 상태를 지납니다 — 비공개 전시관, 친구가 아닌 사람의 친구 공개 전시관, 숨긴 작품(사용자 비공개·관리자 숨김·삭제 처리)은 주인이 아니면 404 입니다.

| 메서드 · 경로 | 요청 | 응답 |
| --- | --- | --- |
| `GET /artworks/:id/social` | — | `ArtworkSocialDto = {artworkId, likeCount, liked, commentCount, viewCount, commentsEnabled}`. `liked` 는 로그인한 내가 눌렀는지, `viewCount` 는 유효 조회 수(`docs/ANALYTICS.md`), 댓글을 받지 않는 전시관이면 주인이 아닌 사람에게 `commentCount` 는 0 |
| `PUT /artworks/:id/like` 🔒 | — | `{liked: true, likeCount}`. 여러 번 보내도 하나만 남습니다 |
| `DELETE /artworks/:id/like` 🔒 | — | `{liked: false, likeCount}` |
| `GET /artworks/:id/comments?cursor=&limit=20` | `limit` 1~50 | `CommentPageDto = {enabled, items: CommentDto[], total, nextCursor}` 최신순. 다음 쪽은 `nextCursor` 를 그대로 넘깁니다. 잘못된 커서 400 |
| `POST /artworks/:id/comments` 🔒 | `{body}` (다듬은 뒤 1~300자) | 201 `CommentDto`. 이메일 인증 필요 |
| `GET /galleries/:id/guestbook?cursor=&limit=20` | — | `CommentPageDto` 전시관 방명록 |
| `POST /galleries/:id/guestbook` 🔒 | `{body}` | 201 `CommentDto`. 이메일 인증 필요 |
| `DELETE /comments/:id` 🔒 | — | 204. 작성자 또는 그 전시관의 주인만 (그 밖 403, 볼 수 없는 글 404) |
| `POST /comments/:id/reports` 🔒 | `{reason: abuse·spam·privacy·inappropriate·other, detail?(500자)}` | 201 `{id, status, createdAt}`. 이메일 인증 필요, 내 글 400, 처리 전 같은 신고 409 `ALREADY_REPORTED`, 한 시간 10건·하루 30건 429. 신고만으로 숨겨지지 않음 |

- `CommentDto = {id, kind: 'artwork' | 'guestbook', body, createdAt, author: {nickname, handle}, byOwner, mine, canDelete}`. 작성자의 내부 ID·이메일은 없습니다. `mine`·`canDelete` 는 이 응답을 받는 사람 기준이고 서버가 정합니다.
- **작성자는 세션의 회원**입니다. 본문에 다른 ID 를 넣어도 읽지 않습니다.
- **좋아요**: 로그인한 회원이면 됩니다(이메일 인증 전에도, 내 작품에도). 회원당 분당 60번. 수는 저장해 둔 값이 아니라 그때 센 값입니다.
- **글 다듬기** (`normalizeCommentBody`): 줄바꿈 통일, 탭 → 빈칸, 제어 문자·보이지 않는 방향 문자 제거, 앞뒤·줄 끝 공백 제거, 빈 줄은 한 줄까지. HTML 은 지우지 않고 글자 그대로 저장합니다 — 화면은 글자로만 그립니다.
- **남용 막기**: 한 회원이 분 5·시간 30·하루 100건(댓글+방명록, 429). 같은 곳에 같은 글을 10분 안에 다시 쓰거나 같은 글을 10분 안에 세 곳 넘게 쓰면 409 `DUPLICATE_COMMENT` (지운 글도 셉니다).
- **받지 않는 전시관** (`commentsEnabled`·`guestbookEnabled` 가 false): 쓰기는 403, 읽기는 주인이 아니면 `{enabled: false, items: [], total: 0}`. 주인은 남아 있는 글을 받아 지울 수 있습니다. 좋아요는 그대로 됩니다.
- **숨긴 작품**: 주인은 읽을 수 있지만 누구도 좋아요·댓글을 남길 수 없습니다 (주인은 409 `ARTWORK_UNAVAILABLE`, 다른 사람은 404). 관리자가 복원하면 좋아요·댓글이 그대로 돌아옵니다. 작품을 지우면(주인의 삭제) 좋아요·댓글도 함께 지워집니다.
- **지운 글·관리자가 숨긴 글**은 어떤 응답에도 나오지 않고 수에서 빠집니다.
- 좋아요·댓글·방명록은 행동 이벤트를 만들지 않습니다. 방명록을 남겨도 방문 수는 늘지 않습니다.

## 이미지 파일

`GET /files/<저장 키>` → `image/webp`

- DB 에 등록된 키만 내보냅니다. 형식에 맞지 않는 경로(`..` 등)는 404.
- 요청마다 그 파일의 작품과 전시관을 찾아 확인합니다 (0.11.0, D-111): 정상 공개 작품은 전시관을 볼 수 있는 사람에게(전체·링크 공개는 누구나, 비공개는 주인), 사용자 비공개·관리자 숨김은 주인과 관리자에게, 삭제 처리는 관리자에게만. 그 밖에는 404 (숨긴 작품이 있는지 드러내지 않음).
- 캐시: 전체 공개의 정상 작품 `public, no-cache` + `ETag`(`If-None-Match` 가 같으면 304), 링크 공개 `private, no-cache` + `ETag`, 주인·관리자만 받는 것 `private, no-store`. 숨기면 다음 요청부터 막힙니다. (0.10.0 의 1년 `immutable` 캐시는 없앴습니다)
- 큐레이터 전시의 이미지(`/seed/…`)는 웹이 주는 CC0 정적 파일이라 이 라우트를 지나지 않습니다.

## 행동 이벤트 (0.11.0, D-107·D-108)

기준 전체는 [`docs/ANALYTICS.md`](ANALYTICS.md). 로그인은 필요 없습니다.

| 메서드 · 경로 | 요청 | 응답 |
| --- | --- | --- |
| `POST /events` | `{type: 'gallery_enter' \| 'gallery_exit', galleryId}` (`gallery_enter` 는 거리의 문으로 들어왔을 때 `visitId` 를 붙일 수 있다 — 0.17.4, 영문·숫자·`-_` 64자까지, 서버가 그 구성을 확인해 추천 유형별 입장에 잇는다. 유형은 받지 않는다) 또는 `{type: 'artwork_view' \| 'artwork_expand' \| 'video_play', galleryId, artworkId}` | 200 `{counted, reason?}` (`reason`: `duplicate`·`owner`·`staff`·`no_session`·`not_visible`). `artwork_expand` 는 `view` 결과도 함께. 다른 종류 400, 볼 수 없는 전시관 404, 그 전시관의 작품이 아니면 400. 방문자마다 분당 300번 |

- 시각·체류 시간·방문자는 서버가 정합니다. 브라우저가 보낸 값은 종류와 ID 뿐입니다.
- 거리 노출(`gallery_impression`)과 검색(`gallery_search`)은 서버가 다른 요청에서 직접 남깁니다.
- `video_play` (0.13.0, D-125): 영상 작품의 감상 패널에서 플레이어가 실제로 재생을 시작한 것. 영상 작품이 아니면 400, 같은 방문자·같은 작품 30분에 한 번, 입장 기록·정상 공개를 확인합니다. `GET /artworks/:id/social` 의 `playCount`(영상 작품에만 있음)가 이 수의 합입니다 — YouTube 의 조회수가 아닙니다.
- 탭을 닫을 때의 이탈은 `navigator.sendBeacon` 으로 같은 주소에 보냅니다 (같은 출처라 쿠키·Origin 이 함께 감).

## 관리자 (0.11.0, D-105~D-111) 🔒 관리자만

모든 요청이 `users.role = 'admin'` 인지 서버에서 확인합니다 — 로그인 전 401, 그 밖의 회원 403 `FORBIDDEN`. 응답은 `Cache-Control: private, no-store`. 관리자를 만들거나 역할을 바꾸는 API, 조치 이력을 고치거나 지우는 API 는 없습니다 (관리자 지정은 서버에서 `npm run admin:grant -- <이메일>`).

| 메서드 · 경로 | 요청 | 응답 |
| --- | --- | --- |
| `GET /admin/overview` | — | `AdminOverviewDto`: 회원(실제 회원 / 인증 / 오늘 가입, 관리자·시스템 계정은 따로), 전시관(회원·큐레이터, 공개 범위별), 작품(업로드·큐레이터, 상태별), 오늘 방문, 처리 전 작품 신고, `social`(좋아요·댓글·방명록·숨긴 글 수)·`openCommentReports`(0.12.0), `trend7`·`trend30`(날짜별 방문·노출·조회·확대·검색·방문자, 없는 날 0), 최근 30일 많이 방문한 전시관·많이 조회된 작품 상위 10, `recommend {since, last7, last30}`(추천 유형별 노출·입장, 0.17.4 — 유형 5개 모두, 없으면 0) |
| `GET /admin/users?q=&role=&page=&pageSize=` | `q`: 별명·@아이디·이메일, `role`: user·admin·operator | `AdminPage<AdminUserRow>` — 이메일은 `ab***@도메인` 으로 가림 |
| `GET /admin/galleries?q=&kind=&visibility=&category=&sort=&page=` | `kind`: curator·member, `sort`: recent·visits7·visits | `AdminPage<AdminGalleryRow>` — 소유자, 주제, 공개 범위, 작품 수(숨김 수), 누적·7일 방문, 거리 노출 누적, 마지막 방문일, 수정 시각 |
| `GET /admin/artworks?q=&status=&kind=&galleryId=&reported=1&sort=&page=` | `status`: active·owner_hidden·admin_hidden·removed, `sort`: recent·views·reports | `AdminPage<AdminArtworkRow>` — 썸네일(숨긴 것도 관리자는 받음), 전시관, 소유자, 상태·사유, 유효 조회, 확대, 처리 전 신고 수, 등록일 |
| `POST /admin/artworks/:id/moderation` | `{action: 'hide' \| 'remove' \| 'restore', reason(2~500자, 필수), resolveReports?}` | `{id, status, moderationReason, resolvedReportIds}`. 이미 그 상태면 409 `NO_CHANGE`. `resolveReports` 면 그 작품의 처리 전 신고를 "조치 완료" 로 닫음. 감사 로그에 남음 |
| `GET /admin/reports?status=open\|received\|reviewing\|resolved\|rejected&page=` | — | `AdminPage<AdminReportRow>` — 처리 전이 먼저 |
| `PATCH /admin/reports/:id` | `{status: 'reviewing' \| 'resolved' \| 'rejected', note?}` | `{id, status, handledAt, resolutionNote}`. 처리한 관리자·시각을 남기고 감사 로그에 씀 |
| `GET /admin/comments?q=&kind=&status=&reported=1&galleryId=&page=` | `kind`: artwork·guestbook, `status`: visible·hidden·deleted | `AdminPage<AdminCommentRow>` — 글, 작성자(별명·@아이디), 전시관·작품, 상태(지운 글은 누가 지웠는지), 숨김 사유, 처리 전 신고 수 |
| `POST /admin/comments/:id/moderation` | `{action: 'hide' \| 'restore', reason(2~500자, 필수), resolveReports?}` | `{id, status, moderationReason, resolvedReportIds}`. 이미 그 상태면 409 `NO_CHANGE`. 지우지 않고 숨깁니다. 감사 로그에 남음 |
| `GET /admin/comment-reports?status=open\|…&kind=&page=` | — | `AdminPage<AdminCommentReportRow>` — 신고할 때의 글 내용·작성자, 대상, 사유, 신고자, 글의 지금 상태. 처리 전이 먼저 |
| `PATCH /admin/comment-reports/:id` | `{status: 'reviewing' \| 'resolved' \| 'rejected', note?}` | `{id, status, handledAt, resolutionNote}`. 감사 로그에 남음 |
| `GET /admin/actions?targetType=&targetId=&page=` | `targetType`: artwork·report·comment·comment_report | `AdminPage<AdminActionRow>` — 모든 관리자의 조치 (관리자·대상·조치·이전·이후·사유·시각), 최근 것부터 |

- `AdminPage<T>` = `{items, page, pageSize, total}`. `pageSize` 기본 20, 최대 50. 목록은 한 쪽씩만 읽습니다.
- 작품별 조회 수의 조회 함수(`artwork_daily_stats`, `(gallery_id, day)` 인덱스)는 나중에 전시관 주인에게도 줄 수 있게 나눠 두었고, 이번에는 관리자 API 에만 있습니다.

### 영상 작품 (0.13.0, D-127)

- `GET /admin/artworks` 에 `media=photo|youtube` 필터가 있고, 검색어(`q`)는 영상 ID 와도 맞춰 봅니다. 행마다 `kind`·`videoId`·`watchUrl`(영상이 아니면 null)·`plays`(재생 시작 수)가 더해졌습니다.
- `GET /admin/reports` 의 행에 `artworkKind`·`videoId`·`watchUrl` 이 더해졌습니다 (작품이 지워졌으면 null).
- `GET /admin/overview`: `artworks.byKind {photo, youtube}`, 추이의 `videoPlays`, `topArtworks[].kind`·`plays`.
- 조치(`POST /admin/artworks/:id/moderation`)는 사진과 같습니다.

## 서버 상태

`GET /health` — DB 에 실제로 질의(`select 1`)해 보고 답합니다. 로그인이 필요 없습니다.

| 상황 | 상태 | 응답 |
| --- | --- | --- |
| 서버와 DB 모두 정상 | 200 | `{status: "ok", db: "ok"}` |
| 서버는 떠 있지만 DB 에 닿지 않음 (2초 안에 답이 없는 경우 포함) | 503 | `{status: "degraded", db: "down"}` |

DB 가 내려가 있는 동안 다른 API 는 500 `INTERNAL` 을 돌려주고, DB 가 돌아오면 서버를 다시 띄우지 않아도 복구됩니다.

## 요청 로그

서버는 요청마다 콘솔에 한 줄을 남깁니다: `[api] GET /api/galleries 200 6ms` (메서드, 경로, 상태, 걸린 시간). 쿼리 문자열·헤더·본문은 남기지 않습니다. 테스트(`NODE_ENV=test`)에서는 꺼집니다.

## 친구·차단·초대·채팅 신고 (0.16.0, D-147~D-156)

설계는 `docs/FRIENDS_CHAT.md`. 다른 사람의 정보는 `{ nickname, handle }` 뿐이고, 관계·요청·차단은 그 행의 ID 로 가리킵니다 (회원 ID·이메일은 내보내지 않음). 🔒 로그인, ✉️ 이메일 인증까지.

| 메서드 · 경로 | 권한 | 요청 → 응답 |
| --- | --- | --- |
| `GET /friends` | 🔒 | → `{ friends: FriendDto[], incoming: FriendRequestDto[], outgoing: FriendRequestDto[] }`. `FriendDto` = `{ id, user, since, online, place }`, `place` = `{ kind, label, channel, followable, blocked: null|'private'|'full'|'street', room }` 또는 null (오프라인·위치 숨김·아직 어느 장소에도 없음). 링크 공개·비공개 전시관이면 `label: '전시관'`, `room: null`, `followable: false`. 친구가 전시 거리에 있으면 `blocked: 'street'`, `room: null`, `followable: false` — 거리 구성은 사람마다 달라 함께 가지 않음 (0.17.3, D-170). 버튼은 전시관이면 "같이 관람하기", 광장이면 "따라가기" |
| `POST /friends/requests` | ✉️ + 내 공개 ID | `{ handle }`(@ 있어도 됨) → 201 `{ relation: 'outgoing'|'friends', id }`. 상대가 먼저 보낸 요청이 있으면 바로 `friends`. 400 나에게·`HANDLE_REQUIRED`, 404 없는 ID·운영팀, 409 `ALREADY_FRIENDS`·`ALREADY_REQUESTED`·`BLOCKED`(내가 차단함)·`TOO_MANY_FRIENDS`·`TOO_MANY_REQUESTS`, 403 `CANNOT_REQUEST`(상대가 차단함 — 이유는 알리지 않음), 429(한 시간 20·하루 50·같은 사람 하루 3) |
| `POST /friends/requests/:id/accept` | ✉️ | → `{ relation: 'friends', id }`. 받은 요청만 (보낸 사람은 404) |
| `POST /friends/requests/:id/decline` | 🔒 | → `{ relation: 'none', id: null }` (행을 지움, 보낸 사람에게 알리지 않음) |
| `DELETE /friends/requests/:id` | 🔒 | 보낸 요청 취소 → 204 |
| `DELETE /friends/:id` | 🔒 | 친구 끊기(어느 쪽이든) → 204. 둘 사이의 초대도 거둠 |
| `GET /friends/relation/:handle` | 🔒 | → `{ relation: 'self'|'none'|'friends'|'outgoing'|'incoming'|'blocked', id }` (공개 프로필의 버튼) |
| `POST /friends/:id/follow` | 🔒 | 친구가 있는 채널로 따라가기 → `JoinTicketDto` `{ room, channel, ticket, label, category, expiresAt }` (입장권 30초, 1회용, 그 채널의 자리를 잡아 둠). 409 `FRIEND_OFFLINE`·`LOCATION_HIDDEN`·`FRIEND_NOWHERE`·`FRIEND_MOVED`·`PLACE_PRIVATE`·`FRIEND_IN_STREET`(친구가 전시 거리에 있음 — 거리는 따라가지 않음, D-170)·`CHANNEL_FULL` — 다른 채널의 입장권을 주지 않음. 1분 20번 |
| `POST /friends/:id/invite` | ✉️ | 내가 지금 있는 채널로 초대 → 201 `{ id, expiresAt }`. 친구의 모든 탭에 실시간 `invite`. 409 `FRIEND_OFFLINE`(접속 상태를 숨긴 친구 포함)·`NOT_IN_PLACE`·`INVITE_IN_STREET`(내가 전시 거리에 있음 — 거리로는 초대하지 않음, D-170), 403 `PLACE_PRIVATE`(친구가 볼 수 없는 곳 — 비공개 전시관), 429(1분 6·한 시간 60) |
| `POST /invites/:id/accept` | 🔒 | 받은 초대 수락 → `JoinTicketDto`. 받은 사람만, 1회용. 409 `INVITE_EXPIRED`·`INVITER_MOVED`·`CHANNEL_FULL`, 403 `PLACE_PRIVATE`(그사이 볼 수 없게 됨) |
| `POST /invites/:id/decline` | 🔒 | → 204. 보낸 사람에게 `inviteAnswer {accepted: false}` |
| `GET /blocks` | 🔒 | → `{ blocks: [{ id, user, createdAt }] }` (내가 차단한 사람) |
| `POST /blocks` | 🔒 | `{ handle }` 또는 `{ messageId }`(받은 채팅 글, 15분 안) → 201 `BlockDto`. 친구 관계·요청을 지우고 초대를 거두고 서로의 채팅을 막음. 같은 사람을 다시 차단해도 하나. 한 시간 30 |
| `DELETE /blocks/:id` | 🔒 | 차단 해제 → 204 |
| `GET /me/privacy` · `PATCH /me/privacy` | 🔒 | `{ presenceVisible, locationShared }` (D-149) |
| `POST /chat/reports` | ✉️ | `{ messageId, reason: abuse|spam|privacy|inappropriate|other, detail? }` → 201 `{ id, status, createdAt }`. 그 글을 받은 사람만, 서버가 글을 들고 있는 동안(채널마다 최근 100개·15분). 404 못 찾음·내 글, 409 `ALREADY_REPORTED`, 429 (댓글 신고와 같은 한도) |

### 관리자: 채팅 신고·이용 제한 (D-152, D-153) 🔒 관리자만

| 메서드 · 경로 | 요청 → 응답 |
| --- | --- |
| `GET /admin/chat-reports?status=open|received|reviewing|resolved|rejected&page` | `AdminPage<AdminChatReportRow>` — 보낸 사람(이름·공개 ID·회원 ID·채팅 신고 수·지금의 채팅 제한), 장소·채널, 글(보존 기간이 지났으면 null)과 앞선 글(`context`), 사유, 신고자, 처리 |
| `PATCH /admin/chat-reports/:id` | `{ status: reviewing|resolved|rejected, note? }`. 조치 이력(대상 `chat_report`)에는 글 내용을 적지 않음 |
| `GET /admin/restrictions?active=1&userId&page` | `AdminPage<AdminRestrictionRow>` |
| `POST /admin/users/:id/restrictions` | `{ duration: '1d'|'7d'|'30d'|'permanent', reason, reportId? }` → 201 `{ id, endsAt }`. 채팅 이용 제한(관리자·운영팀 계정은 400). `reportId` 면 그 신고를 조치 완료로 닫음. 그 회원의 열린 연결에도 바로 적용. 조치 이력 `restrict_chat` |
| `POST /admin/restrictions/:id/lift` | `{ reason }` → `{ id, liftedAt }`. 조치 이력 `lift_restriction` |

`GET /admin/overview` 에 `openChatReports`·`activeRestrictions`, `GET /admin/users` 의 행에 `chatReports`·`chatRestriction` 이 더해졌습니다.

## 아직 없는 것

1:1 메시지(DM)·채팅 기록 보관, 대댓글·댓글 수정·멘션·알림, 작품별 댓글 허용 설정, 회원 정지·전시관 단위 숨김, 소유자용 통계 API, 이메일 주소 변경, 소셜 로그인, 내 전시관 목록의 페이지 나누기, 제목 외 검색(작가·설명·태그).

## 실시간 (WebSocket, 0.15.0·0.15.1·0.16.0, D-129~D-156)

같은 곳(메인 광장 · 주제별 전시 거리 · 전시관)에 들어와 있는 실제 사용자끼리 서로의 캐릭터를 봅니다. 규칙·메시지 모양은 `packages/shared/src/realtime.ts`, 걸을 수 있는 곳의 정의는 `packages/shared/src/spaces.ts`. 0.14.0 의 프로토콜(`?gallery=`, `hello`)과는 호환되지 않습니다.

**연결**: `GET /api/realtime`(쿼리 없음)를 WebSocket 으로 올립니다. **브라우저(탭) 하나에 연결 하나**이고, 어느 Room 에 있을지는 연결 뒤의 `enter` 로 정합니다 — 장면을 옮기면 같은 연결에서 다음 `enter` 를 보냅니다. 세션 쿠키가 있으면 회원, 없으면 손님입니다.

| 연결을 받기 전의 확인 | 실패하면 |
| --- | --- |
| `Origin` 이 허용 목록(`WEB_ORIGIN`)에 있음 | 403 (WebSocket 으로 올리지 않음) |
| 한 접속 주소의 연결 40개 이하 | 연결을 받은 뒤 닫기 코드 4007(`busy`) |

**Room** (`enter.room`):

| `room` | 뜻 | 들어갈 때 서버가 확인하는 것 |
| --- | --- | --- |
| `{ kind: 'plaza' }` | 메인 광장 | 없음 (누구나) |
| `{ kind: 'street', assignmentId }` | 전시 거리. `assignmentId` 는 거리 Room 키 `<주제>:<기간>` — `POST /streets/:category/visits` 의 `room` (0.17.3, 건물 구성과 무관) | 키 모양·주제가 맞고 **지금 기간이거나 바로 앞 기간**일 것 (D-139). 저장된 배정은 필요 없음(0.17.3). 더 지난 키·없는 주제는 `gone` |
| `{ kind: 'gallery', galleryId }` | 전시관 | 전시관이 있고 그 사람이 볼 수 있을 것 (`canView`: 비공개는 주인만, 링크 공개는 누구나) |

회원이면 들어갈 때마다 세션이 살아 있는지도 다시 봅니다(끝났으면 연결을 4008 로 닫음). 한 Room 은 30명에서 다음 방(인스턴스, 최대 12)으로 나뉩니다.

**메시지** (모두 JSON 글자, 2KB 이하):

| 방향 | 메시지 | 내용 |
| --- | --- | --- |
| C→S | `enter` | `{ seq, room, avatar, x, z, yaw, resume }` — Room 에 들어감(다른 Room 에 있었으면 거기서는 바로 나옴). `seq` 는 브라우저가 매기는 번호. `x·z·yaw` 는 서려는 자리. `resume` 은 그 탭만 아는 값(16~64자)으로 같은 탭의 이전 입장을 정리하는 데 씀. **이름·ID·종류는 보내도 읽지 않습니다** |
| S→C | `welcome` | `{ seq, room, instance, you, players, now }` — 들어왔음. `room` 은 Room 이름(`plaza`·`street:<배정 ID>`·`gallery:<ID>`), `instance` 는 몇 번째 방(1부터), `you` 는 서버가 정한 내 모습과 **입장 자리**(서려던 곳에 누가 있으면 가까운 빈 자리, D-138), `players` 는 이미 있는 사람들, `now` 는 서버 시각(ms) |
| S→C | `denied` | `{ seq, reason, room }` — 들어가지 못했거나 들어와 있던 Room 에서 나오게 됨. `gone`(없거나 볼 수 없는 곳, 비공개로 바뀜·지워짐)·`full`(모든 방이 참)·`replaced`(같은 회원·같은 탭이 그 Room 에 다시 들어옴). `seq` 는 그 입장 요청의 번호(나오게 된 경우는 들어올 때의 번호), `room` 은 그 Room 의 이름(0.15.1) — 브라우저는 **둘 다 지금 있으려는 곳과 같을 때만** 따릅니다(다른 곳으로 가는 사이에 온 것은 버림, D-144). **연결은 유지됩니다** |
| C→S | `leave` | `{}` — 지금 Room 에서 나옴 (연결은 둠) |
| C→S | `move` | `{ x, z, yaw, m }` — `m`: 0 서 있음·1 걷기·2 달리기. 100ms 간격으로, 달라졌을 때만 |
| S→C | `state` | `{ now, p: [[id, x, z, yaw, m], …] }` — 방마다 100ms 에 한 번, 바뀐 사람만 (내 것은 빼고) |
| C→S / S→C | `avatar` | `{ avatar }` / `{ id, avatar }` — 외형을 바꿨을 때 |
| S→C | `join` / `leave` | `{ player }` / `{ id }` |
| S→C | `refresh` | `{ room }` — 들어와 있는 전시관의 내용이 바뀜: 작품이 숨겨지거나(주인의 비공개, 관리자의 숨김·삭제 처리·복원) 지워짐 (0.15.1, D-144). 무엇이 바뀌었는지는 담지 않습니다 — 브라우저가 `GET /galleries/:id` 를 **자기 권한으로** 다시 받습니다 |
| C→S / S→C | `ping` / `pong` | `{}` / `{ now }` — 브라우저가 서버가 살아 있는지 묻고 서버가 답함 (0.15.1, D-145). Room 에 들어가기 전에도 답합니다. 메시지 한도에 포함 |
| S→C | `bye` | `{ reason }` — 연결을 닫기 직전: `invalid`·`rate`·`idle`·`session`·`busy` |
| C→S | `enter` 의 `ticket`·`prefer` | (0.16.0) `ticket`: 따라가기·초대의 입장권 — **그 채널에만** 넣고, 안 되면 `denied { reason: moved|full|expired, follow: true }` (다른 채널에 넣지 않음, D-155). 주인이 내민 입장권은 결과와 관계없이 소모됨(0.16.1). 브라우저는 입장권을 그 Room 의 입장에만 붙이고 만료는 서버가 판단(D-157). `prefer`: 다시 들어갈 때 바라는 채널 1~12 — 있고 자리가 있으면 그리로 |
| C→S | `chat` | `{ cid, text }` (0.16.0, D-150) — 지금 들어와 있는 채널에 글. 보낼 곳·이름은 서버가 정함 |
| S→C | `chat` | `{ m: { id, pid, kind, name, handle, text, at }, cid? }` — 같은 채널의 글 (차단 관계인 사람의 글은 오지 않음). 보낸 사람에게는 `cid` 를 붙여 돌려줌 |
| S→C | `chatError` | `{ cid, code, retryMs? }` — `login`(손님)·`verify`(인증 전)·`restricted`(운영자 제한)·`room`(채널 밖)·`rate`(한꺼번에 3, 1초에 1, 1분에 20)·`duplicate`(바로 앞 글과 같은 글 30초, 같은 글 5분에 3번)·`invalid`(빈 글·200자 넘음). 중계하지 않고 연결은 둠 |
| S→C | `invite` · `inviteGone` · `inviteAnswer` | `{ invite: { id, from, place: { kind, label, channel }, expiresAt } }` · `{ id }` · `{ id, accepted, name }` (D-156). 다시 이은 탭은 처리 전 초대를 연결하자마자 받음 |
| S→C | `social` | `{ kind: 'friends' }` — 친구 목록이 바뀜(요청을 받음·수락됨·끊김·차단·공개 설정). 브라우저가 `GET /friends` 로 다시 받음 |

- `player`(= `PresencePlayer`): `{ id, kind: 'member' | 'guest', name, handle, avatar, x, z, yaw, m }`. `id` 는 **Room 에 들어올 때마다 새로 만드는 무작위 값**이고 회원 ID 가 아닙니다. 회원의 내부 ID·이메일·세션·접속 주소·`resume` 은 어떤 메시지에도 없습니다. 손님의 `name` 은 서버가 정한 "손님 ####" 입니다.
- **서버의 이동 제한** (D-140): 지난 위치에서 그 시간에 갈 수 있는 거리(9.5m/s × 시간 + 0.6m)까지만 옮기고, 그 장면의 걸을 수 있는 곳 안으로 밉니다 — 광장은 반지름 30m 안과 분수·문 기둥·건물·가로등·벤치·화단 밖, 거리는 길 안과 벤치·문 기둥 밖, 전시관은 방 안과 기본 벤치·화분·주인이 놓은 가구 밖. 모양이 맞지 않는 메시지(숫자가 아닌 좌표, 팔레트 밖의 외형, 모르는 종류·Room, 이진 데이터)는 연결을 끊습니다(4003). 연결마다 한꺼번에 30개·초당 20개까지 받고, 넘는 것은 버리며 계속하면 끊습니다(4004).
- **한 사람 = 한 캐릭터**: 같은 회원이 같은 Room 에 다시 들어오면(다른 탭) 앞의 것에 `denied replaced` 를 보내 그 Room 에서 뺍니다(방이 나뉘어 있어도). 손님은 탭마다 한 명이고, 같은 `resume` 으로 다시 들어오면 이전 것을 정리합니다.
- **로그인 상태가 바뀌면** (D-137): 로그아웃·로그인 때는 그 세션의, 비밀번호 변경 때는 그 회원의 다른 세션의(바꾼 세션은 유지), 재설정 때는 그 회원의 모든 연결을 서버가 4008(`session`)로 닫습니다. 만료되거나 지워진 세션, 볼 수 없게 된 전시관은 60초마다의 재확인으로 정리합니다. 전시관을 비공개로 바꾸거나 지우면 들어와 있던 다른 사람에게 바로 `denied gone` 이 갑니다. 주인이 가구를 저장하면 그 Room 의 장애물이 바로 바뀝니다.
- **볼 수 없게 된 전시관** (0.15.1, D-144): `denied gone` 을 받은 웹은 그 전시관의 3D 장면·확대 보기·영상 플레이어·방명록을 닫고 "지금은 볼 수 없는 전시관" 화면으로 바꿉니다. 그 뒤의 요청은 서버가 막습니다 — `GET /galleries/:id`·`/related`·`/guestbook`, `GET /artworks/:id/social`·`/comments`, `POST /events` 는 404, 이미지(`GET /files/…`)도 404(브라우저가 가진 사본을 확인하러 와도), 같은 Room 으로의 `enter` 는 `denied gone`. 공개 범위가 바뀌는 순간에 들어오던 사람은 서버가 입장 확인을 다시 합니다. 거리 Room 은 다시 확인하지 않습니다 — 있던 사람은 기간이 바뀌어도 보던 배정의 Room 에 남습니다(D-146).
- **연결 살피기** (0.15.1, D-145): 서버는 20초마다 프로토콜의 ping 프레임으로 묻고 지난 물음에 답이 없는 연결을 4005(`idle`)로 끊습니다(브라우저는 ping 프레임에 알아서 답합니다). **브라우저는 ping 프레임을 보낼 수도 볼 수도 없으므로** 메시지 `ping` 으로 묻습니다: 4초 조용하면 묻고, 8초 조용하면 "느림"으로 표시(연결 유지), 16초 조용하면 스스로 끊고 다시 잇습니다. 연결이 8초 안에 열리지 않거나 `enter` 의 답이 10초 안에 없어도 같습니다.
- 닫기 코드: 4003 `invalid` · 4004 `rate` · 4005 `idle` · 4007 `busy` · 4008 `session`, 서버가 내려갈 때 1001. 웹은 4003·4004 에서는 다시 잇지 않고, 4008 은 바로, 그 밖에는 1·2·4·8·15·15초(±15%) 간격으로 다시 이어 있던 Room 으로 돌아갑니다. 여섯 번 안 되면 연결 실패를 알리고("다시 연결" 버튼) 그 뒤로는 60초에 한 번, 그리고 네트워크·탭·서버가 돌아온 것을 알았을 때 바로 한 번 해 봅니다 (0.15.1, D-145).
- **실시간 접속은 방문 통계를 만들지 않습니다** (광장·거리·전시관 모두). 방문은 `POST /api/events` 의 `gallery_enter`, 거리의 노출은 `POST /streets/visits/:visitId/views` 입니다. NPC 는 서버로 오지 않으며 접속자 수에 없습니다.

| 메서드 · 경로 | 응답 |
| --- | --- |
| `GET /admin/realtime` 🔒 관리자 | `{ enabled, connections, players, members, guests, rooms: [{room, instance, kind, players, members, guests}], sentMessages, sentBytes, receivedMessages, chat: {accepted, rejected, kept}, tickets, invites, recommend: {visits, viewers, recent, cachedCategories}, memory: {rssMB, heapUsedMB}, uptimeSeconds }` (`recommend` 는 0.17.3 추천 구성의 메모리 크기) — 지금 이 순간의 값(서버 메모리). `connections` 는 맺어진 연결, `players` 는 Room 에 들어와 있는 사람. 누적 방문 수가 아닙니다 |
