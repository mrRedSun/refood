# Deploying refood

refood runs on one host with Docker Compose: Postgres, the api (which also serves the web app), and the Telegram bot. TLS ends at a reverse proxy in front of the api, and Authelia signs Members in over OIDC. The files are [`deploy/compose.yaml`](../deploy/compose.yaml) and [`deploy/.env.example`](../deploy/.env.example).

Names in this runbook are placeholders: `refood.example.com` is the app, `auth.example.com` is Authelia, and `sha-<commit>` is an image tag.

## What runs

| Service | Image | Notes |
| --- | --- | --- |
| `postgres` | `postgres:16`, pinned by digest | Named volume `postgres`. Only on the internal `database` network: no published port, no route out. |
| `api` | `ghcr.io/mrredsun/refood-api:${REFOOD_TAG}` | Publishes `${REFOOD_BIND}:${REFOOD_PORT}` to container port 8080. Serves the HttpApi, its own sign-in and invite pages, and the web app. Migrates Postgres before it listens. |
| `bot` | `ghcr.io/mrredsun/refood-bot:${REFOOD_TAG}` | Long polls Telegram as the bot whose token `TELEGRAM_BOT_TOKEN` is; no published port. Starts once the api is healthy, since only the api migrates. Healthy while polling works. |

Both app containers run as the image's `node` user with a read-only root filesystem, no capabilities, `no-new-privileges`, a process limit, and a 512 MB tmpfs at `/tmp` for video import jobs and tool caches. Uploaded and imported images, and Members' profile pictures, live in the named volume `media`, at `/data/media`, which the api and the bot both mount: the bot stores the dish photos of the recipes it suggests there and sends them to Telegram. The Food.com catalogue is an optional SQLite file on the host, mounted read-only at `/data/catalogue/foodcom.sqlite` when `REFOOD_CATALOGUE_FILE` names it.

The images carry pinned `ffmpeg` and `ffprobe` (Debian), `yt-dlp` with `yt-dlp-ejs` (PyPI wheels checked by SHA-256), and `deno` (checked by SHA-256); the [`Dockerfile`](../Dockerfile) lists the versions.

Images are published by [`.github/workflows/publish.yml`](../.github/workflows/publish.yml) on every push to `main`, tagged `sha-<full commit>` and `main`. Deploy the `sha-` tag, never `main`, so a host runs exactly the commit you chose.

## Before the first boot

You need:

