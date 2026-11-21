#!/bin/bash
# Gallery Town 복원: backup.sh 가 만든 폴더를 **빈** 운영 구성에 되살린다. deploy/README.md 의 "백업과 복원".
#   deploy/restore.sh deploy/backups/<시각>
# 지금 DB 의 내용을 지우고 덮어쓴다 — 실수로 운영 DB 에 돌리지 않도록 확인 문구를 묻는다 (RESTORE_CONFIRM=yes 로 건너뜀).
set -euo pipefail
cd "$(dirname "$0")/.."
SRC=${1:?복원할 백업 폴더를 주세요 (예: deploy/backups/20261121T000000Z)}
COMPOSE=${GT_COMPOSE:-"docker compose -f deploy/docker-compose.prod.yml --env-file deploy/.env.prod"}
( cd "$SRC" && shasum -a 256 -c SHA256SUMS )
if [ "${RESTORE_CONFIRM:-}" != "yes" ]; then
  read -r -p "지금 구성의 DB 와 업로드를 $SRC 로 덮어씁니다. 계속하려면 restore 라고 입력: " answer
  [ "$answer" = "restore" ] || { echo "그만둡니다"; exit 1; }
fi

echo "API 를 멈춘다 (복원하는 동안 쓰기가 섞이지 않게)"
$COMPOSE stop api
$COMPOSE up -d db
until $COMPOSE exec -T db sh -c 'pg_isready -U "$POSTGRES_USER" -d "$POSTGRES_DB"' > /dev/null 2>&1; do sleep 1; done

echo "DB 복원"
$COMPOSE exec -T db sh -c 'psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d postgres -c "drop database if exists \"$POSTGRES_DB\" with (force)" -c "create database \"$POSTGRES_DB\""'
$COMPOSE exec -T db sh -c 'pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" --no-owner --exit-on-error' < "$SRC/db.dump"

echo "업로드 복원"
$COMPOSE run --rm --no-deps -T --entrypoint sh api -c 'rm -rf /data/uploads/* && tar -C /data -xzf -' < "$SRC/uploads.tgz"

echo "API 다시 켜기 (마이그레이션은 백업 시점의 것이 그대로 들어 있다 — 새 버전이면 db:migrate 를 다시)"
$COMPOSE up -d api
echo "끝. /api/health 와 로그인·사진 하나를 확인하세요."
