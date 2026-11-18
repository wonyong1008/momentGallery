# 아키텍처

최종 수정: 2026-11-18

## 1. 전체 그림

```
브라우저 (모든 3D 렌더링 · NPC 시뮬레이션)
 ├─ 정적 파일: SPA 번들, 운영자 작품 SVG        ← 정적 호스팅 (S3 + CloudFront)
 ├─ REST API: 전시관·작품·인증·업로드 URL       ← API Gateway(HTTP) + Lambda + DynamoDB   [Phase 4, 미구현]
 ├─ 이미지: 사용자 업로드                        ← S3 (사전 서명 URL)                      [Phase 4, 미구현]
 └─ 실시간: Room 단위 위치·행동 중계             ← WebSocket Room 서버                     [Phase 5, 미구현]
```

현재 저장소에는 **브라우저 쪽(`apps/web`)만** 있습니다. 서버 구성은 계획이며 [AWS_COST.md](AWS_COST.md)에 후보와 비용을 정리했습니다.

## 2. 기술 스택 (설치된 버전)

React 19.3 · TypeScript 7.0 · Vite 8.3 · three.js 0.187 · @react-three/fiber 9.8 · @react-three/drei 10.7 · zustand 5.1 · react-router-dom 7.18 · Vitest 5.1. npm workspaces (`apps/*`).

## 3. 프론트엔드 구조

```
src/
  main.tsx, App.tsx      진입점. 경로 → 장면 결정, Canvas, HUD
  store.ts               UI 상태(zustand): 상호작용 안내, 확대 보기, 패널, 화면 전환, 옷 색
  data/                  types, categories, galleries(시드 접근), seed/galleries.json
  game/                  ── three.js·React 없이 동작하는 로직 ──
    collision.ts         원·회전 사각형 충돌, 경계, 카메라 가림 판정
    input.ts             키·조이스틱·카메라 각도·클릭 이동 목적지 (전역 객체)
    controls.ts          키보드/포인터 이벤트 → input
    nav.ts               장면 전환(goTo), 시작 위치, 전시관 복귀 지점
    galleryExit.ts       전시관 나가기 규칙
    quality.ts           기기별 품질(그림자·반사·DPR)
    playerState.ts       현재 플레이어 위치
    layouts/             plaza / street / gallery 의 좌표·충돌체·NPC 경로·시작 위치
    npc/npcSim.ts        NPC 유한 상태 머신
  three/                 Player, CharacterCrowd, NpcCrowd, GalleryBuilding, Gate, Scenery,
                         Instanced, TextPlane/textTexture, proceduralTextures, useImageTexture
  scenes/                PlazaScene, StreetScene, GalleryScene
  ui/                    Hud, Panels, Lightbox, Joystick
```

### 3.1 장면과 라우팅

- 경로가 곧 장면(Room)입니다: `/` 광장, `/street/{category}` 거리, `/gallery/{id}` 전시관.
- `<Canvas>` 는 하나만 두고 그 안의 장면 컴포넌트를 경로를 key 로 교체합니다. 장면이 바뀌면 이전 장면의 지오메트리·재질·텍스처가 해제됩니다. 전시관 작품 텍스처는 그 전시관에 들어갈 때만 로드됩니다.
- 캔버스 안에서는 라우터 훅을 쓰지 않고 `game/nav.ts` 를 통해 이동합니다(`App` 이 `navigate` 를 등록). 이동 시 화면을 잠깐 어둡게 하고, 목적지 경로에 맞는 시작 위치(`spawnFor`)를 넘깁니다.
- 전시관에 걸어서 들어오면 들어온 건물 앞을 기억했다가 그 자리로, 공유 링크로 들어왔으면 그 전시관이 있는 주제 거리의 건물 앞으로 나갑니다.

### 3.2 좌표와 레이아웃

- Y 가 위, 바닥은 XZ 평면. `yaw = 0` → +Z, `yaw = π/2` → +X. 건물·액자의 정면은 로컬 +Z.
- 장면의 모든 수치(건물 위치, 문, 충돌체, 경계, NPC 지점, 시작 위치)는 `game/layouts/*` 가 만들고, 장면 컴포넌트는 그 값을 그리기만 합니다. 덕분에 "NPC 경로가 장애물을 지나지 않는가" 같은 것을 단위 테스트로 검증합니다.
- 광장: 반지름 30 의 원. 둘레 12자리(30° 간격) 중 짝수 자리는 거리 입구, 홀수 자리는 그 주제의 대표 전시관.
- 거리: +Z 로 뻗은 직선(폭 14, 길이 57). 양옆 3개씩 6개 부지에 해당 주제 전시관을 앞에서부터 채우고, 남는 부지는 "입주 준비 중".
- 전시관: 14×20×5 방. 액자 슬롯 10곳(안쪽 벽 2, 양옆 벽 3+3, 문 옆 2). 작품의 `slot` 값이 자리.

