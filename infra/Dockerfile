FROM node:24.11.1-bookworm-slim
WORKDIR /app
RUN --mount=type=secret,id=build_ca \
    if [ -s /run/secrets/build_ca ]; then cp /run/secrets/build_ca /usr/local/share/build-ca.pem; fi; \
    NODE_EXTRA_CA_CERTS=/usr/local/share/build-ca.pem corepack enable && \
    NODE_EXTRA_CA_CERTS=/usr/local/share/build-ca.pem corepack prepare pnpm@9.15.4 --activate
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/api/package.json apps/api/package.json
COPY apps/mock-llm/package.json apps/mock-llm/package.json
COPY packages/shared/package.json packages/shared/package.json
COPY packages/database/package.json packages/database/package.json
RUN NODE_EXTRA_CA_CERTS=/usr/local/share/build-ca.pem pnpm install --frozen-lockfile
COPY . .
CMD ["pnpm", "dev"]
