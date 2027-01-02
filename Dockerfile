# syntax=docker/dockerfile:1@sha256:572cebbc2b15e6f84c077742952674889cb63cd5e9b80abdffcbe587b6f19183
# One image per app: docker build --build-arg APP=api .  (or APP=bot)
# Node 24 runs the TypeScript sources directly, so the apps have no build step. The api image also
# carries the web app, built with Vite, and serves it from REFOOD_WEB_DIR.
# Base images are pinned by digest (node:24-slim, Debian bookworm); Dependabot proposes updates.
# The media tools are pinned further down, by Debian package version or by version and SHA-256.

ARG APP=api

FROM node:24-slim@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202 AS base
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
ARG APP
COPY . /src
RUN test -f "/src/apps/$APP/package.json" || { echo "Unknown APP '$APP': there is no apps/$APP." >&2; exit 1; }
RUN cd /src \
  && cp package.json pnpm-workspace.yaml pnpm-lock.yaml /app/ \
  && for dir in $(pnpm --filter "@refood/$APP..." list --depth -1 --parseable); do \
       rel="${dir#/src/}"; mkdir -p "/app/$rel" && cp -R "$rel/package.json" "$rel/src" "/app/$rel/"; \
     done
RUN pnpm install --offline --frozen-lockfile --prod --filter "@refood/$APP..."

# The web app's static files, for the api image only. Vite and its plugins are dev dependencies, so
# this stage installs them; only apps/web/dist reaches the runtime image.
FROM base AS web-api
COPY pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm fetch
COPY . /src
RUN cd /src \
  && pnpm install --offline --frozen-lockfile --filter "@refood/web..." \
  && pnpm --filter @refood/web build \
  && cp -R apps/web/dist /web

# The bot serves no web app.
FROM base AS web-bot
RUN mkdir /web

FROM web-${APP} AS web

# yt-dlp and deno, downloaded and checked here, so the runtime image gets no curl or unzip.
# yt-dlp is the set v1 runs for anonymous Instagram Reels (its requirements-extractors.txt), as the
# pure-Python wheels from PyPI, each checked against the SHA-256 that PyPI publishes. deno, which
# yt-dlp-ejs runs, comes from Deno's own npm packages, checked against the SHA-256 of the tarball
# whose npm integrity (SHA-512) was verified when the pin was taken.
# Each download starts again from scratch when the connection drops (a reset, a timeout or an error
# answer), up to 5 more times and 10 minutes in all; the checksum after it still stops the build on
# a file that differs. apt tries again on its own too, with Acquire::Retries.
FROM node:24-slim@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202 AS media-tools
ARG TARGETARCH
ARG DENO_VERSION=2.9.10
RUN apt-get -o Acquire::Retries=5 update \
  && apt-get -o Acquire::Retries=5 install --yes --no-install-recommends ca-certificates curl unzip \
  && rm -rf /var/lib/apt/lists/*
RUN <<'EOF'
set -eu
case "$TARGETARCH" in
  amd64) package=linux-x64-glibc; sha256=1b794e106a4a1c6d2d3587112c72f8d8931fbd9db38935c077d53115ee561faf ;;
  arm64) package=linux-arm64-glibc; sha256=cf0ba73c46c7a1622aa7178a77d3a90512b47491d4e264111d6d252510a0313f ;;
  *) echo "No pinned deno for $TARGETARCH" >&2; exit 1 ;;
esac
mkdir -p /tools/bin /tmp/deno
curl --fail --silent --show-error --location --proto '=https' --tlsv1.2 \
  --retry 5 --retry-all-errors --retry-delay 3 --connect-timeout 20 --max-time 300 --retry-max-time 600 \
  --output /tmp/deno.tgz "https://registry.npmjs.org/@deno/$package/-/$package-$DENO_VERSION.tgz"
echo "$sha256  /tmp/deno.tgz" | sha256sum --check --strict -
tar -xzf /tmp/deno.tgz -C /tmp/deno package/deno
install -m 0755 /tmp/deno/package/deno /tools/bin/deno
rm -rf /tmp/deno /tmp/deno.tgz
EOF
RUN <<'EOF'
set -eu
mkdir -p /tools/yt-dlp /tmp/wheels
cd /tmp/wheels
while read -r sha256 url; do
  file="${url##*/}"
  curl --fail --silent --show-error --location --proto '=https' --tlsv1.2 \
    --retry 5 --retry-all-errors --retry-delay 3 --connect-timeout 20 --max-time 300 --retry-max-time 600 \
    --output "$file" "$url"
  echo "$sha256  $file" | sha256sum --check --strict -
  unzip -q "$file" -d /tools/yt-dlp
