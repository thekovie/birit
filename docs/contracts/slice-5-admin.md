# Slice 5 golden contract: admin moderation (sign-in, approve, reject, restore) and the songbook it feeds

Derived from the spec, not the code or the diff. Sources: `docs/plans/mvp.md` "Slice 5" (Ask ledger 5.1-5.11, Approach 3-9, States, Decisions S5-D3 / S5-D5, Done when) and the "D5 detail (admin page, slice 5)" paragraph; `docs/brief.md` Songbook addendum (acceptance criteria ~1985-1992, :1927, :1963). `docs/api.md` was written from the code, so it is only a lead: every expectation that rests on api.md alone is marked "api.md lead". Route files were not read; `src/server/db/schema.ts` was read only to seed rows. Slice 1-4 conventions (envelope `{error:{code,message[,details]}}`, same-origin check on non-GET `/api/*` answered `403 FORBIDDEN_ORIGIN` by the proxy, client address from `X-Forwarded-For`) carry over from `slice-1-rooms.md`.

Last run: 30/31 pass with the token (AP2 fails, F1); NA1 fails (F2). Suite: `scripts/contract/admin.ts` (31 scenarios with ADMIN_TOKEN set, plus `NA1` for a server without it). No awaited event streams exist on these routes; every request has a 15 s deadline whose error names the scenario, every scenario 90 s (RL2 180 s).

## Run it

```
# 0. one-time: a database for this suite (name must end in _contract); the app migrates and imports the seed at start
docker compose up -d db
docker exec birit-db-1 psql -U birit -d postgres -c 'CREATE DATABASE birit_admin_contract'
# 1. oEmbed stand-in on :3141
OEMBED_STUB_PORT=3141 node scripts/contract/oembed-stub.mjs &
# 2. dev server WITH the token on :3150, default rate limits, fresh process (limiter state is in memory), log to a file for LG1
export ADMIN_TOKEN=$(openssl rand -hex 32)
DATABASE_URL=postgres://birit@localhost:5434/birit_admin_contract APP_URL=http://localhost:3150 TURNSTILE_SITE_KEY= TURNSTILE_SECRET_KEY= \
  OEMBED_URL=http://localhost:3141/oembed ADMIN_TOKEN=$ADMIN_TOKEN CATALOG_IMPORT=on PORT=3150 pnpm dev -p 3150 > /tmp/birit-admin.log 2>&1 &
# 3. the suite (about 4 minutes: sign-in attempts are paced under the 50-a-minute global limit, RL2 waits a minute for recovery)
CONTRACT_ADMIN_TOKEN=$ADMIN_TOKEN CONTRACT_SERVER_LOG=/tmp/birit-admin.log timeout 600 node scripts/contract/admin.ts
CONTRACT_ADMIN_TOKEN=$ADMIN_TOKEN timeout 120 node scripts/contract/admin.ts --only AP1        # one scenario; --only AP* a family; --only AP1,RS1 a list
# 4. stop that server, start the SAME database WITHOUT the token (two `next dev` cannot share the repo), run the 404 scenario
DATABASE_URL=... APP_URL=http://localhost:3151 ADMIN_TOKEN= CATALOG_IMPORT=off PORT=3151 pnpm dev -p 3151 &
CONTRACT_BASE_URL=http://localhost:3151 timeout 120 node scripts/contract/admin.ts --no-admin
```

Exit 0 all pass, 1 any fail, 2 setup problem. A `timeout` exit of 124 is a FAIL; never retry with a longer timeout. Defaults: `CONTRACT_BASE_URL=http://localhost:3150`, `CONTRACT_DATABASE_URL=postgres://birit@localhost:5434/birit_admin_contract`, `CONTRACT_OEMBED_STUB=http://localhost:3141`. The suite never truncates: it adds rows tagged `ZZAC<run>` / video ids starting `ZZAC`, rooms it created and sessions it created, and deletes exactly those at the end (also on a crash in a scenario). The seeded catalog is read (AP3, SB2) and never written.

## Spec disagreements and judgement calls

