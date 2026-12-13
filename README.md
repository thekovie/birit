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

## Docs

- [Deploy](docs/deploy.md): Coolify setup, environment variables, first real test.
- [Design](docs/design.md): the name, the brand, and why the look is what it is.
- [Design system](DESIGN.md): colours, type, shape, motion, and the mark.
- [API](docs/api.md): every HTTP endpoint, who may call it, bodies, responses, and errors.
- [Realtime](docs/realtime.md): live updates, the event log, presence, the stage, and the sweeper.
- [QA checklist](docs/qa-checklist.md): manual checks on real devices before a party.
- [Report](docs/report.md): what was built per slice, owner decisions, limitations, and performance.
- [Brief](docs/brief.md): the product brief.
