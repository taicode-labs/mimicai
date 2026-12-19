ARG NODE_IMAGE=node:22-alpine

FROM ${NODE_IMAGE} AS base
ARG PNPM_VERSION=12.14.0
ARG NPM_REGISTRY=https://registry.npmjs.org

RUN apk add --no-cache openssl libc6-compat \
  && npm install -g pnpm@${PNPM_VERSION} --registry=${NPM_REGISTRY}
WORKDIR /app

FROM base AS deps

COPY package.json pnpm-workspace.yaml pnpm-lock.yaml turbo.json ./
COPY packages/server/package.json packages/server/package.json
COPY packages/console/package.json packages/console/package.json
RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
  pnpm install --frozen-lockfile --store-dir=/pnpm/store --registry=${NPM_REGISTRY}

FROM deps AS build
# prisma generate 会加载 prisma.config.ts，但构建阶段不连接数据库。
ENV DATABASE_URL=postgresql://postgres:password@127.0.0.1:5432/mimicai?schema=mimicai
COPY . .

# 服务端先产出 OpenAPI 文档，控制台再据此生成客户端；最后部署独立的生产依赖目录。
RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
  pnpm --filter mimicai-service build \
  && pnpm --filter @taicode/mimicai-console build \
  && pnpm --filter mimicai-service deploy --prod --prefer-offline \
    --store-dir=/pnpm/store --registry=${NPM_REGISTRY} /prod/server

FROM ${NODE_IMAGE} AS production

LABEL org.opencontainers.image.title="MimicAI" \
      org.opencontainers.image.description="AI gateway end-to-end performance measurement platform" \
      org.opencontainers.image.vendor="taicode-labs"

RUN apk add --no-cache openssl libc6-compat nginx supervisor \
  && addgroup -g 1001 -S nodejs \
  && adduser -S nodejs -u 1001

WORKDIR /app

ENV NODE_ENV=production \
    ENV=production \
    API_PORT=8451 \
    MIMICAI_DATA_DIR=/app/data \
    MIMICAI_STATE_DIR=/var/lib/mimicai \
    RUN_MIGRATIONS=true

COPY --from=build --chown=nodejs:nodejs /prod/server/node_modules ./packages/server/node_modules
COPY --from=build --chown=nodejs:nodejs /app/packages/server/package.json ./packages/server/package.json
COPY --from=build --chown=nodejs:nodejs /app/packages/server/output ./packages/server/output
COPY --from=build --chown=nodejs:nodejs /app/packages/server/prisma/schema.prisma ./packages/server/prisma/schema.prisma
COPY --from=build --chown=nodejs:nodejs /app/packages/server/prisma/migrations ./packages/server/prisma/migrations
COPY --from=build --chown=nodejs:nodejs /app/packages/server/prisma.config.ts ./packages/server/prisma.config.ts
COPY --from=build --chown=nodejs:nodejs /app/data ./data
COPY --from=build --chown=nodejs:nodejs /app/packages/console/output /usr/share/nginx/html

COPY docker/nginx-main.conf /etc/nginx/nginx.conf
COPY docker/nginx.conf /etc/nginx/http.d/default.conf
COPY docker/supervisord.conf /etc/supervisord.conf
COPY docker/api-entrypoint.sh /usr/local/bin/api-entrypoint.sh

RUN chmod +x /usr/local/bin/api-entrypoint.sh \
  && sed -i 's/\r$//' /usr/local/bin/api-entrypoint.sh \
  && mkdir -p /var/cache/nginx /var/log/nginx /var/lib/nginx /var/lib/mimicai \
  && chmod 700 /var/lib/mimicai \
  && chown -R nodejs:nodejs /var/cache/nginx /var/log/nginx /var/lib/nginx /var/lib/mimicai

USER nodejs

EXPOSE 8080

HEALTHCHECK --interval=10s --timeout=3s --start-period=20s --retries=6 \
  CMD wget -qO- http://127.0.0.1:8080/health >/dev/null || exit 1

ENTRYPOINT ["/usr/local/bin/api-entrypoint.sh"]
