# Production-образ MEDFLOW INTELLIGENCE (Next.js 14 + встроенный PGlite).
# Структура каталогов внутри образа повторяет репозиторий, чтобы относительные пути
# (apps/web → services/ml/artifacts, data/synthetic) работали так же, как локально.

FROM node:22-bookworm-slim AS deps
WORKDIR /repo/apps/web
COPY apps/web/package.json apps/web/package-lock.json ./
RUN npm ci --no-audit --no-fund

FROM node:22-bookworm-slim AS builder
WORKDIR /repo
ENV NEXT_TELEMETRY_DISABLED=1
COPY --from=deps /repo/apps/web/node_modules ./apps/web/node_modules
COPY apps/web ./apps/web
COPY database ./database
COPY services/ml/artifacts ./services/ml/artifacts
COPY data/synthetic ./data/synthetic
WORKDIR /repo/apps/web
# sync-schema собирает SQL-схему и ML-артефакты в *.generated.ts до сборки.
RUN npx tsx scripts/sync-schema.ts && npm run build

FROM node:22-bookworm-slim AS runner
WORKDIR /repo
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000
RUN useradd -m -u 1001 medflow
COPY --from=builder /repo/apps/web/.next ./apps/web/.next
COPY --from=builder /repo/apps/web/node_modules ./apps/web/node_modules
COPY --from=builder /repo/apps/web/src ./apps/web/src
COPY --from=builder /repo/apps/web/scripts ./apps/web/scripts
COPY --from=builder /repo/apps/web/public ./apps/web/public
COPY --from=builder /repo/apps/web/package.json ./apps/web/package.json
COPY --from=builder /repo/apps/web/next.config.js ./apps/web/next.config.js
COPY --from=builder /repo/apps/web/tsconfig.json ./apps/web/tsconfig.json
COPY --from=builder /repo/database ./database
COPY --from=builder /repo/services/ml/artifacts ./services/ml/artifacts
COPY --from=builder /repo/data/synthetic ./data/synthetic
RUN mkdir -p /repo/apps/web/.pgdata && chown -R medflow:medflow /repo
USER medflow
WORKDIR /repo/apps/web
EXPOSE 3000
HEALTHCHECK --interval=20s --timeout=5s --start-period=40s --retries=5 \
  CMD node -e "fetch('http://localhost:3000/api/v1/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["npm", "run", "start"]
