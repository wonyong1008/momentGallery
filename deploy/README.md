# 운영 구성 (단일 서버 · Docker Compose)

0.17.1 에서 만든 **배포 전 설정 예제와 절차**입니다. 실제 클라우드(Oracle Cloud·AWS)에는 아직 올리지 않았습니다 (D-024). 결정은 D-163~D-167, 출시 준비 현황은 `docs/BETA_READINESS.md`.

```text
인터넷 ──443/80──▶ web (Caddy: HTTPS·정적 파일·/api 프록시) ──edge 망──▶ api (Hono + WebSocket, 한 프로세스) ──internal 망──▶ db (PostgreSQL 17)
                    볼륨 caddy_data(인증서)                               볼륨 uploads(사진)                         볼륨 pgdata
```

| 파일 | 내용 |
| --- | --- |
| `Dockerfile` | `api`(node 22, tsx 로 TypeScript 를 바로 실행)·`web`(Caddy + 웹 빌드) 두 이미지 |
| `Caddyfile` | HTTPS, 보안 헤더(CSP·HSTS 등), `/api/*` 프록시(HTTP·WebSocket), SPA 라우팅 |
| `docker-compose.prod.yml` | 운영 구성. 바깥 포트는 Caddy 의 80·443 뿐 |
| `.env.prod.example` | 운영 환경 변수 예시 → `deploy/.env.prod` 로 복사(Git 에 넣지 않음) |
| `docker-compose.localcheck.yml` | 이 구성을 Mac 에서 검증할 때만 덧붙이는 것 (Mailpit) |
| `backup.sh`·`restore.sh` | 백업과 복원 |

## 단일 서버 전제 (D-165) — 꼭 읽기

- **API 프로세스는 하나만 띄운다.** 실시간 Room·채널 인원·입장권(30초)·초대(2분)·채팅 최근 글(신고 확인용)·요청 한도·접속 수가 **그 프로세스의 메모리**에 있다. Redis 같은 공용 저장소는 두지 않았다.
- 두 개가 뜨면 생기는 일:
  - 같은 장소에 있어도 다른 프로세스에 붙은 사람끼리는 서로 보이지 않고 채팅이 닿지 않는다. 친구 따라가기·초대가 "친구가 오프라인"으로 실패한다.
  - 요청 한도(로그인·가입·재설정 메일·업로드·채팅)가 프로세스마다 따로라 한도가 사실상 두 배가 된다.
  - 하루 한 번의 정리 작업(행동 이벤트 90일·채팅 증거 90일)이 두 번 돈다 (결과는 같지만 낭비).
- 그래서 구성에서 막아 두었다: `api` 의 `container_name` 고정(`--scale api=2` 거부), 고정 IP(같은 서비스로 `run` 한 두 번째 컨테이너는 뜨지 않음). 서버를 두 대로 늘리려면 D-129 의 공용 저장소부터.
- **재시작하면 실시간 상태가 사라진다**: 접속해 있던 사람은 "다시 잇는 중" 안내 뒤 저절로 다시 들어온다(0.17.1 에서 확인 — 종료 신호를 받으면 WebSocket 을 1001 로 닫음). 처리 전 초대·입장권·신고 전의 채팅 글은 없어진다. 배포는 사용자가 적은 시간에.

## 볼륨 — 지우면 안 되는 것

| 볼륨 | 내용 | 잃으면 |
| --- | --- | --- |
| `pgdata` | DB 전체 | 모든 회원·전시관 — **백업에서만 되살릴 수 있음** |
| `uploads` | 회원이 올린 사진 (`/data/uploads`) | 사진이 빈 액자로 — 백업에서만 |
| `caddy_data` | 인증서와 키 | 다시 발급받음 (발급 횟수 제한에 걸릴 수 있음) |
| `caddy_config` | Caddy 의 자동 설정 | 다시 만들어짐 |

`docker compose down` 은 볼륨을 지우지 않는다. **`down -v`, `docker volume prune` 은 운영 서버에서 쓰지 않는다.** 이미지를 새로 만들거나 컨테이너를 다시 만들어도(`up -d --build`) 볼륨은 그대로다(0.17.1 에서 확인).

