# multi-stage image for the whole pnpm monorepo.
# docker compose builds the `dev` target. Railway/Fly can build the final `prod` stage.
FROM node:22-alpine AS base

RUN apk add --no-cache libc6-compat && corepack enable

WORKDIR /app

# install dependencies first so the layer is cached.
# copy every workspace package.json so pnpm links and installs the whole monorepo
# (the web app imports all of packages/*; a partial install breaks the build/runtime).
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml turbo.json tsconfig.base.json ./
COPY apps/web/package.json apps/web/package.json
COPY packages/llm-providers/package.json packages/llm-providers/package.json
COPY packages/image-providers/package.json packages/image-providers/package.json
COPY packages/audio-providers/package.json packages/audio-providers/package.json
COPY packages/vault/package.json packages/vault/package.json
COPY packages/ledger/package.json packages/ledger/package.json
COPY packages/network/package.json packages/network/package.json
RUN pnpm install --frozen-lockfile

FROM base AS dev
COPY . .
EXPOSE 3000
CMD ["pnpm", "--filter", "@mindit/web", "dev"]

FROM base AS build
COPY . .
RUN pnpm --filter @mindit/web build

FROM node:22-alpine AS prod
RUN apk add --no-cache libc6-compat && corepack enable
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /app ./
EXPOSE 3000
CMD ["pnpm", "--filter", "@mindit/web", "start"]
