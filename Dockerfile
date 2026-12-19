FROM mirror.gcr.io/library/node:25-alpine AS stirling-core-builder
RUN apk add --no-cache curl ca-certificates patch
COPY tools/stirling-pdf/ /integration/
RUN sh /integration/build-core.sh /out

# Base images come from Google's mirror of Docker Official Images (mirror.gcr.io; same digests as Docker Hub): Docker Hub
# cancels manifest requests from the build network, and the AWS public mirror (public.ecr.aws) answers it with 429 Too Many
# Requests, either of which fails the whole deployment.
FROM mirror.gcr.io/library/golang:1.24-alpine AS file-vault-totp-builder
WORKDIR /src
COPY tools/file-vault-totp/go.mod ./
COPY tools/file-vault-totp/main.go ./
RUN go mod tidy \
    && CGO_ENABLED=0 GOOS=linux go build -trimpath -ldflags="-s -w" -o /out/hashcod-file-vault-totp .

# caddyserver.com itself is unreachable from the build network (download times out with 0 bytes
# received); the official image on the same AWS ECR mirror as above is reachable, so copy the
# binary from there instead of curling it.
# Go Dev Studio (jupyter-lite/extensions/go-dev-studio): its two engines are Go compiled to WebAssembly — the analysis engine and the
# Yaegi interpreter — plus SQLite (sql.js) and PostgreSQL (PGlite) for the browser. Built here, copied to /jupyter/godev/ below.
FROM mirror.gcr.io/library/golang:1.24-alpine AS godev-builder
RUN apk add --no-cache bash nodejs npm python3
COPY jupyter-lite/extensions/go-dev-studio/engine /src/go-dev-studio/engine
COPY jupyter-lite/extensions/go-dev-studio/scripts /src/go-dev-studio/scripts
RUN mkdir /tmp/nm && cd /tmp/nm && npm init -y >/dev/null && npm install sql.js@1.13.0 @electric-sql/pglite@0.3.4 --no-fund --no-audit \
    && cd /src/go-dev-studio/engine && go mod download && go test ./... \
    && NODE_MODULES=/tmp/nm/node_modules bash /src/go-dev-studio/scripts/build-engine.sh /out \
    && test -s /out/godev-analysis.wasm && test -s /out/godev-runner.wasm && test -s /out/godev.json

# Container Network Studio (jupyter-lite/extensions/container-network-studio): the official CNI libraries (libcni parser, version table,
# host-local allocator) compiled to WebAssembly for the browser. Tested and built here, copied to /jupyter/cns/ below.
FROM mirror.gcr.io/library/golang:1.24-alpine AS cns-builder
RUN apk add --no-cache bash
COPY jupyter-lite/extensions/container-network-studio/go /src/cns/go
COPY jupyter-lite/extensions/container-network-studio/scripts/build-engine.sh /src/cns/scripts/build-engine.sh
RUN cd /src/cns/go && go mod download && go test ./... \
    && bash /src/cns/scripts/build-engine.sh /out \
    && test -s /out/cns.wasm && test -s /out/wasm_exec.js && test -s /out/cns.json

