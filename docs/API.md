# API 명세 (초안)

최종 수정: 2026-11-18. **아직 구현되지 않았습니다.** Phase 4~5 에서 구현하며 달라지면 이 문서를 먼저 고칩니다. 현재 프론트엔드는 번들된 시드 데이터(`apps/web/src/data/galleries.ts`)를 읽습니다.

## 공통

- 기본 경로 `/api`, JSON, UTF-8.
- 인증: 로그인 후 받은 세션(방식 미정 — DECISIONS "열려 있는 결정"). 아래에서 🔒 는 로그인 필요, 👑 는 관리자.
- 오류: `{ "error": { "code": "NOT_FOUND", "message": "..." } }`. 코드: `BAD_REQUEST` 400, `UNAUTHORIZED` 401, `FORBIDDEN` 403, `NOT_FOUND` 404, `CONFLICT` 409, `PAYLOAD_TOO_LARGE` 413, `RATE_LIMITED` 429.
- 비공개 전시관은 소유자가 아니면 **존재하지 않는 것처럼** 404 를 돌려줍니다.

## 자료 구조

이미 프론트엔드가 쓰는 형태입니다 (`apps/web/src/data/types.ts`).

```ts
type CategoryId = 'photo' | 'illustration' | 'travel' | 'pets' | 'family' | 'free';

interface Gallery {
  id: string;                 // 불변. /gallery/{id}
  title: string;              // 1~40자
  category: CategoryId;
  description: string;        // 0~300자
  ownerName: string;
  exterior: 'classic' | 'modern' | 'cottage';
  exteriorColor: string;      // #rrggbb
  interiorTheme: 'white' | 'wood' | 'dark';
  isPublic: boolean;
  isOperator: boolean;
  coverImageUrl: string;
  artworks: Artwork[];        // 최대 10
}

interface Artwork {
  id: string;
  title: string;              // 0~60자
  description: string;        // 0~300자
  imageUrl: string;
  slot: number;               // 0~9, 전시관 안에서 중복 불가
}
```

## 전시관

| 메서드 | 경로 | 설명 |
| --- | --- | --- |
| GET | `/galleries?category=&cursor=&limit=` | 공개 전시관 목록 (작품은 대표 이미지만) |
| GET | `/galleries/{id}` | 전시관 상세. 비공개는 소유자만 |
| GET | `/galleries/{id}/neighbors?session=` | 이웃 전시관 목록. 같은 `session` 값에는 같은 결과 |
| GET | `/me/gallery` 🔒 | 내 전시관 (없으면 404) |
| POST | `/me/gallery` 🔒 | 내 전시관 만들기. 이미 있으면 409 (회원당 1개) |
| PATCH | `/me/gallery` 🔒 | 제목·소개·주제·템플릿·외관·공개 여부 수정 |
| PUT | `/me/gallery/artworks` 🔒 | 작품 목록 전체 교체 (순서·슬롯·제목·설명). 저장된 이미지 키만 참조 가능 |
| DELETE | `/me/gallery` 🔒 | 내 전시관과 이미지 삭제 |

## 이미지 업로드

1. `POST /me/gallery/uploads` 🔒 `{ contentType, size }` → `{ uploadUrl, imageKey, expiresAt }`. 서버가 형식(JPEG·PNG·WebP), 크기(예: 2MB 이하), 개수(10장)를 확인하고 서버가 정한 무작위 키로 사전 서명 URL 을 발급합니다.
2. 브라우저가 리사이즈·EXIF 제거를 마친 파일을 `uploadUrl` 로 PUT.
3. `POST /me/gallery/uploads/{imageKey}/complete` 🔒 → 서버가 저장된 파일의 매직 바이트와 크기를 다시 확인한 뒤 사용 가능 상태로 표시. 실패하면 파일을 지웁니다.

비공개 전시관의 `imageUrl` 은 짧은 만료의 서명 URL 로 내려줍니다.

## 인증·신고·관리

| 메서드 | 경로 | 설명 |
| --- | --- | --- |
| GET | `/me` 🔒 | 내 정보 (표시 이름, 전시관 보유 여부) |
| POST | `/reports` | `{ galleryId, artworkId?, reason }` 신고. IP 기준 Rate Limit |
| GET | `/admin/reports` 👑 | 신고 목록 |
| POST | `/admin/galleries/{id}/hide` 👑 | 전시관 숨김 |
| DELETE | `/admin/galleries/{id}/artworks/{artworkId}` 👑 | 작품 삭제 |

## 실시간 (WebSocket)

Room ID 는 경로와 같습니다: `plaza`, `street:{category}`, `gallery:{id}`. 서버는 같은 Room 안에서만 중계합니다.

| 방향 | 메시지 | 내용 |
| --- | --- | --- |
| C→S | `join` | `{ room, name, look }` |
| S→C | `welcome` | `{ id, peers: [{ id, name, look, x, z, yaw, state }] }` |
| C→S | `move` | `{ x, z, yaw, state }` — 움직일 때만, 초당 최대 5회 |
| S→C | `peer` | `{ id, x, z, yaw, state }` |
| S→C | `joined` / `left` | `{ id, name, look }` / `{ id }` |

`state`: `idle` \| `walk` \| `look`. 서버는 좌표 범위와 전송 빈도를 검증하고 Room 정원(30명)을 넘으면 새 인스턴스를 만듭니다. NPC 는 서버로 보내지 않으며 접속자 수에 포함하지 않습니다.
