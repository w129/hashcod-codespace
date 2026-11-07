# Mailflare (https://github.com/hieunc229/mailflare, AGPL-3.0), exactly as published upstream: this file only fetches the
# pinned upstream commit and then runs upstream's own Dockerfile stages unchanged (same base image, same commands).
# It is the platform's mail service at https://mail.hashcodcodespace.dev (Railway service «mailflare», volume on /data).
# Update: change MAILFLARE_COMMIT to a newer upstream commit. Source of the running build: that commit on GitHub.
FROM alpine/git:v2.47.2 AS source
ARG MAILFLARE_COMMIT=d4dc8337c3f0f833f8eb7dfa9d8daa00d39ad310
RUN git init -q /src && cd /src \
	&& git remote add origin https://github.com/hieunc229/mailflare.git \
	&& git fetch -q --depth 1 origin "$MAILFLARE_COMMIT" \
	&& git checkout -q FETCH_HEAD \
	&& test "$(git rev-parse HEAD)" = "$MAILFLARE_COMMIT" \
	&& rm -rf .git

# ---- upstream Dockerfile (unchanged; sources come from the stage above) ----
FROM node:22-bookworm-slim AS base
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1 MAILFLARE_RUNTIME=node

FROM base AS deps
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ && rm -rf /var/lib/apt/lists/*
COPY --from=source /src/package.json /src/package-lock.json ./
RUN npm ci --ignore-scripts && npm rebuild better-sqlite3

FROM deps AS build
COPY --from=source /src/ .
ARG NEXT_PUBLIC_TURNSTILE_SITE_KEY
ENV NEXT_PUBLIC_TURNSTILE_SITE_KEY=$NEXT_PUBLIC_TURNSTILE_SITE_KEY
RUN npm run build:node && rm -rf .next-node/cache

FROM deps AS prod-deps
RUN npm prune --omit=dev --ignore-scripts \
	&& rm -rf node_modules/wrangler node_modules/miniflare node_modules/workerd node_modules/@cloudflare node_modules/cloudflare node_modules/@aws-sdk node_modules/esbuild node_modules/@esbuild node_modules/typescript

FROM base AS runtime
ENV NODE_ENV=production DATA_DIR=/data PORT=3000 SMTP_INBOUND_PORT=25
COPY --chown=node:node --from=prod-deps /app/node_modules ./node_modules
COPY --chown=node:node --from=build /app/.next-node ./.next-node
COPY --chown=node:node --from=build /app/dist ./dist
COPY --chown=node:node --from=build /app/public ./public
COPY --chown=node:node --from=build /app/drizzle ./drizzle
COPY --chown=node:node --from=build /app/package.json /app/next.config.ts ./
COPY --chown=node:node --from=build /app/src/lib/security/headers.ts ./src/lib/security/headers.ts
RUN mkdir -p /data && chown node:node /data
USER node
VOLUME ["/data"]
EXPOSE 3000 25
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/api/setup/status').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "dist/server.mjs"]