FROM mirror.gcr.io/library/alpine:3.22 AS pdfcraft-apk-builder
RUN apk add --no-cache ca-certificates python3
COPY tools/pdfcraft-android/ /src/
RUN mkdir -p /out && python3 /src/build.py /out/pdfcraft.apk && test -s /out/pdfcraft.apk
COPY tools/unlimited-ocr-android/materialize.py tools/unlimited-ocr-android/release.json /src/unlimited-ocr/
RUN python3 /src/unlimited-ocr/materialize.py /out/unlimited-ocr.apk && test -s /out/unlimited-ocr.apk
COPY tools/craft-editors-android/build.py tools/craft-editors-android/*-release.json /src/craft-editors/
RUN python3 /src/craft-editors/build.py wordcraft /out/wordcraft.apk \
    && python3 /src/craft-editors/build.py gridcraft /out/gridcraft.apk

FROM mirror.gcr.io/library/caddy:2-alpine AS caddy-builder

FROM mirror.gcr.io/library/golang:1.24-alpine AS markdown-tools-builder
WORKDIR /src
COPY tools/markdown-edit/go/go.mod tools/markdown-edit/go/go.sum ./
RUN go mod download
COPY tools/markdown-edit/go/ ./
RUN CGO_ENABLED=0 go build -buildvcs=false -trimpath -ldflags="-s -w" -o /out/hashcod-markdown .

# OpencriptG (opencriptg-web/): el programa de escritorio OpencriptG en modo web. Corre en 127.0.0.1:8090 dentro del contenedor y
# Caddy lo sirve en /admin/opencriptg/ solo a administradores (forward_auth a PHP); además pide el code de acceso de OpencriptG.
# Relevo del chat de IA (ai-relay/, docs/AI_CHAT.md): solo la biblioteca estándar de Go; sus pruebas deben pasar para construirlo.
FROM mirror.gcr.io/library/golang:1.24-alpine AS ai-relay-builder
ENV GOTOOLCHAIN=local CGO_ENABLED=0
WORKDIR /src
COPY ai-relay/ ./
RUN go vet ./... && go test ./... && go build -trimpath -ldflags="-s -w" -o /out/hashcod-ai-relay . && test -s /out/hashcod-ai-relay

# Servidor en Rust delante de PHP (rust-gateway/, docs/RUST_GATEWAY.md): atiende las rutas migradas a Rust y pasa el resto a PHP.
# Binario estático (musl); sus pruebas deben pasar para construirlo.
FROM mirror.gcr.io/library/rust:1-alpine AS rust-gateway-builder
RUN apk add --no-cache musl-dev
WORKDIR /src
# Dependencies first, in their own layer: a deploy that only changes the gateway's code reuses them instead of
# compiling ~100 crates again. The tests (including the parity tests against PHP, which need php) run in GitHub
# Actions (.github/workflows/rust-gateway.yml) on every PR, so the image only builds the release binary.
COPY rust-gateway/Cargo.toml rust-gateway/Cargo.lock ./
RUN mkdir src && echo 'fn main() {}' > src/main.rs && cargo build --release --locked && rm -rf src
COPY rust-gateway/ ./
RUN touch src/main.rs && cargo build --release --locked \
    && mkdir -p /out && cp target/release/hashcod-gateway /out/hashcod-gateway && test -s /out/hashcod-gateway

# Notas (docs/NOTES.md): cinco programas, cada uno con sus pruebas antes de construirse.
#  - notes-engine: motor en Go con el formato de registros en C (cgo); binario estático con musl.
FROM mirror.gcr.io/library/golang:1.24-alpine AS notes-engine-builder
ENV GOTOOLCHAIN=local CGO_ENABLED=1
RUN apk add --no-cache gcc musl-dev
WORKDIR /src
COPY notes-engine/ ./
RUN cc -O2 -Wall -Wextra -Werror -o /tmp/hnseg-test codec/hnseg.c ctest/hnseg_test.c && /tmp/hnseg-test \
    && go vet ./... && go test ./... \
    && go build -trimpath -tags netgo,osusergo -ldflags='-s -w -linkmode external -extldflags "-static"' -o /out/hashcod-notes-engine . \
    && test -s /out/hashcod-notes-engine
#  - notes-index (Rust): búsqueda BM25, diferencias entre versiones, Markdown → bloques.
FROM mirror.gcr.io/library/rust:1-alpine AS notes-index-builder
RUN apk add --no-cache musl-dev
WORKDIR /src
COPY notes-index/ ./
RUN cargo test --release --locked && cargo build --release --locked \
    && mkdir -p /out && cp target/release/hashcod-notes-index /out/ && test -s /out/hashcod-notes-index
#  - NotesAudit (Java): verifica la cadena de hashes; corre con el JRE de la imagen final.
FROM mirror.gcr.io/library/eclipse-temurin:17-jdk-alpine AS notes-audit-builder
WORKDIR /src
COPY notes-audit/NotesAudit.java ./
RUN mkdir -p /out && javac --release 17 -Xlint:all -Werror -d /out NotesAudit.java && test -s /out/NotesAudit.class && test -s '/out/NotesAudit$Manifest.class'
#  - notes-export (C#, NativeAOT): páginas → .zip con Markdown y HTML, sin runtime de .NET en la imagen final.
FROM mcr.microsoft.com/dotnet/sdk:8.0 AS notes-export-builder
RUN apt-get update && apt-get install -y --no-install-recommends clang zlib1g-dev && rm -rf /var/lib/apt/lists/*
WORKDIR /src
COPY notes-export/ ./
RUN dotnet publish -c Release -r linux-x64 -o /out && test -x /out/hashcod-notes-export && rm -f /out/*.dbg
# Trabajos en segundo plano en C# (hashcod-jobs/, docs/HASHCOD_JOBS.md): un binario nativo (NativeAOT, ~11 MB, sin runtime .NET en la
# imagen) que el servidor en Rust lanza cuando hay tráfico. El SDK viene del archivo de Ubuntu (dotnet-sdk-8.0); su autoprueba debe pasar.
FROM mirror.gcr.io/library/ubuntu:24.04 AS hashcod-jobs-builder
ENV DEBIAN_FRONTEND=noninteractive DOTNET_CLI_TELEMETRY_OPTOUT=1 DOTNET_NOLOGO=1 DOTNET_SKIP_FIRST_TIME_EXPERIENCE=1
RUN apt-get update && apt-get install -y --no-install-recommends dotnet-sdk-8.0 clang binutils zlib1g-dev ca-certificates \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /src
COPY hashcod-jobs/HashcodJobs.csproj ./
RUN dotnet restore -r linux-x64
COPY hashcod-jobs/src ./src
RUN dotnet publish -c Release -r linux-x64 --no-restore -o /out \
    && /out/hashcod-jobs selftest && test -s /out/hashcod-jobs

FROM mirror.gcr.io/library/golang:1.26-alpine AS opencriptg-builder
ENV GOTOOLCHAIN=local CGO_ENABLED=0
WORKDIR /src
COPY opencriptg-web/go.mod opencriptg-web/go.sum ./
RUN go mod download
COPY opencriptg-web/ ./
RUN go test ./internal/convert ./internal/sheet ./internal/meeting ./internal/filereview \
    && go build -trimpath -ldflags="-s -w" -o /out/opencriptg-server ./cmd/desktop \
    && go build -trimpath -ldflags="-s -w" -o /out/hashcod-docmd ./cmd/docmd \
    && test -s /out/opencriptg-server && test -s /out/hashcod-docmd

# Botica de Cápsulas de Commit (/CCS): núcleo criptográfico Rust (Dilithium-5 ML-DSA-87 + AES-256-GCM + ZIP) y servidor Go.
FROM mirror.gcr.io/library/rust:1-alpine AS ccs-botica-rust-builder
RUN apk add --no-cache musl-dev
WORKDIR /src
COPY ccs-botica/botica-rust/Cargo.toml ccs-botica/botica-rust/Cargo.lock ./
COPY ccs-botica/botica-rust/src ./src
RUN TARGET="$(rustc -vV | awk '/^host:/ {print $2}')" \
    && RUSTFLAGS="-C target-feature=+crt-static" cargo build --release --locked --target "$TARGET" \
    && cp "target/$TARGET/release/botica-core" /out-botica-core \
    && test -s /out-botica-core

FROM mirror.gcr.io/library/golang:1.24-alpine AS ccs-botica-go-builder
ENV GOTOOLCHAIN=local CGO_ENABLED=0
WORKDIR /src
COPY ccs-botica/botica-go/go.mod ccs-botica/botica-go/go.sum ./
RUN go mod download
COPY ccs-botica/botica-go/ ./
RUN go build -trimpath -ldflags="-s -w" -o /out/ccs-botica-server . \
    && test -s /out/ccs-botica-server

# Bun binaries from the official Debian image; no GitHub release download in RUN.
FROM oven/bun:1-debian AS bun-runtime

# Pinned to the exact patched release for CVE-2026-109618 / CVE-2026-109619 (unauthenticated RCE via
# OOM-corruption / stale-global-state handling, fixed in PHP 8.5.12 / 8.4.27 / 8.3.36 / 8.2.35; php.net
# security advisory, 2026-10-21). 8.1 itself reached end-of-life in Nov 2024 and was never a fixed target.
FROM mirror.gcr.io/library/php:8.3.36-cli

# Sistema + GitHub CLI + Python/Streamlit + Caddy (proxy websockets /st/*)
RUN apt-get update && apt-get install -y \
    ca-certificates \
    openssl \
    curl \
    gnupg \
    libzip-dev \
    libcurl4-openssl-dev \
    libpq-dev \
    unzip \
    openssh-client \
    git \
    python3 \
    python3-pip \
    python3-venv \
    libseccomp2 \
    ruby \
    ruby-dev \
    gosu \
    bubblewrap \
    util-linux \
    && groupadd -g 10001 l8group \
    && useradd -u 10001 -g l8group -m -d /home/l8user -s /bin/bash l8user \
    && useradd -u 53221 -g l8group -M -s /usr/sbin/nologin marketrunner \
    && curl -fsSL --connect-timeout 10 --max-time 90 --retry 5 --retry-all-errors --retry-connrefused --retry-delay 3 \
      https://cli.github.com/packages/githubcli-archive-keyring.gpg \
      | dd of=/usr/share/keyrings/githubcli-archive-keyring.gpg \
    && chmod go+r /usr/share/keyrings/githubcli-archive-keyring.gpg \
    && echo "deb [arch=$(dpkg --print-architecture) signed-by=/usr/share/keyrings/githubcli-archive-keyring.gpg] https://cli.github.com/packages stable main" \
      > /etc/apt/sources.list.d/github-cli.list \
    && apt-get update \
    && apt-get install -y gh $PHPIZE_DEPS \
    && docker-php-ext-install opcache zip curl pdo_pgsql \
    && pecl install apcu \
    && docker-php-ext-enable apcu \
    && python3 -m venv /opt/l8-py \
    && /opt/l8-py/bin/pip install --no-cache-dir --upgrade pip \
    && chown -R l8user:l8group /opt/l8-py \
    && python3 -m venv /opt/l8-hin-py \
    && /opt/l8-hin-py/bin/pip install --no-cache-dir --upgrade pip \
    && chown -R l8user:l8group /opt/l8-hin-py \
    && rm -rf /var/lib/apt/lists/*

# Install Bun system-wide and verify it works for the unprivileged runtime user.
COPY --from=bun-runtime /usr/local/bin/bun /usr/local/bin/bun
RUN chmod 0755 /usr/local/bin/bun \
    && ln -sf /usr/local/bin/bun /usr/local/bin/bunx \
    && gosu l8user bun --version \
    && gosu l8user bunx --version

COPY --from=file-vault-totp-builder /out/hashcod-file-vault-totp /usr/local/bin/hashcod-file-vault-totp
RUN chmod 0755 /usr/local/bin/hashcod-file-vault-totp
COPY --from=caddy-builder /usr/bin/caddy /usr/local/bin/caddy
RUN chmod +x /usr/local/bin/caddy
COPY --from=opencriptg-builder /out/opencriptg-server /usr/local/bin/opencriptg-server
COPY --from=ai-relay-builder /out/hashcod-ai-relay /usr/local/bin/hashcod-ai-relay
COPY --from=rust-gateway-builder /out/hashcod-gateway /usr/local/bin/hashcod-gateway
# Notas (docs/NOTES.md): motor, índice, auditor y exportador. yt-dlp (solo datos de videos, nunca descarga) va en /opt/l8-py.
COPY --from=notes-engine-builder /out/hashcod-notes-engine /usr/local/bin/hashcod-notes-engine
COPY --from=notes-index-builder /out/hashcod-notes-index /usr/local/bin/hashcod-notes-index
COPY --from=notes-audit-builder /out/ /usr/local/lib/hashcod-notes/
COPY --from=notes-export-builder /out/hashcod-notes-export /usr/local/bin/hashcod-notes-export
RUN chmod 0755 /usr/local/bin/hashcod-notes-engine /usr/local/bin/hashcod-notes-index /usr/local/bin/hashcod-notes-export \
    && /opt/l8-py/bin/pip install --no-cache-dir "yt-dlp==2026.11.23" \
    && ln -sf /opt/l8-py/bin/yt-dlp /usr/local/bin/yt-dlp \
    && echo '{"query":"a","docs":[]}' | /usr/local/bin/hashcod-notes-index search | grep -qx '\[\]' \
    && /usr/local/bin/hashcod-notes-export < /dev/null > /dev/null 2>&1; test -x /usr/local/bin/yt-dlp && /usr/local/bin/yt-dlp --version
COPY --from=hashcod-jobs-builder /out/hashcod-jobs /usr/local/bin/hashcod-jobs
COPY --from=ccs-botica-rust-builder /out-botica-core /usr/local/bin/ccs-botica-core
COPY --from=ccs-botica-go-builder /out/ccs-botica-server /usr/local/bin/ccs-botica-server
# «hashcod ver» de Hashcod Command: el conversor a Markdown de OpencriptG como programa aparte (hashcod-file-text.php).
COPY --from=opencriptg-builder /out/hashcod-docmd /usr/local/bin/hashcod-docmd
# Motores opcionales del Convertidor de archivos de OpencriptG (audio/vídeo, documentos, imágenes, PostScript).
RUN chmod 0755 /usr/local/bin/opencriptg-server /usr/local/bin/hashcod-docmd /usr/local/bin/ccs-botica-core /usr/local/bin/ccs-botica-server \
    && apt-get update && apt-get install -y --no-install-recommends ffmpeg pandoc imagemagick ghostscript \
    && rm -rf /var/lib/apt/lists/*

# Node.js + agent-browser (control de páginas Google)
# https://github.com/vercel-labs/agent-browser
RUN curl -fsSL --connect-timeout 10 --max-time 90 --retry 5 --retry-all-errors --retry-connrefused --retry-delay 3 \
      https://deb.nodesource.com/setup_22.x | bash - \
    && apt-get update && apt-get install -y --no-install-recommends nodejs \
    && mkdir -p /opt/agent-browser \
    && cd /opt/agent-browser && npm install agent-browser@^0.34.0 --no-fund --no-audit \
    && ln -sf /opt/agent-browser/node_modules/.bin/agent-browser /usr/local/bin/agent-browser \
    && (agent-browser install --with-deps || agent-browser install || true) \
    && chown -R l8user:l8group /opt/agent-browser \
    && rm -rf /var/lib/apt/lists/* /root/.npm

# PDF data extraction tool: JRE 11+ plus the OpenDataLoader PDF CLI jar (Apache-2.0).
# pdf-extract.php runs it as `java -jar $OPENDATALOADER_JAR`.
RUN apt-get update && apt-get install -y --no-install-recommends default-jre-headless \
    && mkdir -p /tmp/odl-pkg /opt/opendataloader \
    && cd /tmp/odl-pkg && npm init -y >/dev/null && npm install @opendataloader/pdf@2.5.12 --no-fund --no-audit \
    && cp node_modules/@opendataloader/pdf/lib/opendataloader-pdf-cli.jar /opt/opendataloader/ \
    && test -s /opt/opendataloader/opendataloader-pdf-cli.jar \
    && rm -rf /tmp/odl-pkg /root/.npm /var/lib/apt/lists/*
ENV OPENDATALOADER_JAR=/opt/opendataloader/opendataloader-pdf-cli.jar
# Class-data sharing for that jar (rust-gateway/src/routes/pdf_extract.rs runs the engine with OPENDATALOADER_JVM_OPTS): one
# extraction at build time records the classes it loads, and every later run maps them instead of loading them again, about a
# third faster per PDF. With this JDK or archive missing, -Xshare:auto just runs without it.
COPY assets/forms/C35_Declaracion_de_originalidad.pdf /tmp/odl-train/input.pdf
RUN mkdir -p /tmp/odl-train/out \
    && (java -Xmx512m -XX:+UseSerialGC -XX:ArchiveClassesAtExit=/opt/opendataloader/odl.jsa -jar /opt/opendataloader/opendataloader-pdf-cli.jar \
          --format pdf,json,markdown,html,text --output-dir /tmp/odl-train/out --image-output off --quiet /tmp/odl-train/input.pdf \
        && test -s /tmp/odl-train/out/input.json && test -s /opt/opendataloader/odl.jsa && chmod 644 /opt/opendataloader/odl.jsa \
        || echo "[odl] class-data sharing archive not created; the engine runs without it") \
    && rm -rf /tmp/odl-train
ENV OPENDATALOADER_JVM_OPTS="-XX:SharedArchiveFile=/opt/opendataloader/odl.jsa -Xshare:auto -XX:+UseSerialGC"

# Configurar SSH con validación estricta y host key de GitHub fijada.
RUN mkdir -p /root/.ssh /home/l8user/.ssh && \
    chmod 700 /root/.ssh /home/l8user/.ssh && \
    printf '%s\n' 'github.com ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOMqqnkVzrm0SdG6UOoqKLsabgH5C9okWi0dh2l9GKJl' > /root/.ssh/known_hosts && \
    cp /root/.ssh/known_hosts /home/l8user/.ssh/known_hosts && \
    chmod 600 /root/.ssh/known_hosts /home/l8user/.ssh/known_hosts && \
    echo "Host github.com\n\tStrictHostKeyChecking yes\n\tUserKnownHostsFile /root/.ssh/known_hosts\n\tIdentityFile /root/.ssh/id_ed25519_github\n" > /root/.ssh/config && \
    chmod 600 /root/.ssh/config && \
    echo "Host github.com\n\tStrictHostKeyChecking yes\n\tUserKnownHostsFile /home/l8user/.ssh/known_hosts\n\tIdentityFile /home/l8user/.ssh/id_ed25519_github\n" > /home/l8user/.ssh/config && \
    chmod 600 /home/l8user/.ssh/config && \
    chown -R l8user:l8group /home/l8user/.ssh

# Configuración de memoria y OPcache para procesamiento de datos masivos
RUN { \
    echo 'memory_limit = 512M'; \
    echo 'max_execution_time = 120'; \
    echo 'upload_max_filesize = 100M'; \
    echo 'post_max_size = 100M'; \
    echo 'variables_order = "EGPCS"'; \
    echo 'expose_php = Off'; \
    echo 'display_errors = Off'; \
    echo 'display_startup_errors = Off'; \
    echo 'log_errors = On'; \
    echo 'allow_url_fopen = Off'; \
    echo 'allow_url_include = Off'; \
    echo 'session.cookie_httponly = 1'; \
    echo 'session.cookie_samesite = Lax'; \
    echo 'opcache.enable=1'; \
    echo 'opcache.enable_cli=1'; \
    echo 'opcache.memory_consumption=128'; \
    echo 'opcache.interned_strings_buffer=16'; \
    echo 'opcache.max_accelerated_files=10000'; \
    echo 'opcache.revalidate_freq=0'; \
    echo 'opcache.fast_shutdown=1'; \
    echo 'apc.enable_cli=1'; \
} > /usr/local/etc/php/conf.d/docker-php-high-performance.ini

WORKDIR /var/www/html

COPY requirements-streamlit.txt /tmp/requirements-streamlit.txt
COPY tools/tokenization/requirements.txt /tmp/requirements-tokenization.txt
COPY requirements-constancia.txt /tmp/requirements-constancia.txt
RUN /opt/l8-py/bin/pip install --no-cache-dir -r /tmp/requirements-streamlit.txt -r /tmp/requirements-tokenization.txt -r /tmp/requirements-constancia.txt \
    && ln -sf /opt/l8-py/bin/streamlit /usr/local/bin/streamlit \
    && ln -sf /opt/l8-py/bin/python /usr/local/bin/l8-python \
    && rm -f /tmp/requirements-streamlit.txt /tmp/requirements-tokenization.txt /tmp/requirements-constancia.txt

# Separate venv so onnx's numpy>=2 requirement never collides with /opt/l8-py's numpy<2 pin above.
COPY requirements-hin-export.txt /tmp/requirements-hin-export.txt
RUN /opt/l8-hin-py/bin/pip install --no-cache-dir -r /tmp/requirements-hin-export.txt \
    && rm -f /tmp/requirements-hin-export.txt

# Keep inference dependencies isolated from the HIN export frameworks.
COPY minired-runtime/requirements.txt /tmp/requirements-minired.txt
RUN python3 -m venv /opt/l8-minired-py \
    && /opt/l8-minired-py/bin/pip install --no-cache-dir -r /tmp/requirements-minired.txt \
    && chown -R l8user:l8group /opt/l8-minired-py \
    && rm -f /tmp/requirements-minired.txt

# FileCodeBox (github.com/vastsa/FileCodeBox, LGPL-3.0; third_party/filecodebox, sin modificar, commit fijado en HASHCOD-NOTICE.md):
# la consigna de OpencriptG. Su propio venv y su propio proceso (docker-entrypoint.sh, 127.0.0.1:8097); la plataforma le habla por HTTP.
COPY third_party/filecodebox/requirements.txt /tmp/requirements-filecodebox.txt
RUN python3 -m venv /opt/l8-fcb-py \
    && /opt/l8-fcb-py/bin/pip install --no-cache-dir -r /tmp/requirements-filecodebox.txt \
    && /opt/l8-fcb-py/bin/python -c "import fastapi, tortoise, uvicorn, aiofiles, multipart" \
    && chown -R l8user:l8group /opt/l8-fcb-py \
    && rm -f /tmp/requirements-filecodebox.txt

# Apprise (github.com/caronc/apprise, BSD-2-Clause), versión fijada: los avisos de OpencriptG (hashcod-notify-lib.php lanza
# scripts/apprise_send.py en su propio proceso). Solo destinos cifrados (HTTPS/TLS); el build falla si no se importa.
RUN python3 -m venv /opt/l8-apprise-py \
    && /opt/l8-apprise-py/bin/pip install --no-cache-dir apprise==2.3.0 \
    && /opt/l8-apprise-py/bin/python -c "import apprise; assert apprise.__version__ == '2.3.0'" \
    && chown -R l8user:l8group /opt/l8-apprise-py

# Administrator request search (admin-search-lib.php, docs/ADMIN_SEARCH.md): local models, nothing leaves the server.
# fastembed (Apache-2.0, ONNX Runtime on CPU) in its own venv, and the two models downloaded into the image so nothing is fetched
# at run time: intfloat/multilingual-e5-small (MIT) for meaning and BAAI/bge-reranker-v2-m3 int8 (Apache-2.0) for the final reading.
# A failed download does not fail the build: the search then answers with words and relations and the page says so.
COPY scripts/admin_search_engine.py /tmp/admin_search_engine.py
RUN python3 -m venv /opt/rag-py \
    && /opt/rag-py/bin/pip install --no-cache-dir fastembed==0.9.1 \
    && mkdir -p /opt/rag-models \
    && (ADMIN_SEARCH_MODELS=/opt/rag-models /opt/rag-py/bin/python /tmp/admin_search_engine.py download \
        || echo "[admin-search] WARNING: models not downloaded; the search will run without them") \
    && chown -R l8user:l8group /opt/rag-py /opt/rag-models
# «Responder con IA» without any outside service: llama.cpp (prebuilt CPU wheel: the image has no compiler) and
# LiquidAI/LFM2-1.2B-RAG (GGUF Q4, 731 MB; LFM Open License v1.0), a small model trained to answer from given documents.
# It runs in its own process for one answer (about 800 MB while it writes, nothing afterwards). If the wheel or the model cannot
# be fetched the build goes on: the button then says the local model is not installed.
RUN (/opt/rag-py/bin/pip install --no-cache-dir --only-binary=:all: --extra-index-url https://abetlen.github.io/llama-cpp-python/whl/cpu llama-cpp-python==0.3.19 \
        && ADMIN_SEARCH_MODELS=/opt/rag-models /opt/rag-py/bin/python /tmp/admin_search_engine.py download-llm \
        || echo "[admin-search] WARNING: local language model not installed; answers will be unavailable") \
    && chown -R l8user:l8group /opt/rag-py /opt/rag-models \
    && rm -f /tmp/admin_search_engine.py

COPY . /var/www/html
# Build a credential-free filesystem for the integrated Python market worker.
RUN /usr/bin/python3 /var/www/html/scripts/market-runner/build-jail.py /opt/hashcod-market-jail \
    && cp /var/www/html/scripts/market-runner/isolate.py /var/www/html/scripts/market-runner/serve.py /opt/hashcod-market-jail/opt/runner/ \
    && chown -R root:root /opt/hashcod-market-jail \
    && chmod -R go-w /opt/hashcod-market-jail \
    && chown marketrunner:l8group /opt/hashcod-market-jail/run \
    && chmod 0750 /opt/hashcod-market-jail/run
COPY --from=stirling-core-builder /out /srv/stirling-core
COPY --from=pdfcraft-apk-builder /out/pdfcraft.apk /var/www/html/apk-downloads/pdfcraft.apk
COPY --from=pdfcraft-apk-builder /out/unlimited-ocr.apk /var/www/html/apk-downloads/unlimited-ocr.apk
COPY --from=pdfcraft-apk-builder /out/wordcraft.apk /out/gridcraft.apk /var/www/html/apk-downloads/
# El código de OpencriptG ya está compilado en /usr/local/bin/opencriptg-server: no se sirve desde la web. Antes se publica PdfCraft
# (MIT OR Apache-2.0, sin cambios) para la plataforma en /apps/pdfcraft (pdfcraft-app.php): Caddy sirve sus .js/.wasm estáticos y manda el
# .wasm.gz tal cual (precompressed gzip); la página, los modelos de OCR y las licencias pasan por PHP con su candado.
RUN mkdir -p /var/www/html/apps/pdfcraft \
    && cp -r /var/www/html/opencriptg-web/web/pdfcraft/. /var/www/html/apps/pdfcraft/ \
    && gunzip -k /var/www/html/apps/pdfcraft/*.wasm.gz \
    && test -s /var/www/html/apps/pdfcraft/index.html && test -s /var/www/html/apps/pdfcraft/pdfcraft-web_bg.wasm \
    && mkdir -p /opt/ocg-catalog && cp /var/www/html/opencriptg-web/web/ocg/catalog.js /var/www/html/opencriptg-web/web/ocg/generators.js /opt/ocg-catalog/ \
    && rm -rf /var/www/html/opencriptg-web /var/www/html/opencriptg-release
# Hashcod · Jupyter (/jupyter/, jupyter-app.php): JupyterLite (BSD-3-Clause) with the Pyodide kernel, built from jupyter-lite/ into
# /var/www/html/jupyter/: Caddy serves .js/.wasm/.css straight from the folder that matches the address (@static), so the build must
# live at /jupyter/ itself; its pages and JSON still go through jupyter-app.php. Notebooks run in each user's browser; the server only serves these static files. Pinned versions; the build
# fails if it does not produce the lab page, so a broken Jupyter never ships silently.
RUN python3 -m venv /opt/jupyterlite-py \
    && /opt/jupyterlite-py/bin/pip install --no-cache-dir jupyterlite-core==0.7.6 jupyterlite-pyodide-kernel==0.7.2 jupyter-server==2.21.1 \
    && /opt/jupyterlite-py/bin/pip install --no-cache-dir jupyterlab==4.5.7 \
    && cd /var/www/html/jupyter-lite/extensions/hashcod-formats \
    && npm ci --no-audit --no-fund \
    && PATH="/opt/jupyterlite-py/bin:$PATH" npm run build \
    && rm -rf node_modules lib \
    && cd /var/www/html/jupyter-lite/extensions/metis-ai-studio \
    && npm ci --no-audit --no-fund \
    && PATH="/opt/jupyterlite-py/bin:$PATH" npm run build \
    && rm -rf node_modules lib \
    && cd /var/www/html/jupyter-lite \
    && /opt/jupyterlite-py/bin/jupyter lite build --output-dir /var/www/html/jupyter \
    && test -f /var/www/html/jupyter/lab/index.html && test -f /var/www/html/jupyter/build/lab/bundle.js \
    && cp toolbar-icons.css /var/www/html/jupyter/lab/hashcod-toolbar-icons.v2.css \
    && sed -i 's|</head>|<link rel="stylesheet" href="/jupyter/lab/hashcod-toolbar-icons.v2.css"></head>|' /var/www/html/jupyter/lab/index.html \
    && grep -q 'href="/jupyter/lab/hashcod-toolbar-icons.v2.css"' /var/www/html/jupyter/lab/index.html \
    && rm -rf /var/www/html/jupyter-lite/.jupyterlite.doit.db /opt/jupyterlite-py \
    && chown -R l8user:l8group /var/www/html/jupyter
COPY --from=godev-builder --chown=l8user:l8group /out /var/www/html/jupyter/godev
COPY --from=cns-builder --chown=l8user:l8group /out /var/www/html/jupyter/cns
# An invalid Caddyfile must fail the build (the running deployment stays up) instead of failing at start.
# Notas: Caddy carga sus certificados de cliente al validar; se crean unos de un solo uso (como en cada arranque) y se borran.
RUN sh /var/www/html/scripts/notes-tls.sh /tmp/notes-tls-validate \
    && HASHCOD_NOTES_TLS_DIR=/tmp/notes-tls-validate caddy validate --config /var/www/html/Caddyfile --adapter caddyfile \
    && rm -rf /tmp/notes-tls-validate

# Go coordinates the original Ruby, Python and Rust tools on temporary documents.
COPY --from=markdown-tools-builder /out/hashcod-markdown /var/www/html/tools/markdown-edit/bin/hashcod-markdown
RUN python3 -m venv /opt/markdown-python \
    && /opt/markdown-python/bin/pip install --no-cache-dir -r tools/markdown-edit/python/requirements.txt -c tools/markdown-edit/python/constraints.txt \
    && gem install bundler -v 2.6.9 --no-document \
    && BUNDLE_GEMFILE=/var/www/html/tools/markdown-edit/ruby/Gemfile BUNDLE_PATH=/opt/markdown-ruby bundle install \
    && python3 tools/markdown-edit/install_presenterm.py \
    && chmod 0755 tools/markdown-edit/bin/hashcod-markdown
ENV MARKDOWN_PYTHON_BIN=/opt/markdown-python/bin/python
ENV MARKDOWN_MDL_SCRIPT=/var/www/html/tools/markdown-edit/ruby/mdl-launch.rb
ENV MARKDOWN_RUBY_BIN=/usr/bin/ruby
ENV MARKDOWN_PRESENTERM_BIN=/var/www/html/tools/markdown-edit/bin/presenterm
RUN gosu l8user /opt/markdown-python/bin/python tools/markdown-edit/test_native.py \
    && gosu l8user php tests/e2e/test_markdown_tools_native.php

# Build the actual Rare UI React + Motion folder as a local browser bundle.
RUN cd /var/www/html/rare-folder-build \
    && npm install --no-fund --no-audit \
    && npm run build \
    && test -s /var/www/html/components/rare-folder-entry.bundle.js \
    && rm -rf /var/www/html/rare-folder-build/node_modules /root/.npm

# Build the exact React Bits BranchedMenu + Hugeicons island used on the first screen. The MCSI's «Constancia PSOT» bundles OpencriptG's
# Catálogo (catalog.js + generators.js, kept aside in /opt/ocg-catalog above) into a lazy chunk; they go back only for this build.
RUN mkdir -p /var/www/html/opencriptg-web/web/ocg && cp /opt/ocg-catalog/*.js /var/www/html/opencriptg-web/web/ocg/ \
    && cd /var/www/html/first-screen-branched-menu-build \
    && npm install --no-fund --no-audit \
    && npm run build \
    && test -s /var/www/html/components/first-screen-branched-menu.bundle.js \
    && test -s /var/www/html/components/first-screen-branched-menu.bundle.css \
    && test -s /var/www/html/components/code-editor/bundle-entry.js \
    && test -s /var/www/html/components/skills-editor.bundle.js \
    && test -s /var/www/html/components/skills-editor.bundle.css \
    && test -s /var/www/html/components/translator/translator.js && test -s /var/www/html/components/translator/worker/bergamot-translator-worker.wasm \
    && test -s /var/www/html/components/translator/registry.json && test -s /var/www/html/components/translator/esen/model.esen.intgemm.alphas.bin.gz \
    && grep -lq OCG_CATALOG /var/www/html/components/code-editor/chunk-*.js \
    && rm -rf /var/www/html/first-screen-branched-menu-build/node_modules /root/.npm /var/www/html/opencriptg-web /opt/ocg-catalog

# Build the Monaco + CodeTabs signed access gate shown over the blurred first screen.
RUN cd /var/www/html/code-access-build \
    && npm install --no-fund --no-audit \
    && npm run build \
    && test -s /var/www/html/components/code-access.bundle.js \
    && test -s /var/www/html/components/code-access.bundle.css \
    && test -s /var/www/html/components/monaco-editor.worker.js \
    && rm -rf /var/www/html/code-access-build/node_modules /root/.npm

# Build the centered EmptyState React/Motion island used on the first screen.
RUN cd /var/www/html/center-empty-state-build \
    && npm install --no-fund --no-audit \
    && npm run build \
    && test -s /var/www/html/components/center-empty-state.bundle.js \
    && test -s /var/www/html/components/center-empty-state.bundle.css \
    && test -s /var/www/html/components/admin-dashboard.bundle.js \
    && test -s /var/www/html/components/admin-dashboard.bundle.css \
    && rm -rf /var/www/html/center-empty-state-build/node_modules /root/.npm

# Build drawDB (AGPL-3.0, third_party/drawdb) to /apps/drawdb; its source stays in the image and is offered at /apps/drawdb/source.tar.gz.
RUN cd /var/www/html/third_party/drawdb \
    && npm ci --no-fund --no-audit --ignore-scripts \
    && DRAWDB_BASE=/apps/drawdb/ sh scripts/build.sh /var/www/html/apps/drawdb \
    && test -s /var/www/html/apps/drawdb/index.html \
    && rm -rf /var/www/html/third_party/drawdb/node_modules /root/.npm

# Build Hashcod Bash (Bash + bash-it in a Linux VM that runs in the user's browser; the server only serves these files) to /apps/bash.
# The image recipe needs curl, tar, cpio and git at build time only.
RUN apt-get update && apt-get install -y --no-install-recommends curl ca-certificates cpio git \
    && rm -rf /var/lib/apt/lists/* \
    && cd /var/www/html/bash-vm-build \
    && sh build-image.sh /tmp/bash-image \
    && npm ci --no-fund --no-audit --ignore-scripts \
    && BASH_BASE=/apps/bash/ BASH_IMAGE_DIR=/tmp/bash-image node build.mjs /var/www/html/apps/bash \
    && test -s /var/www/html/apps/bash/index.html \
    && rm -rf /var/www/html/bash-vm-build/node_modules /tmp/bash-image /root/.npm

# Build OpenCode (dark chat UI + agent loop, Toolbook slot 3-4) to /apps/opencode; it reuses the Hashcod Bash boot image built
# above at runtime (fetches /apps/bash/manifest.json), so it ships no VM image of its own. Source offer at /apps/opencode/source.tar.gz.
RUN cd /var/www/html/opencode-build \
    && npm ci --no-fund --no-audit --ignore-scripts \
    && OPENCODE_BASE=/apps/opencode/ node build.mjs /var/www/html/apps/opencode \
    && test -s /var/www/html/apps/opencode/index.html \
    && rm -rf /var/www/html/opencode-build/node_modules /root/.npm

# Build the Espacio de agentes (PI-Desktop look, LGPL-3.0 styles vendored unmodified) to /apps/pi; source offer at /apps/pi/source.tar.gz.
RUN cd /var/www/html/pi-workspace-build \
    && npm ci --no-fund --no-audit --ignore-scripts \
    && PI_BASE=/apps/pi/ node build.mjs /var/www/html/apps/pi \
    && test -s /var/www/html/apps/pi/index.html \
    && rm -rf /var/www/html/pi-workspace-build/node_modules /root/.npm

# Build the visual site builder (original editor, Kaleta-inspired; no third-party code) to /apps/builder; source offer at /apps/builder/source.tar.gz.
RUN cd /var/www/html/builder-build \
    && npm ci --no-fund --no-audit --ignore-scripts \
    && BUILDER_BASE=/apps/builder/ node build.mjs /var/www/html/apps/builder \
    && test -s /var/www/html/apps/builder/index.html && test -s /var/www/html/apps/builder/runtime.sha256 && test -s /var/www/html/apps/builder-review/index.html \
    && rm -rf /var/www/html/builder-build/node_modules /root/.npm

# Build the OCR scanner (Tesseract compiled to WebAssembly, run in the user's browser) to /apps/ocr; engine and language models are copied from npm into versioned static assets.
RUN cd /var/www/html/ocr-build \
    && npm ci --no-fund --no-audit --ignore-scripts \
    && OCR_BASE=/apps/ocr/ node build.mjs /var/www/html/apps/ocr \
    && test -s /var/www/html/apps/ocr/index.html && test -s /var/www/html/apps/ocr/assets/tesseract-*/core/tesseract-core-lstm.wasm.js && test -s /var/www/html/apps/ocr/assets/tesseract-*/lang/spa.traineddata.gz \
    && rm -rf /var/www/html/ocr-build/node_modules /root/.npm

