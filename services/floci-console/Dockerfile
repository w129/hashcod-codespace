# One private console per Hashcod owner. Never expose the Floci runtimes publicly.
FROM node:24-alpine AS frontend-build
RUN apk add --no-cache git python3
WORKDIR /source
ARG FLOCI_UI_COMMIT=e5a3abbc1b8e4cc51ae1cea8134896803677b63f
RUN git init . && git remote add origin https://github.com/floci-io/floci-ui.git \
    && git fetch --depth=1 origin "$FLOCI_UI_COMMIT" && git checkout --detach FETCH_HEAD \
    && test "$(git rev-parse HEAD)" = "$FLOCI_UI_COMMIT"
COPY . /hashcod/
RUN python3 /hashcod/test-patch.py /source \
    && python3 /hashcod/patch-upstream.py /source \
    && cp /hashcod/hashcod-index.ts /source/packages/api/src/hashcod-index.ts \
    && cp /hashcod/gateway-auth.ts /source/packages/api/src/hashcod-gateway-auth.ts
RUN node --experimental-strip-types --test /hashcod/test-workspace.mjs
RUN npm install --global pnpm@9.2.0 && pnpm install --frozen-lockfile
RUN pnpm --filter @floci/frontend type-check && pnpm --filter @floci/frontend build

FROM oven/bun:1-alpine AS api-build
WORKDIR /source
COPY --from=frontend-build /source /source
COPY --from=frontend-build /hashcod/test-api-smoke.mjs /hashcod/test-api-smoke.mjs
RUN cd packages/api && bun build --compile --minify src/hashcod-index.ts --outfile /source/server
RUN bun /hashcod/test-api-smoke.mjs /source/server /source/packages/frontend/dist

FROM alpine:3.22
RUN apk add --no-cache ca-certificates libstdc++
WORKDIR /app
COPY --from=api-build /source/server ./server
COPY --from=frontend-build /source/packages/frontend/dist ./public
COPY --from=frontend-build /source/LICENSE ./LICENSE-Floci-UI
COPY licenses ./licenses
ENV PORT=4500
EXPOSE 4500
LABEL org.opencontainers.image.title="Hashcod Cloud Services" \
      org.opencontainers.image.source="https://github.com/w129/hashcod-codespace" \
      io.floci.console.contract="2" \
      io.floci.console.port="4500" \
      io.floci.console.health-path="/api/health" \
      io.floci.console.clouds="aws,az,gcp"
CMD ["./server"]
