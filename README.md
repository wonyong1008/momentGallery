# Gallery Town

누구나 자신만의 3D 전시관을 만들고, 캐릭터로 다른 사람의 전시관을 걸어 다니며 구경하는 브라우저 기반 소셜 전시관 플랫폼(MVP).

- 3D 렌더링은 전부 브라우저(WebGL)에서 수행합니다. 서버는 데이터와 실시간 상태만 다룹니다.
- 현재 단계: **Phase 0~1 완료 + Phase 2·3 일부** — 로그인 없이 광장을 돌아다니고, NPC 관람객을 만나고, 운영자 전시관 12곳에 들어가 작품을 감상할 수 있습니다.
- 아직 없는 것: 로그인, 내 전시관 만들기, 이미지 업로드, 실시간 멀티플레이어, 백엔드 전체. 자세한 현황은 [docs/PROGRESS.md](docs/PROGRESS.md).

## 실행

Node.js 22 이상, npm 10 이상이 필요합니다. 클라우드 계정이나 환경 변수는 필요 없습니다.

```bash
npm install
npm run dev        # http://localhost:5173
```

| 명령 | 설명 |
| --- | --- |
| `npm run dev` | 개발 서버 (Vite, 포트 5173) |
| `npm run build` | 타입 검사 후 프로덕션 빌드 (`apps/web/dist`) |
| `npm run preview` | 빌드 결과 미리 보기 |
| `npm test` | 단위 테스트 (Vitest) |
| `npm run typecheck` | 타입 검사만 |
| `npm run seed:art` | 운영자 전시관 예시 작품(SVG) 다시 생성. 결정적이라 반복 실행해도 결과가 같습니다 |

## 조작

| | PC | 모바일 |
| --- | --- | --- |
| 이동 | WASD / 방향키, 또는 바닥 클릭 | 왼쪽 아래 조이스틱, 또는 바닥 탭 |
| 달리기 | Shift | — |
| 시점 | 걷는 동안 자동으로 캐릭터 뒤를 따라감. 드래그하면 직접 둘러보기, 휠로 확대/축소 | 자동 따라가기 + 화면 드래그 |
| 상호작용 (입장·나가기·작품 보기) | E, 또는 화면 아래 안내 버튼 클릭 | 화면 아래 안내 버튼 탭 |
| 작품 확대 | 액자 클릭 또는 작품 앞에서 E. ←/→ 로 넘기기, Esc 로 닫기 | 액자 탭 |

## 주소

| 경로 | 장면 |
| --- | --- |
| `/` | 메인 광장 |
| `/street/{categoryId}` | 주제별 전시 거리 (`photo`, `illustration`, `travel`, `pets`, `family`, `free`) |
| `/gallery/{galleryId}` | 전시관 내부. 공유 링크로 직접 열 수 있고 새로고침해도 유지됩니다 |

## 저장소 구조

```
apps/web/                 프론트엔드 (React + TypeScript + Vite + Three.js/R3F)
  scripts/                시드 작품 생성 스크립트
  public/seed/            운영자 전시관 작품 SVG (생성물, 저장소에 포함)
  src/data/               전시관·주제 데이터 (지금은 번들된 시드)
  src/game/               렌더링과 무관한 게임 로직: 충돌, 입력, 레이아웃, NPC 상태 머신
  src/three/              3D 컴포넌트: 캐릭터, 건물, 소품, 텍스처
  src/scenes/             광장·거리·전시관 장면
  src/ui/                 HUD, 패널, 확대 보기, 조이스틱
docs/                     제품·설계·진행 문서
```

백엔드(`apps/api`)와 공용 타입(`packages/shared`)은 Phase 4 에서 추가합니다. 설계는 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## 문서

| 문서 | 내용 |
| --- | --- |
| [docs/PROGRESS.md](docs/PROGRESS.md) | **다음 작업을 이어가려면 여기부터.** 완료·진행·남은 일, 테스트 결과, 발견한 문제 |
| [docs/TODO.md](docs/TODO.md) | 남은 작업 목록 |
| [docs/DECISIONS.md](docs/DECISIONS.md) | 기술·기획 결정과 이유 |
| [docs/PRD.md](docs/PRD.md) | 제품 요구사항 |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | 시스템 구조 |
| [docs/API.md](docs/API.md) | API 명세 (초안, 미구현) |
| [docs/AWS_COST.md](docs/AWS_COST.md) | AWS 구성안과 예상 비용 |
| [docs/TEST_PLAN.md](docs/TEST_PLAN.md) | 테스트 시나리오 |
| [docs/CHANGELOG.md](docs/CHANGELOG.md) | 변경 내역 |

## 콘텐츠와 라이선스

운영자 전시관의 작품 72점은 `apps/web/scripts/generate-seed-art.mjs` 가 코드로 그려 만든 자체 제작 이미지입니다. 외부 이미지·3D 모델·폰트 파일은 사용하지 않았습니다.