| Point | Sources | Treatment |
|---|---|---|
| Status of "title/artist missing" | task brief: 400; api.md: 422 `INVALID` "Add a title and an artist."; plan Approach 7 gives only the copy | 400 or 422 accepted, envelope required. Message "Add a title and an artist." asserted for empty title / whitespace artist (api.md lead + plan copy). |
| Is `label` optional on approve | task brief `label?` and plan Approach 7 ("blank -> Karaoke"); api.md body lists `label` with no `?` | Blank/whitespace label asserted to become "Karaoke" (AP2, passes). **Omitted** label asserted to become "Karaoke" too (brief `label?`); the build answers 422 (claimed follow-up F1). Every other scenario sends an explicit label so one failure cannot mask the others. |
| Cookie name | D5 detail says `admin`; Approach 6 renames it `birit_admin` ("to match `birit_*`") | `birit_admin` (Approach 6 is later and explicit). |
| "5 tries a minute per address" | Approach 6, api.md | Attempts 1-5 from one address are 401, the 6th is 429 (also with the right token). |
| `Secure` attribute | Approach 6: `credentialCookieOptions(APP_URL)` | Secure iff the app address is https; the suite runs on http. |
| Unknown / malformed id | slice-1 J6 convention, api.md `404 NOT_FOUND` | 404 for unknown and non-uuid ids (after auth: unauthenticated calls get 401 whatever the id). |
| Restore of a songless version | plan Approach 7/9 allow songless versions ("a songless version shows its label") | 200, asserted (RS1). |
| `X-Robots-Tag` + meta | Approach 6: `robots: noindex` and the `X-Robots-Tag` source in next.config | Both asserted (PG1), plus `Disallow: /admin` in robots.txt. |

## POST /api/admin/session, DELETE /api/admin/session

| ID | Scenario | Expected | Side effects | Source |
|---|---|---|---|---|
| SI1 | Right token | 200 `{data:{signedIn:true}}` (api.md lead); `Set-Cookie birit_admin` HttpOnly, SameSite Lax/Strict, Path=/, Max-Age 28680-28800, no Secure on http; value >= 32 chars; ADMIN_TOKEN never in body or cookie; cookie works on a route (unknown id = 404) | one `admin_sessions` row, stored value is not the cookie value, `expires_at` about now + 8 h | D5 detail, Approach 6 |
| SI2 | Empty, one char flipped, one short, 31-char prefix, token + "x", upper-cased, 32 spaces, "f"x64, 10 kB | 401 `BAD_TOKEN` envelope (10 kB: 400/401/413/422); no cookie | no row | Approach 6 ("wrong token 401 BAD_TOKEN"), D5 |
| SI3 | No body, `{}`, token null / number / array / object / boolean, wrong field, malformed JSON, `[]`, JSON string, empty body, 200 kB | 400/401/413/415/422 envelope, never 5xx, no cookie | no row | brief s18 convention, security.md input validation |
| SI4 | Origin none / foreign / `null` / suffix lookalike / other port on sign-in and on DELETE | 403 `FORBIDDEN_ORIGIN`; no cookie; the live session is not ended by a refused DELETE | row count unchanged | Approach 6 ("403 stays the proxy's FORBIDDEN_ORIGIN"), D5 ("Origin check on mutations") |
| SI5 | Sign out (DELETE) with a second session open | 200; cookie cleared (Max-Age=0 / expired / empty); old cookie then 401 on approve / reject / restore and the contribution stays PENDING; other session still works; sign-out with no cookie or twice: 200 or 401, never 5xx | that row deleted, other row kept | Approach 6 ("DELETE ... deletes the row + cookie"), task brief ("sign out invalidates the session") |
| SI6 | Expired session; random hex; the stored hash used as cookie; the ADMIN_TOKEN used as cookie; empty; SQL junk; right value under another cookie name; no cookie | 401 `UNAUTHORIZED` (code api.md lead) envelope on approve, reject, restore; unauthenticated call for an unknown or malformed id is 401, not 404 | fingerprint (song, version, contribution counts, the two rows) unchanged | Approach 6 (`requireAdmin`: cookie -> hash -> `expires_at > now()`, else 401) |
| SI7 | An expired row exists, then anyone signs in | expired rows deleted | no row with `expires_at < now()` remains | Approach 6 ("expired rows deleted on sign-in") |
| RL1 | 6 wrong attempts from one address in a minute, then the right token from it, then another address | 1-5: 401; 6: 429 `RATE_LIMITED` with "Too many tries. Wait a minute and try again."; right token from the limited address 429, no cookie; another address signs in | none for refused | Approach 6 (5/min per IP), Approach 9 copy |
| RL2 | Up to 70 wrong attempts from distinct addresses | 401 until a 429 `RATE_LIMITED`; then the right token from a fresh address is 429 too; after 65 s sign-in works again | none while limited | Approach 6 (50/min for everyone) |
| NA1 | Server started WITHOUT `ADMIN_TOKEN` (`--no-admin`) | `GET /admin` 404 with no admin UI; POST/DELETE session (also with no body, `{}`, malformed JSON, a numeric token), approve (also no body, `{}`, malformed JSON, malformed id), reject, restore all 404, with and without a cookie, with a 64-char token, 8 repeated attempts (never 401, 422 or 429); no cookie; no session row; a cross-origin POST still gets the proxy's 403. **Fails (F2):** POST session with a missing/invalid body answers 400/422 | no `admin_sessions` row | D5 ("unset = admin disabled, 404"), Approach 6 |

