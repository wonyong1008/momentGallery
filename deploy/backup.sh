#!/bin/bash
# Gallery Town 운영 백업: DB(pg_dump 사용자 정의 형식) + 업로드 사진(tar.gz). deploy/README.md 의 "백업과 복원".
#   deploy/backup.sh                     # deploy/backups/<시각>/ 에 db.dump, uploads.tgz, SHA256SUMS
# 다른 compose 파일·env 로 쓰려면: GT_COMPOSE="docker compose -f ... --env-file ..." deploy/backup.sh
# 서비스를 멈추지 않고 뜬다 (pg_dump 는 한 시점의 일관된 사본). 업로드는 그 사이 새로 올라온 파일이 빠질 수 있다 — DB 보다 먼저 받아
# "DB 에는 있는데 파일이 없는" 경우를 줄인다 (반대 경우인 "파일만 있음"은 해가 없다).
set -euo pipefail
cd "$(dirname "$0")/.."
COMPOSE=${GT_COMPOSE:-"docker compose -f deploy/docker-compose.prod.yml --env-file deploy/.env.prod"}
OUT=${BACKUP_DIR:-deploy/backups}/$(date -u +%Y%m%dT%H%M%SZ)
mkdir -p "$OUT"
chmod 700 "$OUT"

echo "업로드 사진 → $OUT/uploads.tgz"
$COMPOSE exec -T api tar -C /data -czf - uploads > "$OUT/uploads.tgz"

echo "DB → $OUT/db.dump"
$COMPOSE exec -T db sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc --no-owner' > "$OUT/db.dump"

( cd "$OUT" && shasum -a 256 db.dump uploads.tgz > SHA256SUMS )
# 받은 사본이 읽히는지 바로 확인한다 (목록만 읽음)
$COMPOSE exec -T db pg_restore --list < "$OUT/db.dump" > /dev/null
tar -tzf "$OUT/uploads.tgz" > /dev/null
echo "끝: $(du -sh "$OUT" | cut -f1)  $OUT"
echo "이 폴더를 서버 밖(다른 저장소)으로 옮겨 두세요. 서버의 디스크가 사라지면 같은 디스크의 백업도 사라집니다."