## 처음 설치

서버에 Docker Engine 과 Compose 플러그인을 설치하고, 도메인의 A 레코드를 서버 IP 로 맞추고, 방화벽에서 80·443 만 연다.

```bash
git clone <저장소> gallery-town && cd gallery-town
cp deploy/.env.prod.example deploy/.env.prod   # 값 채우기, chmod 600
```

비밀값 셋(`POSTGRES_PASSWORD`, `ACCOUNT_HASH_SECRET`, SMTP 계정)은 `openssl rand -base64 48` 처럼 무작위로 만든다. `ACCOUNT_HASH_SECRET`(0.17.5, D-175)은 탈퇴한 회원의 이메일을 HMAC 으로 바꾸는 키라 **DB 백업과 따로 보관**한다 — 백업이 새어도 이메일 목록으로 맞춰 볼 수 없게. 바꾸면 그 전에 남긴 제재 기록(최대 30일)이 재가입에 이어지지 않는다.

```bash
docker compose -f deploy/docker-compose.prod.yml --env-file deploy/.env.prod build
```

```bash
docker compose -f deploy/docker-compose.prod.yml --env-file deploy/.env.prod up -d db
```

```bash
docker compose -f deploy/docker-compose.prod.yml --env-file deploy/.env.prod run --rm --no-deps api npm run db:migrate
```

```bash
docker compose -f deploy/docker-compose.prod.yml --env-file deploy/.env.prod run --rm --no-deps api npm run db:seed
```

```bash
docker compose -f deploy/docker-compose.prod.yml --env-file deploy/.env.prod up -d
```

관리자 지정 (가입한 뒤):

```bash
docker compose -f deploy/docker-compose.prod.yml --env-file deploy/.env.prod exec api npm run admin:grant -- <이메일>
```

`run` 은 API 가 떠 있지 않을 때만 쓴다(고정 IP 때문에 두 번째 컨테이너가 뜨지 않음). 떠 있으면 `exec api ...`.

## 사이트 주소 (공유 미리보기)

도메인은 코드에 적혀 있지 않다(D-178). 공유 미리보기(Open Graph)의 주소를 절대 주소로 넣으려면 웹 이미지를 만들 때 준다: `docker compose -f deploy/docker-compose.prod.yml build --build-arg PUBLIC_ORIGIN=https://<도메인> web`. 주지 않으면 `og:url` 이 빠지고 그림 주소가 상대 경로로 들어간다(일부 서비스는 미리보기 그림을 못 읽는다).

## 업데이트

```bash
git pull && docker compose -f deploy/docker-compose.prod.yml --env-file deploy/.env.prod build
```

```bash
deploy/backup.sh
```

```bash
docker compose -f deploy/docker-compose.prod.yml --env-file deploy/.env.prod up -d
```

```bash
docker compose -f deploy/docker-compose.prod.yml --env-file deploy/.env.prod exec api npm run db:migrate
```

새 마이그레이션이 지금 코드와 맞지 않으면 API 가 잠깐 오류를 낼 수 있다 — 열을 더하기만 하는 마이그레이션이면 순서를 바꿔 먼저 `db:migrate` 를 한다.

## 실제 클라이언트 주소 (D-163)

Caddy 는 사용자가 보낸 `X-Forwarded-For` 를 버리고 실제 접속 주소만 넣는다. API 는 `TRUSTED_PROXIES`(Caddy 의 고정 주소 `172.30.0.10`)에서 온 요청에서만 그 헤더를 읽고, 다른 곳에서 바로 온 요청의 헤더는 무시한다. 로그인·가입·재설정·사용자 검색의 주소별 한도, WebSocket 의 주소당 40연결, 비회원 방문자 구분이 모두 이 주소를 쓴다.

