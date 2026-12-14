# MVP plan: Filipino-first in-person karaoke app (working name "Birit")

Brief, verbatim: [`docs/brief.md`](../brief.md) (main brief + Songbook addendum). Deadline: **Tue 2026-12-15**. Today: Sat 2026-12-12.
Folder `/Users/kovie/Documents/GitHubRepos/birit` is provisional and gets renamed if the name decision changes (no git history yet).

The MVP is five slices. Each slice is one session (`/workflow:kickoff slice N of docs/plans/mvp.md`).

| Slice | Scope | Status |
|---|---|---|
| 1 | Foundation: scaffold from salo's core, schema, rooms, sessions, realtime, YouTube URL normaliser, design tokens, brand, embed PoC | landed (PR #1) |
| 2 | Reservations, queue engine (fair + FIFO), host overrides, songbook search + UI, metadata (oEmbed) | landed (PR #2) |
| 3 | Stage: pairing, IFrame player, playback state machine, commands + acks, auto-progression, failure handling, idle/transition/intermission/error screens | landed (PR #3) |
| 4 | Host control center, guest management/approval/locking/removal, recovery codes, PWA, Docker/CI, e2e, security + a11y + visual review | landed (PR #4) |
| 5 | Seed catalog: 60–100 songs with oEmbed-verified karaoke video IDs, import script, contribution moderation | landed (PR #5) |

Status: planned (all slices)

**Owner rule (2026-12-12):** no AI-tool attribution or co-author lines anywhere: commits, PR bodies, docs, code, metadata.

## Ask ledger

The brief has ~150 discrete requirements. These rows group them by brief section. Every row points at the section so the implementer and `/workflow:verify` check against the verbatim text, not this summary.

| # | User's words (quoted) | Planned change | Slice | Status |
|---|---|---|---|---|
| 1 | "propose a memorable and distinctive product name… Generate at least 15 candidate names… shortlist the five strongest" (§3) | Naming study below; working name decided at the gate; name lives in one `src/lib/brand.ts` config | 1 | planned (Birit) |
| 2 | "Create an appropriate logo, favicon, application icon, and PWA icon set" (§3) | Mark as React shapes → rendered to `/pwa-icon/*` and `assets/brand/*.svg` (salo pattern) | 1 | planned (Videoke night) |
| 3 | "Scan QR → Enter name → Paste YouTube link → Reserve song → Sing." (§4.2) | No accounts, name-only join, QR invite on stage + host | 1,2 | planned |
| 4 | "The host should be able to lock their phone… without interrupting the karaoke session" (§4.3) | Server drives progression; stage acts on server state; host never in the loop | 3 | planned |
| 5 | "YouTube must never automatically take over the application's queue" (§4.4) | `loadVideoById` only, `rel=0`, ENDED → server advances; never `loadPlaylist` | 3 | planned |
| 6 | Host capabilities list (§5.1) | Host control center + guest mgmt + settings sheet | 4 | planned |
| 7 | Guest capabilities list (§5.2) incl. "Replace an incorrect video while retaining their reservation position" | Guest home, My songs, replace keeps `id`, `created_seq`, `round` | 2 | planned |
| 8 | Stage responsibilities (§5.3), "separate authentication from guests and hosts" | `STAGE` credential type, own cookie, lease | 3 | planned |
| 9 | "Co-host — P1" (§5.4) | Not in MVP unless time remains after slice 4 | — | deferred (P1) |
| 9b | "Embedded player proof of concept" (§24 Saturday) | `/stage-poc` in slice 1, real HTTPS origin test | 1 | planned |
| 9c | "Graceful shutdown… Structured application logs" (§23) | SIGTERM drain + JSON logs (new; salo lacks) | 4 | planned |
| 10 | Room defaults table, room code, revocable invite token, expiration (§6) | `rooms.settings` jsonb with brief defaults; 6-char Crockford code; invite token row; sliding 24h-idle expiry | 1 | planned |
| 11 | "Support Filipino names… Unicode… duplicate display names" (§6) | NFKC + trim + 1–30 chars, no NUL/control chars; identity = participant id, never name; duplicates get a "(2)" hint only in host lists | 1 | planned |
| 12 | Invitation security bullets (§6) | Room code → join page only; invite token separate from stage pairing; regenerate invite; removed = credential revoked; tiered rate limits; Turnstile on create | 1,4 | planned |
| 13 | "The MVP must NOT include integrated YouTube search… 'Find a song on YouTube'… paste-from-clipboard" (§7.1) | Link field + Paste button (Clipboard API when allowed) + external YouTube link (`target=_blank`) | 2 | planned |
| 14 | "Use the official YouTube IFrame Player API" + do-not list (§7.2) | Official API, no overlays over the player, no proxying | 3 | planned |
| 15 | URL normalisation rules, supported/rejected list, security bullets (§7.3) | Pure `parseYouTubeUrl()` shared client+server, `new URL()`, exact host allowlist, `^[A-Za-z0-9_-]{11}$`, table-driven tests | 1 | planned |
| 16 | Metadata: oEmbed keyless, optional Data API, "Do not treat a successful metadata response as proof that the video can be embedded" (§7.4) | oEmbed fetch built only from validated id; 401 → "embedding may be off" warning; Data API key optional (duration) | 2 | planned |
| 17 | Playback failure list + 6 rules, "Do not endlessly retry" (§7.5) | Stage reports error → reservation `NEEDS_REPLACEMENT`, keeps queue_key; one automatic retry max for timeouts; host + singer notified | 3 | planned |
| 18 | Reservation fields, lifecycle, duplicate warning, double-submit protection (§8) | `reservations` table, status enum, idempotency key per submit, duplicate-video warning (not block) | 2 | planned |
| 19 | Fair rotation example + deterministic cases list; FIFO; host overrides (§9) | Pure `orderQueue()` with round-based keys; property + example tests incl. brief's 7-song example | 2 | planned |
| 20 | "Do not unexpectedly change the current song or already announced next singer" (§9.1) | "Next" is pinned once announced (`CALLED`), new singers slot after it | 2,3 | planned |
| 21 | Playback state machine, lease, command ids, acks, idempotent completion, stale events, double skip (§10) | `playback` row with `session_no`; commands table; stage events carry `session_no`; skip carries expected `reservation_id` | 3 | planned |
| 22 | Visual style consider/avoid lists (§11) | Design tokens + DESIGN.md, Videoke night | 1 | planned |
| 23 | Wireframes 12.1–12.15 | Built to the wireframes' hierarchy; deviations in Mockups below | 1–4 | planned |
| 24 | Responsive + a11y list, "320px", "4K televisions" (§13) | Mobile-first guest/host; stage uses `vw/vh`-clamped type; axe in e2e; shots at 320/390/768/1280 + stage 1280×720/1920×1080/3840×2160 | 4 | planned |
| 25 | Session persistence + "short recovery codes" (§14) | HttpOnly per-room cookie + 8-char recovery code shown in menu; host has a separate host recovery code | 1,4 | planned |
| 26 | Realtime requirements list (§15) | SSE + durable event log + POST mutations (salo core); commands as events with payload | 1,3 | planned (D2) |
| 27 | Suggested stack table, "Inspect the repository and existing infrastructure before making final stack decisions… Reuse proven architectural patterns from Salo" (§16) | Salo core (D2) | 1 | planned |
| 28 | Data model entities (§17) + addendum entities | Schema below | 1,2,5 | planned |
| 29 | Security list (§18) incl. "content security policies compatible with YouTube embeds" | Salo CSP + `frame-src` YouTube on stage only; Origin check; body caps | 1,3,4 | planned |
| 30 | PWA (§19) "if it does not compromise the deadline" | Salo SW pattern (static assets only, never HTML/API/media) | 4 | planned |
| 31 | P0 list (§20) | Covered by slices 1–4 | 1–4 | planned |
| 32 | P1 list (§20) | Only intermission, defer, configurable countdown, assisted reservation ("reserve for others" is §5.1 host P0 anyway) if slice 4 finishes early | — | deferred unless time |
| 33 | Tests: URL, queue, permissions, recovery, playback tables (§21) | Vitest (real Postgres) + Playwright multi-context with a mocked YouTube player | 1–4 | planned |
| 34 | Performance targets (§22) "Do not claim targets are achieved without testing" | Measure sync latency in e2e (event → render) and report | 4 | planned |
| 35 | Deployment list (§23) "Do not deploy to external infrastructure without… authorization" | Dockerfile, compose, `.env.example`, docs/deployment.md, CI; no deploy by the agent | 4 | planned |
| 36 | Definition of done 1–20 (§25) | One Playwright journey spec walks all 20 with mocked player + manual QA checklist for real YouTube/TV | 4 | planned |
| 37 | Final deliverables 1–13 + implementation report (§26) | docs/: design.md, api.md, realtime.md, deployment.md, qa-checklist.md, report.md | 4 | planned |
| 38 | Addendum: "Implement a searchable internal song catalog… pg_trgm… Do not implement direct YouTube search" | `songs`, `song_aliases`, `karaoke_versions`; trigram + ILIKE search | 2 | planned |
| 39 | Addendum: "Target 100–200… If necessary, launch with 50–100 verified songs… Never fabricate YouTube video IDs" | Slice 5: candidate IDs from web search, each checked by oEmbed (200 + title fuzzy-matches song + contains "karaoke"); spot-play a sample on a real device; failures never published; UI never claims "verified playable" | 5 | planned |
| 40 | Addendum: "Support importing and updating catalog entries through CSV or JSON seed files… idempotent… must not overwrite community contributions" | `catalog/seed.json` imported at server start (slice 5), upsert by `video_id`, `source='seed'` rows only | 5 | planned |
| 41 | Addendum: Songbook UI list + wireframes ("Make the songbook the primary song discovery interface") | Songbook is the guest's Reserve tab; paste-link always on top | 2 | planned |
| 42 | Addendum: Community contributions "remain unpublished until approved" | Opt-in checkbox after reserving a new link → `catalog_contributions` (no name/room stored); admin page (D5) | 2,5 | planned |
| 43 | Addendum: YouTube compliance (separate own data from API metadata; refresh) | `video_metadata_cache` separate from `songs`; refreshed when older than 30 days on read | 2 | planned |
| 44 | Addendum: Catalog reliability ("Flag the affected version… Do not mark… permanently unavailable based solely on a temporary network interruption") | Stage errors 100/101/150 increment `failure_count`; 2 distinct rooms → `unavailable`; network/timeout never count | 3,5 | planned |

**Conflict in the brief:** §20 "Deferred until after Tuesday" lists "Searchable karaoke catalog" and "Curated OPM songbooks", while the addendum makes an internal songbook P0. The addendum is later and explicit, so it wins; YouTube *search* stays deferred.

## Today

- Greenfield: no repo exists for this app. Name "Kantahan" is taken by `~/Documents/GitHubRepos/kantahan` (an offline songbook for Platinum machines; its agent rules forbid queueing/playback there).
- Sibling `salo` (Next 16.4.5, React 19.3, Tailwind 4.3, zod 4, drizzle 0.45 + postgres, vitest, Playwright 1.64; deployed on Coolify) has the reusable core:
  - Credentials: 32-byte token in HttpOnly per-session cookie, SHA-256 stored (`salo/src/server/auth/credentials.ts:4-31`, `actor.ts:13-48`).
  - Mutations: `runMutation` locks the room row `FOR UPDATE`, replays idempotency keys, bumps a gap-free revision, appends an event, `pg_notify` (`salo/src/server/mutations.ts:45-113`).
  - Realtime: SSE doorbell + durable `session_events`, replay ≤200 then `resync`, 15-min stream cap, per-address cap 64, polling fallback, connection pill (`src/server/realtime/hub.ts:10-20`, `stream.ts:15`, `use-session.ts:84,428-457`).
  - Join codes (Crockford base32, `src/lib/join-code.ts`), tiered rate limits (`src/server/auth/rate-limit.ts:21-64`), Turnstile (`turnstile.ts:20-40`), body cap + zod + error envelope (`src/server/http.ts:12-68`), name normalising (`src/lib/dish-name.ts:5-19`), CSP nonce + Origin check (`src/proxy.ts:27-51`, `src/lib/csp.ts`), link previews (`src/lib/crawlers.ts`, `/i/<code>`), PWA (`src/app/manifest.ts`, `src/server/service-worker.ts`), Docker + migrate-on-boot + health (`Dockerfile`, `src/instrumentation-node.ts`), CI (`.github/workflows/ci.yml`), e2e multi-context helpers (`e2e/support/helpers.ts`).
- Salo has **no** server→client command/ack path, **no** fair queue, **no** pg_trgm, **no** recovery codes (it uses recovery email). Those are new.
- Environment: Node 26 local (pin 22 via `.nvmrc` like salo), pnpm 12.23, Docker 29.8, no local `psql` (use `docker compose up -d db`), `playwright-cli` installed. YouTube oEmbed reachable from this machine (HTTP 200 checked).

## Approach

**Copy salo's core into a new repo, rename it, and add what karaoke needs.** One Next 16 app (modular monolith): routes for landing, create, `/i/<code>` join, `/r/<id>` guest+host app, `/stage` pairing and `/stage/<id>` player. Postgres via Drizzle, SSE realtime with a durable event log, all writes through one `runMutation`.

New pieces:
1. **Queue engine** (`src/lib/queue/order.ts`, pure): computes the order of `PENDING` reservations from stored keys; never stores a mutable array.
   - FIFO: order by `created_seq`.
   - Fair: `round` = performer's (COMPLETED + SKIPPED count) + index among their active reservations by `created_seq` (FAILED, NEEDS_REPLACEMENT, CANCELLED are not turns). Late-arrival floor: see D7. Stored on the row at insert in both modes (mode switch lossless); recomputed for that performer in the same mutation on cancel/remove/fail/defer.
   - Order: `(pinned_next DESC, manual_rank NULLS LAST, round, created_seq)`. Hand-checked: A1 D4 F6 G7 = round 0, B2 E5 = round 1, C3 = round 2 → A D F G B E C ✓ (brief example is test #1).
   - `created_seq` comes from `rooms.seq` under the room row lock, so concurrent submits order deterministically.
   - Host reorder freezes current pending order as `manual_rank` 1..n; later arrivals sort after ranked items; "Reset to rotation" and mode switch clear ranks. "Play next" sets `pinned_next`. UI = Move up / Move down / Play next row actions (keyboard-accessible, no drag library).
   - **Announced next is pinned** the moment a song starts PLAYING (or on any mutation while a song is current and nothing is pinned); re-pinned only if it is cancelled, removed, failed or host-overridden. New arrivals never displace it.
   - Replace keeps `id`, `created_seq`, `round`; allowed for PENDING or NEEDS_REPLACEMENT only. A failed reservation (NEEDS_REPLACEMENT) is skipped; once replaced it becomes next after the pinned next. Host can "Drop" it (FAILED); room close marks it FAILED.
   - No "leave" button: a closed browser = disconnected, songs kept (12.9). Host removal cancels that person's pending songs. Absent singer → host Skip (or Defer, D8).
2. **Playback coordinator** (server): a single `playback` row per room `{state, reservation_id, session_no, position_s, duration_s, updated_at}`. Every transition goes through `runMutation`, so double skips and duplicate `ended` events collide on the row lock: an `ended`/`skip` carries the `session_no` (and skip the `reservation_id`) it applies to; a stale one is a no-op replay. Restart increments `session_no` and reloads the same reservation; pause/resume don't. IDLE → CALLED when a reservation exists, a stage is connected and started (not on break). No stage → reservations just queue.
   - Position (every 10 s) and heartbeats (15 s) are plain `UPDATE`s guarded by `session_no`, never `runMutation` (no revision bump, no event). Host progress bar interpolates from `position_s` + `updated_at`; stage reports `getDuration()` once per song (oEmbed has no duration).
   - In-process sweeper every 10 s emits `stage.disconnected` when a lease lapses.
   - Presence ("8 here") = open streams per participant in the hub, debounced into a non-durable `presence` event; no DB write.
3. **Stage channel**: stage is a `STAGE` credential tied to a hidden participant row with role STAGE (salo's `runMutation`/`resolveActor` need a participant row, `mutations.ts:57-60`), excluded from counts and lists. It is (pairing code or one-time "open on this device" link). Commands to the stage are events with their payload inline (`playback.command {command_id, kind, session_no}`); stage POSTs `ack` and state reports (`playing/paused/ended/error`, position every 10 s, not per second). Lease: stage heartbeats every 15 s; a newer paired stage takes over and the old one shows "This screen was replaced". Commands expire: stage ignores commands older than 10 s; host shows "Stage not responding" without an ack in 3 s; skip is never auto-retried.
   - **Start gate**: first load shows a "Start stage" screen (user gesture → unlocks autoplay, requests fullscreen, takes a Screen Wake Lock). "Tap to start" fallback stays for blocked autoplay. The stage tab must stay visible (hidden tabs are throttled), noted in the QA checklist.
   - On ENDED the stage hides/stops the player immediately. `rel=0` only limits end-screen suggestions to the same channel, so it is not the protection; `loadVideoById` + hiding on ENDED is.
   - Error handling:

     | Code | Meaning | Handling |
     |---|---|---|
     | 2 | invalid parameter | permanent, no retry |
     | 5 | HTML5 player error | one retry |
     | 100 | removed / private | permanent, no retry |
     | 101 / 150 | embedding disallowed | permanent, no retry |
     | 153 | missing referrer / config (verify in PoC) | host sees "stage configuration problem"; audience never sees codes |
     | no PLAYING within 20 s | timeout | one reload, then fail |

     Only 100/101/150 from a stage that actually loaded that reservation count toward catalog `failure_count`; UNAVAILABLE is a soft hide the `/admin` page can undo (slice 5; D5 replaced the CLI).
   - On failure the singer's replace screen first offers other published versions of the same song (via `version_id`), then paste-a-link.
4. **Countdown**: `CALLED` lasts `transition_countdown_s` (default 5) then the stage itself sends `start` (server accepts only for the current `session_no`), so a sleeping host phone never blocks it.
5. **YouTube**: shared `parseYouTubeUrl()`; oEmbed status map: 400 = invalid id, 401/403 = embedding likely off, 404 = gone/private, 5xx/timeout = unknown; 200 is never shown as "playable". Metadata via `https://www.youtube.com/oembed?url=https://www.youtube.com/watch?v=<validated id>&format=json` (built from the id, never the user's URL), 3 s timeout, cached in `video_metadata_cache`.
6. **Songbook**: `songs`, `song_aliases`, `karaoke_versions` (1 video id each, optional song), `catalog_contributions`. Search = `pg_trgm` similarity over title/artist/aliases + `ILIKE` prefix, limit 20. Categories as a text[] on songs.
7. **Recovery codes**: on join, the guest gets an 8-char Crockford code, shown once on join success as a card with Copy, and again in the menu; entering it on the join page re-issues a fresh cookie and revokes the old one. Stored hashed, rate-limited 10/h per address. Host gets a separate host code shown only to the host.

8. **Embed proof of concept in slice 1** (brief §24 Saturday): throwaway `/stage-poc` checking Referer/153, autoplay gesture, CSP, error codes, on localhost and on an HTTPS origin (owner deploys the slice 1 skeleton to Coolify). Real-embed smoke test no later than Sunday.
9. **Headers**: CSP `img-src` adds `https://i.ytimg.com` everywhere (salo's is `'self' data: blob:`, `csp.ts:21`); `frame-src https://www.youtube.com` and the `iframe_api` script only on `/stage/*`. Guest/host route is `/p/<id>`, not `/r/`, because salo sends `no-referrer` on `/r/:token*` (`next.config.ts:46-52`) and the stage must send a Referer.
10. **Rate limits** re-tuned for a party behind one IP: join keyed on (address, room), ceiling ≥60 per 10 min; stage exempt from the per-address stream cap; 6-digit pairing code gets a tiered limiter plus a cap on live codes (10-min expiry).
11. **Names** also strip bidi overrides/isolates (U+202A–202E, U+2066–2069), U+200B, U+FEFF; keep ZWJ/ZWNJ. Guest titles clamp to 2 lines; stage singer name fits to width, 2 lines max.
12. **Graceful shutdown** (SIGTERM: stop accepting, close SSE streams, drain DB pool) + structured JSON logs; salo has neither.

> Stage details in items 2–3 and the Schema's `stages`/`stage_commands`/`session_no`/`pinned_next_id` are superseded by **Slice 3** below (`run_no`, lease + command ack on `playback`, stage reconciles to state).

**Rejected:** Vite + Fastify + Socket.IO (the brief's suggested stack). It gives native acks but means rebuilding auth-on-upgrade, durable replay, caps and the Coolify/Traefik path that salo already proved (`PROJECT_LOG.md:137` measured 75 ms through Traefik). Acks over POST plus durable events give the same guarantees with less new code.

## Reuse

Copied from salo then trimmed (not shared as a package; two repos): credentials, actor resolution, `runMutation`, events/hub/stream + client `useRoom` (from `use-session.ts`), rate-limit + client-ip, Turnstile, http helpers, join-code, text normalising, CSP/proxy, crawlers/OG/invite page, manifest/SW/pwa-icon, connection pill, drawer/full-screen-sheet/button/input primitives, Dockerfile/compose/CI/e2e helpers, cleanup job. Salo-only things are not copied: orders, dishes, money, rounds, recovery email/nodemailer, waiter page, PostHog.

## Not doing (MVP)

YouTube search; Data API required anywhere; a media-provider abstraction (`video_id` is used directly; one provider, brief §16 says "where beneficial"); guest playback control UI (flag stored `false`, no permission shape in the brief); intermission screen and theater layout (P1 in §20); "Most picked"/engagement labels (P1 recommendations); co-host (P1); last-call, session end time, estimated waiting time (P1); audience reactions, scores, duets, accounts, favourites, push notifications, share target, other media providers, native apps; multi-instance scaling (single instance, as salo); analytics; the agent deploying anywhere.

## States

Guest/host phone (320, 390, 768, desktop 1280):
- Landing; create (default, advanced open, validation error, rate-limited, bot-check unavailable); join (default, room locked, approval pending, rejected, removed, room closed/expired, bad code, recover with code).
- Guest home: nothing playing + empty queue; someone singing; my turn next ("You're up next!"); my song failed ("Your video couldn't play — replace it"); offline/reconnecting.
- Songbook: popular picks, category filter, search results, no results (→ paste link), version picker (1 vs many), unavailable version hidden.
- Paste link: empty, valid → preview, playlist-only/Shorts/non-YouTube/malformed errors (plain words), metadata unavailable ("We couldn't load details — the video may still play"), duplicate warning, limit reached (3/3), reservations closed by host.
- Queue: empty, long (50+), mine highlighted with "You" label + weight (not colour only).
- Host: no stage connected, stage connected, playing/paused/loading/countdown, failed item needing action, approvals waiting, room locked, settings sheet, close-room confirm.
- Stage (1280×720, 1920×1080, 3840×2160): pairing code entry, "Start stage" gate, waiting, idle with QR, transition countdown, playing, paused, video error, autoplay blocked ("Tap to start"), replaced by another stage, disconnected/reconnecting, room closed, long singer name.
- Loading everywhere: snapshot skeleton, "Checking link…" (3 s oEmbed timeout), debounced search spinner, reserve in flight (button disabled), host command pending / "Stage not responding".
- Phone landscape; pending-approval guest (stream gets approval status only, no queue).
- Duplicate warning scope: PENDING/CALLED/PLAYING in this room, with "Reserve anyway".

## Decisions

**Answered 2026-12-12 by the owner:** D1 **Birit** · D2 **salo core (Next 16 + Drizzle + SSE + POST acks)** · D3 **Videoke night** · D4 Mobile-first (from brief) · D5 **Admin web page** (owner chose over the CLI) · D6 **Public repo, dev → main like salo** · D7 **End of current round** · D8 **Build defer now** · D9 **Rotate code + token**, Remove sheet offers "Also regenerate invite" · D10 **Host reserves for anyone (incl. phoneless singer); guests only for themselves** · D11 **One tap + Undo for songbook songs; confirm for pasted links** · M1/M2 sketch: **matches**.

D5 detail (admin page, slice 5): `/admin` sign-in with `ADMIN_TOKEN` env (unset = admin disabled, 404), timing-safe compare, tiered rate limit, issues an HttpOnly `admin` cookie (8 h) stored hashed; Origin check on mutations; lists pending contributions + UNAVAILABLE versions with approve / reject / restore / make default (on approve); noindex. Security review covers it before landing.

Options as asked:

- **D1 Name.** Options: Birit / Salitan / Tagay / other. Recommendation: Birit. See naming study.
- **D2 Stack and transport.** (a) salo core: Next 16 + Drizzle + SSE + POST acks (recommended; evidence above); (b) brief's Vite + Fastify + Socket.IO.
- **D3 Look.** (a) "Videoke night": dark-first ink-navy, hot magenta + jeepney yellow, condensed display type, LED-dot numerals echoing videoke score screens, light mode for guest phones (recommended: ties to the videoke machine the product replaces; strong contrast on TVs); (b) "Parol": warm festive, star-lantern geometry, capiz-shell whites, more seasonal; (c) "Sari-sari signage": hand-painted sign lettering, bright flat colours, more playful/less tech.
- **D4 Mobile scope.** The brief says "mobile-first" (§1, §11) → recorded as **Mobile-first** (native feel included: tap highlight, `dvh`, safe areas, 16px inputs, hover gating, plus root `overscroll-behavior` which salo lacks). Not asked again.
- **D5 Contribution moderation surface.** (a) CLI script `pnpm catalog:review` for the owner (recommended: no admin auth surface to secure before Tuesday); (b) admin web page behind an `ADMIN_TOKEN`.
- **D7 Late arrivals in fair rotation.** (a) floor at the current round: `round = max(turns + pending index, round of last-started song)`, newcomer lands at the end of the current round (recommended); (b) pure lowest-count-first (newcomer's songs jump ahead).
- **D8 Defer a singer.** §9.3 lists it as a host override, §20 calls the controls P1. (a) build now as one menu item: performer's pending songs `round += 1` (recommended, cheap, covers absent singers); (b) defer.
- **D9 Regenerate invite.** The `/i/<code>` link is the room code, so revoking only a token does nothing. (a) rotate code + token, existing guests keep cookies, stage QR updates live, Remove sheet offers "Also regenerate invite" (recommended); (b) token only.
- **D10 Who's singing (12.6).** (a) guests reserve only for themselves; host picks any participant or types a name (creates a no-phone participant), performer owns limit + rotation (recommended); (b) guests can pick anyone.
- **D11 Quick reserve from songbook.** (a) one tap + Undo toast for catalog songs, confirm screen for pasted links (recommended); (b) confirm everywhere.
- **D6 Repo + branching.** (a) public `thekovie/<name>`, `dev` → `main`, squash into dev, merge-commit releases, same as salo (recommended); (b) private repo.

## Naming study (§3)

Checks done 2026-12-12: web search for each name + "karaoke app" (no karaoke app found for any of Birit, Salitan, Sunod, Harana, Bida, Tagay, Pila); DNS NS lookup for `.app` (no NS = probably unregistered, **not verified available**; registrar check is a You-need-to-do). Trademark search (IPOPHL) not done.

| # | Name | Meaning | Notes |
|---|---|---|---|
| 1 | **Birit** | belting the high note | 2 syllables, every Filipino knows it, energetic; birit.com taken (2005); birit.app no NS |
| 2 | **Salitan** | taking turns | literally the product promise ("everyone gets their turn"); 3 syllables; salitan.com registered 2026-11-19; salitan.app no NS |
| 3 | **Tagay** | the passed-around shot round | turn-taking metaphor every barkada gets; alcohol association hurts family use; tagay.app no NS |
| 4 | Sunod | next | sunod.app in use (Vercel) |
| 5 | Bida | the star | bida.app in use; generic |
| 6 | Harana | serenade | harana.app in use; romantic, not party |
| 7 | Isa Pa | "one more!" | two words, spelling ambiguity |
| 8 | Pila | queue | dull; "line at the bank" |
| 9 | Biritan | belting session | longer form of #1; biritan.app no NS |
| 10 | Kantahan | singing session | taken by your other project |
| 11 | Awit | song (formal) | flat, churchy |
| 12 | Tono | tune/key | "sintunado" jokes; vague |
| 13 | Koro | chorus | koro.app in use; generic |
| 14 | Hirit | one more quip/try | confusable with Birit |
| 15 | Salit | turn | salit.app in use |
| 16 | Entablado | stage | 4 syllables |
| 17 | Kantoke | kanta + karaoke | clunky, sounds like "kantot" (vulgar) — rejected |

Shortlist: Birit, Salitan, Tagay, Biritan, Isa Pa. **Recommend Birit**: shortest, most energetic, unmistakably Filipino, easy to say over loud music ("Birit tayo!"), extends beyond karaoke nights. Salitan is the strongest runner-up if you want the name to say "fair turns". Name, tagline and domain live in `src/lib/brand.ts` + `BRAND_HEX` so a rename is one file + icon regen.

## Schema (slice 1–2, refined in build)

`rooms` (id uuid, code unique, name, status OPEN/LOCKED/CLOSED, settings jsonb, revision, seq, created_at, expires_at, last_activity_at) · `participants` (id, room_id, display_name, role HOST/GUEST/STAGE, has_phone, approval PENDING/APPROVED/REJECTED, removed_at, joined_at, last_seen_at) · `credentials` (hash pk, room_id, participant_id null, type HOST/GUEST/STAGE/RECOVERY, revoked_at, expires_at) · `invites` (room_id, token_hash, expires_at, revoked_at) · `stage_pairings` (room_id, code_hash, expires_at 10 min, used_at) · `stages` (id, room_id, lease_expires_at, last_heartbeat_at, replaced_at) · `reservations` (id, room_id, requester_id, performer_id, video_id, version_id null, status, created_seq, round, manual_rank null, pinned_next bool, failure jsonb, created_at, finished_at) · `playback` (room_id pk, state, reservation_id, pinned_next_id, session_no, position_s, duration_s, updated_at) · `stage_commands` (id uuid, room_id, session_no, kind, issued_by, acked_at) · `room_events`, `mutation_records` (salo) · `video_metadata_cache` (video_id pk, title, channel, thumbnail_url, duration_s null, oembed_status, fetched_at) · `songs` (id, title, artist, categories text[], popular_rank) · `song_aliases` · `karaoke_versions` (id, song_id null, video_id unique, label, is_default, status PUBLISHED/UNAVAILABLE/PENDING, source seed/community, failure_count, last_failure_rooms) · `catalog_contributions` (video_id unique, suggested_title, suggested_artist, suggested_version, status, created_at — no room or name).

## Mockups (text sketch)

The brief's wireframes 12.1–12.15 and the addendum's songbook/empty-search sketches are the layout contract. Only deviations are sketched here.

**M1 Guest bottom nav** — brief has two variants (Home/Queue/Reserve and Songbook/Queue/My Songs). Merged:
```
+--------------------------------------+
| [mark] Barkada Party     KTV826  [≡] |
| ● Live · 8 here                       |
+--------------------------------------+
| NOW SINGING            ▶ Playing     |
| [thumb] Bakit Ngayon Ka Lang · Miguel|
+--------------------------------------+
| YOUR TURN                            |
| You're 3rd in line · 2 songs reserved|
| [ + Reserve a song ]                 |
+--------------------------------------+
| MY SONGS                       2/3   |
| #3 214 · Rivermaya             [⋯]   |
| #7 Narda · Kamikazee           [⋯]   |
+--------------------------------------+
|  Home     Songbook     Queue         |
+--------------------------------------+
```
"Reserve a song" opens the Songbook tab; the paste-link row is pinned at the top of Songbook.

**M2 Songbook (Reserve tab)**
```
+--------------------------------------+
| Songbook                              |
| [ 🔍 Search song or artist…         ] |
| [ 🔗 Paste a YouTube link         ▸ ] |
| Popular · OPM · Birit · Duets · Pasko›|
| PLAYED TONIGHT (recent in this room) |
| [img] 214 · Rivermaya       3 ver [+] |
| POPULAR PICKS                         |
| [img] Tadhana · UDD          2 ver [+]|
| [img] Halik · Aegis          1 ver [+]|
+--------------------------------------+
```
[+] on a song with an `is_default` version → reserve (D11). No default/several → bottom sheet listing versions (label + channel). Section is "RESERVED TONIGHT" (this room, includes pasted videos). Chips follow the brief's buckets: Popular · OPM · English · Birit · Duets · Tito & Tita · Christmas. Empty search → "Find on YouTube" opens `youtube.com/results?search_query=<q>+karaoke` externally + Paste a link.

**M3 Host control center** — follows 12.8 with the quick-action row as 4 labelled buttons (Invite, Guests, Stage, Reserve) and a "Needs attention" strip above the queue when an item failed or approvals wait. Bottom nav: Host / Songbook / Queue / Guests.

**M4 Stage playback** — 12.13 with a 48px top bar and a 56px bottom bar at 1080p (scale with `clamp()`); player keeps 16:9 inside the remaining space; nothing overlays the iframe.

## Slice 1 build notes

Status: verified (2026-12-12; reviewer, contract 56/56, QA, UI critic all SHIPPABLE). Handoff: `docs/handoffs/slice-1-implementer.md`. Owner kept the extras: host Approve button, 200-person room cap, recovery code kept in device storage for the menu, builder's landing copy + "Walang party dito" not-found. Reverted: robots.txt blocking `/i/` (salo Messenger-preview lesson). Checks at build: typecheck, lint, 85 vitest, 3 e2e (Pixel 7), build all green. Not yet verified: real YouTube playback on `/stage-poc`.

## Review log

plan-critic (sonnet, 1 pass, 2026-12-12): NEEDS WORK → applied: fair-rotation formula fixed and hand-checked, announced-next pinning, stage participant row, position/heartbeat writes off the event path, lease sweeper, command TTL, presence source, CSP `img-src`, `/p/` route (no-referrer clash), YouTube error table incl. 2/5/153, oEmbed status map, start gate + wake lock, embed PoC in slice 1, party-sized rate limits, bidi-safe names, recovery card on join, missing states, unrequested scope removed (Most picked, guest control UI, intermission, theater), cut order. Raised D7–D11.

## Assumptions

- Single app instance (like salo); in-memory rate limits.
- Room expiry: closed by host or 24 h without activity; data deleted 7 days after (salo cleanup job pattern).
- Max 3 pending reservations per performer (setting); host bypasses the limit.
- Settings UI (P0): guest approval, max reservations, queue mode, lock, reservations open/closed. Other §6 defaults stored, no UI. Expiry set by env var, not per room.
- **Cut order if behind schedule:** PWA service worker (keep icons) → light mode → 4K shots → admin page (keep stored-unpublished checkbox; approve via SQL) → catalog to 50 → docs merged to ~3. Never cut: embed PoC + real-embed smoke, e2e journey, security basics, recovery codes.
- Stage `start` after countdown; if autoplay is blocked, stage shows a big "Tap to start" and the host sees "Stage needs a tap".
- Positions reported every 10 s; recovery after stage refresh seeks to last position − 3 s.
- Timeout: no `PLAYING` within 20 s of load → one reload attempt → then failed (`NEEDS_REPLACEMENT`), queue advances.
- Turnstile only on room creation, off when keys unset (salo).
- Fonts self-hosted (salo found Google Fonts failed at build).
- Copy is English with light Filipino flavour ("Birit na!", "Ikaw na!"), not full Tagalog UI.

## Done when

Automated:
- `pnpm typecheck && pnpm lint && pnpm test` (vitest on real Postgres) green: URL table from §21, queue cases from §21 + brief example, permission matrix, idempotent `ended`/double skip, recovery code, search.
- `pnpm e2e`: multi-context journey of Definition of Done 1–20 with a mocked YouTube player (`window.YT` stub), plus axe on every page and 320px no-horizontal-scroll check.
- `docker compose --profile app up` smoke: `/api/health` 200, CSP allows the YouTube iframe on `/stage/*` only.
Manual (owner, in docs/qa-checklist.md): real YouTube playback on a laptop → TV, phone lock during playback, Messenger in-app browser join, iOS Safari, a video with embedding disabled.

## Skills

- `frontend-design:frontend-design`, `impeccable`, `ui-ux-pro-max` — look, tokens, avoiding template look (slice 1, 4).
- `mobile-native` — phone native feel (D4).
- `accessibility` / `frontend-a11y` — §13.
- `database-migrations`, `ecc:postgres-patterns` — schema, pg_trgm indexes.
- `security-review` — §18, before slice 4 lands.
- `e2e-testing` + `playwright-cli` — multi-context journeys, shots.
- `docker-patterns`, `deployment-patterns` — Coolify.
- No project skills exist in salo or kantahan (no project skills folder).

## You need to do

- [x] Deploy domain: birit.thekovie.com (2026-12-12).
- [ ] Optional: IPOPHL trademark search for the chosen name.
- [x] Public repo github.com/thekovie/birit created (2026-12-12).
- [ ] Set `ADMIN_TOKEN` (long random) in Coolify for the admin page.
- [ ] Optional: Turnstile site/secret keys for the new domain.
- [ ] Optional: YouTube Data API key (only adds duration + preflight; app works without).
- [ ] Coolify app + Postgres + domain: follow `docs/deploy.md`.
- [ ] Day-of manual QA on real devices (slice 4 checklist).

## Slice 2: reservations, queue engine, host overrides, songbook, metadata

Status: landed (PR #2)

Trace: researcher brief 2026-12-12 (this section cites it); baseline shots `.shots/before/` (guest-home 320/390/768/1280, guest-menu-390, host-home 390/1280, host-menu-390, guest-long-name-390, each with geometry JSON). Old slice 1 `.shots/after/` + `.shots/qa/` still sit next to it (a hook blocked deleting them).

### Ask ledger (slice 2)

Rows from the main ledger this slice closes, with the brief's words.

| # | User's words (quoted) | Planned change | Status |
|---|---|---|---|
| 7 | "Submit a YouTube video link… Preview and confirm the video… Reserve songs… View the upcoming queue… See their own reservations… Cancel their pending reservations… Replace an incorrect video while retaining their reservation position" (§5.2) | Paste-link sheet → preview → reserve; Queue tab; My songs on Home; cancel + replace from the row's [⋯] | done |
| 13 | "The MVP must NOT include integrated YouTube search… 'Find a song on YouTube'… paste-from-clipboard" (§7.1) | Link field + Paste button + external "Find on YouTube" link | done |
| 16 | "Do not treat a successful metadata response as proof that the video can be embedded" (§7.4); "Clearly communicate if metadata cannot be retrieved. Do not present unavailable metadata as verified information." (§12.6) | Server oEmbed check, status map, cache table; preview copy never says "playable" | done |
| 18 | "Detect duplicate video reservations… warning rather than an unconditional rejection… Prevent accidental duplicate submissions caused by double taps, retries, or reconnections" (§8) | Duplicate warning + "Reserve anyway"; idempotency key held per submit attempt | done |
| 19 | "Implement two mandatory queue modes… deterministic behavior for: Late-arriving singers… Switching queue modes. Concurrent submissions." (§9.1–9.2) | Pure `orderQueue()` + `created_seq` from `rooms.seq` under the lock; brief's 7-song example as test #1 | done |
| 19b | "The host can: Move a song to the next position. Reorder pending songs. Remove a reservation… Defer a singer… Switch queue modes." (§9.3) | Host row actions on Queue tab (Play next, Move up/down, Defer singer, Remove) + header "Reset to rotation" + mode toggle. Skip/Restart are playback → slice 3 | done |
| 20 | "Do not unexpectedly change the current song or already announced next singer" (§9.1) | `pinned_next` column + ordering rule now; the auto-pin on PLAYING lands with playback in slice 3 | done |
| 38 | "Implement a searchable internal song catalog… Do not implement direct YouTube search" (addendum) | `songs`, `song_aliases`, `karaoke_versions`, pg_trgm search endpoint | done |
| 41 | "Make the songbook the primary song discovery interface… Prominent search bar… Popular curated picks… Category filters… Recently reserved songs within the current room… Quick reservation action… Persistent option to paste a YouTube link… intuitive version selector… If no matching songs are found, guide the user toward submitting a YouTube link." (addendum) | Songbook tab per M2 + empty-search state + version sheet; one tap + Undo (D11) | done |
| 42 | "allow them to optionally contribute the video reference… remain unpublished until approved… Do not require guests to complete these additional fields" (addendum) | Opt-in checkbox on the reserve-confirm sheet for pasted links → `catalog_contributions` row (video id + optional title/artist/version, no name/room); moderation UI is slice 5 | done |
| 43 | "Separate independently maintained song information… from YouTube API metadata. Refresh or remove stored API metadata" (addendum) | `video_metadata_cache` separate from `songs`; refetched when older than 30 days on read | done |
| D10 | "Host reserves for anyone (incl. phoneless singer); guests only for themselves" (owner decision) | "Who's singing?" select for host only; "+ Someone without a phone" creates a GUEST row with `has_phone=false` | done |
| D7/D8 | "End of current round" · "Build defer now" (owner decisions) | Late-arrival floor in `round`; Defer = performer's pending `round += 1` | done |

Build notes: handoffs `docs/handoffs/slice-2-backend.md`, `docs/handoffs/slice-2-ui.md`. Owner accepted the extras listed there (2026-12-12), plus: host may reserve while reservations are paused. e2e stubs oEmbed via `OEMBED_URL` (local stub on :3111).

Verify 2026-12-13: reviewer, QA, UI critic SHIPPABLE after one blocker round; contract `docs/contracts/slice-2-queue.md` 68/68 (`scripts/contract/queue.ts`). Fix handoff `docs/handoffs/slice-2-fixes.md`. Follow-ups: `.shots/follow-ups.md`.

### Today

- Schema (`src/server/db/schema.ts:23-138`): rooms, participants, credentials, recoveryCodes, invites, mutationRecords, roomEvents. No reservation, catalog or metadata tables. `rooms.seq` exists (`:33`), unused. `participants.hasPhone` exists (`:54`), never set false. No pg_trgm anywhere. One migration `drizzle/0000_init.sql`; migrations run at boot (`src/instrumentation-node.ts:10`) and in `tests/global-setup.ts`.
- `runMutation(db, actor, {idempotencyKey, type}, apply)` (`src/server/mutations.ts:55`): room lock, replay, `commitEvent` (revision + event + notify). Does not touch `seq`. Example route: `src/app/api/rooms/[id]/participants/[pid]/remove/route.ts:8-17` → `removeGuest` (`src/server/rooms/people.ts:42`).
- Client: events are doorbells; any `change` refetches the whole snapshot (`src/hooks/use-room.ts:15-28`). `mutate(path)` sends `{}` with a fresh key every call (`use-room.ts:114-120`).
- Snapshot: `RoomSnapshot` (`src/lib/snapshot.ts:13`), built by `getSnapshot` (`src/server/rooms/snapshot.ts:10`); pending guests get `participants: []`. It already carries `room.settings` + `room.status`.
- UI: bottom nav Home/Songbook/Queue already exists (`src/components/room/room-view.tsx:17-21, 88-101`); Songbook + Queue tabs render `<Empty>` placeholders (`:81-85`); Home has a static "No one's singing yet" section. Primitives: button, input, label, vaul drawer (`src/components/ui/`). No toast.
- Settings (`src/lib/settings.ts:4-22`): `queueMode` fair|fifo, `maxPending` 3, `reservationsOpen`, `countdownS`, etc. No settings-update route.
- Guards: only `requireHost` (`src/server/auth/actor.ts:51`); `permissions.ts` is types only. `resolveActor` doesn't check approval.
- `parseYouTubeUrl()` pure, shared (`src/lib/youtube.ts:29`); nothing for oEmbed. CSP `img-src` already allows `i.ytimg.com` (`src/lib/csp.ts:21`).
- Rate limits: `limitMutations` 120/min inside runMutation; `createRateLimiter` factory (`src/server/auth/rate-limit.ts:21`).
- e2e `e2e/party.spec.ts` asserts "No one's singing yet" and People list items.
- Mobile baseline: all present (viewport-fit cover, theme-color, tap highlight off, 16px inputs, hover gated by Tailwind 4, `h-dvh` shell, overscroll none, safe areas on header/nav/drawer).

### Approach

**Snapshot carries the queue.** `getSnapshot` adds `queue` (ordered PENDING + any CALLED/PLAYING/NEEDS_REPLACEMENT rows with title/thumb/performer) and `mine` (my active reservations with position). No client event handling; every reservation mutation emits a `reservation.*` / `queue.*` event and clients refetch. Pending (unapproved) guests get an empty queue.

1. **Migration** `0001`: tables `reservations`, `songs`, `song_aliases`, `karaoke_versions`, `video_metadata_cache`, `catalog_contributions` (columns as in Schema above). Plus a hand-written custom migration: `CREATE EXTENSION IF NOT EXISTS pg_trgm` + GIN `gin_trgm_ops` on `songs.title`, `songs.artist`, `song_aliases.alias`. Reservations FK `rooms` ON DELETE CASCADE. Reservations also store `title`, `channel`, `thumbnail_url` copied at reserve time (from the version's song or the oEmbed cache) so the queue renders without the cache; `video_metadata_cache` stays the separate YouTube-data table.
2. **`orderQueue(rows, mode)`** in `src/lib/queue/order.ts`, pure: input rows `{id, performerId, status, round, manualRank, pinnedNext, createdSeq}`, output ordered pending ids. Order `(pinned_next DESC, manual_rank NULLS LAST, mode==="fair" ? round : 0, created_seq)`. NEEDS_REPLACEMENT rows are excluded from the order until replaced. `computeRound()` (same file) implements the fair formula + D7 floor. Both modes store `round` so a switch is lossless.
3. **Server module** `src/server/reservations/*.ts` (not `server-only`, so vitest covers it): `reserve`, `replace`, `cancel`, `hostMove`, `hostPlayNext`, `hostDefer`, `hostResetRotation`, `setQueueMode`, `createPhonelessSinger`. Each is an `apply` for `runMutation`; `reserve` bumps `rooms.seq` under the lock. A permission helper in `src/lib/permissions.ts` (`canReserveFor`, `canModifyReservation`) gives the §21 matrix one place to test. Checks: approved, not STAGE, room not CLOSED, `reservationsOpen` (LOCKED blocks only joining, `join.ts:56`; brief §5.1 lists lock and reservations as separate powers), performer's `maxPending` (host bypass), guest only for self.
4. **`removeGuest`** (`people.ts:42`) also cancels that person's PENDING/NEEDS_REPLACEMENT reservations in the same mutation.
5. **Routes** under `src/app/api/rooms/[id]/`: `POST reservations` (body `{videoId | versionId, performerId?, newPerformerName?, allowDuplicate?, contribute?: {title?, artist?, version?}}`), `POST reservations/[rid]/{replace,cancel,move,play-next}`, `POST performers/[pid]/defer`, `POST queue/{reset,mode}`; `GET songbook?q=&category=` (published versions only, limit 20, + "Reserved tonight" from this room when `q` empty); `POST video-check` body `{url}` → server parses with `parseYouTubeUrl`, fetches oEmbed **built from the validated id only** (3 s timeout), returns `{videoId, title?, channel?, thumbnailUrl?, status, duplicateOf?}`. Search + video-check get per-participant limiters (search 60/min, video-check 20/min). Mutation types include the target id. Duplicate: reserve returns 409 `duplicate` with the existing entry unless `allowDuplicate`.
6. **Client**: `mutate(path, body?, key?)`; the reserve/replace forms keep one key per attempt (new key only when inputs change). New components in `src/components/room/`: `home-tab.tsx` (Now singing stub + Your turn + My songs), `songbook-tab.tsx`, `paste-link-sheet.tsx`, `version-sheet.tsx`, `queue-tab.tsx`, `reservation-row.tsx`, plus `src/components/ui/toast.tsx` (one toast at a time, `role="status"`, 6 s, Undo button). `room-view.tsx` just swaps placeholders for these.
7. **oEmbed status map**: 200 = details; 400 = "That link doesn't point to a video"; 401/403 = "This video may not allow playing outside YouTube" (warn, still reservable); 404 = "This video looks private or removed" (block); 5xx/timeout = "We couldn't load details — the video may still play" (reservable). Cache rows refetched when `fetched_at` > 30 days.

**Rejected:** per-event client patching of the queue: duplicates `orderQueue` in the client and fights the `use-room.ts:16` doorbell design.

### Reuse

`runMutation`, `readJson` + zod (`src/server/http.ts:57`), `requireActor`/`requireHost`, `createRateLimiter` + `singleton`, `normalizeName` (`src/lib/name.ts`) for phoneless singers, `parseYouTubeUrl`, vaul `Drawer`, `Button`/`Input`, `useRoom` refetch, `PeopleList`'s inline-confirm pattern for destructive actions, test helpers `tests/helpers/{db,http,headers-mock}.ts`, e2e `newPhone/createParty/joinParty`. `orderQueue` is the one place order is computed; slice 3's "who's next" calls it.

### Not doing (slice 2)

Stage, playback, Skip/Restart, auto-pin of announced next on PLAYING, failure → NEEDS_REPLACEMENT and its "Needs attention" row (slice 3; the enum value and replace-on-NEEDS_REPLACEMENT server path exist now, no UI). Host control center layout, settings sheet, Guests tab (slice 4). Seed catalog + admin moderation page (slice 5). Drag-to-reorder. YouTube Data API.

### States

- Home (guest + host): nothing playing + no songs ("Reserve a song" CTA); my songs 1..3 with position ("Your next turn is in 3 songs"); limit reached 3/3 (CTA disabled with reason); reservations closed by host; "You're up next!" (position 1); host sees no x/3 cap (bypass).
- Songbook: popular picks; category filter; "Reserved tonight"; search results; searching (debounced 250 ms, spinner); no results → Find on YouTube + Paste a link; **empty catalog** (no seed until slice 5: shows search box, paste-link row, and "The songbook fills up soon — paste a YouTube link for now"); version sheet (1 vs many versions); reserve in flight (button disabled); Undo toast.
- Paste link sheet: empty; Paste button (Clipboard API) and denied-permission fallback (focus field); checking ("Checking link…"); preview ok; metadata unavailable; embedding may be off; private/removed (blocked); playlist-only / Shorts / not YouTube / malformed errors in plain words; duplicate warning + "Reserve anyway"; contribute checkbox + optional fields collapsed.
- Queue tab: empty; 1; long (50+); mine marked "You" + bold (not colour only); host row actions; FIFO vs fair label in header ("Fair rotation · 8 songs left"); FIFO header copy "First come, first served · 8 songs left" (PENDING count); guest Cancel / host Remove use PeopleList's inline confirm.
- Host: "Who's singing?" select (me, any participant, "+ Someone without a phone"); mode toggle; Reset to rotation (only when manual ranks exist); defer confirm.
- Widths 320/390/768/1280; long titles clamp to 2 lines; long names truncate.

### Review fixes (plan-critic 2026-12-12, binding)

- **Home order:** Now singing stub, Your turn, My songs, RecoveryCard, PeopleList (unchanged, keeps host Approve/Remove; moves to Guests tab in slice 4).
- **`mutate`** returns the parsed result; `ApiError` (`src/lib/api-client.ts`) gains optional `details` carrying the 409 duplicate payload. Undo uses the returned reservation id.
- **Read routes** `GET songbook` and `POST video-check` require an approved, non-STAGE, non-removed actor (403 otherwise), so a pending guest can't use oEmbed as a relay.
- **Songbook rows:** [+] quick-reserves the default version (no default → version sheet). Tapping the row opens the version sheet even when a default exists. "Reserved tonight" rows for pasted videos have no song: title + channel, [+] reserves the same video. Chips single-select, tap again clears, AND with search, scroll horizontally at 320. Empty catalog hides chips (Reserved tonight still shows if the room has reservations).
- **Thumbnails** built from the id: `https://i.ytimg.com/vi/<videoId>/mqdefault.jpg` (no oEmbed calls in search; CSP already allows).
- **Unknown metadata:** null title shows "YouTube video (details unavailable)", never the id. Duration shown only if `duration_s` cached (never in slice 2).
- **oEmbed:** 400 and 404 block; `reserve` re-validates the id server-side and rejects a cached 400/404.
- **Paste sheet** adds the 12.5 Tip ("Playlist and Mix links are automatically reduced to one song.") under the field and a "Use a different link" button that clears the field once a preview shows.
- **Phoneless singer:** "+ Someone without a phone" reveals a name field; `normalizeName`; counts toward `MAX_PARTICIPANTS` (200, `join.ts:9`); duplicate names allowed; host removes via PeopleList, which shows "No phone" instead of "Away" (`people-list.tsx:49`).
- **Round maintenance:** Cancel/Remove decrements `round` by 1 on that performer's later pending songs (never recompute from index). Defer adds 1. D7 floor = max `round` over CALLED/PLAYING/COMPLETED/SKIPPED rows in the room, else 0.
- **Play next** clears any other `pinned_next` (at most one per room); cancelling the pinned row clears the pin. Move up hidden on row 1 and on the row right below the pinned one; Move down hidden on the last row.
- **Contribution:** `video-check` returns `inCatalog`; checkbox hidden when the video is already in `karaoke_versions` or `catalog_contributions`. Title/artist/version zod-capped at 100 chars. Duplicate video ids never create a second catalog row.
- **Toast** sits above the nav (nav height + safe area), pauses on hover/focus, and carries errors too (`role="alert"`, no Undo): limit reached, reservations closed, 429, offline. Duplicate on a one-tap songbook reserve opens a small sheet with "Reserve anyway".
- **429** on search / video-check: "Slow down a little — try again in a moment."

### Decisions (slice 2)

**Answered 2026-12-12 by the owner:** S2-D1 **Queue tab, host-only** · S2-D2 **Empty until slice 5** · Paste flow **one sheet, inline preview** (deviation from 12.5/12.6's two screens, per brief line 779) · FIFO defer **hidden in FIFO** · M5, M6, M7 **match**. S2-D3 recorded as Assumption: checkbox on the confirm step, unchecked, details behind "Add details".

- **S2-D1 Where host overrides live until slice 4.** (a) Queue tab: host sees [⋯] per row (Play next, Move up, Move down, Defer singer, Remove) and a header row with mode toggle + Reset to rotation (recommended: §9.3 says overrides are host features of this slice; Queue tab exists at `room-view.tsx:84`; slice 4's control center reuses the same row component); (b) build no override UI now, API + tests only, UI in slice 4.
- **S2-D2 Songbook content during slice 2.** (a) Empty catalog until slice 5; songbook shows empty state + paste link; tests and e2e insert fixture songs (recommended: "Never fabricate YouTube video IDs"; slice 5 owns verified IDs); (b) run slice 5's seed now before UI work.
- **S2-D3 Contribute checkbox placement.** (a) On the confirm step for pasted links, unchecked, with optional title/artist/version behind "Add details" (recommended: addendum "Do not require guests to complete these additional fields"); (b) a prompt after reserving.

### Mockups (slice 2, text sketch)

M1 and M2 (approved) stay the layout for Home and Songbook. New screens:

**M5 Queue tab (guest; host adds [⋯] and header controls)**
```
+--------------------------------------+
| Queue                                 |
| Fair rotation · 8 songs left          |
| [host] [Fair | In order]  Reset order |
+--------------------------------------+
| UP NEXT                               |
| 1 [img] Tadhana                  [⋯]  |
|         Rafa                          |
| 2 [img] 214                      [⋯]  |
|         **You** · Kovie               |
| 3 [img] Halik                    [⋯]  |
|         JD                            |
+--------------------------------------+
|  Home     Songbook     Queue          |
+--------------------------------------+
```
Guest [⋯] only on own rows (Replace video, Cancel). Host [⋯] sheet: Play next · Move up · Move down · Defer Rafa · Remove. "NOW SINGING" block appears above UP NEXT once slice 3 adds playback.

**M6 Paste link sheet (bottom sheet from Songbook / Home CTA)**
```
+--------------------------------------+
| Reserve a song                    [x] |
| YouTube video link                    |
| [ https://youtu.be/…        ] [Paste] |
| Copy a karaoke or videoke link from   |
| YouTube.        Find on YouTube ↗     |
|--------------------------------------|
| [ thumbnail 16:9                    ] |
| 214 - Rivermaya (Karaoke Version)     |
| KaraokeChannel                        |
| ⚠ Someone already reserved this.      |
| Who's singing?  [ Kovie          v ]  |  ← host only
| [ ] Add this to the shared songbook   |
|     Add details ▸                     |
| [        Reserve song         ]       |
+--------------------------------------+
```
Preview appears inline after a valid paste (debounced check), no separate screen.

**M7 Version sheet + Undo toast**
```
+--------------------------------------+
| 214 · Rivermaya                   [x] |
| Pick a version                        |
| ( ) Karaoke · KaraokeChannel   ★def  |
| ( ) Female key · OPMKaraoke           |
| [        Reserve song         ]       |
+--------------------------------------+
...
| ✓ 214 reserved · #4 in line   [Undo] |
```

### Assumptions (slice 2)

- Phoneless singer = GUEST row with `has_phone=false`, no credentials, excluded from presence; listed in host's "Who's singing?" afterwards.
- Undo = cancel the just-made reservation (normal cancel mutation), toast lasts 6 s.
- Everyone approved sees the full queue with names (§5.2 "View the upcoming queue").
- Defer = all of that performer's pending songs `round += 1` (fair). In FIFO the menu item is hidden; host uses Move down instead.
- Host "Move up/down" freezes current order into `manual_rank` 1..n then swaps; new arrivals sort after ranked items; "Reset to rotation" and mode switch clear ranks.
- Mode toggle and Reset order are host-only in the Queue header; settings sheet in slice 4 shows the same setting.
- Replace: allowed on PENDING / NEEDS_REPLACEMENT; keeps `id`, `created_seq`, `round`, `manual_rank`, `pinned_next`.
- Max pending counts PENDING + NEEDS_REPLACEMENT per performer.
- "Reserved tonight" = last 10 distinct videos reserved in this room.
- Search: `similarity()` over title/artist/alias + `ILIKE 'q%'`, threshold 0.2, lower-case; no `unaccent`.
- Category chips: Popular · OPM · English · Birit · Duets · Tito & Tita · Christmas (from M2).
- Mobile scope: Mobile-first (D4), carried.

### Done when (slice 2)

- `pnpm typecheck && pnpm lint && pnpm test`: `orderQueue` table tests (brief example; late arrival floor; cancel; defer; FIFO; mode switch both ways; manual rank + new arrival; play next; NEEDS_REPLACEMENT skipped), concurrency test (two parallel reserves → distinct `created_seq`), permission matrix (guest for other = 403, pending guest = 403, STAGE = 403, closed room / reservations off = 409, LOCKED still allows reserve, maxPending, host bypass), idempotent double submit (same key → one row), duplicate warning, replace keeps position, removeGuest cancels songs, oEmbed status map (mocked fetch), search (fixture songs, typo match "tadhna" → Tadhana).
- `pnpm e2e`: guest pastes a link → reserves → host sees it in Queue; host Play next reorders on guest's screen; axe + no overflow at 320 on Songbook/Queue/paste sheet. Existing `party.spec.ts` updated for new Home copy.
- `pnpm build` green. Manual: shots of every State above vs `.shots/before/`.

### Skills (slice 2)

`database-migrations` + `ecc:postgres-patterns` (pg_trgm migration, indexes), `mobile-native` + `frontend-a11y` (sheets, toast, row actions), `frontend-design:frontend-design` (Videoke night tokens in `globals.css`), `e2e-testing`.

### You need to do (slice 2)

- [ ] Confirm Coolify's Postgres lets the app user run `CREATE EXTENSION pg_trgm` (or run it once as superuser) before deploying slice 2; migration 0001 fails at boot otherwise.

## Slice 3: stage, playback, commands + acks, auto-progression, failures

Status: landed (PR #3)

Trace: researcher brief 2026-12-13 (cited below). Baseline `.shots/before/` (guest-home empty/with-songs 390+320, host-home 390/1280, queue-tab guest/host 390, host row menu, queue host 1280, stage-poc 1280×720/1920×1080, `/stage` 404), each with geometry JSON. Slice 2 shots moved to `.shots-slice2-old/` (untracked).

### Ask ledger (slice 3)

| # | User's words (quoted) | Planned change | Status |
|---|---|---|---|
| 4 | "The host should be able to lock their phone, close their browser, or temporarily disconnect without interrupting the karaoke session" (§4.3) | Server calls the next song inside queue/stage mutations; stage runs the countdown and reports; host never in the loop | done |
| 5 | "YouTube must never automatically take over the application's queue" (§4.4); "Do not automatically play YouTube recommendations or Mix entries" (§10) | `loadVideoById` only, player hidden + stopped on ENDED, never `loadPlaylist` | done |
| 8 | Stage responsibilities list; "The stage must have separate authentication from guests and hosts" (§5.3) | STAGE participant + own cookie `birit_s_<roomId>` + `requireStage`; idle/transition/playback screens show singer, upcoming, QR | done |
| 12.10 | "Use short-lived pairing codes or secure pairing tokens. Support opening the stage in a new browser tab for a laptop connected to a projector." (§12.10) | Host "Connect a stage" sheet: 6-digit code (10 min, one live per room) + "Open stage on this device" (new tab, code in URL fragment) | done |
| 12.11 | "The QR code must be sufficiently large to scan from a reasonable distance. Provide a readable room code and short joining URL as fallbacks." | Idle screen: SVG QR ≥ 40vh, room code in `.led`, short URL, participant count | done |
| 12.12 | "The singer's name should be the dominant information… Avoid lengthy transitions" | Transition screen: name dominant, song/artist, countdown (`countdownS`, default 5), "Next after X" | done |
| 12.13 | "The embedded player must occupy most of the available screen. Do not obscure the YouTube player… Place custom metadata outside the player." | Top bar (NOW SINGING · title) + 16:9 player + bottom bar (UP NEXT · N songs remaining); nothing overlays the iframe | done |
| 12.14 | "Allow reservations to continue while playback is paused for a break." | Minimal break (S3-D2 a): host "Take a break" → current song finishes → BREAK screen (QR + songs waiting); reservations continue; Resume calls next | done |
| 12.15 | "Avoid exposing technical stack traces or player error codes to the audience. Provide actionable details on the host and affected guest interfaces." | Stage error card (no codes) ~4 s, then next; host "Needs attention" row with plain reason; singer Home banner with Replace | done |
| 14 | "Use the official YouTube IFrame Player API" (§7.2) | Official `iframe_api`, `YT.Player`, `rel=0`, `playsinline=1` | done |
| 17 | §7.5 failure list + rules 1–6, "Do not endlessly retry failed videos" | Error table in Approach item 3; one retry max for code 5 / timeout; NEEDS_REPLACEMENT keeps position; host Try again / Replace / Drop; singer Replace | done |
| 20 | "Do not unexpectedly change the current song or already announced next singer" (§9.1) | Next head pinned when a song is CALLED (shown on 12.12 "Next after"), pin cleared when it is itself called | done |
| 21 | §10 state machine + "Important behavior" list (one stage, lease, stale connections, command ids, acks, idempotent completion, stale events, double skip, host disconnect, refresh recovery, position, autoplay activation) | `playback` row (state, run_no, command id/ack, lease); every report carries `runNo`; skip carries `reservationId`; stage reconciles to server state | done |
| 19b | "Skip/Restart are playback → slice 3" (slice 2 ledger) | Host Skip · Restart · Pause/Resume on the Now singing card | done |
| 44 | "Flag the affected version… Do not mark… permanently unavailable based solely on a temporary network interruption" (addendum) | Errors 100/101/150 on a reservation with `version_id` → `failure_count`+1, room added to `last_failure_rooms`; 2 distinct rooms → UNAVAILABLE; 2/5/timeout never count | done |
| FU3 | Follow-up #3: "A song waiting for a new video between two pending songs can share a round after a cancel" | Cancel's round decrement also shifts the performer's later NEEDS_REPLACEMENT rows; test case | done |

### Today

- No `playback`, `stage_pairings`, `stages`, `stage_commands` tables; next migration `0003` (`drizzle/meta/_journal.json`). `ROLES` incl. STAGE (`schema.ts:17`), `credentials.type` (`:77`), `participantId` NOT NULL (`:75`). Reservation statuses already include CALLED/PLAYING/NEEDS_REPLACEMENT, `failure` jsonb, `finishedAt`, `pinnedNext` (`schema.ts:140,166-169`); `karaokeVersions.failureCount/lastFailureRooms` (`:210-211`).
- STAGE already excluded from counts/lists/queue use (`snapshot.ts:62`, `reserve.ts:28,45`, `join.ts:28,57`, `permissions.ts:13`).
- **Cookie clash:** one cookie `birit_r_<roomId>` per room (`credentials.ts:18-20`) read by `requireActor` (`http.ts:82`); a stage opened in the host's browser would overwrite the host. → separate stage cookie.
- Events carry payload (`events.ts:41`) but `use-room` only refetches (`use-room.ts:70-72`) and replay can `resync` and drop payloads (`events.ts:31,38`) → stage reads commands from a snapshot, not event payloads.
- Stream caps per address 64 (`hub.ts:7-13`); `subscribe` has no role. Background-timer pattern: `instrumentation-node.ts:17-27` (`setInterval().unref()`). Actor-less `commitEvent` precedent `join.ts:68`.
- Snapshot `queue` already leads with CALLED/PLAYING (`snapshot.ts:32-33`); no `playback` field. Home "NOW SINGING" stub `home-tab.tsx:26-32`; Queue tab renders PENDING only (`queue-tab.tsx:16`), so NEEDS_REPLACEMENT is invisible there. Cancel rejects CALLED/PLAYING (`reserve.ts:111-123`); `removeGuest` cancels only PENDING/NEEDS_REPLACEMENT (`people.ts:29-32`).
- `/stage-poc` (`stage-poc.tsx`): script injection after Start tap, `YT.Player {rel:0, playsinline:1, autoplay:1, origin}`, `loadVideoById`, wake lock once. Real playback never verified. CSP stage flag = `pathname.startsWith("/stage")` (`proxy.ts:38`, `csp.ts:14,18,24`), so `/stage` + `/stage/<id>` already get `iframe_api` + `frame-src youtube.com`. `Referrer-Policy: strict-origin-when-cross-origin` global (`next.config.ts:16`). Plan item 9's `/r/` no-referrer clash doesn't exist here.
- Settings: `countdownS` 5 (0–30), `autoAdvance` true, unused (`settings.ts:8,10,20`).
- QR: `qrcode` client-side in `invite-sheet.tsx:23` (560px PNG — soft on a TV).
- Logger redacts keys matching `/session/i` (`logger.ts:5`) → name the counter `runNo`, not `session_no`.
- Mobile/TV baseline: viewport-fit cover, theme-color, tap highlight off, 16px inputs, `dvh`, overscroll none all present (`layout.tsx:40-46`, `globals.css:71-118`). Missing for stage: fixed full-viewport no-scroll shell, any `clamp()`/`vw` type scale, wake-lock re-acquire on `visibilitychange`.
- e2e: no `window.YT` stub; build+start on :3110 with oEmbed stub :3111 (`playwright.config.ts:22-34`); Pixel 7 project only.

### Approach

**Server state is the desired state; the stage reconciles to it.** One `playback` row per room is the truth. Host actions and stage reports are `runMutation`s that change it and emit an event; the stage refetches its snapshot on every event and makes the player match. No command payloads ride on events, so a resync or replay can't lose or replay a command.

1. **Migration `0003`**
   - `playback` (room_id pk FK cascade, `state` IDLE|CALLED|LOADING|PLAYING|PAUSED|BREAK, `reservation_id` null, `run_no` int, `command_id` uuid, `command_kind` text, `command_at`, `acked_command_id` uuid null, `position_s` real, `duration_s` real null, `position_at`, `retries` int, `stage_participant_id` null, `lease_expires_at` null, `stage_state` text null (`ok`|`needs_tap`|`config_error`|`player_error`), `break_pending` bool, `updated_at`). Row created lazily (upsert) on first use.
   - `stage_pairings` (code_hash pk, room_id FK cascade, expires_at, used_at). One live code per room (new code deletes the old).
   - Drops the plan's `stages` and `stage_commands` tables and `playback.pinned_next_id`: the lease lives on `playback`, the latest command id + ack on `playback`, the pin stays `reservations.pinned_next` (one source).
2. **Stage identity** (`src/server/stage/*`): pairing creates a hidden STAGE participant (APPROVED, excluded everywhere already) + STAGE credential in cookie `birit_s_<roomId>`; `requireStage(roomId)` reads only that cookie and checks role STAGE. Pairing a new stage sets `removedAt` on the old stage participant + revokes its credential → its stream gets `session.revoked` (`stream.ts:55-58`) → "This screen was replaced". Stream subscribe skips the per-address cap for STAGE.
3. **Pairing**
   - Host `POST /api/rooms/[id]/stage/pairing` → `{code}` (6 digits, 10 min, hashed). Sheet polls nothing: it closes on the `stage.connected` event.
   - `/stage` page: 6-digit entry → `POST /api/stage/pair {code}` → sets cookie, returns `roomId` → `/stage/<roomId>`. Tiered limiter by address (salo pattern: 10/min, 30/h); wrong/expired/used code → one plain message.
   - "Open stage on this device": same code, `window.open('/stage#<code>')`; `/stage` auto-submits a fragment code (never sent to server logs or link-preview bots; claim is a POST).
4. **Coordinator** (`src/server/playback/coordinator.ts`, pure-ish functions called inside `runMutation` applies):
   - `callNextIfReady(tx, roomId)`: if state IDLE (or after a song ends) and stage lease live and state ≠ BREAK and `orderQueue` has a head → head becomes CALLED (pin cleared), `run_no`+1, state CALLED, then the new head of the remaining order gets `pinned_next=true` (announced next). Empty → IDLE.
   - Called from: `reserve`, `replaceReservation`, `cancelReservation`, `removeGuest`, host Play next/Move/Defer/Reset/mode, stage start/connect, end-of-break, and every end-of-song transition. Only acts when idle, so it never disturbs a current song.
   - Stage reports `POST /api/rooms/[id]/stage/report {runNo, kind, positionS?, durationS?, code?}`; a `runNo` ≠ current is a 200 no-op (stale). Kinds: `loading` (CALLED→LOADING after countdown), `playing` (→PLAYING; reservation PLAYING), `paused`/`resumed` acks, `ended` (reservation COMPLETED, `finishedAt`, then `callNextIfReady`), `error {code}` (table below), `needs_tap` / `config_error` (host notice only).
   - Ends are idempotent: second `ended` for the same `runNo` finds the run already finished → no-op.
   - Position: stage `POST stage/position {runNo, positionS}` every 10 s and heartbeat `POST stage/heartbeat` every 15 s are plain guarded `UPDATE`s (no revision, no event). Lease = 45 s.
   - Sweeper (`instrumentation-node.ts`, every 10 s): lease lapsed and not yet flagged → lock room, `commitEvent('stage.disconnected')` actor-less. Playback state is kept; host sees "Stage disconnected". A reconnecting stage resumes the current run at `position_s − 3`.
5. **Host commands** `POST /api/rooms/[id]/playback/{skip,restart,pause,resume}` (`requireHost`), body `{reservationId}`:
   - Each sets a fresh `command_id` + kind + `command_at` and emits `playback.command`.
   - Skip: server ends the run itself (reservation SKIPPED, `callNextIfReady`); a skip whose `reservationId` isn't current is a no-op → double skip skips one song.
   - Restart: `run_no`+1, same reservation, state LOADING, position 0.
   - Pause/Resume: state PAUSED/PLAYING (reservation stays PLAYING).
   - Stage acks via `POST stage/ack {commandId}` after acting (sets `acked_command_id`, emits event). Host shows "Stage not responding" when `command_id ≠ acked_command_id` 3 s after `command_at` (client timer, compared against server time from the snapshot `serverNow`). Stage ignores a command whose `command_at` is > 10 s before `serverNow`; Skip is never auto-retried.
6. **Failures** (stage-detected, reported as `error`):

   | Code | Handling |
   |---|---|
   | 2, 100, 101, 150 | permanent: reservation NEEDS_REPLACEMENT, `failure {code, reason}`; 100/101/150 + `version_id` → catalog failure count (2 distinct rooms → UNAVAILABLE) |
   | 5, or no PLAYING within 20 s of load | first time: `retries`+1, `run_no`+1, reload once; second time: NEEDS_REPLACEMENT, never counted toward catalog |
   | 153 | `stage_state=config_error`; host sees "Stage configuration problem", treated as permanent for this song |
   | autoplay blocked | not a failure: stage shows "Tap to start", `stage_state=needs_tap`, 20 s timer starts only after the tap |

   After any failure: `callNextIfReady`. Stage shows the 12.15 card ~4 s then the next transition. Host: "Needs attention" section at the top of Queue tab with the plain reason and Try again (→ PENDING, keeps round) / Replace / Drop (→ FAILED). Singer: Home banner "Your video couldn't play — replace it" with Replace (existing sheet). The replace screen's "other versions of the same song" offer from Approach item 3 is kept: version sheet first when `version_id` has other published versions.
7. **Stage client** (`src/app/stage/[id]/`, own hook `useStage` built on the same EventSource + refetch pattern but hitting `/api/rooms/[id]/stage/{snapshot,events}`):
   - Start gate (tap → load `iframe_api`, fullscreen request, wake lock, re-acquired on `visibilitychange`).
   - Screens: idle (QR), transition (countdown local, from `countdownS`; 0 → straight to loading), playback, paused (player paused, small "Paused" label in the top bar, never over the player), error card, break (if S3-D2 a), replaced, disconnected/reconnecting pill, room closed.
   - Player hidden + `stopVideo()` on ENDED and whenever the server's reservation/run changes.
   - Fixed `h-dvh overflow-hidden` shell, `clamp()`/`vh`-based type tokens added to `globals.css` for 720p→4K. QR as SVG (`QRCode.toString({type:'svg'})`).
   - `window.YT` types moved to `src/lib/youtube-player.d.ts` (one declaration).
8. **Phone UI**: Home "NOW SINGING" card shows singer + title + state (Up next countdown / Playing / Paused / Stage disconnected / no stage); "Your turn" says "You're singing now!" / "You're up — get ready!" when mine is PLAYING/CALLED. Queue tab gets NOW SINGING above UP NEXT and the host's Needs attention section. Host gets Skip / Restart / Pause controls on the Home card (S3-D1) and a "Stage" button in the room header opening the Connect-a-stage sheet. Elapsed time interpolated from `position_s` + `position_at` while PLAYING (refreshed on any event).
9. **Keep `/stage-poc`** (S3-D4) until the owner's HTTPS smoke passes; delete in slice 4. e2e covers `/stage` with a stubbed `iframe_api` (`page.route` fulfils a fake `YT.Player` that can emit PLAYING/ENDED/error on demand).

**Rejected:** command rows delivered as event payloads with per-command ack tables (plan B): payloads are dropped on resync (`events.ts:31,38`) and it adds two tables nothing in the brief needs.

### Reuse

`runMutation`/`commitEvent` (actor-less like `join.ts:68`), `issueCredential` + `hashToken` + `lookup`, `openEventStream`, `getSnapshot` (extended with `playback`), `orderQueue` (head + announced next), `createRateLimiter`, `randomCode` style for the 6-digit code, `qrcode` + `inviteUrl`, `ConnectionPill`, `LogoMark`, `Button`, vaul `Drawer` (Connect-a-stage sheet), toast, existing Replace sheet + version sheet, `instrumentation-node.ts` interval pattern, test helpers `tests/helpers/{db,http,party}.ts`, e2e `newPhone/createParty/joinParty` + oEmbed stub. `useStage` and `useRoom` share the EventSource/refetch/retry core: extract it from `use-room.ts` into one function both call, don't copy it.

### Not doing (slice 3)

Theater layout (P1); host control center layout, settings sheet, Guests tab (slice 4); guest playback controls (`guestPlayback` stays false); `autoAdvance=false` behaviour (setting left unused; slice 4 settings may expose it); co-host; seeking; volume control; multi-stage per room (newest wins); a stage audit log; SIGTERM/logs (slice 4); claiming 153 handling works before a real HTTPS test.

### States

- **Stage** (1280×720, 1920×1080, 3840×2160): `/stage` code entry (default, wrong/expired code, rate-limited, auto-submitting from fragment); start gate; idle with QR (0 and 8 connected); transition countdown (with and without "Next after"); loading; playing; paused; "Tap to start" (autoplay blocked); error card; break (if S3-D2 a); replaced by another stage; reconnecting; room closed; long singer name (2 lines, fit to width); long title.
- **Host phone** (390, 320, 1280): no stage → "Connect a stage" CTA on the card; Connect sheet (code + Open on this device + waiting → closes on connect); stage connected + idle (queue empty); countdown; playing with Skip/Restart/Pause; paused with Resume; command pending; "Stage not responding"; "Stage disconnected"; "Stage needs a tap"; "Stage configuration problem"; Needs attention row (Try again/Replace/Drop); Skip in flight (button disabled).
- **Guest phone** (390, 320): someone singing; I'm up next (CALLED); I'm singing; my song failed banner; nothing playing (stage idle/no stage).
- **Queue tab**: NOW SINGING row above UP NEXT; announced next marked; Needs attention (host only); empty.

### Review fixes (plan-critic 2026-12-13, binding; override Approach where they differ)

1. **Start + lease:** `/api/stage/pair` only issues the cookie and emits `stage.paired` (Connect sheet closes on it; host card shows "Stage paired — tap Start on the screen"). `POST /api/rooms/[id]/stage/start` (`requireStage`, runMutation) — on the start-gate tap and on every stage page load after the gate — sets `stage_participant_id` + lease, emits `stage.connected`, calls `callNextIfReady`.
2. **Sweeper marker:** sweeper sets `lease_expires_at = NULL` (keeps `stage_participant_id`), locks the room, emits `stage.disconnected` once. Snapshot derives `stage: none | paired | connected | disconnected`.
3. **Replace stage:** pairing a new stage emits `participant.removed {participantId: oldStageId}` in the same commit, so `stream.ts:55-58` revokes the old stream at once.
4. **More routes** (`requireHost`): `POST reservations/[rid]/retry` (NEEDS_REPLACEMENT → PENDING, `failure` cleared, `callNextIfReady`), `POST reservations/[rid]/drop` (→ FAILED, decrements later PENDING + NEEDS_REPLACEMENT rounds like cancel), and `playback/break` + `playback/resume-break` if S3-D2 (a).
5. **Pinning:** `callNextIfReady` also pins the order head when state ≠ IDLE and no PENDING row is pinned; it runs after every reserve, cancel, removeGuest, fail, drop, retry, replace and host reorder. Tests: first arrival during PLAYING gets pinned; cancelling the pinned row re-pins the new head.
6. **Commands:** the stage acts only on state; `command_id` exists so the host sees an ack. Stage acks (`stage/ack {commandId}`, the only ack path) once its player matches the state; a command older than 10 s is reconciled but not acked. `paused`/`playing` reports without `commandId` are player-initiated (YouTube's own controls) and update state + position. `positionS` required on `paused` and `ended`.
7. **Clock:** snapshot gets `serverNow`; client keeps `offset = serverNow − Date.now()` per fetch; "Stage not responding" when `commandId ≠ ackedCommandId` and `now + offset − commandAt ≥ 3000` (one `setTimeout`); the ack event clears it.
8. **Phone card per state** (host buttons; guests see copy only, no notices — guests get "Stage reconnecting…" when disconnected):

   | State | Card copy | Skip | Restart | Pause |
   |---|---|---|---|---|
   | CALLED | "Up next: Kovie — getting ready" | on | off | off |
   | LOADING | "Loading…" | on | off | off |
   | PLAYING | "Playing" + progress bar + `elapsed / duration` | on | on | Pause |
   | PAUSED | "Paused" + bar | on | on | Resume |
   | IDLE, stage connected | "Stage ready. Waiting for songs." | – | – | – |
   | IDLE, no stage | "No stage connected" + [Connect a stage] (host) / "No one's singing yet" (guest) | – | – | – |
   | BREAK | "On break" + [Resume] | – | – | – |

   Bar hidden until `duration_s` is known. Host notices (needs tap, config problem, can't load YouTube, not responding, disconnected) are one line under the card. Guest "Your turn" overrides: CALLED → "You're up — get ready!", PLAYING → "You're singing now!". "No one's singing yet" kept for guest/no-stage so `e2e/party.spec.ts:8,74` hold.
9. **Replace flow:** `getSnapshot` adds `altVersions` (other PUBLISHED versions of the same song) on NEEDS_REPLACEMENT rows, host + performer only. `VersionSheet` gains a `cta` prop ("Use this version") and "Paste a link instead". Replace: alternatives → VersionSheet (`/replace {versionId}`), else → `PasteLinkSheet replace`. Host Needs-attention Replace uses the same flow (new for host).
10. **Re-entry:** master line 98 amended: replaced/retried rows re-enter by stored round (not force-placed after the pinned next). FU3 decrement applies.
11. **Privacy:** `failure {code}` and `stage_state` go to the host only; the performer gets a plain `failureReason`; other guests get neither. Reasons: 100 "removed or private"; 101/150 "owner turned off embedding"; 2 "link isn't a valid video"; 5/timeout (2nd) "wouldn't load"; 153 host-only "Stage configuration problem".
12. **Stage snapshot** (only): room name, code, status, connected count (excluding STAGE), `countdownS`, `serverNow`, playback row, current `{videoId, title, performerName}`, next `{performerName, title}`, queue count. Stage stream's presence events carry no participant ids.
13. **Player init failure** (§7.5 "initialization failures", "unsupported devices"): `iframe_api` load failure or no `onReady` in 10 s → reservation untouched, `stage_state=player_error`, host "Stage can't load YouTube", stage "Reconnecting to YouTube…", retry at 5/10/30 s. Catalog: `failure_count` +1 once per distinct room.
14. **Done when adds:** e2e asserts only `loadVideoById` is called (never `loadPlaylist`/list params, §21); queue empty → idle screen; host Pause/Resume/Restart; host context closed mid-song, stub ENDED still advances (DoD 17, ledger row 4).
15. **Siblings:** `/stage-poc` removal (if chosen) also updates `e2e/party.spec.ts:89-94` and `docs/deploy.md:56`.
16. **Master doc:** master Approach items 2–3, Schema and ledger rows 21/26 superseded by this slice (`run_no`, no `stages`/`stage_commands`, state-reconcile instead of command payloads); a pointer is added there.
17. **Cut:** cursor hiding (no ask). `useStage` is a small separate hook; `use-room.ts` is not refactored.
18. **Header at 320:** no new header button (header already holds logo, name, code, Live, presence, Invite, Menu). Host reaches pairing via the card's [Connect a stage] and a "Stage" item in the host menu (shows connect sheet or "Connected · Replace stage").
19. **S1 input:** one 6-digit `inputmode=numeric` field, `autocomplete=one-time-code`.

### Mockups (slice 3, additions after review)

```
Start gate (TV)                         Tap to start (TV)
| [mark] Barkada Party              |   | NOW SINGING KOVIE   214 · Rivermaya |
|     [  Start the stage  ]         |   |   [ ▶ Tap to start ]  (outside the  |
| Keep this tab open and visible.   |   |     player, centred above it)       |

Code entry errors: "That code didn't work — check the host's phone" · "That code expired — ask for a new one" · "Too many tries — wait a minute".
Loading: player area dark + "Loading…" in the top bar. Reconnecting: ConnectionPill bottom-left, screen keeps last state.
Room closed: "This party has ended. Salamat!" + [mark].
Long name: 2 lines, fit-to-width down to 50% size, then ellipsis. Transition without next: bottom line omitted.

Failed strip (S3-N, see decision)        Host card BREAK                 Guest card CALLED
| ⚠ Your video couldn't play  Replace |  | ON BREAK         [ Resume ] |  | NOW SINGING       Up next    |
|   (owner turned off embedding)      |  | 7 songs waiting             |  | Kovie — getting ready        |
| ⚠ 2 songs need attention    View  ▸ |  | [ Take a break ] on PLAYING |  | 214 · Rivermaya              |
                                          |  card when not on break     |
```

### Decisions (slice 3)

**Answered 2026-12-13 by the owner:** S3-D1 **Now-singing card** (+ card CTA and host-menu "Stage" item) · S3-D2 **Build minimal break** · S3-D3 **Strip on every tab** · S3-D4 **Keep /stage-poc until HTTPS smoke** · Stage sketches **match** · Phone sketches **match**.

S3-D2 detail: "Take a break" on the host card in CALLED/LOADING/PLAYING/PAUSED sets `break_pending`; the current song finishes normally, then state BREAK instead of calling next (an announced singer is never cancelled). In IDLE it goes to BREAK at once. BREAK card shows [Resume] → `callNextIfReady`. Stage shows 12.14. S3-D3 detail: the strip links to the Queue tab's Needs attention section (host) or opens the Replace flow (singer); the Queue section stays.


- **S3-D1 Where host playback controls live until slice 4.** (a) On the Home "NOW SINGING" card (Skip · Restart · Pause/Resume) + [Connect a stage] on the card and a "Stage" item in the host menu (fix 18) (recommended: the card already exists at `home-tab.tsx:26-32`; slice 4's control center reuses the card); (b) build slice 4's control center (M3) now.
- **S3-D2 Break / intermission (12.14).** The slice table lists intermission, but §20 and this plan's Not doing call it P1. (a) Build a minimal break now: host "Take a break" → current song finishes, then state BREAK, stage shows 12.14 (QR + songs in queue), reservations continue, "Resume" calls next (recommended: one state + one screen, and it is the only way for a host to hold the queue between songs); (b) defer to P1.
- **S3-D3 Where the "video failed" notice shows** (§7.5 "Notify the host and affected singer"). (a) Strip under the header on every tab: singer "Your video couldn't play — Replace", host "N songs need attention — View" (recommended: `room-view.tsx` has 3 tabs; a Home-only banner or Queue-only section is missed on other tabs); (b) Home banner for the singer + Queue section for the host only.
- **S3-D4 `/stage-poc`.** (a) Keep it until the owner's real HTTPS smoke passes, delete in slice 4 (recommended: real playback never verified; `docs/deploy.md:56` uses it; 153 only reproduces on the real origin); (b) delete now.
- **Mockups:** do S1–S4 (stage) and H1–H2 + additions (phones) match what you meant?

### Mockups (slice 3, text sketch)

**S1 `/stage` pairing** (TV/laptop)
```
+------------------------------------------------------------+
| [mark] Birit                                                |
|                                                            |
|                 Connect this screen to a party             |
|                 Enter the code from the host's phone       |
|                                                            |
|                   [ _ _ _ ] [ _ _ _ ]                       |
|                   [      Connect      ]                     |
|                                                            |
|      Host: open the party → Stage → "Connect a stage"      |
+------------------------------------------------------------+
```
Then the start gate: room name + big "Start the stage" button + "Keep this tab open and visible."

**S2 Idle** — 12.11 as drawn: [mark] + party name top; "WHO'S SINGING NEXT?"; QR (SVG, ~45vh); "Scan to reserve your song"; `birit.thekovie.com/i/KTV826` + ROOM CODE in `.led`; bottom-left "8 here".

**S3 Transition + Playback**
```
+------------------------------------------------------------+
| [mark]                                           UP NEXT    |
|                          KOVIE                              |   ← dominant, fit-to-width
|                    214 · Rivermaya                          |
|                            5                                |   ← .led countdown
|                 Get your microphone ready!                  |
| Next after Kovie: Rafa                                      |
+------------------------------------------------------------+
+------------------------------------------------------------+
| NOW SINGING  KOVIE                     214 · Rivermaya  ⏸?  |  ← 48px@1080, clamp()
+------------------------------------------------------------+
|                 [ YouTube player 16:9, max size ]           |
+------------------------------------------------------------+
| UP NEXT  RAFA · Narda                  6 songs remaining    |  ← 56px@1080
+------------------------------------------------------------+
```
"⏸ Paused" appears in the top bar only while paused.

**S4 Error / Break / Replaced**
```
| THIS VIDEO COULDN'T PLAY            |  | TAKING A SHORT BREAK          |  | This screen was replaced   |
| Preparing the next song…            |  | Reserve your next song!       |  | Another screen took over.  |
| Kovie has been notified.            |  | [QR]  7 songs in queue        |  | [ Connect again ]          |
```

**H1 Home NOW SINGING card (host)**
```
+--------------------------------------+
| NOW SINGING              ▶ Playing   |
| [thumb] 214 · Rivermaya              |
|         Kovie                  1:23  |
| [ ⏭ Skip ] [ ↺ Restart ] [ ⏸ Pause ] |
| Up next: Rafa                        |
+--------------------------------------+
  no stage:  "No stage connected"  [ Connect a stage ]
  notice:    ⚠ Stage not responding / disconnected / needs a tap
```
Guest sees the same card without the buttons. Header gets a "Stage" icon button (host only) next to Invite.

**H2 Connect-a-stage sheet (12.10) + Queue tab additions**
```
+--------------------------------------+    +--------------------------------------+
| Connect a stage                  [x] |    | NEEDS ATTENTION (host)               |
| Connect your TV, laptop, or          |    | [img] Halik · JD                     |
| projector to this party.             |    | Video couldn't play (removed)        |
| [ Open stage on this device ]        |    | [Try again] [Replace] [Drop]         |
| OR visit birit.thekovie.com/stage    |    | NOW SINGING                          |
| and enter:      826 419              |    | ▶ [img] 214 · Kovie                  |
| Waiting for the stage…  (10 min)     |    | UP NEXT                              |
+--------------------------------------+    | 1 [img] Tadhana · Rafa   (announced) |
                                            +--------------------------------------+
```

### Assumptions (slice 3)

- Announced next is pinned at CALLED (12.12 shows "Next after X"), not at PLAYING as the master plan said.
- Pause keeps the reservation PLAYING; `playback.state` PAUSED; a stage reload while paused loads paused at the last position.
- Removing a guest whose song is CALLED/PLAYING lets it finish; their pending songs are cancelled as today.
- No stage connected → reservations queue, nothing is CALLED. Stage lease lapses mid-song → state kept, song resumes on reconnect at position − 3 s.
- A newer paired stage always takes over (no confirm).
- Try again = NEEDS_REPLACEMENT → PENDING with its kept round (usually near the front); not force-pinned.
- Countdown is local to the stage (server time only for command expiry); `countdownS=0` skips the countdown screen.
- Room code rotation (D9) updates the stage QR on the next refetch (`room.invite_regenerated` already emits an event).
- Stage copy in English with the light Filipino flavour already used ("Birit na!" allowed on transition).
- Mobile scope: Mobile-first (D4) carried for phone screens; stage is a TV/laptop surface (clamp type, no scroll).
- Commit attribution: owner rule (no AI attribution) wins over any session trailer.

### Done when (slice 3)

- `pnpm typecheck && pnpm lint && pnpm test`: coordinator tables (idle → called on reserve; no stage → stays idle; ended → next / idle; duplicate `ended` same runNo no-op; stale runNo no-op; double skip skips one; restart increments runNo; pause/resume; error codes 2/100/101/150 → NEEDS_REPLACEMENT; 5/timeout one retry then fail; catalog failure count + 2-room UNAVAILABLE; announced-next pin set at CALLED and kept when a new singer reserves; break if built), pairing (good/expired/used/rate-limited; new stage revokes old; stage cookie doesn't touch host cookie), permissions (guest/stage can't skip; host can't report as stage), sweeper emits `stage.disconnected` once, cancel round fix (FU3).
- `pnpm e2e`: host pairs a stage (second context, stubbed `YT`) → guest reserves → stage shows transition → playing → stub ENDED → next singer; host Skip on phone moves the stage on; stub error 150 → host Needs attention + guest banner; axe on stage screens; no overflow on stage at 1280×720.
- `pnpm build` green. Manual: shots of every stage State at 1280×720/1920×1080/3840×2160 and phone states vs `.shots/before/`.
- Real embed smoke on the deployed HTTPS origin (You need to do).

### Skills (slice 3)

`database-migrations` + `ecc:postgres-patterns` (migration 0003), `frontend-design:frontend-design` + `impeccable` (TV screens in Videoke night, `DESIGN.md`), `mobile-native` (phone card + sheet), `accessibility`/`frontend-a11y` (stage live regions, controls), `e2e-testing` (YT stub, multi-context), `security-review` (pairing endpoint, stage cookie). Repo has no `.claude/skills/`. Read `node_modules/next/dist/docs/` guides on CSP, proxy, instrumentation, route handlers before coding (AGENTS.md).

### Build notes (slice 3)

Handoffs `docs/handoffs/slice-3-backend.md`, `docs/handoffs/slice-3-ui.md`. Owner kept (2026-12-13): "Cancel break" button on the host card. Implementation details accepted as built: unknown player error codes retry once like code 5; 153 performer copy "The video wouldn't load."; STAGE cookie on guest/host routes → 404; pairing not idempotent, code stored as SHA-256 (10-min life). Checks at build: typecheck, lint, 165 vitest, 7 e2e, build green.

Verify 2026-12-13: reviewer SHIPPABLE after one blocker round (presence wipe on stage stream close; stage credential accepted under the phone cookie, both with regression tests), QA + UI critic SHIPPABLE after the blocker round and one polish round; contract `docs/contracts/slice-3-stage.md` 59/59 (`scripts/contract/stage.ts`), slice 2 contract 68/68 still green. Fix handoff `docs/handoffs/slice-3-fixes.md`. Follow-ups: `.shots/follow-ups.md` #4–8.

### You need to do (slice 3)

- [ ] After deploy: real-device smoke — open `/stage` on a laptop → TV over HTTPS, play 2 songs, lock the host phone mid-song, try a video with embedding disabled. Report error 153 if seen.

## Slice 4: host control center, guest management, PWA, ops, journey e2e, docs

Status: landed (PR #4)

Trace: researcher brief 2026-12-13 (cited below). plan-critic 2026-12-13 (sonnet, 1 pass): NEEDS WORK → Review fixes R1–R11 applied, countdown selector cut (P1), safe-area padding moved to verify-only, 12.9 copy restored, S4-D1 deviations listed, S4-D2 option added. Baseline `.shots/before/` (host-home 320/390/768/1280 with a pending guest, guest-pending, host/guest menu, invite sheet, remove confirm, removed guest, queue host, join default/locked/closed, /new advanced) with geometry JSON. Slice 3 shots + `follow-ups.md` moved to `.shots-slice3-old/` (untracked).

### Ask ledger (slice 4)

Brief words quoted; § = `docs/brief.md`. Master ledger rows in brackets.

| # | User's words (quoted) | Planned change | Status |
|---|---|---|---|
| 4.1 | "Configure room settings." (§5.1) [6] | `POST /api/rooms/[id]/settings` (partial, zod) + Settings sheet from Menu | done |
| 4.2 | "Approve or reject guests." (§5.1); "notify the guest when approved or rejected" (§6) [6] | `POST participants/[pid]/reject` → REJECTED + credential revoked; rejected guest sees a "didn't let you in" screen (S4-D2) | done |
| 4.3 | "Remove guests." (§5.1) | Already built (`people.ts:21`); moves to Guests tab | done |
| 4.4 | "Lock or unlock the room." (§5.1) [6] | `POST /lock`, `/unlock`; button on Guests tab + Settings | done |
| 4.5 | "Enable or disable new reservations." (§5.1) [6] | `reservationsOpen` via settings route; toggle in Settings | done |
| 4.6 | "Pair or disconnect a stage device." (§5.1) [6] | `POST /stage/disconnect` revokes stage credential + lease; Menu "Disconnect stage" with confirm; stage shows "This screen was disconnected" | done |
| 4.7 | "Close the karaoke session." (§5.1); "Destructive actions such as closing the room or clearing the entire queue require confirmation." (§12.8) [6] | `POST /close` (confirm) → CLOSED, playback stopped, stage lease cleared; phones show "This party has ended" (S4-D3); `POST /queue/clear` (confirm) cancels all PENDING | done |
| 4.8 | 12.8 Host control center wireframe; "Common actions should require minimal taps." [23] | Host layout per S4-D1, sketch H4-1 | done |
| 4.9 | 12.9 Guest management wireframe: search, "Pending approval (2)", Approve/Reject, "Connected participants (8)", reservation counts, [Lock room] [Invite guests] | Guests tab (host only), sketch H4-2; snapshot gains per-person active song count | done |
| 4.10 | "Support disconnected participants without unnecessarily removing their reservations." (§12.9) | Kept (Away label already built) | done |
| 4.11 | "The host must also be able to recover their room session without exposing administrative credentials to guests." (§14) [25] | Already works (`rooms.db.test.ts:227`); Menu labels the host's code "Host recovery code — keep it private"; e2e covers host recovery | done |
| 4.12 | "Implement PWA support if it does not compromise the deadline… Cached application shell… Reliable update behavior. Do not cache or download YouTube media." (§19) [30] | Port salo SW (S4-D4) | done |
| 4.13 | §23 list: "Docker Compose configuration if appropriate… Structured application logs. Graceful shutdown behavior. GitHub Actions workflow if appropriate." [9c, 35] | compose `app` profile, `.github/workflows/ci.yml`, SIGTERM drain, request log line | done |
| 4.14 | §21 tests + §25 Definition of done 1–20 [33, 36] | One Playwright journey spec walking DoD 1–20 (mocked YT) + missing §21 rows | done |
| 4.15 | "Measure performance where practical. Do not claim targets are achieved without testing." (§22) [34] | e2e measures host-action → guest-render latency (median/p95 of 10) and writes the numbers into `docs/report.md` | done |
| 4.16 | §13 responsive + a11y, "320px", "4K televisions" [24] | axe + no-overflow on every new screen/sheet at 320; viewport sweep 320/390/768/1280 + stage 720p/1080p/4K in verify | done |
| 4.17 | §18 security list [12, 29] | security-review pass on new routes + vitest for `isSameOrigin`; e2e asserts `/p/[id]` sends `no-store` (Next already does for dynamic pages; change only if prod lacks it) | done |
| 4.18 | §26 deliverables 2, 3, 5, 6, 9, 11, 12, 13 + implementation report [37] | `docs/design.md` (naming + brand rationale; links DESIGN.md = design system, `drizzle/` = schema + migrations), `docs/api.md`, `docs/realtime.md`, `docs/qa-checklist.md`, `docs/report.md` (limitations, post-MVP, every §22 row marked measured / not measured, test counts); env docs = `docs/deploy.md` table (keeps its name) | done |
| 4.19 | Open follow-ups `.shots-slice3-old/follow-ups.md` | Fold in #1, #4, #5, #6, #7, #8; skip #2 (S4-D5) | done |

### Today

- One `RoomView` for host and guest, branch on `me.role` (`src/components/room/room-view.tsx:47`); tabs Home/Songbook/Queue (`:22-26`); header logo, name, code, Live, presence, host Invite, Menu (`:52-69`) — full at 320 (slice-3 fix 18).
- Approve/Remove live in `PeopleList` at the bottom of Home (`people-list.tsx`, `home-tab.tsx:85`); remove confirm has "Also make a new invite code" (`people-list.tsx:62-79`). No Reject: `approveGuest` doc says "declining is a removal" (`src/server/rooms/people.ts:40`); `REJECTED` enum exists, unused.
- Settings: 7 stored (`src/lib/settings.ts:4-12`), editable after create only `queueMode` (`reservations/host.ts:80`, the pattern to copy). `reservationsOpen` enforced (`reserve.ts:58`), no toggle. `autoAdvance` read by nothing.
- Lock: join refuses LOCKED (`join.ts:56`), join page shows it (`app/i/[code]/page.tsx:51-55`); nothing sets it. Close: CLOSED handled on read (`mutations.ts:78`, `use-stage.ts:35`, `i/[code]/page.tsx:40`); nothing sets it; phone has no closed UI.
- Menu (`menu-sheet.tsx`): stage row + recovery code only. Stage: no disconnect route.
- Pending guest: snapshot empty, "Waiting for the host" (`room-view.tsx:78`); host has no badge.
- PWA: manifest + icons + theme-color built (`app/manifest.ts`, `layout.tsx:35-46`); no SW (`playwright.config.ts:14-15` blocks workers). Salo files to port: `src/app/sw.js/route.ts`, `src/server/service-worker.ts`, `src/lib/sw-route.ts`, `src/components/sw-register.tsx`, `tests/service-worker.test.ts`.
- Ops: Dockerfile + migrate-on-boot + health built; compose has only `db` (`compose.yaml`); no `.github/`; logger `lib/logger.ts:25-32` (no request lines); SIGTERM only Next's `process.exit(143)` — SSE streams and pool not drained.
- Tests: 167 vitest, 7 e2e (Pixel 7 only). No journey spec; no latency measurement.
- Mobile baseline audit: viewport, theme-color, tap highlight, `hover:` gating, 16px inputs, `dvh`, top/bottom safe areas, overscroll, touch-action, reduced motion all present. Gap: no left/right safe-area padding in landscape.

### Approach

Three implementers:
- **A — host product (opus: new routes + state):** backend routes (settings, lock/unlock, close, reject, stage disconnect, queue clear) through `runMutation` with events + vitest permission/behaviour tables; snapshot adds `approval: REJECTED` handling, per-person `activeSongs`; Guests tab, Settings sheet, Menu changes, rejected + closed screens, stage "disconnected" screen; in-scope follow-ups (S4-D5); update `party.spec.ts` selectors.
- **B — ops (sonnet, in parallel with A, disjoint files):** SW port; compose `app` profile; `ci.yml` (salo's verify + e2e + docker jobs, SHA-pinned, DB on 5434); SIGTERM handler in `instrumentation-node.ts` (stop sweeper/cleanup intervals, close hub streams, `end()` the pool, then exit); one JSON request line per API mutation (method, path, status, ms, roomId — no tokens); `Cache-Control: no-store` on `/p/[id]`; vitest for `isSameOrigin`; sweeper follow-up #5.
- **C — journey + docs (sonnet, after A):** `e2e/journey.spec.ts` (DoD 1–20, host + 3 guests + stage contexts, YT stub, approval/reject/lock/close included), latency measure, axe + 320 overflow on every new screen; `writer` drafts the §26 docs from a fact brief.

Rejected: Guests as a sheet off the header (header full at 320; 12.8 shows Guests in the bottom nav). Rejected: UI-only slice (lock/close/reject/settings have no endpoint).

### Reuse

`runMutation` + `requireHost` + `settle` (`reservations/host.ts`); `setQueueMode` for the settings write; remove path (`people.ts:21`) for reject's credential revoke; `Drawer`/`SheetHeader` (`ui/drawer.tsx:17`) for Settings and confirms; `LeftRoom` for rejected/closed variants (one component, `reason` prop); stage's existing closed/replaced screens for "disconnected"; salo SW + CI files ported, not rewritten; e2e helpers `createParty`/`joinParty`/`connectStage`/`stubYouTube`.

### Not doing (slice 4)

Quick-action row from M3 (S4-D1); rename participant; `autoAdvance` and `guestPlayback` toggles (stored defaults kept, no UI); GHCR publishing (Coolify builds from GitHub); Traefik `proxy` compose profile and SSE-through-proxy CI job; backup drill; share target; co-host; admin page (slice 5); deleting `/stage-poc` (waits for owner smoke, S3-D4).

### States

Phone 320/390/768/1280:
- Host Home: no stage / stage connected / playing; pending-guest badge on Guests tab.
- Guests tab: empty (just host), pending N + connected N, search no match, long names, 50 people; Remove confirm; Reject in flight.
- Settings sheet: default; reservations closed; locked; Clear-queue confirm; save error. End-party confirm lives in Menu.
- Menu: host (stage connected → Disconnect confirm; not connected), guest.
- Guest: pending → approved (enters room) / rejected screen; removed; party ended screen; reservations closed (existing reason copy); join page locked/closed.
- Stage 1280×720/1920×1080/3840×2160: disconnected by host; room closed.
- SW offline page (shot); update after deploy (new cache per BUILD_ID).

### Review fixes (plan-critic 2026-12-13, binding; override Approach/Assumptions where they differ)

- **R1 Reject mechanism.** Reject = `approval=REJECTED` + `removedAt` + revoke credentials, same path as `removeGuest` (`people.ts:25-35`), so host lists drop the row. `participant.removed` payload carries `reason: "rejected"`; `wasRemoved` (`actor.ts`) becomes `removalReason` → `removed | rejected`; the 403 REMOVED envelope carries the reason; `LeftRoom` takes it from the envelope (`use-room.ts:51,82`) and from `/p/[id]` (`page-data.ts:10-12`) so the rejected screen survives reload. Vitest asserts 403 REMOVED with reason `rejected`.
- **R2 Host Home.** Keeps YOUR TURN card with its Reserve button (outline, #7), then UP NEXT (H4-1), My songs, RecoveryCard. PeopleList leaves host Home only; guests keep the read-only PeopleList.
- **R3 Guests tab counts.** "Connected participants (n)" = approved, not removed, Away included (header "n here" stays connected-only). `activeSongs` = PENDING + CALLED + PLAYING + NEEDS_REPLACEMENT, sent in the host snapshot only.
- **R4 Stage disconnect.** Reuses the revoke path in `claimPairingCode` (`stage/pairing.ts:64-77`) with `reason: "disconnected"`; `StageEnd` gains `disconnected` (`use-stage.ts:51` maps by reason); copy "Disconnected by the host", button "Connect again" → `/stage`. Confirm says "The TV stops playing."
- **R5 Close.** End party lives in Menu. Phone checks `snapshot.room.status === "CLOSED"` before the `waiting` branch (pending guests also see ended). Room stays readable until expiry (24 h sliding), then LeftRoom.
- **R6 Settings sheet.** Toggles = `<button role="switch" aria-checked>` rows, 44px targets; Songs per person = native `<select>` 16px; Turn order = radio group calling existing `POST /queue/mode`; `/settings` accepts `reservationsOpen`, `guestApproval`, `maxPending` only (lock has its own routes). Approval off leaves existing PENDING guests pending. Lowering songs per person never cancels songs. Clear queue confirm states the count ("Cancel 6 songs?").
- **R7 SW (rebrand, not a straight port).** Shell = `/new` only + offline page; network-first navigations with salo's 3 s race, offline page on failure for any navigation; never cache `/api/*` or YouTube; static `/_next/static` cache-first. New cache name per BUILD_ID; install `skipWaiting`, activate deletes old caches + `clients.claim()`. `/sw.js` 404 outside production; proxy matcher/CSP handled. Offline page in Videoke night tokens (`BRAND_HEX.night`), copy "You're offline" / "Birit needs a connection to open this page", [Try again], link "Start a party on this phone" → `/new`. SW test uses `test.use({ serviceWorkers: "allow" })`.
- **R8 Request log.** Change `handle(run)` (`http.ts:19`) to `handle(request, run)` at all ~35 call sites; log `{method, path, status, ms, roomId}`; skip `stage/heartbeat`, `stage/position`, `stage/ack`; never bodies, cookies, codes.
- **R9 Graceful shutdown.** Set `NEXT_MANUAL_SIG_HANDLE=1` (Dockerfile, compose, e2e start) so our SIGTERM handler in `instrumentation-node.ts` owns exit: stop intervals, close hub streams (clients reconnect), refuse new work (503 from `handle` once draining), wait ≤5 s, `end()` pool, exit 0. Fix the Dockerfile comment that claims Next drains. Script sends SIGTERM with a stream open; must exit 0 within 6 s.
- **R10 §21 rows in the journey.** e2e: guest refresh keeps identity; leave to YouTube (navigate away + back) keeps state; duplicate display names stay separate; host refresh keeps permissions; host context closed mid-song → playback continues; stage reload restores current reservation; guest cannot approve/remove/settings/close/lock/reject/disconnect/clear (403); stage credential and invite code cannot reach those routes. Vitest: backend restart = state is all in Postgres (snapshot after new pool). Manual checklist: temporary network failure (airplane mode), Messenger in-app browser.
- **Build split (2026-12-13):** R8 request log + `handle()` 503-while-draining moved from B to C (both touch `http.ts` call sites A adds); B owns SW, compose, CI, SIGTERM handler + `isDraining()`, sweeper #5, `isSameOrigin` test; A owns #1, #4, #6, #7, #8.
- **R11 Viewports in e2e.** Pixel 7 project stays; 320 checks use `setViewportSize`; stage context uses a 1280×720 desktop viewport.

### Decisions (slice 4)

**Answered 2026-12-13 by the owner:** S4-D1 **Guests tab, Settings in Menu, no quick row** · S4-D2 **Rejected screen + "Also make a new invite code"** · S4-D3 **Close, keep data 7 days** · S4-D4 **Build SW, cut first if behind** · S4-D5 **Fold in #1, #4, #5, #6, #7, #8; skip #2** · S4-D6 **One slice, one PR** · Sketches H4-1–H4-5 **match**.

**Build-time answers 2026-12-13:** Reject opens a confirm ("Turn X away?") with "Also make a new invite code" ticked, shared with Remove (owner chose this over the builder's after-the-fact card). Builder's other open calls kept: [⋯] opens Remove confirm directly; Approve outline / Reject ghost; count is total while search filters; Clear queue disabled when empty; settings disable while saving; End party / Disconnect confirm copy; rejected screen has "Back to Birit"; UP NEXT hidden when empty; magenta Guests badge; Settings turn-order label "In order" to match the Queue tab.

- **S4-D1 Host layout.** (a) Host-only 4th bottom tab "Guests" with a pending-count badge; Settings sheet opened from the Menu; no quick-action row (header already has Invite, Home card has Stage, Songbook tab is Reserve) (recommended: header full at 320, slice-3 fix 18; follow-up #7 already flags too many primary buttons on host Home). Deviations from brief 12.8 in (a): [Settings] moves from header to Menu › Party settings (+1 tap); no "Stage connected · 8 guests" subline (presence + card show it); no quick-action row; "Manage all reservations" → "See full queue"; nav Home/Songbook/Queue/Guests (Songbook added in slice 2). (b) follow 12.8/M3 literally: Host/Songbook/Queue/Guests nav + 4-button quick row [Invite][Guests][Stage][Reserve] on Home.
- **S4-D2 Reject.** (a) Real rejected state (R1) + Reject offers "Also make a new invite code" like Remove (recommended: §6 "notify the guest when approved or rejected"; same pattern as D9); (b) real rejected state, no regenerate (rejoin loop only stoppable by Lock); (c) reject = remove (`people.ts:40`).
- **S4-D3 Close party.** (a) Close sets CLOSED, stops playback, clears stage lease; every phone shows "This party has ended" + "Start your own party" link; stage shows its closed screen; data deleted by the existing 7-day cleanup (recommended: read paths already handle CLOSED, `use-stage.ts:35`); (b) close also deletes the room immediately.
- **S4-D4 Service worker.** (a) Port salo's SW now (static assets + offline page only, never HTML/API/media), first to cut if behind (recommended: mechanical port with salo's test; §19 asks for cached shell + reliable updates); (b) skip, keep manifest + icons + offline pill.
- **S4-D5 Open follow-ups to fold in.** Recommended in: #1 toast live region, #4 stuck "Stage not responding", #5 sweeper revives expired room, #6 pause race, #7 one magenta primary on host Home (Connect/Resume stays primary, Invite + Reserve outline), #8 Drop wrap at 320. #2 ("Reserved tonight" 3 rows + Show all): recommended skip (slice 2 Songbook, no brief ask).
- **S4-D6 Session shape.** (a) One slice, one PR: A + B in parallel, C after A (recommended: deadline Tue 2026-12-15, slice 5 still open); (b) split into 4a product / 4b ops+docs, two sessions and PRs.

### Mockups (slice 4, text sketch)

**H4-1 Host Home (S4-D1a)** — unchanged header and Now-singing card; People list moves out.
```
+--------------------------------------+
| [mark] Barkada Party  KTV826 [Inv][≡]|
| ● Live · 8 here                       |
+--------------------------------------+
| NOW SINGING           ▶ Playing      |
| [thumb] 214 · Kovie                  |
| ====------  01:42 / 04:12            |
| [Restart] [Pause] [Skip] [Break]     |
+--------------------------------------+
| UP NEXT                              |
| 1 Narda · Rafa                 [⋯]   |
| 2 Beer · Miguel                [⋯]   |
| [ See full queue ]                   |
+--------------------------------------+
| Home  Songbook  Queue  Guests(2)     |
+--------------------------------------+
```

**H4-2 Guests tab (host only, 12.9)**
```
+--------------------------------------+
| Guests                               |
| [ 🔍 Search participants           ] |
| Pending approval (2)                 |
| Ana                [Approve][Reject] |
| Luis               [Approve][Reject] |
| Connected participants (8)           |
| ● Kovie   Host · 1 reservation       |
| ● Miguel  3 reservations        [⋯]  |
| ○ Rafa    Away · 1 reservation  [⋯]  |
| ● JD      No reservations       [⋯]  |
| [ 🔒 Lock room ]  [ Invite guests ]  |
+--------------------------------------+
```
[⋯] → Remove (existing confirm with "Also make a new invite code"). Copy and order follow brief 12.9. Locked: button reads "Unlock room" and a line "Locked — new guests can't join". Pending section hidden when empty. Approve/Reject `min-h-11`, 8px apart (Reject has no confirm). Host row has no [⋯].

**H4-3 Menu (host)**
```
| Menu                        [x] |
| You are Kovie (host).           |
| Stage: Connected  [Replace] [Disconnect] |
| [ Party settings            › ] |
| Host recovery code — keep it private |
| [ AB12-CD34 ] [Copy]            |
| [ End party ]  (danger, confirm)|
```

**H4-4 Party settings sheet**
```
| Party settings              [x] |
| Taking song requests     [on ]  |
| Lock room (no new guests) [off] |
| Ask me before guests join [off] |
| Songs per person      [ 3 ▾ ]   |
| Turn order  (•) Fair ( ) First come |
| [ Clear the queue ] (confirm)   |
```
Each toggle saves on change (one mutation, optimistic off, error toast).

**H4-5 Guest end screens (one `LeftRoom` with a reason)**
```
| [mark]                          |
| The host didn't let you in      |   rejected
| You can try again later.        |
|---------------------------------|
| This party has ended            |   closed
| Salamat sa pagkanta!            |
| [ Start your own party ]        |
```
Removed keeps today's copy + recover form.

### Assumptions (slice 4)

- Mobile scope: Mobile-first (D4) carried. Landscape notch: shells are `max-w-lg` centred, so no inset padding unless verify at 844×390 shows clipping.
- Host Home shows "UP NEXT" (first 3 of the queue, same `ReservationRow`) + "See full queue" → Queue tab, per 12.8; host's own "My songs" stays below it; guest Home unchanged.
- Guests tab badge = pending count; the Waiting section sorts oldest first; search is client-side over the snapshot (name contains, case/accents folded).
- Reject: `participant.rejected` event, same credential revoke as remove (a pending guest has no songs to cancel). A rejected guest re-joining by link gets a fresh PENDING row (same as removed today).
- Lock lives in both the Guests tab and Settings (same mutation). Lock does not stop reservations (separate toggle).
- `autoAdvance`, `guestPlayback`, `countdownS` stay stored, unexposed (countdown config is P1, §20; master Assumptions limit Settings UI); songs per person 1–10.
- Clear queue cancels PENDING + NEEDS_REPLACEMENT only; CALLED/PLAYING keep going.
- Disconnect stage: revokes stage credential, clears lease; stage screen "Disconnected by the host" with "Pair again" (→ `/stage`); playback state kept, so re-pairing resumes like a lease lapse.
- End party: `rooms.status=CLOSED`, playback IDLE, `room.closed` event; host also lands on the ended screen. Not reversible (confirm says so).
- SW: see Review fixes R7.
- CI on push/PR to `dev` and `main`: verify (drift check, `pnpm audit --audit-level high`, typecheck, lint, test, build), e2e, docker smoke (`docker compose --profile app up`, `/api/health` 200, CSP header). Postgres service image `postgres:17` with `pg_trgm`.
- Request log: see Review fixes R8.
- Graceful shutdown: see Review fixes R9.
- Latency: from host action POST to the guest page showing the change, 10 samples on localhost, median + p95 written to `docs/report.md` as "localhost, not field-tested".
- Docs: plain markdown, owner rule (no AI attribution). `docs/deploy.md` keeps its name; README links all docs.
- Commit attribution: owner rule wins over the session trailer.

### Done when (slice 4)

- `pnpm typecheck && pnpm lint && pnpm test`: settings partial update (each key, validation, guest → 403/404), lock/unlock (join refused, existing guests fine), reject (cookie revoked, guest snapshot → rejected, rejoin gives new row), close (mutations refused, playback IDLE, stage lease cleared, cleanup still deletes), stage disconnect (old stage credential 401, re-pair works), clear queue (only PENDING/NEEDS_REPLACEMENT), `activeSongs` counts, `isSameOrigin`, SW routing table, sweeper skips closed/expired rooms (#5), pause race (#6), ack-on-match (#4).
- `pnpm e2e`: journey spec DoD 1–20 green; approval → reject; lock blocks a new join; end party shows ended on guest + stage; host recovery from a fresh context; axe + no-overflow at 320 on Guests tab, Settings, Menu, ended/rejected screens; latency numbers printed.
- `pnpm build`; `docker compose --profile app up` → `/api/health` 200; SIGTERM drain script exits 0 within 6 s.
- CI workflow green on the PR.
- Manual (verify): shots of every State vs `.shots/before/`.

### Skills (slice 4)

`frontend-design:frontend-design` + `impeccable` (Guests tab, Settings sheet in Videoke night, `DESIGN.md`), `mobile-native` (D4, landscape insets), `accessibility`/`frontend-a11y` (switches, badge, confirms), `security-review` (new host routes, SW, logs), `e2e-testing` (journey, multi-context), `docker-patterns` + `deployment-patterns` (compose, CI, SIGTERM). No `.claude/skills/` in repo. Read `node_modules/next/dist/docs/` guides on instrumentation, route handlers, proxy, output standalone before coding (AGENTS.md).

### Build notes (slice 4)

Handoffs `docs/handoffs/slice-4-{product,ops,journey}.md`. Checks at build: typecheck, lint, 214 vitest, 12 e2e (journey, latency, pwa, host included), shutdown-check exit 0, compose app profile health 200 + CSP nonce. Latency localhost median 30 ms / p95 37 ms (Play next → guest first row). CI audit uses `--prod` like salo: dev-only cross-spawn advisories via eslint-config-next. Request log silent under NODE_ENV=test; draining 503 code `DRAINING`.

Verify 2026-12-14: checker ALL PASS (typecheck, lint, 214 vitest, 12 e2e, shutdown-check, prod audit); reviewer SHIPPABLE (fix-in-loop: shared `ui/confirm.tsx`); contract `docs/contracts/slice-4-host.md` 44/45 → CL1 fixed (stage pairing refused in a closed room, regression in `tests/host-controls.db.test.ts`), slice 1–3 suites 56/68/59 green (`rooms.ts` S1/X1 updated for `activeSongs` + REMOVED `details`); QA SHIPPABLE; UI critic SHIPPABLE after one fix-in-loop round (host Reserve md outline, Guests labels uppercase, removed screen logo, offline page heading/border; dismissed Menu settings row height as a nav row). Follow-ups `.shots/follow-ups.md` #9–12. Follow-up pass 2026-12-14: #9 (waiting names wrap, min 9rem, buttons drop under on phones) and #12 (host's ended screen: "Start a new party", e2e asserted) done; checks ALL PASS; #10, #11 open.

### You need to do (slice 4)

- [ ] Confirm Coolify Postgres allows `CREATE EXTENSION pg_trgm` (carried from slice 2; app boot fails without it).
- [ ] After deploy: slice 3 real-device smoke; then tell me to delete `/stage-poc` (S3-D4).
- [ ] Run `docs/qa-checklist.md` on real devices before the party.


## Slice 5: seed catalog, import, admin moderation

Status: landed (PR #5)

Trace: researcher brief 2026-12-14 (cited below; `countCatalogFailure`, `contribute`, `fetchOembed`, `env.ts` re-read by the main session). plan-critic 2026-12-14 (sonnet, 1 pass): NEEDS WORK → import moved into `src/` (runs at start), expression-index upsert, import update rules, approve locking/defaults/prefill, verify rules, seed schema, session details, copy, D5 "set default" wording; S5-D2 settled by fact; S5-D5 added. Baseline `.shots/before/` (songbook empty 320/390/768/1280, search no-results 390/1280, host songbook 390, `/admin` 404 390) with geometry JSON, 0 findings. Slice 4 shots + follow-ups (#10, #11 still open) moved to `.shots-slice4-old/`.

### Ask ledger (slice 5)

| # | User's words (quoted, `docs/brief.md`) | Planned change | Status |
|---|---|---|---|
| 5.1 | "Target 100–200 popular songs… If necessary, launch with 50–100 verified songs rather than delaying" (:1811, :2000) | `catalog/seed.json` with ~80 songs (min 60) across all 7 chip categories; ~80 under brief :2000 ("if necessary, launch with 50–100") given the 2026-12-15 deadline | done |
| 5.2 | "Research popular Filipino karaoke songs using reputable independent references, karaoke popularity lists, and music publications." + the 7 priority groups (:1815-1823) | Song list built from web sources, each song tagged with chip categories (`Popular, OPM, English, Birit, Duets, Tito & Tita, Christmas`); sources listed in `catalog/SOURCES.md` | done |
| 5.3 | "Provide at least one verified YouTube karaoke video reference per published song. Where practical, provide additional versions" (:1825-1827) | ≥1 version per song, 2 for ~10 top songs; exactly one `is_default` per song | done |
| 5.4 | "Never fabricate YouTube video IDs, metadata, musical keys, or playback availability." (:1829) | IDs copied only from real youtube.com URLs found by web search; `pnpm catalog:verify` drops any id whose oEmbed isn't 200, whose title doesn't match the song, or lacks "karaoke"/"minus one"/"instrumental"; no keys stored; UI never says "verified playable" | done |
| 5.5 | "Do not use unofficial YouTube scraping." (:1831) | Only the public oEmbed endpoint (as the app already uses) + ordinary web search; no youtube.com HTML fetches | done |
| 5.6 | "If automated verification is unavailable, provide a documented manual catalog verification process." (:1833) | `docs/catalog.md`: how to add a song, run verify, spot-play on a TV, import | done |
| 5.7 | "Support importing and updating catalog entries through CSV or JSON seed files." / "Seed imports must be idempotent and must not overwrite community contributions." (:1835-1837) | `importCatalog()` runs at server start (JSON, bundled); upsert by `video_id` for `source='seed'` only, skips community rows; songs found-or-created by `(lower(title), lower(artist))` | done |
| 5.8 | "New contributions should remain unpublished until approved through a moderation process." / "Contribution review workflow" (P1, :1929, :1967) + D5 (owner chose admin web page) | `/admin` behind `ADMIN_TOKEN`: pending contributions → approve (title/artist required, attach or create song) / reject | done |
| 5.9 | "Do not mark a video permanently unavailable based solely on a temporary network interruption." (:1963) + plan row 44 | `/admin` lists UNAVAILABLE versions → Restore (status PUBLISHED, `failure_count=0`, `last_failure_rooms=[]`) | done |
| 5.10 | "Duplicate videos do not produce duplicate catalog entries." / "Unapproved contributions do not appear in the public songbook." (:1988-1990) | Existing `video_id` unique indexes; approve is a no-op if the video already has a version; tests assert both | done |
| 5.11 | "Never publish a user's name, private room information, or private reservation history as part of a catalog contribution." (:1927) | Admin list shows only video id, oEmbed title/channel/thumbnail, suggestions, date (schema already stores nothing else) | done |

### Today

- Catalog tables built in slice 2 (`src/server/db/schema.ts:179-249`): `songs` has no unique key; `karaoke_versions.video_id` unique (:215); `catalog_contributions.video_id` unique (:248), `status` free text default `PENDING`; no one-default-per-song constraint. Migrations 0000–0003; next is 0004. CI fails on schema drift (`.github/workflows/ci.yml`, `git diff --exit-code drizzle`).
- Songbook search (`src/server/reservations/songbook.ts`) lists only songs with a PUBLISHED version, `LIMIT 20`, default order `popular_rank ASC NULLS LAST`. Chips `src/components/room/songbook-tab.tsx:19`; empty-catalog copy :173 shows only when unfiltered search returns 0.
- Contributions written by `contribute()` (`src/server/reservations/reserve.ts:45-53`): video id + optional suggestions, nothing about room or person.
- `countCatalogFailure` (`src/server/playback/coordinator.ts:83-92`) flips to UNAVAILABLE at 2 rooms; nothing ever un-flips it.
- `fetchOembed` (`src/server/youtube/oembed.ts:25`) not exported; scripts run with native type stripping (`scripts/contract/*.ts` use `postgres` + raw SQL; no `tsx`) and can't import `src/` (extensionless imports, `@/` alias).
- Runtime image copies only standalone + static + `drizzle` (`Dockerfile:27-32`); migrations run at boot (`src/instrumentation-node.ts:10-14`).
- No `ADMIN_TOKEN` in `src/env.ts`; `docs/deploy.md:41` already documents it as slice 5. `/admin` returns the app 404 today.
- Reusable: `newToken`/`hashToken`/`credentialCookieOptions` (`src/server/auth/credentials.ts`), `createTieredLimiter` + `singleton` + `clientIp`, proxy Origin check on all non-GET `/api/*` (`src/proxy.ts:11,23`), `handle`/`readJson`/`ok`/`AppError` (`src/server/http.ts`), `cleanText` (`src/server/reservations/schema.ts:10`), UI `Button`/`Input`/`Label`/`Confirm`/`ToastProvider` (`src/components/ui/`).

### Approach

1. **Seed data** `catalog/seed.json`: `[{title, artist, aliases[], categories[], popularRank?, versions: [{videoId, label, channel, isDefault}]}]`. Built by web research (song lists from music publications / karaoke charts; video IDs only from real YouTube URLs in search results). `catalog/SOURCES.md` lists the sources. Zod seed schema (`src/server/catalog/seed-schema.ts`): every category one of the seven chip strings exactly; `popularRank` set iff `categories` has "Popular"; exactly one `isDefault` version per song; `videoId` passes `isVideoId`.
2. **`pnpm catalog:verify`** (`scripts/catalog/verify.ts`, native TS, no deps, not run in CI since it needs the network): for each version, oEmbed (8 s timeout, 1 request/300 ms). 200 + title rule → `ok`; 400/401/403/404 → `rejected`; 5xx/timeout retried once then `unreachable` (not a bad id, still exit 1). Title rule: normalise both (NFKD, strip diacritics + punctuation, lowercase, collapse spaces); pass if the song title or any alias is a substring of the oEmbed title AND it contains karaoke / minus one / instrumental. Rewrites only `channel` in `seed.json` from `author_name`, writes `catalog/verify-report.json`, never deletes; the author removes failures by hand and re-runs until exit 0. A vitest test asserts every `seed.json` video id is `ok` in the committed report (guards hand-added ids).
3. **`importCatalog(db, seed)`** in `src/server/catalog/import.ts` (Drizzle; `seed` = `import seed from "../../../catalog/seed.json"`, zod-validated; `resolveJsonModule` already on, `tsconfig.json:12`). One transaction:
   - Song via shared `findOrCreateSong(tx, title, artist)` in `src/server/catalog/songs.ts`: raw `sql` `INSERT … ON CONFLICT ((lower(title)), (lower(artist))) DO UPDATE SET title = songs.title RETURNING id` (Drizzle can't target an expression index; `DO NOTHING` returns no id). Then sets that song's categories + rank from the seed.
   - Aliases only added: `ON CONFLICT (song_id, lower(alias)) DO NOTHING`.
   - Versions: new `video_id` inserts PUBLISHED `source='seed'`. Existing `source='seed'` row: update only `song_id`, `label`, `channel`; never `status`, `failure_count`, `last_failure_rooms`. Existing community row: skip + log. Import never deletes (a version dropped from the seed stays until SQL).
   - Seed `isDefault` honoured only when the song has no default row of any status/source; otherwise inserts `is_default=false`.
   - Idempotent: a second run changes nothing.
4. **Runs at server start**: `src/instrumentation-node.ts` awaits `importCatalog` after `migrateDb`, in its own try/catch that logs and never exits. Bundled with the app (the standalone image has no `postgres` package for a loose script: `.next/standalone/node_modules` holds only next/react/react-dom), so no Dockerfile change and no `pnpm catalog:import`. `CATALOG_IMPORT=off` env (default on) skips it, for the unseeded state and anyone who wants an empty songbook. Vitest calls `importCatalog` directly.
5. **Migration 0004**: `songs_title_artist_uq` on `(lower(title), lower(artist))`; unique `(song_id, lower(alias))`; partial unique `karaoke_versions (song_id) WHERE is_default`; CHECK on `catalog_contributions.status` (PENDING/APPROVED/REJECTED) + `reviewed_at`; table `admin_sessions (hash pk, expires_at)`. Safe on existing data: no `src/` code inserts songs (prod table empty); test fixtures have distinct pairs and ≤1 default.
6. **Admin** (D5 detail): `ADMIN_TOKEN` via the existing trimming `optional` helper + `.min(32)` in `env.ts` (empty → unset via `withoutEmpty`). Unset → page `notFound()`, routes 404.
   - `POST /api/admin/session` sign in: SHA-256 both sides + `timingSafeEqual`; wrong token 401 `BAD_TOKEN` (403 stays the proxy's `FORBIDDEN_ORIGIN`); tiered limit 5/min per IP + 50/min all → 429. Sets cookie `birit_admin` = `{...credentialCookieOptions(APP_URL), maxAge: 8*3600}` (D5 text said `admin`; renamed to match `birit_*`), hash stored in `admin_sessions` with `expires_at` +8 h; expired rows deleted on sign-in. `DELETE /api/admin/session` deletes the row + cookie.
   - `requireAdmin()` (once, `src/server/admin/session.ts`): cookie → hash → `admin_sessions.expires_at > now()`, else 401. Used by the page and all routes. Page with an expired/unknown cookie renders sign-in with "Your session ended. Sign in again."
   - `POST /api/admin/contributions/[id]/{approve,reject}`, `POST /api/admin/versions/[id]/restore`. All under `/api/` so the proxy Origin check applies.
   - Page `/admin` server component: signed out → token form; signed in → two lists (M9). Reads `video_metadata_cache` only (no network); no cache row → "Title unavailable · <videoId>"; thumbnail from `thumbnailUrl(videoId)`. Pending: `created_at ASC`, capped at 50, heading shows full count. Hidden: sorted by song title; a songless version shows its label.
   - `robots: noindex`; add `admin` to `robots.ts` disallow and the `X-Robots-Tag` source in `next.config.ts`.
7. **Approve** (S5-D3): locks the contribution `FOR UPDATE`, requires PENDING (else 409), takes `video_id` from the row, never the body. Form: Title/Artist prefill from `suggested_title`/`suggested_artist` only (empty if none), YouTube title shown above as reference; Label prefills from `suggested_version`, blank → "Karaoke". Title + artist required ("Add a title and an artist."). `findOrCreateSong` → insert PUBLISHED `source='community'` version. Default: auto when the song has no PUBLISHED default, else the "Make default" checkbox; either way clear `is_default` on the song's other rows first, same transaction. Video already a version → contribution APPROVED, nothing inserted. New songs have `categories='{}'`, no rank: search only, not chips. Status → APPROVED, `reviewed_at=now()`.
   - Reject: PENDING only (else 409) → REJECTED, `reviewed_at`.
8. **Restore**: requires UNAVAILABLE (else 409) → PUBLISHED, `failure_count=0`, `last_failure_rooms='[]'`.
9. **Copy**: rate limited "Too many tries. Wait a minute and try again."; toasts "Approved" / "Rejected" / "Restored"; failure "That didn't go through. Try again."; buttons disabled in flight; long titles wrap (`break-words`).
10. **Docs**: `.env.example` (`ADMIN_TOKEN`, `CATALOG_IMPORT`), `docs/deploy.md` (move `ADMIN_TOKEN` into the table; import-at-start line), `docs/api.md` (admin routes), `docs/catalog.md` (manual verification process, 5.6), `docs/report.md` slice-5 lines. `playwright.config.ts` webServer env gets a 32+ char `ADMIN_TOKEN`. `tests/helpers/db.ts` truncates `admin_sessions`; tests reset the admin limiter singleton.

Rejected: loose `.mjs` import script (no `postgres` in the runtime image); `tsx` dependency (not needed once import lives in `src/`); CLI moderation (owner chose the page, D5).

### Reuse

`credentials.ts` token/hash/cookie options; `rate-limit.ts` tiered limiter + `singleton` + `clientIp`; `http.ts` handle/readJson/ok/AppError; `cleanText`; `thumbnailUrl`/`isVideoId` (`src/lib/youtube.ts`); proxy Origin check; UI `Button`/`Input`/`Label`/`Confirm`/`ToastProvider` (mounted again on `/admin`). Import and approve share `findOrCreateSong` (`src/server/catalog/songs.ts`).

### Not doing

Data API / durations / musical keys; CSV import (JSON satisfies "CSV or JSON"); community "report wrong version"; editing or deleting published songs from `/admin` (SQL if needed); "show all"/pagination in the Songbook (S5-D4 asks); counting player-init failures toward `failure_count` (plan line ~622 said so; code doesn't, and that is safer: init failures are the TV's fault, not the video's). Follow-ups #10, #11 from slice 4 (separate `/workflow:verify follow-ups`).

### States

- Songbook (guest + host, 320/390/768/1280): populated default list (top 20 by rank), each chip filtered, search hit by title / artist / alias (e.g. "dadalhin" → Dadalhin), no results (unchanged), song with 2 versions → version sheet, one-tap reserve on default. Unseeded (`CATALOG_IMPORT=off`, empty DB): empty-catalog copy unchanged.
- `/admin` (320 + 390 + 1280): token unset → 404; signed out form; wrong token error; rate-limited error; signed in with both lists empty ("Nothing waiting."); pending list (incl. a row with no cache: "Title unavailable"); approve form (prefilled, error when title/artist empty); Reject confirm (S5-D5); row leaves list with toast; in-flight disabled; UNAVAILABLE list + Restore; session expired → sign-in with notice; Sign out.

### Mockups (slice 5, text sketch)

**M8 Admin, signed out**
```
+--------------------------------------+
| [mark] Birit admin                   |
| Admin token                          |
| [ ••••••••••••••••••••            ]  |
| [ Sign in ]                          |
| (error line: "That token didn't work.")|
+--------------------------------------+
```

**M9 Admin, signed in**
```
+--------------------------------------+
| [mark] Birit admin         [Sign out]|
| SONG SUGGESTIONS (3)                 |
| [thumb] Dadalhin - Regine (Karaoke)  |
|   Channel · suggested 2026-12-14     |
|   Suggested: Dadalhin / Regine / —   |
|   [Watch on YouTube ↗]               |
|   Title  [Dadalhin              ]    |
|   Artist [Regine Velasquez      ]    |
|   Version label [Karaoke        ]    |
|   [x] Make default version           |
|   [ Approve ]   [ Reject ]           |
|--------------------------------------|
| HIDDEN AFTER PLAYBACK ERRORS (1)     |
| [thumb] Tadhana - Up Dharma Down     |
|   Failed in 2 parties · Karaoke      |
|   [Watch on YouTube ↗]  [ Restore ]  |
+--------------------------------------+
```
Empty list → "Nothing waiting." under its heading. Rows stack single-column at every width (max-w-2xl centred at 1280). Reject: see S5-D5.

### Decisions (slice 5)

**Answered 2026-12-14 by the owner:** S5-D1 **I research + verify** · S5-D3 **Require title + artist** · S5-D5 **Inline confirm on Reject** · S5-D4 **Keep 20**. S5-D2 settled by fact (import at server start).


- **S5-D1 Who sources the video IDs.** (a) I research songs + find karaoke video URLs by web search, `catalog:verify` gates every id by oEmbed, you spot-play ~10 on the TV after deploy (recommended: brief :1813 asks for research; no ID enters without a real URL + oEmbed 200); (b) you hand me a list of songs/links.
- ~~S5-D2 How the seed reaches prod~~: settled by fact (plan-critic): a loose script can't run in the runtime image, so import is bundled and runs at server start (Approach 4).
- **S5-D3 Approving a suggestion.** (a) Admin must fill title + artist (prefilled from the guest's suggestion / YouTube title) and the version joins that song or creates it (recommended: a version with no song never shows in search, `songbook.ts` joins on songs); (b) approve as-is, songless versions allowed (invisible until edited by SQL).
- **S5-D5 Reject confirm.** Reject is permanent (the video can't be suggested again: `contribute()` `onConflictDoNothing` on unique `video_id`) and sits beside Approve at 390. (a) Existing inline `Confirm` (`src/components/ui/confirm.tsx`) on Reject (recommended); (b) no confirm + Undo toast; (c) no confirm.
- **S5-D4 Songbook default list with ~80 songs.** Search returns at most 20 (`songbook.ts` LIMIT 20). (a) Keep: default view = top 20 by `popular_rank`, chips and search reach the rest (recommended: no brief ask for "show all"; each chip holds ≤20 songs except maybe OPM); (b) raise the limit to 50 for chip-filtered views.

### Assumptions (slice 5)

- Mobile scope: Mobile-first (D4) carried; `/admin` uses `min-h-dvh`, safe-area top padding like `src/app/new/page.tsx:11`, 16px inputs, 44px targets, dark only (`DESIGN.md`).
- Catalog size ~80 (60 floor, cut order allows 50). "Popular" chip = the ~20 songs whose categories include "Popular" (each with a `popularRank`; seed schema enforces both together).
- The seed's `label` values: "Karaoke", "Karaoke (female key)", "Duet karaoke", etc., taken from the video title, never inventing a key claim.
- Admin cookie: see Approach 6.
- `ADMIN_TOKEN` min 32 chars (`openssl rand -hex 32` = 64 in `docs/deploy.md:41`).
- e2e fixtures (`e2e/queue.spec.ts`) keep inserting their own songs; dev DB may hold the seed too (locators are name-specific).
- Owner rule: no AI attribution anywhere.

### Done when (slice 5)

- `pnpm catalog:verify` exits 0 on the committed `seed.json`; report committed; vitest seed check (schema rules + every id `ok` in the report).
- `pnpm typecheck && pnpm lint && pnpm test`: import (fresh DB inserts N songs; second run zero changes; community row with a seed video id untouched; UNAVAILABLE seed version stays UNAVAILABLE after re-import; seed default skipped when a community default exists; one default per song; alias dedupe), admin auth (unset token → 404; wrong token 401; rate limit 429; cookie → session; expired → 401; sign out), approve (creates song / attaches to existing case-insensitively; existing version → no duplicate; title/artist required; non-PENDING → 409; make default when old default UNAVAILABLE), reject, restore (non-UNAVAILABLE → 409) (resets counts; a third room's single failure doesn't re-hide), unapproved never in `searchSongbook`.
- `pnpm e2e`: admin sign-in → approve a contribution made by a guest's paste → song appears in the guest's Songbook search; restore flow; axe + no overflow at 320 on `/admin`; seeded songbook renders with chips.
- `pnpm build`; docker smoke: server start imports the seed (`/api/health` 200, import count in log).
- Manual (verify): shots of every State vs `.shots/before/`.

### Skills (slice 5)

`security-review` (admin auth, timing-safe compare, cookies, CSRF via proxy; required before landing per D5), `database-migrations` + `ecc:postgres-patterns` (0004 indexes, idempotent upsert), `frontend-design:frontend-design` + `DESIGN.md` (admin page in Videoke night), `mobile-native`, `accessibility`, `e2e-testing`. Read `node_modules/next/dist/docs/01-app/` route handlers, cookies, robots, not-found, proxy, instrumentation before coding (AGENTS.md). No `.claude/skills/` in repo.

### Build notes (slice 5)

Handoff `docs/handoffs/slice-5-implementer.md`. Seed: 84 songs, 93 versions (OPM 48, English 36, Tito & Tita 23, Popular 20, Birit 16, Duets 10, Christmas 9); `pnpm catalog:verify` 93 ok / 0 not ok on 2026-12-14. Checks at build: typecheck, lint, 251 vitest, 14 e2e, build. Main-session fix: import no longer aborts when a seed default moves onto a song that already has a default. Seed artist choices to eyeball: Ang Pasko Ay Sumapit = Traditional; Bakit Ngayon Ka Lang = Freestyle feat. Pops Fernandez; Hanggang Ngayon = Ogie Alcasid & Regine Velasquez. Popular rank order is editorial judgement.

Verify 2026-12-14: checker ALL PASS (typecheck, lint, 251 vitest, 14 e2e, build, no drizzle drift, docker smoke health 200 + import log); reviewer (opus) SHIPPABLE incl. D5 security checklist (fix-in-loop: reuse `isUuid`; SOURCES.md rule wording); contract `docs/contracts/slice-5-admin.md` + `scripts/contract/admin.ts` 30/32 → F1 (approve without `label` → 422) and F2 (`POST /api/admin/session` parsed body before the admin-off 404) fixed, rerun 32/32; QA SHIPPABLE; UI critic SHIPPABLE after one fix-in-loop round (songbook meta line wraps and keeps "· N versions" whole, /admin date/id/separators nowrap, all-empty "Suggested" line hidden, approve error marks empty fields, /admin headings jeepney like Songbook; hidden-row separator fixed after the reshoot). Follow-ups `.shots/follow-ups.md` #13–17. Follow-up pass 2026-12-14: #13 (server start deletes all `admin_sessions`, so a rotated token's sessions die; owner signs in again after each deploy) and #15 (test: hidden default drops out of songbook versions, no default → [+] opens the version sheet) done; 252 vitest, 14 e2e, admin contract 31/31 + NA1 green; #14, #16, #17 open.
Follow-up pass 2 2026-12-14 (branch `fix/follow-ups-10-17`): slice-4 #10 (handle() counts in-flight requests; shutdown waits for them and streams, 5 s cap) and #11 (inline role=alert error inside Party settings / Menu sheets, cleared on close); slice-5 #14 (Songbook re-asks on visibility/focus return), #16 (measured: only version-sheet checked radio failed at 2.96:1 → `accent-magenta-ink`, now 6.37:1), #17 (owner: match the Songbook; check icon on /admin success toasts) done. Checks ALL PASS (253 vitest, 14 e2e, build, shutdown-check); reviewer re-check SHIPPABLE (fix-in-loop: clear sheet error on close); QA re-check SHIPPABLE; UI critic re-check SHIPPABLE. No follow-ups open.

### You need to do (slice 5)

- [ ] Set `ADMIN_TOKEN` (`openssl rand -hex 32`) in Coolify env.
- [ ] After deploy: spot-play ~10 seeded songs on the TV (list in `docs/catalog.md`).
- [ ] Carried: confirm `pg_trgm` allowed on Coolify Postgres; slice 3 real-device smoke; `docs/qa-checklist.md` on real devices.
