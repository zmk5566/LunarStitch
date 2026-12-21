# syntax=docker/dockerfile:1

# LunarStitch v2.0.0-beta.1 — Multi-stage production container
# Uses Debian Bookworm slim (glibc) so @deepseek-ai/dsh-sdk-client native addons load cleanly.

FROM node:22-bookworm-slim AS builder
WORKDIR /app

COPY package.json package-lock.json tsconfig.base.json tsconfig.json ./
COPY packages/core/package.json packages/core/
COPY packages/vfs/package.json packages/vfs/
COPY packages/plugin-dsl-lunar/package.json packages/plugin-dsl-lunar/
COPY packages/plugin-leather/package.json packages/plugin-leather/
COPY packages/plugin-apparel/package.json packages/plugin-apparel/
COPY packages/plugin-mesher/package.json packages/plugin-mesher/
COPY packages/plugin-mannequin/package.json packages/plugin-mannequin/
COPY packages/plugin-fabrication/package.json packages/plugin-fabrication/
COPY packages/plugin-pattern-editor/package.json packages/plugin-pattern-editor/
COPY packages/plugin-embellishment/package.json packages/plugin-embellishment/
COPY packages/plugin-projector/package.json packages/plugin-projector/
COPY packages/plugin-physics/package.json packages/plugin-physics/
COPY packages/plugin-dsh/package.json packages/plugin-dsh/
COPY apps/studio/package.json apps/studio/

RUN npm ci

COPY packages ./packages
COPY examples ./examples
COPY apps/studio ./apps/studio

RUN npm run build

FROM node:22-bookworm-slim AS runtime
WORKDIR /app

ENV NODE_ENV=production \
    LUNAR_NETWORK=1 \
    LUNARSTITCH_DATA_DIR=/data \
    PORT=4178

COPY --from=builder /app/package.json /app/package-lock.json ./
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/packages ./packages
COPY --from=builder /app/examples ./examples
COPY --from=builder /app/apps/studio/package.json /app/apps/studio/vite.config.ts ./apps/studio/
COPY --from=builder /app/apps/studio/dist ./apps/studio/dist
COPY --from=builder /app/apps/studio/server ./apps/studio/server

RUN mkdir -p /data && chown -R node:node /data /app/apps/studio

USER node
WORKDIR /app/apps/studio

EXPOSE 4178

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 4178) + '/api/assistant/status').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["sh", "-c", "exec node /app/node_modules/vite/bin/vite.js preview --host 0.0.0.0 --port ${PORT:-4178}"]
