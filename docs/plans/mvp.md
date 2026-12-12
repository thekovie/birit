# MVP plan: Filipino-first in-person karaoke app (working name "Birit")

Brief, verbatim: [`docs/brief.md`](../brief.md) (main brief + Songbook addendum). Deadline: **Tue 2026-12-15**. Today: Sat 2026-12-12.
Folder `/Users/kovie/Documents/GitHubRepos/birit` is provisional and gets renamed if the name decision changes (no git history yet).

The MVP is five slices. Each slice is one session (`/workflow:kickoff slice N of docs/plans/mvp.md`).

| Slice | Scope | Status |
|---|---|---|
| 1 | Foundation: scaffold from salo's core, schema, rooms, sessions, realtime, YouTube URL normaliser, design tokens, brand, embed PoC | landed (PR #1) |
| 2 | Reservations, queue engine (fair + FIFO), host overrides, songbook search + UI, metadata (oEmbed) | landed (PR pending) |
| 3 | Stage: pairing, IFrame player, playback state machine, commands + acks, auto-progression, failure handling, idle/transition/intermission/error screens | planned |
| 4 | Host control center, guest management/approval/locking/removal, recovery codes, PWA, Docker/CI, e2e, security + a11y + visual review | planned |
| 5 | Seed catalog: 60–100 songs with oEmbed-verified karaoke video IDs, import script, contribution moderation | planned (can run in parallel with 2–4) |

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
| 40 | Addendum: "Support importing and updating catalog entries through CSV or JSON seed files… idempotent… must not overwrite community contributions" | `catalog/seed.json` + `pnpm catalog:import` upsert by `video_id`, `source='seed'` rows only | 5 | planned |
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

     Only 100/101/150 from a stage that actually loaded that reservation count toward catalog `failure_count`; UNAVAILABLE is a soft hide `catalog:review` can undo.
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

D5 detail (admin page, slice 5): `/admin` sign-in with `ADMIN_TOKEN` env (unset = admin disabled, 404), timing-safe compare, tiered rate limit, issues an HttpOnly `admin` cookie (8 h) stored hashed; Origin check on mutations; lists pending contributions + UNAVAILABLE versions with approve / reject / restore / set default; noindex. Security review covers it before landing.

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

Status: landed (PR pending)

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
