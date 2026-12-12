# Birit

In-person Filipino karaoke. Phones are the songbook; a TV or laptop is the stage and plays YouTube.

Product brief: `docs/brief.md`. Plan: `docs/plans/mvp.md`.

## Develop

Needs Node 22 and pnpm.

```sh
cp .env.example .env
pnpm install
pnpm db:up        # Postgres on 127.0.0.1:5434
pnpm dev
```

`pnpm test` (unit + database tests; needs the database up), `pnpm e2e` (Playwright, builds and serves the app on port 3110), `pnpm lint`, `pnpm typecheck`.

## Deploy

Coolify on birit.thekovie.com: see `docs/deploy.md`.
