# syntax=docker/dockerfile:1
FROM node:26.13.1-alpine AS base
WORKDIR /app
COPY package.json ./
RUN npm install -g "$(node -p "require('./package.json').packageManager")"

FROM base AS deps
RUN apk add --no-cache libc6-compat
COPY pnpm-lock.yaml pnpm-workspace.yaml ./
COPY patches ./patches
# `prepare` runs the hook installer, which returns early without .git.
COPY scripts/install-commit-hooks.mjs ./scripts/install-commit-hooks.mjs
RUN --mount=type=cache,id=salahmohsen-pnpm,target=/pnpm/store,sharing=locked \
  pnpm i --frozen-lockfile --store-dir=/pnpm/store

FROM deps AS prod-deps
RUN --mount=type=cache,id=salahmohsen-pnpm,target=/pnpm/store,sharing=locked \
  pnpm i --frozen-lockfile --prod --store-dir=/pnpm/store

FROM base AS builder
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN IS_BUILD=true pnpm run build

FROM node:26.13.1-alpine AS runner
WORKDIR /app

ENV NODE_ENV=production

RUN addgroup --system --gid 1001 nodejs
RUN adduser --system --uid 1001 payload
RUN mkdir -p /app/media && chown payload:nodejs /app/media

COPY --from=builder --chown=payload:nodejs /app/package.json /app/.env.schema ./
COPY --from=prod-deps --chown=payload:nodejs /app/node_modules ./node_modules
COPY --from=builder --chown=payload:nodejs /app/dist ./dist
COPY --from=builder --chown=payload:nodejs /app/scripts/serve.mjs ./scripts/

USER payload

EXPOSE 3000

ENV PORT=3000

CMD ["./node_modules/.bin/varlock", "run", "--", "./node_modules/.bin/srvx", "--prod", "--entry=scripts/serve.mjs"]