- Docker Engine with the Compose plugin (v2).
- A reverse proxy with a certificate for `refood.example.com` (see [Reverse proxy](#reverse-proxy)).
- An Authelia instance at `auth.example.com` that you can add an OIDC client to.
- An API key for the model: any OpenAI-compatible chat completions endpoint. Chat, Ask Chef, imports and translations use it.
- Optionally, the Food.com catalogue file, built by v1's `tools/catalog/build.py`. It is never committed. Without it, imports are not compared with similar recipes.
- Access to the images. GHCR packages start private: either make `refood-api` and `refood-bot` public in the package settings, or sign the host in with a token that can only read packages: `docker login ghcr.io --username <github-user> --password-stdin`.

### Secrets

Generate each one on a trusted machine, put it in `deploy/.env`, and keep that file readable by its owner only (`chmod 600 .env`). None of them belongs in the repository.

| Setting | How to make it |
| --- | --- |
| `POSTGRES_PASSWORD` | `openssl rand -hex 32`. Hex, because compose builds the apps' `DATABASE_URL` from it without escaping. |
| `OIDC_CLIENT_SECRET` | `authelia crypto hash generate pbkdf2 --variant sha512 --random --random.length 72 --random.charset rfc3986`. The random password goes into `.env`; its digest goes into Authelia's client entry. |
| `MODEL_API_KEY` | From the model provider's console. |
| `TELEGRAM_BOT_TOKEN` | From [@BotFather](https://t.me/BotFather): `/newbot`, or `/token` for a bot that exists. |
| `SILPO_TOKEN_KEYS` | Optional: without it, [Silpo](#silpo) is off. `k1:` followed by `openssl rand -base64 32`. To rotate, put a new key first (`k2:…,k1:…`): the first encrypts, all decrypt. Keep old keys until every stored token has been refreshed. |
| `REFOOD_PUSH_PRIVATE_KEY` | Optional: without it, [notifications](#notifications-optional) are off. |

`POSTGRES_PASSWORD` is read by Postgres only when its volume is first created. Changing it later means changing the role's password inside Postgres too (`ALTER ROLE refood PASSWORD …`).

### Settings

[`deploy/.env.example`](../deploy/.env.example) lists every setting with its default. A deployment must set:

| Setting | Value |
| --- | --- |
| `REFOOD_TAG` | The `sha-<commit>` image tag. |
| `POSTGRES_PASSWORD` | See [Secrets](#secrets). |
| `PUBLIC_URL` | The app's own origin, such as `https://refood.example.com`. |
| `OIDC_ISSUER_URL`, `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET` | The [Authelia client](#register-refood-with-authelia). |
| `MODEL_API_KEY` | See [Secrets](#secrets). `MODEL_BASE_URL` and `MODEL_MODEL` choose another endpoint, and `MODEL_REASONING_EFFORT` (optional, `low` for the primary endpoint when unset, `default` to send none) how hard it thinks. The default model, `kimi-k3.2-flash`, reads pictures and video; leave `REFOOD_IMPORT_NATIVE_VIDEO_BYTES` at 0 all the same. |
| `TELEGRAM_BOT_TOKEN` | See [Secrets](#secrets). Without it the bot restarts over and over. |

### The chef on Claude (optional)

Chat turns can be answered by Claude instead of the `MODEL_*` endpoint, which stays required: it takes any turn Claude cannot answer, and does translation, product matching, food estimates and imports. [`deploy/.env.example`](../deploy/.env.example) lists the variables:

| Setting | Value |
| --- | --- |
| `REFOOD_CHEF_ENGINE` | `claude-agent-sdk`. Unset or `opencode` keeps the chat on `MODEL_*`. |
| `REFOOD_CLAUDE_API_KEY` or `REFOOD_CLAUDE_API_KEY_FILE` | An Anthropic API key, or the token of your gateway. One credential serves every Member, so it must be one whose terms allow that: a personal subscription plan does not. A file has to be mounted into both the api and the bot, readable by the `node` user; the variable wins when both are set. |
| `REFOOD_CLAUDE_BASE_URL` | Optional: a gateway that speaks Anthropic's Messages API. It must use `https` (`http` only for localhost). For a gateway with its own certificate authority, mount the certificate and name it in `NODE_EXTRA_CA_CERTS`. |
| `REFOOD_CLAUDE_MODEL`, `REFOOD_CLAUDE_EFFORT` | Optional: `claude-sonnet-5-6` and `medium` when unset. The effort is `low`, `medium`, `high` or `xhigh`. Members of the instance's oldest Household can choose another model and effort in Profile, which then holds until they return to these. |

The images carry the Claude Code binary that the SDK runs (about 310 MB of each image). Each answer in progress is a process of its own, and one server process runs at most four. Against a stand-in model they added about 135 MB of memory for one answer and 225 MB for four, with about 8 threads each, so plan for that on the host, for the api and the bot alike.

Set `REFOOD_FETCH_DENY` to the host's own public addresses as well, so that a link someone imports cannot reach what listens on them.

### Notifications (optional)

With a key of its own, the api tells Members on their phone or computer that the chef's answer is ready or that a cooking timer ended. Make the key once, in the directory of `.env`. The command appends the setting to the file and prints nothing:

```sh
docker run --rm node:24-slim node -p '"\nREFOOD_PUSH_PRIVATE_KEY=" + crypto.generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey.export({ format: "jwk" }).d' >> .env
```

Then recreate the api (`docker compose up -d api`). It derives the public key itself, and does not start when the value is not a P-256 private key. Members turn notifications on in Profile, each on their own devices.

- The api must reach `fcm.googleapis.com`, `*.push.services.mozilla.com`, `*.push.apple.com` and `*.notify.windows.com` over https.
- Keep the key. A new one ends every subscription; each browser subscribes again the next time its Member opens refood.
- To turn notifications off, remove the setting and recreate the api.

### Telegram

- The bot polls, so it needs no webhook and no public address. A bot that had a webhook set must have it removed first (`deleteWebhook`), or polling is refused.
- One process may poll a token: stop any other copy of the bot first.
- Private chats work with or without threads mode (@BotFather, "Threads Settings"). With it on, each thread is its own conversation.

### Silpo

Silpo is off until `SILPO_TOKEN_KEYS` is set. From then on the api checks these settings as it starts, and stops when one is wrong:

- `SILPO_REDIRECT_URI` is `PUBLIC_URL` plus `/silpo/callback`.
- `SILPO_CLIENT_METADATA_URL`, optional, is `PUBLIC_URL` plus `/oauth/<name>.json`. The api serves the document there, and Silpo must be able to read it without signing in. Without this setting, refood registers itself with Silpo the first time a Member connects.

### Postgres locale

Search ignores case only for letters that the database's locale knows, so the database must be UTF-8 with a locale that covers Cyrillic. Compose creates it with `en_US.utf8`; the `C` and `POSIX` locales do not work. The locale is fixed when the volume is created. To check an existing one:

```sh
docker compose exec postgres psql --username=refood --tuples-only --command "SELECT 'БОРЩ' ILIKE 'борщ'"   # t
```

### Register refood with Authelia

Add a confidential client that requires PKCE with S256. The redirect URI is `PUBLIC_URL` plus `/auth/callback`, unless `OIDC_REDIRECT_URL` says otherwise. refood asks for the `openid` and `profile` scopes and authenticates at the token endpoint with HTTP Basic.

```yaml
identity_providers:
  oidc:
    clients:
      - client_id: refood
        client_name: refood
        client_secret: "$pbkdf2-sha512$310000$...digest of OIDC_CLIENT_SECRET..."
        public: false
        authorization_policy: two_factor
        require_pkce: true
        pkce_challenge_method: S256
        redirect_uris:
          - https://refood.example.com/auth/callback
        scopes: [openid, profile]
        response_types: [code]
        grant_types: [authorization_code]
        token_endpoint_auth_method: client_secret_basic
```

refood reads the Member's name from the ID token (`name`, else `preferred_username`) and the language from `locale`. Recent Authelia versions keep profile claims out of the ID token unless a claims policy puts them there; without them, every Member is named "Member" and gets the browser's language.

`OIDC_ISSUER_URL` is the issuer exactly as `https://auth.example.com/.well-known/openid-configuration` names it. The api reads the discovery document at the first sign-in, so a wrong issuer shows up there and not at start.

## Reverse proxy

The proxy terminates TLS for `refood.example.com` and forwards every path to the api at `REFOOD_BIND:REFOOD_PORT`. The api answers all of them: `/api`, `/health`, `/auth`, `/invite`, `/silpo`, `/mcp`, `/oauth`, `/media` and `/.well-known`, and the web app everywhere else.

- **HTTPS only.** `PUBLIC_URL` must be `https`: sign-in cookies use the `__Host-` prefix, which browsers accept only over HTTPS. Redirect plain HTTP to HTTPS, and set HSTS at the proxy.
- **Bind the api to what the proxy reaches.** With the proxy on the same host, set `REFOOD_BIND=127.0.0.1`. Otherwise bind to the private address the proxy uses and firewall the port, so the api cannot be reached around the proxy.
- **Keep `Host` and `Origin`.** Writes must carry `Origin: https://refood.example.com` exactly; a proxy that rewrites or drops it makes every write fail with 403.
- **Send the usual forwarding headers** (`X-Forwarded-For`, `X-Forwarded-Proto`). `TRUST_PROXY=true` is set for the api, which takes the caller's address from `X-Forwarded-For` for the MCP rate limits; the proxy must append the address it saw. Links are built from `PUBLIC_URL` only.
- **Do not buffer or cache.** Chat, import progress and `/mcp` stream responses (SSE), so turn off response buffering for the site and allow long reads (several minutes). A quiet stream sends a comment every 15 seconds. The api sets its own `Cache-Control` headers.
- **Allow uploads** of 10 MB for photos, or what `MEDIA_MAX_IMAGE_BYTES` says.
- **Keep `/silpo/callback` queries out of the access log.** They carry a one-time code.

## Photo sources

The dish photo finder works without settings, within tight limits. It keeps answers for a day and leaves a source alone after it refuses, two optional settings raise the limits, and a key adds Pixabay:

| Setting | Without it | With it |
| --- | --- | --- |
| `PHOTO_SEARCH_USER_AGENT` with a way to reach you in it, as [Wikimedia's policy](https://foundation.wikimedia.org/wiki/Policy:Wikimedia_Foundation_User-Agent_Policy) asks | Wikipedia and Commons together allow 10 requests a minute from your address | 200 a minute |
| `OPENVERSE_CLIENT_ID` and `OPENVERSE_CLIENT_SECRET` of a [registered client](https://api.openverse.org/v1/#tag/auth) | Openverse allows a few anonymous searches a day | its higher limits for a registered client |
| `PIXABAY_API_KEY`, a [Pixabay API key](https://pixabay.com/api/docs/) | Pixabay is not asked | [Pixabay](https://pixabay.com/api/docs/) is searched too: 100 requests a minute. It receives the dish's English name or the Member's search words, unless they are in Ukrainian, and the key. Each operator needs a key of their own. Answers are kept in the database for 24 hours |

The default User-Agent names no operator. Whatever you put in it is sent to every photo source.

## First boot

1. Put `compose.yaml` and `.env.example` from `deploy/` in a directory of their own on the host, and the catalogue file, if you have one, where `REFOOD_CATALOGUE_FILE` points (a relative path is relative to that directory).
2. `cp .env.example .env`, `chmod 600 .env`, and fill in every value. `REFOOD_TAG` is the `sha-<commit>` tag to run.
3. Register the Authelia client and configure the reverse proxy as above.
4. Check the configuration, then start:

   ```sh
   docker compose config --quiet
   docker compose pull
   docker compose up -d
   docker compose logs -f api   # wait for "refood api started on ..."
   docker compose logs -f bot   # then "refood bot started"
   ```

   The api runs the database migrations before it listens; a migration failure stops it with the error in its log.
5. Run the [smoke checks](#smoke-checks), then sign in at `https://refood.example.com`.

## Smoke checks

```sh
docker compose ps                                     # postgres, api and bot are "healthy"
curl -fsS http://127.0.0.1:8080/health                # {"status":"ok","runningTurns":0}, from the host (use REFOOD_BIND and REFOOD_PORT)
curl -s https://refood.example.com/health/services    # {"status":"ok","services":{...}}, see Monitoring
curl -fsSI https://refood.example.com/                # 200, text/html, cache-control: no-cache
curl -fsSI https://refood.example.com/recipes         # 200 as well: the web app's own route
curl -s -o /dev/null -w '%{http_code}\n' https://refood.example.com/api/auth/me      # 401 without a session
curl -s -o /dev/null -w '%{redirect_url}\n' https://refood.example.com/auth/sign-in  # https://auth.example.com/...
docker compose exec api sh -c 'ffmpeg -hide_banner -version | head -n 1; yt-dlp --version; deno --version'
```

## Monitoring

`https://refood.example.com/health/services` answers without a sign-in:

```json
{ "status": "ok", "services": { "silpo": "ok", "model": "ok", "signIn": "ok", "photos": "ok" } }
```

A service is `ok`, `down` (an outage on its side) or `fault` (something for the operator to fix: it refuses refood, a key is wrong, the AI allowance is spent, or refood itself failed). Only a `fault` turns the answer into a 503. `silpo` is listed where Silpo is configured. It covers the api only, not the bot, and starts anew when the api restarts.

Reading it costs no model tokens and uses no Member's connection. However often it is read, the api asks Silpo, the model provider and the sign-in provider at most once in five minutes each, and the photo sources never.

In Uptime Kuma, add a monitor:

- **Monitor Type:** HTTP(s)
- **URL:** `https://refood.example.com/health/services`
- **Heartbeat Interval:** 60 seconds
- **Retries:** 0, since the api already waits for a failure to repeat
- **Request Timeout:** 30 seconds
- **Accepted Status Codes:** 200-299

When it alarms, the body names the service, and `docker compose logs api` has the failures with their `service`, `cause` and status. A refusal shows about five to ten minutes after it begins.

## Backups

Back up both the database and the media volume, and keep copies off the host. `deploy/.env` holds the secrets; keep it in your secret store, not next to the backups.

Postgres, while it runs:

```sh
docker compose exec -T postgres pg_dump --username=refood --format=custom refood > refood-$(date +%F).dump
```

Restore, which replaces what the database holds:

```sh
docker compose stop api bot
docker compose exec -T postgres pg_restore --username=refood --dbname=refood --clean --if-exists < refood-2026-01-01.dump
docker compose start api bot
```

Media:

```sh
docker compose run --rm --no-deps -T --entrypoint tar api -C /data/media -czf - . > media-$(date +%F).tar.gz
docker compose run --rm --no-deps -T --entrypoint tar api -C /data/media -xzf - < media-2026-01-01.tar.gz
```

The catalogue file is rebuilt from its source, so it needs no backup beyond a copy of the file.

## Upgrading

1. Pick the commit on `main` and its `sha-<commit>` tag, once the publish workflow for it has finished.
2. Back up Postgres and media as above. Migrations only move forward, so this dump is the way back.
3. Set `REFOOD_TAG` in `.env` to the new tag, then:

   ```sh
   docker compose pull
   docker compose up -d
   docker compose logs -f api   # migrations run, then "refood api started on ..."
   ```

4. Run the smoke checks.

A restart ends the imports that were running: the Member sees them as cancelled and starts them again. Run one api container and one bot container at a time, since a starting one ends every import that an earlier one of its kind left unfinished.

## Rolling back

Set `REFOOD_TAG` back to the previous tag and run `docker compose up -d`. If the newer release added a migration, the older api may not run on the newer schema: restore the dump taken before the upgrade first (see [Backups](#backups)), then start the older tag.
