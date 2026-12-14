# Deploying Birit on Coolify

Birit needs two Coolify resources: a PostgreSQL database and the app. Do them in this order. Never point Birit at Coolify's own `coolify-db`.

Address: **https://birit.thekovie.com**. Repo: **github.com/thekovie/birit** (Coolify's GitHub app is already connected).

## Checklist

- [ ] 1. DNS: an `A` record `birit` → the Coolify server's IP (DNS only, not proxied by Cloudflare).
- [ ] 2. Create the database (below).
- [ ] 3. Create the app (below) with its environment variables.
- [ ] 4. Deploy, then open `https://birit.thekovie.com/api/health`. It should show `{"ok":true,"database":"ok"}`.
- [ ] 5. Run the first real test (below).

## 1. Database

1. *New resource → Database → PostgreSQL 17*. Name it `birit-db`.
2. Leave **"Make it publicly available" off**. The app reaches it over Coolify's internal network.
3. Memory limit: 512 MiB is plenty for parties.
4. Start it, then copy the **internal** connection URL (`postgres://<user>:<password>@<internal-host>:5432/postgres`). You'll paste it as `DATABASE_URL` below. Using the default `postgres` database is fine.
5. Turn on scheduled backups in the database's *Backups* tab (daily is enough).

## 2. App

1. *New resource → Application → Private repository (with GitHub App)* → `thekovie/birit`.
2. Branch: **`main`**. Build pack: **Dockerfile** (the repo has one).
3. Port: **3000**. Domain: **`https://birit.thekovie.com`** (Coolify issues the certificate).
4. Environment variables. Untick "Available at Buildtime" for `DATABASE_URL`.

| Variable | Required | Value |
|---|---|---|
| `DATABASE_URL` | yes | The internal URL from step 1.4. |
| `APP_URL` | yes | `https://birit.thekovie.com`. Exactly this, no trailing slash: invite links, QR codes and the security check on every request use it. |
| `TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET_KEY` | no | Cloudflare's bot check on "Start a party". Leave both empty to skip it. To turn it on, create a Turnstile widget for `birit.thekovie.com` (managed mode) in the Cloudflare dashboard and paste both keys. |
| `ADMIN_TOKEN` | no | A long random password (32+ characters) that unlocks `/admin`, where you approve song suggestions and restore hidden videos. Make one with `openssl rand -hex 32`. Leave empty and `/admin` doesn't exist. |
| `CATALOG_IMPORT` | no (on) | `off` skips adding the bundled songs at start. |
| `ROOM_IDLE_HOURS` | no (24) | A party with no activity for this many hours ends. |
| `DELETE_AFTER_DAYS` | no (7) | An ended party's data is deleted this many days later. |
| `NEW_ROOMS_PER_HOUR` | no (20) | Parties one address may start per hour. |
| `JOINS_PER_10_MIN` | no (60) | Joins one address may make per party per 10 minutes. A whole party shares the venue Wi-Fi's address, so don't lower this much. |

One more is planned, and you don't need it yet:
- `YOUTUBE_API_KEY` (optional): adds song length and an "is this playable" check. The app works without it.

5. Health check: the image has one built in (`GET /api/health`: 200 when the database answers, 503 when it doesn't). You can point Coolify's health check at the same path.
6. Memory: 512 MiB to run. The **build** needs more (Next.js); if a build is killed, raise the build memory limit.
7. Auto-deploy: with the GitHub app, every merge to `main` redeploys.

### What happens when it starts

The database tables are created or updated automatically, the bundled songbook is added (songs and videos already there are refreshed, nothing is removed; the log says how many were added), then the server starts, then a cleanup job removes expired parties every hour. If a setting is wrong or the database can't be reached, the container stops with an error in its log that names the problem. Coolify only shows "unhealthy", so read the container log.

## 3. First real test

Do this on the laptop you'll connect to the TV. It's the one thing local testing can't prove: YouTube playback on the real address.

1. Open `https://birit.thekovie.com/stage-poc` and press **Start**.
2. A karaoke video should load and play with sound. If you see "Video unavailable" or error 153, tell the agent: it's a referrer setting.
3. On your phone, open `https://birit.thekovie.com`, start a party, and scan the invite QR with a second phone. Both should show up under People within a second or two.

### Error 153 checklist

Error 153 means YouTube could not verify where the player is embedded. Check all of these on the deployed domain:

- `APP_URL` is exactly the https origin the TV loads (scheme and host, no path). A mismatch with the page's origin causes 153.
- The `/stage` response carries `Referrer-Policy: strict-origin-when-cross-origin` (set in `next.config.ts`); a proxy must not strip or tighten it.
- The `/stage` CSP allows `frame-src https://www.youtube.com`.
- While 153 shows, the stage holds the current song and calls no further songs; fix the setting, reload the stage, or Skip.

## Live updates behind Coolify's proxy

Coolify routes traffic through Traefik, and Birit's live updates (Server-Sent Events) work through it without extra settings. Streams reconnect on their own after a redeploy.

Rate limits key on the last `X-Forwarded-For` address, which Traefik adds. Don't expose the container's port directly. Keep the DNS record "DNS only": behind Cloudflare's proxy every guest would share Cloudflare's address and hit the join limit together.

## Run the production image locally

```bash
docker compose up -d db
docker build -t birit .
docker run --rm -p 3000:3000 --add-host=host.docker.internal:host-gateway \
  -e DATABASE_URL=postgres://birit@host.docker.internal:5434/birit \
  -e APP_URL=http://localhost:3000 birit
```