done <<'WHEELS'
42d35340cc5b9ba78e818ddbff0c5b1c2b779de448a340fd1b989f5fa8670e1b https://files.pythonhosted.org/packages/c4/51/29046e48f693c54e5b7412216d447a1d8362c9653148d98c02cdf65fa733/certifi-2026.10.19-py3-none-any.whl
b6b751274acb69d77b3323d6b7dbaa3c7fdfc1eb829b7eb61d262f32e1af9685 https://files.pythonhosted.org/packages/fc/ad/d07d7862a62ffa6d79d68074d14823243dd235a77c45262acbf6adeb28bf/charset_normalizer-3.5.2-py3-none-any.whl
ab7ae7122974553370f0bdb919e1a960b2cd1bc1ef0276416d896db81c14582c https://files.pythonhosted.org/packages/58/a2/bb081bab032533a855d44de1d56f8e8426114ff1ba5d1f07a438a0a654f8/idna-3.20-py3-none-any.whl
2a0d60c172f83ac6ab31e4554906c0f3b3588d37b5cb939b1c061f4907e278e0 https://files.pythonhosted.org/packages/a0/f4/c67b0b3f1b9245e8d266f0f112c500d50e5b4e83cb6f3b71b6528104182a/requests-2.34.2-py3-none-any.whl
0cf3cae568d36aa9576b28dfb35f11328f1cb974ca7647d9475ebb86c75ac6e3 https://files.pythonhosted.org/packages/92/9d/c4e665119135114480843e7ab388fa94d8480650450e6f8e26b70d323a4c/urllib3-2.8.0-py3-none-any.whl
1d57897e94c6665a0a6f9bc54b34e584284e32c034ffab3a7df25d8f7b24eedf https://files.pythonhosted.org/packages/69/b2/8cd1613f56eed7ceb64fbd4df3f1c01246bfb098e6f398228bafda22b80b/yt_dlp-2026.8.19-py3-none-any.whl
79300e5fca7f937a1eeede11f0456862c1b41107ce1d726871e0207424f4bdb4 https://files.pythonhosted.org/packages/e3/bd/520769863744b669440a924271a6159ddd82ad5ae26b4ac4d4b69e9f8d44/yt_dlp_ejs-0.8.0-py3-none-any.whl
WHEELS
# yt-dlp runs as a module, so its wheel's scripts and manual page are not needed.
rm -rf /tools/yt-dlp/*.data /tmp/wheels
EOF

FROM node:24-slim@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202 AS runtime
ARG APP
# ffmpeg (with ffprobe) and the Python that runs yt-dlp, at exact Debian bookworm versions. Debian
# drops a version once its security update ships, so this step then fails until the pin moves.
ARG FFMPEG_VERSION=7:5.1.9-0+deb12u1
ARG PYTHON3_VERSION=3.11.2-1+b1
RUN apt-get -o Acquire::Retries=5 update \
  && apt-get -o Acquire::Retries=5 install --yes --no-install-recommends "ffmpeg=$FFMPEG_VERSION" "python3=$PYTHON3_VERSION" \
  && rm -rf /var/lib/apt/lists/*
COPY --from=media-tools /tools/bin/deno /usr/local/bin/deno
COPY --from=media-tools /tools/yt-dlp /opt/yt-dlp
# Compiled now, since the root filesystem is read-only at runtime. `-P` keeps the working directory,
# the import job's, which holds downloaded files, off Python's import path.
RUN python3 -m compileall -q /opt/yt-dlp \
  && printf '#!/bin/sh\nPYTHONPATH=/opt/yt-dlp exec python3 -P -m yt_dlp "$@"\n' > /usr/local/bin/yt-dlp \
  && chmod 0755 /usr/local/bin/yt-dlp \
  && mkdir -p /data/media \
  && chown node:node /data/media
# The importer runs the tools with a bare environment (PATH, and its job directory as HOME, TMPDIR
# and cache), so the wrapper above sets its own PYTHONPATH and nothing else is configured here.
ENV NODE_ENV=production
ENV REFOOD_WEB_DIR=/app/web
# Root-owned, so the runtime user cannot change the app, its dependencies or the web app.
COPY --from=prune /app /app
COPY --from=web /web /app/web
# The api and the bot keep images here (REFOOD_MEDIA_DIR). Mount one volume on it for both; a new volume
# takes this ownership.
RUN install --directory --owner=node --group=node /data/media
WORKDIR /app/apps/$APP
USER node
CMD ["node", "src/main.ts"]
