# A personal Magpie server. This is intentionally NOT the shared Hashcod image.
FROM public.ecr.aws/docker/library/golang:1.26.8-alpine AS build
RUN apk add --no-cache curl
WORKDIR /src
RUN curl -fsSL https://codeload.github.com/yetone/magpie/tar.gz/822f2b30427a4fac55d265335e3be326b486e279 -o /tmp/magpie.tar.gz \
    && echo '767f83507877ff77aefbe050440226849fd36c8cb912c22edc37959d8489b0a5  /tmp/magpie.tar.gz' | sha256sum -c - \
    && tar -xzf /tmp/magpie.tar.gz --strip-components=1 \
    && CGO_ENABLED=0 go build -buildvcs=false -tags nogui -trimpath \
       -ldflags '-s -w -X main.version=hashcod-822f2b3' -o /out/magpie .

FROM public.ecr.aws/docker/library/debian:12-slim
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl \
    && rm -rf /var/lib/apt/lists/* \
    && groupadd -g 65532 magpie \
    && useradd -u 65532 -g magpie -d /config/home -s /bin/bash magpie \
    && mkdir -p /config/home /config/cache /config/data /config/state \
    && chown -R magpie:magpie /config
COPY --from=build /out/magpie /usr/local/bin/magpie
COPY --from=build /src/LICENSE /usr/share/doc/magpie/LICENSE
ENV HOME=/config/home XDG_CONFIG_HOME=/config XDG_CACHE_HOME=/config/cache \
    XDG_DATA_HOME=/config/data XDG_STATE_HOME=/config/state \
    MAGPIE_ADDR=0.0.0.0:3425 DO_NOT_TRACK=1
USER magpie
VOLUME /config
EXPOSE 3425 3430
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s CMD ["magpie", "healthcheck"]
ENTRYPOINT ["magpie"]
CMD ["serve", "--web=0.0.0.0:3430"]
