# Gallery Town

누구나 자신만의 3D 전시관을 만들고, 캐릭터로 다른 사람의 전시관을 걸어 다니며 구경하는 브라우저 기반 소셜 전시관 플랫폼(로컬 MVP).

- 3D 렌더링은 전부 브라우저(WebGL)에서 수행합니다. 서버는 데이터만 다룹니다.
- **되는 것**: 로그인 없이 광장·전시 거리·전시관 둘러보기, NPC 관람객(광장을 산책하고 벤치에 앉고 전시관에 들어가 작품을 감상 — 마을의 분위기를 위한 안내 캐릭터이고 실제로 접속한 다른 사람이 아닙니다. 이름표가 없는 캐릭터가 NPC 입니다), 이메일 회원가입·로그인·이메일 인증, 내 전시관 만들기, **YouTube 영상 작품**(주소로 등록해 사진과 함께 걸고, 액자를 누르면 YouTube 공식 플레이어로 감상 — 영상 파일은 저장하지 않음), 사진 올리기, 전시관 꾸미기(위에서 보며 작품 자리 옮기기, 액자·벽 색·바닥 바꾸기), 캐릭터 꾸미기, 그래픽 품질 선택, 작품 좋아요·댓글과 전시관 방명록, 작품·댓글 신고와 관리자 화면(`/admin`).
- **실시간**: 메인 광장·전시 거리·전시관에서 같은 곳에 있는 실제 사용자끼리 서로의 캐릭터가 보이고 움직임이 전해집니다 (로그인하지 않아도 "손님"으로). 광장에서 만나 같은 거리를 거쳐 같은 전시관까지 함께 갈 수 있습니다.
- **아직 없는 것**: 채팅, 소셜 로그인, 친구·팔로우·알림, 배포. 자세한 현황은 [docs/PROGRESS.md](docs/PROGRESS.md).

## 처음 실행 (새 PC)

필요한 것: Node.js 22 이상, npm 10 이상, Docker (Docker Desktop 등).

```bash
git clone https://github.com/wonyong1008/momentGallery.git
cd momentGallery
npm install
cp .env.example .env      # 로컬 개발용 기본값. 고칠 필요 없음
npm run db:up             # PostgreSQL 17 + Mailpit 컨테이너
npm run db:migrate        # 테이블 생성
npm run db:seed           # 큐레이터(운영자) 전시관 30곳 등록 (여러 번 실행해도 중복 없음)
```

그다음 터미널 두 개에서 각각:

```bash
npm run dev:api           # API 서버  http://127.0.0.1:8787
```

```bash
npm run dev               # 웹        http://localhost:5173
```

브라우저에서 <http://localhost:5173> 을 엽니다. 웹 개발 서버가 `/api` 요청을 API 서버로 넘겨줍니다.

API 와 DB 가 연결됐는지는 이렇게 확인합니다. API 서버 콘솔에는 요청마다 `[api] GET /api/health 200 3ms` 같은 한 줄이 찍힙니다.

```bash
curl http://127.0.0.1:8787/api/health        # {"status":"ok","db":"ok"}  — DB 에 닿지 않으면 503 {"status":"degraded","db":"down"}
```

```bash
curl http://127.0.0.1:8787/api/galleries     # DB 에 들어 있는 공개 전시관 30곳
```

API 서버 없이 `npm run dev` 만 실행해도 광장과 운영자 전시관은 볼 수 있습니다(번들된 시드 데이터). 로그인과 내 전시관만 비활성화됩니다.

## 명령

| 명령 | 설명 |
| --- | --- |
| `npm run dev` | 웹 개발 서버 (Vite, 5173 — 이 컴퓨터(127.0.0.1)에서만 열림) |
| `npm run dev:lan` | 같은 Wi-Fi 의 휴대폰으로 확인할 때만: 웹 개발 서버를 사설 IP 에도 연다 (`docs/DEVICE_TESTING.md`) |
| `npm run dev:api` | API 개발 서버 (Hono, 8787, 파일 변경 시 재시작) |
| `npm run db:up` / `npm run db:down` | DB·Mailpit 컨테이너 시작 / 중지·삭제 (데이터는 Docker 볼륨에 남아 다시 올리면 그대로) |
| `npm run db:migrate` | 마이그레이션 적용 |
| `npm run db:generate` | 스키마(`apps/api/src/db/schema.ts`)를 고친 뒤 마이그레이션 SQL 생성 |
| `npm run db:seed` | 주제·운영자 전시관·작품 등록 (멱등) |
| `npm run typecheck:all` | 웹 + API 타입 검사 |
| `npm run test:all` | 웹 + API 테스트 (API 테스트는 DB 컨테이너가 켜져 있어야 함. 테스트용 DB `gallery_town_test` 를 스스로 만든다) |
| `npm run build` | 웹 프로덕션 빌드 (`apps/web/dist`) |

로컬 주소: 웹 5173 · API 8787 · PostgreSQL 5432 · Mailpit 웹 8025 (SMTP 1025). 컨테이너 포트는 모두 127.0.0.1 에만 열립니다.

