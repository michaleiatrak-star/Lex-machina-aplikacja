# Lex Machina as an internet service (SaaS): the application in a container, behind Caddy (see
# docker-compose.yml). Built from the repository root:
#   docker compose -f app/deploy/server/docker-compose.yml build
# PYTHON_TOOLS=full (default): OCR (PaddleOCR), pseudonymization (stanza, Morfeusz), transcription,
#   Office and PDF tools, CPU only; the image is several GB.
# PYTHON_TOOLS=basic: Office, PDF, archives and the name bases (Morfeusz), no OCR, no stanza, no transcription.
#   Pseudonymization then runs on the name bases alone (weaker): not for client data.

FROM node:24-bookworm-slim AS web
WORKDIR /src/app/lex-web
COPY app/lex-web/package.json app/lex-web/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY app/lex-web ./
# The page's type check also reads a test of the chat built on the runtime's scenarios.
COPY app/lex-runtime/tests/fixtures/scenarios-5000.json /src/app/lex-runtime/tests/fixtures/scenarios-5000.json
RUN npm run build

FROM node:24-bookworm-slim AS runtime-deps
WORKDIR /src/app/lex-runtime
COPY app/lex-runtime/package.json app/lex-runtime/package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund

# Ubuntu 24.04 LTS with the Node of the official image (the same build as the stages above).
FROM ubuntu:24.04
ARG PYTHON_TOOLS=full
COPY --from=runtime-deps /usr/local/bin/node /usr/local/bin/node
RUN apt-get update \
 && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends python3 python3-venv ca-certificates libgomp1 libglib2.0-0t64 libgl1 tini \
 && rm -rf /var/lib/apt/lists/*
COPY app/deploy/server/requirements-basic.txt app/deploy/server/requirements-full.txt /tmp/
RUN python3 -m venv /opt/venv \
 && /opt/venv/bin/pip install --no-cache-dir --disable-pip-version-check -r /tmp/requirements-basic.txt \
 && if [ "$PYTHON_TOOLS" = "full" ]; then \
      /opt/venv/bin/pip install --no-cache-dir --disable-pip-version-check --extra-index-url https://download.pytorch.org/whl/cpu -r /tmp/requirements-full.txt; \
    fi \
 && rm /tmp/requirements-*.txt

# The repository's layout is kept: the runtime finds the page, the skills, the copy of the acts and
# its Python workers relative to its own folder.
WORKDIR /opt/lex
COPY ["Wersja rozwojowa rozpakowana", "/opt/lex/Wersja rozwojowa rozpakowana"]
COPY LICENSE THIRD-PARTY-NOTICES.txt /opt/lex/
COPY LICENSES /opt/lex/LICENSES
COPY core-law-seed /opt/lex/core-law-seed
COPY app/ocr /opt/lex/app/ocr
COPY app/privacy /opt/lex/app/privacy
COPY app/storage /opt/lex/app/storage
COPY app/lex-version.yaml /opt/lex/app/lex-version.yaml
COPY app/lex-runtime/package.json /opt/lex/app/lex-runtime/package.json
COPY app/lex-runtime/dist /opt/lex/app/lex-runtime/dist
COPY --from=runtime-deps /src/app/lex-runtime/node_modules /opt/lex/app/lex-runtime/node_modules
COPY --from=web /src/app/lex-web/dist /opt/lex/app/lex-web/dist

# Everything the application writes (accounts, cases, keys, RAG, models) lives in /data: one volume,
# one backup. HOME too, because several stores default to ~/.lex-machina.
ENV HOME=/data \
    PATH=/opt/venv/bin:$PATH \
    NODE_ENV=production \
    LEX_HOST=127.0.0.1 \
    LEX_PORT=4317 \
    LEX_SERVER_MODE_FORCE=on \
    LEX_NETWORK_ACCESS_FORCE=PROXY \
    LEX_SEARXNG_AUTOSTART=0 \
    LEX_SYSTEM_BROWSER=0
RUN useradd --system --uid 10001 --home-dir /data lex && mkdir -p /data && chown lex /data
USER lex
VOLUME ["/data"]
HEALTHCHECK --interval=30s --timeout=5s --start-period=180s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.LEX_PORT||4317)+'/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["node", "app/lex-runtime/dist/http/server.js"]
