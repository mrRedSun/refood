# syntax=docker/dockerfile:1@sha256:572cebbc2b15e6f84c077742952674889cb63cd5e9b80abdffcbe587b6f19183
# One image per app: docker build --build-arg APP=api .  (or APP=bot)
# Node 24 runs the TypeScript sources directly, so there is no build step.
# Base images are pinned by digest (node:24-slim); Dependabot proposes updates.

FROM node:26-slim@sha256:a74d637856659a6f5bb7e8e815a0c9c0be1901711ae0d0279c1e8a53e8d0c27e AS base
ENV PNPM_HOME=/pnpm
ENV PATH=$PNPM_HOME:$PATH
RUN npm install --global pnpm@12.21.0
WORKDIR /app

FROM base AS deps
COPY pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm fetch --prod

# Copies only the app and the workspace packages it depends on (their package.json and src/), then installs
# their production dependencies. A package that needs more than src/ at runtime adds it here.
# Not `pnpm deploy`: it copies workspace packages under node_modules, where Node refuses to strip types.
FROM deps AS prune
ARG APP=api
COPY . /src
RUN test -f "/src/apps/$APP/package.json" || { echo "Unknown APP '$APP': there is no apps/$APP." >&2; exit 1; }
RUN cd /src \
  && cp package.json pnpm-workspace.yaml pnpm-lock.yaml /app/ \
  && for dir in $(pnpm --filter "@refood/$APP..." list --depth -1 --parseable); do \
       rel="${dir#/src/}"; mkdir -p "/app/$rel" && cp -R "$rel/package.json" "$rel/src" "/app/$rel/"; \
     done
RUN pnpm install --offline --frozen-lockfile --prod --filter "@refood/$APP..."

FROM node:26-slim@sha256:a74d637856659a6f5bb7e8e815a0c9c0be1901711ae0d0279c1e8a53e8d0c27e AS runtime
ARG APP=api
ENV NODE_ENV=production
# Root-owned, so the runtime user cannot change the app or its dependencies.
COPY --from=prune /app /app
WORKDIR /app/apps/$APP
USER node
CMD ["node", "src/main.ts"]