Unit-covered, not run here: an `ADMIN_TOKEN` shorter than 32 characters failing server start (needs a process start with a bad env; plan Approach 6 `.min(32)`).

## Moderation routes: access control

| ID | Scenario | Expected | Side effects | Source |
|---|---|---|---|---|
| AC1 | Valid admin cookie, Origin none / foreign / null / lookalike / other port on approve, reject, restore | 403 `FORBIDDEN_ORIGIN` each | fingerprint unchanged | Approach 6 ("All under /api/ so the proxy Origin check applies") |
| AC2 | A room host cookie, a guest cookie, the host's token planted under `birit_admin` | 401 on all three routes | unchanged | D5 ("issues an HttpOnly admin cookie"), brief s18 role enforcement |
| SI6 | (see above) the cookie matrix on the three routes | 401 | unchanged | |

## POST /api/admin/contributions/[id]/approve

| ID | Scenario | Expected | Side effects | Source |
|---|---|---|---|---|
| AP1 | PENDING contribution; body `{title, artist, label}` plus junk `videoId` / `songId` | 200 `{data:{created:true}}` (api.md lead). Guest search by title and by artist finds the song with the version (label, `isDefault:true`); not in any of the 7 chips | one new song (given title/artist, categories `{}`, no rank); one version PUBLISHED, source `community`, default, `video_id` from the contribution row (body ids ignored); contribution APPROVED + `reviewed_at` | Approach 7, S5-D3, brief :1988-1990 |
| AP2 | Missing / empty / whitespace / wrong-type title or artist, `{}`, malformed JSON, no body | 400 or 422 envelope; "Add a title and an artist." for empty title and whitespace artist | nothing changed | S5-D3 ("Require title + artist"), Approach 7 |
| AP2 | Label blank or whitespace -> "Karaoke"; label omitted -> "Karaoke" | 200, version label "Karaoke" | | Approach 7, task brief `label?` (omitted: **fails**, F1) |
| AP3 | Title UPPER-cased, artist lower-cased of a seeded song; swapped casing on a fixture song | 200; no new song, version attached to the existing song as PUBLISHED community non-default; seed default kept; seed spelling, categories, rank untouched; songbook shows one entry for the song with the new version | no duplicate `(lower(title), lower(artist))` | Approach 3/7 (`findOrCreateSong`), 5.7, brief :1988 |
| AP4 | The contribution's video is already a version; body has a new title/artist and `makeDefault:true` | 200 `{created:false}` (api.md lead) | contribution APPROVED + `reviewed_at`; no song, no version added; existing version untouched | Approach 7 ("Video already a version -> APPROVED, nothing inserted"), 5.10 |
| AP5 | Approve twice; approve after reject; reject after approve; unknown uuid; `not-a-uuid`, `123`, traversal and SQL-ish ids | 409 `ALREADY_REVIEWED` (code api.md lead); 404 `NOT_FOUND` for the id cases | repeats change nothing | Approach 7 ("requires PENDING (else 409)") |
| AP5 | 5 parallel approves; approve racing reject | exactly one 200 and four 409; approve vs reject: one winner, end state consistent (APPROVED with a version or REJECTED without) | exactly one song and one version | Approach 7 ("locks the contribution FOR UPDATE") |
| AP6 | Song whose default is UNAVAILABLE; approve without `makeDefault` | 200 | new version default, old default's flag cleared, old stays UNAVAILABLE with its counts, exactly one default | Approach 7 ("auto when the song has no PUBLISHED default"; clear others first), task brief |
| AP7 | Song with a PUBLISHED default; `makeDefault` absent / false / true / `"yes"` | absent/false: default kept; true: new version default, old cleared, songbook marks the new one; `"yes"`: never 5xx | one default always | Approach 7, D5 ("make default (on approve)") |
| AP8 | Two contributions approved in parallel for the same new song (second with other casing) | both 200 | one song, two versions, one default | Approach 3 (expression-index upsert) |

## POST /api/admin/contributions/[id]/reject

| ID | Scenario | Expected | Side effects | Source |
|---|---|---|---|---|
| RJ1 | Reject a PENDING suggestion; the same video is then pasted again with `contribute` from a room | 200; the suggested title is not a song in the songbook; the guest can still reserve the video (private); nothing becomes a version | contribution REJECTED + `reviewed_at`; no song or version; no new contribution row, hints not overwritten; one row for the video | Approach 7, S5-D5 ("video can't be suggested again"), brief :1988-1990 |
| RJ2 | Reject twice; reject an APPROVED one; unknown / malformed id; 4 parallel; 20 kB junk body | 409 `ALREADY_REVIEWED`; 404 `NOT_FOUND`; parallel: one 200 and three 409; never 5xx | unchanged | Approach 7 |

## POST /api/admin/versions/[id]/restore

