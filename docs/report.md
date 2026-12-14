# Implementation report

Status as of 2026-12-13. The MVP plan is [plans/mvp.md](plans/mvp.md). The brief is [brief.md](brief.md).

## Status

- Slices 1 to 3 are landed. Each landed as a PR (#1 to #3) and went through a verify round.
- Slice 4 (host control center, guest management, PWA, ops, journey test, docs) is built and verified.
- Slice 5 (seed catalog, import at start, `/admin` moderation) is built; verification pending.
- The MVP is not yet declared complete. The real-device checks in [qa-checklist.md](qa-checklist.md) are not done.

## Slices

| Slice | Scope | Status | Verify and checks |
|---|---|---|---|
| 1 | Foundation: scaffold, schema, rooms, sessions, realtime, YouTube link parsing, design tokens, brand, embed proof of concept | Landed (PR #1) | Verified 2026-12-12. Contract suite 56 of 56. Reviewer, QA, and UI critic SHIPPABLE. Build checks: typecheck, lint, 85 vitest, 3 e2e. |
| 2 | Reservations, queue (fair and FIFO), host overrides, songbook search, link metadata | Landed (PR #2) | Verified 2026-12-13. Contract suite 68 of 68. Reviewer, QA, and UI critic SHIPPABLE after one blocker round. |
| 3 | Stage: pairing, player, playback state machine, commands and acks, progression, failures, idle, transition, break, error screens | Landed (PR #3) | Verified 2026-12-13. Contract suite 59 of 59. Slice 2 suite still 68 of 68. Build checks: 165 vitest, 7 e2e. |
| 4 | Host control center, guest management, PWA, Docker and CI, journey test, security, accessibility, docs | Verified | Build checks: 214 vitest, 12 e2e. |
| 5 | Seed catalog of 60 to 100 songs, import at server start, contribution moderation on `/admin` | Built | Not yet verified. |

### Slice 1 build notes

- Built: create a party, join by code, recovery codes, invite link and QR, realtime event stream, link parsing, design tokens, brand, and a stage proof of concept.
- Owner extras kept: host Approve button, a 200-person room cap, the recovery code kept on the device for the menu, landing copy, and a not-found page.
- Reverted: a robots rule that blocked /i/ links, which would break link previews.
- Not verified: real YouTube playback on /stage-poc.

### Slice 2 build notes

- Built: reservations with fair and FIFO order, host Play next, Move up and down, Defer singer, Reset to rotation, and a queue mode switch.
- Built: songbook search (trigram match on title, artist, and aliases), "Reserved tonight", a version picker, and a songbook that starts empty until the seed catalog is imported (slice 5).
- Built: link check with plain-words errors, duplicate warning with "Reserve anyway", and an opt-in contribution that stays unpublished.
- Built: a phoneless singer added by the host.
- A migration needs pg_trgm. See the QA checklist.

### Slice 3 build notes

- Built: a 6-digit stage pairing code (10 minutes, one live code per room), a stage cookie separate from the host cookie, and a start screen.
- Built: a playback state machine on one row per room. Commands carry an id, and the stage acks them.
- Built: automatic progression, a stage lease with a sweeper, and failure handling. Permanent codes wait for a new video. Code 5 and timeouts get one reload.
- Built: a minimal break. The host takes a break, the current song finishes, and Resume calls the next singer.
- Built: the stage screens (idle with QR, transition, playback, error card, break, replaced, closed) and the host's Now-singing card.
- Not verified: real YouTube playback on the HTTPS origin. Error 153 is unverified.

### Slice 4 build notes

- Host: Guests tab (approve, reject, remove, search, lock), Party settings (taking requests, approval, songs per person, turn order, clear queue), Menu (disconnect stage, host recovery code, end party), Up next on host Home.
- Guests: rejected and party-ended screens that survive a reload; stage "Disconnected by the host" screen.
- Routes: participants/[pid]/reject, settings, lock, unlock, close, stage/disconnect, queue/clear (see [api.md](api.md)).
- PWA: service worker with an offline page; caches only static assets and the /new shell, never API calls or YouTube.
- Ops: compose `app` profile, GitHub Actions CI, graceful shutdown on SIGTERM, one JSON log line per API write.
- Fixes folded in: stuck "Stage not responding", stage reviving an expired room, pause undone by a late "playing" report, toast announcements, one primary button on host Home, Drop button wrap at 320px.

## Owner decisions

| ID | Topic | Answer |
|---|---|---|
| Owner rule | AI attribution | No AI-tool attribution anywhere: commits, PR text, docs, code, metadata (2026-12-12). |
| D1 | Name | Birit |
| D2 | Stack | The salo core: Next 16, Drizzle, SSE, POST acks. Vite, Fastify, and Socket.IO were rejected. |
| D3 | Look | Videoke night |
| D4 | Mobile scope | Mobile-first |
| D5 | Moderation surface | Admin web page behind ADMIN_TOKEN (slice 5) |
| D6 | Repo | Public repo. Work goes dev to main. |
| D7 | Late arrivals in fair rotation | Newcomers land at the end of the current round |
| D8 | Defer a singer | Build now |
| D9 | Regenerate invite | Rotate the code and the token. The Remove confirm offers "Also make a new invite code". |
| D10 | Who is singing | Hosts reserve for anyone, including a singer without a phone. Guests reserve only for themselves. |
| D11 | Songbook reservation | One tap with Undo for songbook songs. Confirm for pasted links. |
| S3-D1 | Where playback controls live | The Now-singing card on Home |
| S3-D2 | Break | Build a minimal break now |
| S3-D3 | Where the "video failed" notice shows | A strip under the header on every tab |
| S3-D4 | /stage-poc | Keep until the owner's HTTPS smoke test passes, then delete |
| S4-D1 | Host layout | Guests tab, Settings in the Menu, no quick-action row |
| S4-D2 | Reject | A rejected screen; the Reject confirm offers "Also make a new invite code" |
| S4-D3 | Close party | Sets the room to closed. Data is kept 7 days. |
| S4-D4 | Service worker | Build it now. First to cut if behind. |
| S4-D5 | Follow-ups | Fold in #1, #4, #5, #6, #7, #8. Skip #2. |
| S4-D6 | Session shape | One slice, one PR |

## Tests

| Check | Result |
|---|---|
| Vitest (unit and database tests) | 214 tests |
| Playwright e2e | 12 tests |
| Contract suite, slice 1 | 56 of 56 |
| Contract suite, slice 2 | 68 of 68 |
| Contract suite, slice 3 | 59 of 59 |

The contract suites are scripts in scripts/contract/. Each runs against a dev server and a separate database named birit_contract.

## Known limitations

- **Single instance.** The event hub, presence, stream caps, and rate limits live in memory in one app instance. A restart clears presence and rate-limit counts.
- **Real YouTube playback on the TV is not verified.** The stage has only been checked with a mocked player. Error 153 has not been seen on the real origin.
- **Autoplay.** When autoplay is blocked, the stage shows "Tap to start" and the host sees "Stage needs a tap".
- **No co-host.** The brief lists it as P1. It is not built.
- **Songbook is empty** until slice 5. Guests can still reserve with a pasted link.
- **Guest playback controls are not built.** The setting is stored as off.
- **Some settings have no screen.** autoAdvance, guestPlayback, and countdownS are stored but not editable.
- **Announced singer is pinned when called** (the transition screen), not when playback starts.
- **YouTube limits.** oEmbed confirms a video exists, not that it can play. A video can pass the link check and still fail on the stage. Duration is not shown unless a Data API key is set (optional, unset by default).
- **Copy is English**, with light Filipino phrases.

## Security considerations

- No accounts: every phone holds a per-room HttpOnly cookie; tokens are stored as SHA-256 hashes. Display names are never used for identity.
- Room codes only reach the join page; host, guest, stage, and recovery credentials are separate. Removing or rejecting someone revokes their cookie and recovery code; the host can rotate the invite code.
- Every write checks Origin, validates its body with zod (8 KiB cap), and is rate limited. Strangers get 404, not 403.
- CSP with a per-request nonce; YouTube frames and scripts are allowed only on /stage.
- Request logs never include bodies, cookies, codes, or tokens.

## Deployment status

Not deployed by the agent. The owner deploys to Coolify by following [deploy.md](deploy.md). Production Postgres must allow `CREATE EXTENSION pg_trgm`.

## Post-MVP recommendations

Start with the owner's real-device checks in [qa-checklist.md](qa-checklist.md), then the items below.

Brief §20 P1 items:

| Item | Status |
|---|---|
| Co-host permissions | Not built |
| Assisted reservations for non-phone users | Built in slice 2 (a singer without a phone) |
| Configurable transition countdown | Stored. No screen. |
| Intermission mode | Minimal break built (slice 3). The fuller intermission is not. |
| Singer defer controls | Built in slice 2 |
| Estimated waiting time | Not built |
| Session ending time | Not built |
| Last-call mode | Not built |
| In-app turn notifications | Not built. The "Your turn" card exists. |
| PWA installation | Built (slice 4) |
| Additional stage layout options | Not built |

Brief "Deferred until after Tuesday" items still not built: YouTube search, traditional song numbers, permanent accounts, personal favorites, cross-session history, push notifications, duet invitations, audience reactions, singing scores, pitch detection, key and tempo adjustment, remote karaoke, native or smart TV apps, and other media providers.

Brief §19, not P0: register the installed app as a share target, so a video can be sent from YouTube's Share menu.

## Performance (brief §22)

Measured means the number came from a test in this repo.

| Metric | Target | Status | Result |
|---|---|---|---|
| Room creation | Under 30 seconds for the user | Not measured | None |
| Guest joining | Under 15 seconds for the user | Not measured | None |
| Reservation submission | Minimal interaction after obtaining a link | Not measured | None |
| Queue synchronization | Under 1 second on a healthy connection | Measured | Localhost in e2e, not field-tested. Median 30 ms, p95 37 ms, host action to guest page update, 10 samples. |
| Lost reservations after reconnect | Zero | Not measured | Reconnect cases are functional tests, not timed. |
| Unauthorized playback commands | Zero | Not measured | Permission cases are functional tests. |
| Mandatory guest accounts | None | Not measured | Joining needs a code and a name; no account step exists. |
| Mandatory installation | None | Not measured | Runs in the browser; install is optional. |
| Application-hosted video streaming | None | Not measured | Video plays in YouTube's embedded player; the app does not proxy media. |