- Caddy 앞에 CDN·로드 밸런서를 더 두면, 그 주소 대역을 Caddy 의 `trusted_proxies` 와 API 의 `TRUSTED_PROXIES` 에 **둘 다** 더해야 한다. 하나만 바꾸면 모두가 같은 주소로 보이거나(한도를 함께 씀) 헤더를 위조할 수 있게 된다.
- 망 주소(`172.30.0.0/24`)가 서버의 다른 Docker 망과 겹치면 `docker-compose.prod.yml` 의 세 곳(망 대역, web·api 의 `ipv4_address`)과 `TRUSTED_PROXIES` 를 함께 바꾼다.

## 백업과 복원

```bash
deploy/backup.sh
```

`deploy/backups/<UTC 시각>/` 에 `db.dump`(pg_dump 사용자 정의 형식), `uploads.tgz`, `SHA256SUMS`. 서비스를 멈추지 않는다. **백업 폴더를 서버 밖으로 옮기는 것까지가 백업이다** — 같은 디스크의 백업은 디스크와 함께 사라진다. 매일 `cron` 으로 돌리고 보관 기간(예: 매일 14개 + 매주 8개)을 정해 지운다. 백업에는 개인정보가 모두 들어 있다(`docs/PRIVACY_DATA.md`) — 암호화해 옮기고 접근을 제한한다.

복원 (빈 구성에, 또는 망가진 구성을 덮어써서):

```bash
deploy/restore.sh deploy/backups/<시각>
```

체크섬을 확인하고, "restore" 를 입력받은 뒤 API 를 멈추고 DB 를 지워 다시 만들고 덤프를 넣고, 업로드를 풀고, API 를 다시 켠다.

**복원 연습 (0.17.1)**: 운영 구성을 로컬에 띄워(아래) 회원 3·전시관 32·작품 258·사진 1장을 만든 뒤 백업 → 그 구성을 내리고 **새 볼륨의 다른 프로젝트**(`gt-restorecheck`)를 띄워 복원 → 수가 같음, 사진 파일의 SHA-256 이 같음, `admin_actions` 의 지울 수 없게 하는 트리거가 살아 있음, 복원한 회원으로 로그인·사진 받기 200(손님은 404, 비공개 전시관). 걸린 시간은 몇 초(데이터가 작음).

## 로컬에서 운영 구성 검증 (Mac)

실제 HTTPS 를 쓰되 인증서는 Caddy 의 내부 CA(`SITE_ADDRESS=localhost`)라 브라우저는 믿지 않는다 — 시스템의 신뢰 저장소에 CA 를 넣지 않고, CA 파일을 지정한 `curl --cacert`·node(`ws` 의 `ca`)로 검증한다. 개발 DB 와 섞이지 않게 프로젝트 이름을 따로 준다.

```bash
cat > deploy/.env.localcheck <<'EOF'
COMPOSE_PROJECT_NAME=gt-prodcheck
SITE_ADDRESS=localhost
WEB_ORIGIN=https://localhost:8443
POSTGRES_PASSWORD=local-check-only
SMTP_HOST=mailpit
HTTP_PORT=8080
HTTPS_PORT=8443
EOF
```

```bash
docker compose -f deploy/docker-compose.prod.yml -f deploy/docker-compose.localcheck.yml --env-file deploy/.env.localcheck up -d --build
```

마이그레이션·시드는 위 "처음 설치"와 같다(`exec api`). CA 파일 꺼내기:

```bash
docker compose -f deploy/docker-compose.prod.yml -f deploy/docker-compose.localcheck.yml --env-file deploy/.env.localcheck cp web:/data/caddy/pki/authorities/local/root.crt /tmp/gt-root.crt
```

확인 항목과 0.17.1 의 결과는 `docs/TEST_PLAN.md` U·`docs/PROGRESS.md` 세션 23. 끝나면 `down -v`(로컬 검증용 볼륨만 지움 — 프로젝트 이름이 `gt-prodcheck` 인지 확인).

## 운영에서 아직 정하지 않은 것

모니터링·알림, 로그 보관, 운영 메일 서비스(SPF·DKIM), 백업을 옮길 곳, 서버 크기 — `docs/BETA_READINESS.md` 4절.