| ID | Scenario | Expected | Side effects | Source |
|---|---|---|---|---|
| RS1 | UNAVAILABLE default seed version with `failure_count 2`, rooms `[a,b]` | 200; songbook shows it again | status PUBLISHED, `failure_count 0`, `last_failure_rooms []`; `is_default`, song, label, source, video unchanged | Approach 8, 5.9, brief :1963 |
| RS1 | Restore again; a PUBLISHED version; a PENDING-status version; unknown / malformed id; a songless UNAVAILABLE version; 4 parallel | 409 `NOT_UNAVAILABLE` (code api.md lead) and counts of the PUBLISHED one not reset; PENDING stays PENDING; 404; songless 200; parallel one 200 + three 409 | | Approach 8 ("requires UNAVAILABLE, else 409") |

Not covered: "a third room's single failure does not re-hide a restored version" (needs the stage failure path of slice 3; vitest-covered per Done when).

## The songbook, contributions and the page (indirect)

| ID | Scenario | Expected | Source |
|---|---|---|---|
| SB1 | PENDING and REJECTED contributions, plus a song with PUBLISHED, UNAVAILABLE and PENDING-status versions | No song carries a pending/rejected suggestion's title, artist or video; only the PUBLISHED version of the song is listed | brief :1990 ("Unapproved contributions do not appear in the public songbook"), api.md songbook lead |
| SB2 | Seeded catalog in the contract database | A seeded song is found by title; chip Popular lists 1-20 songs; no duplicate `(lower(title), lower(artist))` anywhere; no song with two defaults | 5.1, 5.7, 5.10, Approach 5 |
| CT1 | Guest reserves a pasted video with `contribute`; another room suggests the same video | 201; one PENDING contribution with exactly the hints; table columns are only `id, video_id, suggested_*, status, created_at, reviewed_at`; the row contains no room id, person id, name or code; second suggestion creates nothing and keeps the first hints; not in the songbook | 5.8, 5.11, brief :1927 |
| PG1 | `GET /admin` signed out; expired cookie; unknown cookie | 200 with the token form, no pending data, no "session ended" notice without a cookie; `X-Robots-Tag` noindex and robots meta noindex; expired or unknown cookie shows "Your session ended. Sign in again."; `robots.txt` has `Disallow: /admin` | Approach 6 |
| PG2 | `GET /admin` signed in with a pending suggestion (no cache row), a room's suggestion and an UNAVAILABLE version | Pending video id listed; "Title unavailable"; suggestions heading; hidden version listed with its song title; none of the room id, person id, host name, guest name, room code, room name appears; noindex; after Restore the version leaves the list, after Reject the suggestion leaves | Approach 6, 5.11 |
| PG3 | 53 pending suggestions dated 2001 | The 50 oldest are listed, the 3 newest are not; heading shows the full pending count | Approach 6 ("created_at ASC, capped at 50, heading shows full count") |
| PG4 | Sign out, then load `/admin` with the old cookie | Sign-in form, no lists | Approach 6 |
| LG1 | Server log after the run (needs `CONTRACT_SERVER_LOG`) | Neither the ADMIN_TOKEN, nor any session cookie value, nor any stored session hash appears | security.md (no secrets in logs) |
| X1 | Every error response of the run | `{error:{code,message[,details]}}` on `/api/*`; no 5xx; no internals or token | slice-1 X1 |

Not covered here: import rules (idempotent second run, community rows untouched, UNAVAILABLE seed version kept, default skipped when another default exists: observed once, the second server start logged `versionsAdded:0, versionsUpdated:0`), seed schema, `catalog:verify`, UI states and layout at 320/390/1280, the browser Sign-in / Reject confirm interaction, `pnpm e2e`.

## Claimed follow-ups from the last run

| # | Endpoint | Scenario | Expected (source) | Actual | Repro |
|---|---|---|---|---|---|
| F1 | POST /api/admin/contributions/[id]/approve | AP2: body without `label` | 200, version label "Karaoke" (task brief `label?`; plan Approach 7 "blank -> Karaoke"; api.md lists label without `?`: sources disagree) | 422 `INVALID` "Invalid input: expected string, received undefined". Blank label already works; the form always sends one, so no user path today | `CONTRACT_ADMIN_TOKEN=$ADMIN_TOKEN timeout 120 node scripts/contract/admin.ts --only AP2` |
| F2 | POST /api/admin/session with `ADMIN_TOKEN` unset | NA1: no body, `{}`, malformed JSON, numeric token | 404 (D5 "unset = admin disabled, 404"; Approach 6 "Unset -> page notFound(), routes 404") | 422 `INVALID` / 400 `BAD_JSON` (body is validated before the feature check; approve / reject / restore / page do answer 404). Tells a scanner the admin API exists | `CONTRACT_BASE_URL=<server without ADMIN_TOKEN> timeout 120 node scripts/contract/admin.ts --no-admin` |
