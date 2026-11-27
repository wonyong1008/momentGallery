# 아뜰 운영 이미지 (0.17.1, deploy/README.md). 빌드 맥락은 저장소 루트:
#   docker compose -f deploy/docker-compose.prod.yml build
#
# - api: Hono API + 실시간 WebSocket 을 한 프로세스로 (D-129, D-165). TypeScript 를 tsx 로 바로 실행한다(로컬과 같은 코드 경로).
# - web: 웹 빌드(apps/web/dist)를 담은 Caddy — 정적 파일 + /api 프록시 + HTTPS.
FROM node:22-bookworm-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY packages/shared/package.json packages/shared/
RUN npm ci --no-audit --no-fund

FROM deps AS build-web
COPY . .
# 공유 미리보기 태그의 사이트 주소 (도메인이 정해지면 --build-arg PUBLIC_ORIGIN=https://… 로 준다. 없으면 주소가 필요한 태그를 뺀다)
ARG PUBLIC_ORIGIN=
ENV PUBLIC_ORIGIN=$PUBLIC_ORIGIN
RUN npm run build

FROM deps AS api
ENV NODE_ENV=production
WORKDIR /app
# deps 의 node_modules(워크스페이스별 node_modules 포함)를 그대로 쓴다
COPY packages/shared ./packages/shared
COPY apps/api ./apps/api
# 큐레이터 전시관 시드(npm run db:seed)가 읽는 파일
COPY apps/web/src/data/seed/galleries.json ./apps/web/src/data/seed/galleries.json
# 업로드는 볼륨(/data/uploads)에 둔다 — 컨테이너를 다시 만들어도 남게
RUN mkdir -p /data/uploads && chown -R node:node /data
USER node
EXPOSE 8787
# npm·tsx 를 거치지 않고 node 가 바로 신호(SIGTERM)를 받게 한다 — 받으면 WebSocket 을 1001 로 닫고 DB 연결을 정리한다(server.ts)
WORKDIR /app/apps/api
CMD ["node", "--import", "tsx", "src/server.ts"]

FROM caddy:2.10 AS web
COPY deploy/Caddyfile /etc/caddy/Caddyfile
COPY --from=build-web /app/apps/web/dist /srv