### 3.3 이동·충돌·카메라

- 물리 엔진 없이 캐릭터(원)와 장애물(원/회전 사각형)을 밀어내는 2D 충돌만 씁니다.
- 이동은 카메라 기준. 걷는 동안 카메라가 캐릭터 방향으로 서서히 따라 돌고(뒤로 걸을 때 제외), 드래그 중에는 수동 시점입니다.
- 카메라는 캐릭터에서 원하는 위치까지 14단계로 나아가다 막히기 직전까지만 물러납니다. 실내는 방 경계와 천장도 막고, 야외는 건물만 막습니다. 카메라가 캐릭터에 1.7m 안으로 붙으면 캐릭터를 숨깁니다.
- 상호작용: 장면이 `Interactable[]`(위치·반경·문구·동작)을 주면 플레이어가 6프레임마다 가장 가까운 것을 스토어에 올리고, E 키나 안내 버튼이 그 동작을 실행합니다.

### 3.4 NPC

- `NpcSim` 은 지점 그래프 위에서 IDLE → WALK → LOOK_AT_ART → IDLE 을 도는 순수 클래스입니다. 시드 난수라 재현 가능합니다.
- 렌더링(`NpcCrowd` → `CharacterCrowd`)과 분리되어 있어, 나중에 행동 모델을 바꾸거나(대화형 도슨트) 서버 시뮬레이션으로 옮길 수 있습니다.
- NPC 는 서로·플레이어와 충돌하지 않습니다(알려진 제한).

### 3.5 렌더링과 성능

| 기법 | 구현 |
| --- | --- |
| InstancedMesh | 캐릭터 전원(부위별 9개 메시), 나무·가로등·벤치·꽃·화단 |
| 리소스 재사용 | 절차적 무늬 텍스처는 (종류, 반복) 조합당 1개를 전 장면에서 공유 |
| 텍스처 최적화 | 작품 텍스처는 긴 변 1024px 로 축소, 간판은 캔버스 텍스처 |
| 거리 기반 상세도 | 건물은 44m 안에서만 문·창·간판·대표 이미지를 그림. NPC 는 28m 밖에서 팔다리 애니메이션·이름표 생략 |
| 지연 로딩 | 전시관 내부와 작품은 입장할 때 로드 |
| 모바일 | DPR 최대 1.5, 그림자 맵·바닥 반사·안티앨리어싱 끔, 프레임 저하 시 DPR 1 |
| 해제 | 장면 교체 시 R3F 가 자동 dispose, 직접 만든 텍스처·지오메트리는 effect 정리에서 dispose |

조명: 반구광 + 그림자를 드리우는 방향광 1개(플레이어를 따라다니는 2048 그림자 맵). 하늘은 그라데이션 셰이더 돔, 먼 산은 안개에 묻히는 능선 메시 2겹.

## 4. 백엔드 계획 (Phase 4~5)

- `apps/api`: TypeScript. 핸들러는 순수 함수로 두고, 로컬에서는 Node HTTP 서버가, AWS 에서는 Lambda 가 같은 핸들러를 호출합니다.
- 저장소 인터페이스 두 개만 추상화합니다: `GalleryStore`(로컬: JSON 파일 / AWS: DynamoDB), `ImageStore`(로컬: 디스크 / AWS: S3). 그 이상의 계층은 만들지 않습니다.
- 프론트는 `src/data/galleries.ts` 의 함수 본문만 fetch 로 바꿉니다(호출부 유지).
- 실시간: `RoomTransport` 인터페이스(입장·퇴장·상태 송수신) 뒤에 로컬 WebSocket 서버를 먼저 붙이고, AWS 어댑터를 나중에 붙입니다. 메시지당 과금 서비스는 위치 동기화에 비싸므로 소형 상시 서버가 1순위 후보입니다(AWS_COST.md §4).
- API 명세 초안은 [API.md](API.md).

## 5. 보안 설계 메모 (Phase 4 에 구현)

- 비공개 전시관: API 가 소유자에게만 반환하고, 이미지는 추측 불가능한 키 + 짧은 만료의 서명 URL 로만 제공. 공유 미리보기 메타데이터에도 넣지 않음.
- 업로드: 브라우저에서 캔버스로 다시 그려 EXIF 제거·리사이즈 → 서버가 매직 바이트로 형식 확인, 크기·개수 제한, 소유자 확인 → 서버가 정한 키로 저장.
- 인증 토큰은 HttpOnly 쿠키 또는 메모리 보관. 비밀키는 환경 변수/Secrets 로만.