DB 를 완전히 비우려면 `docker compose down -v` (볼륨 삭제) 후 `db:up` → `db:migrate` → `db:seed`. 올린 사진은 `apps/api/storage/` 에 있으며 Git 에 포함되지 않습니다.

### 메일 (이메일 인증, 비밀번호 재설정)

가입하면 인증 메일이 발송되고, 메일의 링크를 눌러야 전시관을 만들 수 있습니다. 로컬에서는 메일이 실제로 나가지 않고 **Mailpit** 이 받습니다. <http://127.0.0.1:8025> 에서 받은 메일을 열어 링크를 누르면 됩니다.

- `.env` 의 `SMTP_HOST=127.0.0.1`, `SMTP_PORT=1025` 가 Mailpit 을 가리킵니다 (`.env.example` 기본값). 이전에 만든 `.env` 에 이 두 줄이 주석으로 남아 있다면 주석을 풀거나 `cp .env.example .env` 를 다시 하세요.
- Mailpit 이 꺼져 있거나 `SMTP_HOST` 를 비워 두면 메일 내용(링크 포함)이 API 서버 콘솔에 출력됩니다.
- 받은 메일은 Mailpit 컨테이너가 꺼지면 사라집니다.

## 조작

| | PC | 모바일 |
| --- | --- | --- |
| 이동 | WASD / 방향키, 또는 바닥 클릭 | 왼쪽 아래 조이스틱, 또는 바닥 탭 |
| 달리기 | Shift | — |
| 시점 | 걷는 동안 자동으로 캐릭터 뒤를 따라감. 드래그로 둘러보기, 휠로 확대/축소 | 자동 따라가기 + 화면 드래그 |
| 상호작용 (입장·나가기·작품 보기) | E, 또는 화면 아래 안내 버튼 | 안내 버튼 탭 |
| 작품 확대 | 액자 클릭 또는 작품 앞에서 E. ←/→, Esc | 액자 탭 |

상단 메뉴: **내 전시관**(로그인·전시관 만들기·사진 올리기) · **탐색** · **주제** · **캐릭터**(기본형·헤어스타일, 머리·상의·바지·신발 색) · **설정**(그래픽 품질).

## 주소

| 경로 | 장면 |
| --- | --- |
| `/` | 메인 광장 |
| `/street/{category}` | 주제별 전시 거리 (`photo`, `illustration`, `travel`, `pets`, `family`, `free`) |
| `/gallery/{galleryId}` | 전시관 내부. 공유 링크로 직접 열 수 있음 |
| `/reset-password?token=…` | 비밀번호 재설정 (메일의 링크) |
| `/verify-email?token=…` | 이메일 인증 (메일의 링크) |

## 저장소 구조

```
apps/web/          프론트엔드 (React + TypeScript + Vite + three.js / React Three Fiber)
  src/api/         API 클라이언트, 로그인 상태
  src/data/        전시관 데이터 접근 (번들 시드 → API 로 교체)
  src/game/        렌더링과 무관한 로직: 충돌, 입력, 레이아웃, NPC, 품질 단계
  src/three/       3D 컴포넌트와 텍스처
  src/scenes/      광장·거리·전시관 장면, 내부 테마 7종
  src/ui/          HUD, 패널, 계정·내 전시관 화면
  public/seed/     운영자 전시관 작품 (스크립트 생성물)
  public/textures/ CC0 재질 텍스처
apps/api/          백엔드 (Hono + Zod + Drizzle ORM + PostgreSQL)
  src/db/          스키마, 마이그레이션 실행, 시드
  src/routes/      auth · me · galleries · artworks · files
  src/lib/         비밀번호·토큰, 이미지 처리, 저장소, 메일, 요청 제한, 요청 로그
  drizzle/         마이그레이션 SQL
  test/            통합 테스트 (실제 PostgreSQL)
packages/shared/   웹과 API 가 함께 쓰는 상수·타입 (주제, 테마, 팔레트, 제한, DTO)
docs/              제품·설계·진행 문서
docker-compose.yml PostgreSQL 17, Mailpit
```

## 문서

| 문서 | 내용 |
| --- | --- |
| [docs/PROGRESS.md](docs/PROGRESS.md) | **이어서 작업하려면 여기부터.** 완료·남은 일, 테스트 결과, 성능 측정, 알려진 문제 |
| [docs/TODO.md](docs/TODO.md) | 남은 작업 |
| [docs/DECISIONS.md](docs/DECISIONS.md) | 기술·기획 결정과 이유 |
| [docs/PRD.md](docs/PRD.md) | 제품 요구사항 |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | 시스템 구조, 데이터 모델, 보안 |
| [docs/API.md](docs/API.md) | REST API 명세 |
| [docs/ASSET_LICENSES.md](docs/ASSET_LICENSES.md) | 에셋 출처와 라이선스 |
| [docs/TEST_PLAN.md](docs/TEST_PLAN.md) | 테스트 시나리오 |
| [docs/AWS_COST.md](docs/AWS_COST.md) | AWS 비용 검토 (배포는 보류 중) |
| [docs/CHANGELOG.md](docs/CHANGELOG.md) | 변경 내역 |
