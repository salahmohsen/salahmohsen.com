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
COPY --exclude=.git . .
RUN IS_BUILD=true pnpm run build

FROM base AS revision
ARG BRAIN_RELEASE_REVISION=""
RUN --mount=type=bind,target=/app node --input-type=module > /release-revision <<'JS'
import { existsSync, readFileSync } from 'node:fs'

function resolveHead() {
  const read = path => readFileSync('.git/' + path, 'utf8').replace(/\n$/, '')
  const head = read('HEAD')
  if (!head.startsWith('ref: ')) return head
  const ref = head.slice(5)
  if (!ref.startsWith('refs/heads/') || /[\x00-\x20\x7f~^:?*\[\\]/.test(ref) ||
      ref.includes('..') || ref.includes('@{') || ref.endsWith('.') ||
      ref.split('/').some(part => !part || part.startsWith('.') || part.endsWith('.lock'))) {
    throw new Error('Invalid HEAD')
  }
  if (existsSync('.git/' + ref)) return read(ref)
  const matches = read('packed-refs').split('\n').filter(line => line.endsWith(' ' + ref))
  if (matches.length !== 1) throw new Error('Unresolved HEAD')
  return matches[0].slice(0, -ref.length - 1)
}

const revision = process.env.BRAIN_RELEASE_REVISION || resolveHead()
if (!/^[0-9a-f]{40}$/.test(revision)) throw new Error('Invalid release revision')
console.log(revision)
JS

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
COPY --from=builder --chown=payload:nodejs /app/src/core/server/start.mjs ./src/core/server/
COPY --from=revision --chmod=0444 /release-revision ./.brain-release-revision

USER payload

EXPOSE 3000

ENV PORT=3000

CMD ["./node_modules/.bin/varlock", "run", "--", "node", "src/core/server/start.mjs"]