# WordCraft (Word-style word processor, Rust compiled to WebAssembly): the prebuilt files are committed in wordcraft-build/dist; publish them as static files in /apps/wordcraft
# (Caddy serves *.js/*.wasm statically from there; the HTML goes through router.php) and keep both the inflated engine and its .gz: Caddy (precompressed gzip) sends the .gz as is instead of compressing ~53 MB on every request.
RUN mkdir -p /var/www/html/apps/wordcraft \
    && cp -r /var/www/html/wordcraft-build/dist/. /var/www/html/apps/wordcraft/ \
    && gunzip -k /var/www/html/apps/wordcraft/assets/*.wasm.gz \
    && test -s /var/www/html/apps/wordcraft/index.html && test -s /var/www/html/apps/wordcraft/assets/wordcraft_bg-*.wasm

# Build the Animate UI / Motion TOTP dialog that protects File Vault objects.
RUN cd /var/www/html/file-vault-totp-build \
    && npm install --no-fund --no-audit \
    && npm run build \
    && test -s /var/www/html/components/file-vault-totp.bundle.js \
    && rm -rf /var/www/html/file-vault-totp-build/node_modules /root/.npm

# Build the official Animate UI FlipButton React/Motion island used by
# the registration submit control.
RUN cd /var/www/html/registration-flip-build \
    && npm install --no-fund --no-audit \
    && npm run build \
    && test -s /var/www/html/components/registration-flip.bundle.js \
    && rm -rf /var/www/html/registration-flip-build/node_modules /root/.npm

RUN chown -R l8user:l8group /var/www/html \
    && mkdir -p /var/www/html/data_storage /var/www/html/uploads \
    && chown -R l8user:l8group /var/www/html/data_storage /var/www/html/uploads

COPY docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh
RUN chmod +x /usr/local/bin/docker-entrypoint.sh

# Railway rejects Dockerfile VOLUME declarations during validation.
# Keep the directories created above; attach Railway Volumes from the UI if persistence is needed.

EXPOSE 8080

ENTRYPOINT ["docker-entrypoint.sh"]
CMD ["caddy", "run", "--config", "/var/www/html/Caddyfile", "--adapter", "caddyfile"]


