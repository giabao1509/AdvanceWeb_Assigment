FROM node:24.11.1-bookworm-slim
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends python3 python3-venv ffmpeg ca-certificates && rm -rf /var/lib/apt/lists/*
RUN --mount=type=secret,id=build_ca \
    if [ -s /run/secrets/build_ca ]; then cp /run/secrets/build_ca /usr/local/share/build-ca.pem; fi; \
    NODE_EXTRA_CA_CERTS=/usr/local/share/build-ca.pem corepack enable && \
    NODE_EXTRA_CA_CERTS=/usr/local/share/build-ca.pem corepack prepare pnpm@9.15.4 --activate
RUN if [ -s /usr/local/share/build-ca.pem ]; then cp /usr/local/share/build-ca.pem /usr/local/share/ca-certificates/build-ca.crt && update-ca-certificates; fi
RUN python3 -m venv /opt/ytdlp && /opt/ytdlp/bin/pip install --no-cache-dir --cert /etc/ssl/certs/ca-certificates.crt yt-dlp==2026.10.26
ENV PATH="/opt/ytdlp/bin:$PATH"
ENV NODE_EXTRA_CA_CERTS=/etc/ssl/certs/ca-certificates.crt
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/api/package.json apps/api/package.json
COPY apps/mock-llm/package.json apps/mock-llm/package.json
COPY packages/shared/package.json packages/shared/package.json
COPY packages/database/package.json packages/database/package.json
COPY packages/messaging/package.json packages/messaging/package.json
COPY apps/worker/package.json apps/worker/package.json
RUN NODE_EXTRA_CA_CERTS=/usr/local/share/build-ca.pem pnpm install --frozen-lockfile && test -s node_modules/tsx/dist/cli.mjs && test -s node_modules/typescript/lib/typescript.js
COPY . .
RUN test -s apps/api/src/main.ts && test -s apps/mock-llm/src/main.ts && test -s apps/api/public/dashboard.html
CMD ["pnpm", "dev"]
