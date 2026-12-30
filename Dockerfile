# syntax=docker/dockerfile:1
# One image per app: docker build --build-arg APP=api .  (or APP=bot)
# Node 24 runs the TypeScript sources directly, so there is no build step.

FROM node:24-slim AS base
ENV PNPM_HOME=/pnpm
ENV PATH=$PNPM_HOME:$PATH
RUN npm install --global pnpm@12.21.0
WORKDIR /app

FROM base AS deps
COPY pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm fetch --prod

FROM deps AS install
COPY . .
RUN pnpm install --offline --frozen-lockfile --prod

FROM node:24-slim AS runtime
ARG APP=api
ENV NODE_ENV=production
ENV APP=$APP
WORKDIR /app
# Root-owned, so the runtime user cannot change the app or its dependencies.
COPY --from=install /app ./
USER node
CMD ["sh", "-c", "exec node apps/$APP/src/main.ts"]
