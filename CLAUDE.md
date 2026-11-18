# Gallery Town — 작업 안내

브라우저 기반 3D 소셜 전시관 MVP. 세션을 시작하면 먼저 `docs/PROGRESS.md`(현황·다음 우선순위)와 `docs/DECISIONS.md`(바꾸면 안 되는 결정)를 읽는다.

## 명령

- `npm run dev` — 개발 서버 (포트 5173). `.claude/launch.json` 의 `web` 구성으로도 실행된다.
- `npm run typecheck && npm test && npm run build` — 작업 단위를 끝낼 때마다 셋 다 통과시킨다.
- `npm run seed:art` — `apps/web/src/data/seed/galleries.json` 을 고쳤을 때 작품 SVG 를 다시 만든다.

## 지켜야 할 것

- 문서 갱신: 기능을 끝내면 `docs/PROGRESS.md`·`docs/TODO.md`·`docs/CHANGELOG.md` 를 고치고, 결정이 생기면 `docs/DECISIONS.md` 에 번호를 붙여 추가한다. 테스트하지 않은 것은 완료로 적지 않는다.
- 유료 리소스 생성, 실제 배포, 외부 유료 API 활성화, 외부 에셋 파일 내려받기는 사용자 승인 후에만 한다.
- 비밀키·AWS 자격 증명을 코드나 저장소에 넣지 않는다.
- NPC 는 실제 접속자로 위장하지 않는다 (이름표에 항상 "NPC" 표기, 접속자 수에 포함 금지).

## 코드 구조 요점

- `apps/web/src/game/` 은 three.js·React 없이 동작하는 순수 로직(충돌, 레이아웃, NPC 상태 머신)이고 단위 테스트 대상이다. 장면의 좌표·충돌체·NPC 경로는 `game/layouts/*` 에서만 정의한다.
- 캔버스(R3F) 안에서는 라우터 훅을 쓰지 않는다. 장면 전환은 `game/nav.ts` 의 `goTo` / `enterGallery`, 전시관 나가기는 `game/galleryExit.ts`.
- 매 프레임 바뀌는 값(플레이어 위치, 입력, 카메라 각도)은 React state 가 아닌 모듈 객체(`game/input.ts`, `game/playerState.ts`)에 둔다. UI 상태만 zustand(`store.ts`).
- 캐릭터는 플레이어·NPC 모두 `three/CharacterCrowd.tsx`(부위별 InstancedMesh)로 그린다.
- 텍스처가 로드된 뒤 재질에 `map` 을 끼워 넣을 때는 재질에 `key` 를 주어 새로 만든다 (그러지 않으면 검게 나온다 — DECISIONS D-014).
- 방향 규약: `yaw = 0` 이 +Z, `yaw = π/2` 가 +X. 건물·액자의 정면은 로컬 +Z.
- 개발 모드에서 `window.__gt`(플레이어 위치·입력·스토어), `window.__gl`(렌더러 통계)로 상태를 확인할 수 있다. 브라우저 탭이 숨겨져 있으면 캔버스가 초기화되지 않으니 검증할 때는 탭을 앞으로 띄운다.
