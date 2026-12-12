# Slice 2 golden contract: reservations, queue engine, host overrides, songbook, video-check

Derived from the spec, not the code. Sources: `docs/plans/mvp.md` (Approach item 1, Slice 2: Ask ledger, Approach, Review fixes (binding), Decisions, Assumptions, Done-when) and `docs/brief.md` (s5.2 line 186, s8 line 442, s9 line 493, Songbook addendum lines 1796-1995). Route files were read only for URLs, request bodies and response shapes (the handoff `docs/handoffs/slice-2-backend.md` has none). Slice 1 conventions (envelope `{error:{code,message}}`, `Idempotency-Key` + `Origin` on POST, cookie `birit_r_<roomId>`) are carried from `docs/contracts/slice-1-rooms.md`.

Suite: `/Users/kovie/Documents/GitHubRepos/birit/scripts/contract/queue.ts` (68 scenarios, about 900 checks) plus the oEmbed stand-in `/Users/kovie/Documents/GitHubRepos/birit/scripts/contract/oembed-stub.mjs`.

## Run it

```
# 0. database up, birit_contract exists (same as slice 1)
docker compose up -d db
# 1. oEmbed stand-in on :3131 (superset of e2e/support/oembed-stub.mjs: gone->404, plus invalid->400, embedoff->403, authz->401, boom->500, slow->hangs; logs every request at /__hits)
OEMBED_STUB_PORT=3131 node scripts/contract/oembed-stub.mjs &
# 2. dev server on :3130 against birit_contract, oEmbed pointed at the stand-in, party-sized room limits (the suite makes ~120 rooms per run; the default tiered cap of 300/hour is hit on the third run)
DATABASE_URL=postgres://birit@localhost:5434/birit_contract APP_URL=http://localhost:3130 TURNSTILE_SITE_KEY= TURNSTILE_SECRET_KEY= \
  OEMBED_URL=http://localhost:3131/oembed NEW_ROOMS_PER_HOUR=1000 JOINS_PER_10_MIN=1000 PORT=3130 pnpm dev -p 3130 &
# 3. the suite (from a clean seed: it truncates rooms and the catalog tables, then inserts the fixture catalog)
timeout 300 node scripts/contract/queue.ts
timeout 120 node scripts/contract/queue.ts --only R5      # one scenario; --only R* for a family
```

Leave `video-check` (20/min) and songbook (60/min) per-person limits at their defaults: scenarios V6/V7 prove them. Exit 0 all pass, 1 any fail, 2 setup problem (no schema, app or stub unreachable); `timeout` exit 124 is a failure, never retried longer. Each request has a 20 s deadline, each SSE wait a 15 s deadline naming the scenario (E1), each scenario 60 s. The suite does not wait on anything else.

Fixtures: songs Tadhana (2 PUBLISHED versions + 1 UNAVAILABLE), Halik (alias "Kiss"), 214, Pasko Na Naman (christmas), 25 "Limitsong NN", Hidden Gem (only a PENDING version), Withdrawn Anthem (only UNAVAILABLE). No-playback states (COMPLETED, PLAYING, SKIPPED, NEEDS_REPLACEMENT, STAGE credentials) are inserted straight into `birit_contract`. Room settings that have no route yet (`reservationsOpen`, `maxPending`) and room status LOCKED/CLOSED are set by SQL.

Labels in the tables: A..G are the brief's songs (Miguel A B C, Kovie D E, Rafa F, JD G). "4xx" = any 400-499 (spec does not fix the status); numbers are exact and come from the spec.

## POST /api/rooms/[id]/reservations

| ID | Scenario | Expected | Side effects | Source |
|---|---|---|---|---|
| R1 | Guest `{videoId}` | 201 `{data:{id,position:1,performerId=self}}` | row PENDING, requester=performer, title/channel from oEmbed, thumbnail `https://i.ytimg.com/vi/<id>/mqdefault.jpg`, created_seq from rooms.seq; revision +1; one `reservation.*` event; guest and host snapshot `queue`/`mine` show it, `isMine` only for the guest | plan Approach (snapshot carries queue/mine, events), Review fixes (thumbnails), brief s8 |
| R2 | Brief 7-song example | order A D F G B E C; positions 1..7; Miguel's `mine` positions 1,5,7 | | brief s9.1; plan Approach 1 (test #1) |
| R3 | FIFO room, same 7 songs | A B C D E F G | | brief s9.2 |
| R4 | fair -> fifo -> fair, plus a song added while in fifo | each switch 200 and +1 revision; fifo A..G; fair again A D F G B E H C (H = Rafa's 2nd = round 1); no-op switch changes nothing; round trip lossless | | plan Approach 1 ("Stored on the row in both modes, mode switch lossless"), brief s9.1 |
| R5 | Late arrival: A D F completed, B playing, JD reserves G | pending E G C (G lands at end of round 1, ahead of round 2; without the floor it would be G E C); G.round >= 1; B stays first | | plan D7(a), Review fixes ("floor = max round over CALLED/PLAYING/COMPLETED/SKIPPED") |
| R6 | 6 guests reserve in parallel | all 201, 6 distinct created_seq, positions exactly 1..6, rooms.seq +6, unique event revisions | | plan Approach 1 (created_seq under the row lock), Done-when (concurrency) |
| R7 | One guest, 5 parallel reserves, maxPending 3 | exactly 3 x 201, 2 x 4xx, 3 PENDING rows | | plan Assumptions (max 3), Done-when |
| R8 | Same Idempotency-Key twice, then 3 in parallel | replay returns same id (200/201), 1 row, no 2nd event; new key + same video = 409 | | brief s8 (double taps, retries), plan Done-when (same key -> one row) |
| R9 | Duplicate video | 409 `DUPLICATE`, `details.existing{id,performerName,...}`; no row, no revision change; `allowDuplicate:true` -> 201; after the original is cancelled no longer a duplicate; same video in another room is not a duplicate | | brief s8, plan Approach 5 |
| R10 | maxPending | 4th refused 4xx envelope, nothing changes; cancel frees a slot; NEEDS_REPLACEMENT counts, COMPLETED does not; host reserves 5 for self; host exempt even with maxPending 1 | | plan Assumptions ("host bypasses"; "Max pending counts PENDING + NEEDS_REPLACEMENT") |
| R11 | `reservationsOpen:false` | guest 409 `RESERVATIONS_CLOSED`, no row/revision; host 201 for self and for a guest; reopening works | | plan Slice 2 build notes ("host may reserve while reservations are paused"), Done-when (409) |
| R12 | LOCKED / CLOSED | LOCKED: guest and host 201; CLOSED: guest and host 409, no row | | plan Approach 3, Done-when |
| R13 | Performer rules | guest naming other / host / newPerformerName: 403 envelope, no participant, no row; guest naming self 201; host for Ben 201 (requester=host, performer=Ben, Ben's `mine` has it); performer of another room, unknown, malformed or removed: 4xx | | plan D10, Done-when ("guest for other = 403") |
| R14 | Pending guest, STAGE, removed guest, no cookie, other room's cookie | pending/STAGE: 403 on reserve, songbook and video-check; removed/none/foreign 401/403/404; no row, no revision change, oEmbed never called; pending snapshot has empty queue/mine/participants; after approval reserve works | | plan Review fixes ("pending guest can't use oEmbed as a relay"), Approach (pending get empty queue) |
| R15 | Phoneless singer `newPerformerName` (host) | 201; GUEST, has_phone=false, APPROVED, name normalised (whitespace collapsed, U+202E stripped); no credentials; listed with `hasPhone:false`; not in presence; same name twice = two people; empty / blank / 31 chars / NUL / only bidi: 4xx and no participant; host can remove them and their songs leave the queue | | plan Review fixes (Phoneless singer), Assumptions, Reuse (`normalizeName`) |
| R16 | Room already at 200 people, phoneless singer | 4xx envelope, still 200, no row | | plan Review fixes (counts toward MAX_PARTICIPANTS 200) |
| R17 | Validation | neither/both of videoId+versionId, bad lengths, bad types, unknown versionId, contribute fields > 100: 4xx envelope; malformed JSON 400; >8 KB 413; foreign/missing Origin 403; missing/short key 4xx; non-uuid/unknown room 4xx; nothing created | | plan Approach 5 (zod caps), slice 1 conventions |
| R18 | oEmbed health at reserve | gone (404) and invalid (400): 4xx, no row; embed_off (403) and 401: 201; oEmbed 5xx: 201 with `title` null in row and snapshot, thumbnail still built; blocked result is cached (no second oEmbed call) | | plan Approach 7, Review fixes ("reserve re-validates and rejects cached 400/404"; "null title"), Gotchas (unknown not cached) |
| B6 | versionId from the songbook | default version 201 with `version_id`, catalog video id, title from the song; second guest same version 409 DUPLICATE (normalised id); allowDuplicate 201; alternate version no warning; UNAVAILABLE / PENDING / unavailable-only version 4xx; same video pasted has `version_id` null | | brief addendum (prevent recommending unavailable versions; unapproved stays out), plan Approach 5 |
| T1 | Room past `expires_at` | reserve, cancel, songbook, video-check, mode: 4xx, nothing changes | | brief s14 / plan Assumptions (24 h idle), slice 1 S5 |

## POST /api/rooms/[id]/reservations/[rid]/{cancel,replace}

| ID | Scenario | Expected | Side effects | Source |
|---|---|---|---|---|
| C1 | Guest cancels own song | 200; row CANCELLED, finished_at set; revision +1; later songs of that singer `round -= 1` (A cancelled: B 1->0, C 2->1; order B D C); positions update; same-key replay 200 with no second event and no second decrement; second cancel with a new key is a no-op 200 or 4xx, never changes rounds | | brief s5.2, plan Review fixes ("Cancel decrements round by 1") |
| C2 | Permissions and bad targets | other guest, pending guest, STAGE 403; none/foreign 401/403/404; another room's rid 404 (via guest or host); unknown/non-uuid 404; foreign Origin 403; missing key 4xx; guest cannot cancel PLAYING, CALLED, COMPLETED (4xx, unchanged); NEEDS_REPLACEMENT cancel 200; host cancels any | | plan permissions matrix, brief s21 |
| C3 | Race: 3 cancels of one song; then cancel B and C together | 200/4xx only, rounds decremented exactly once; both parallel cancels of different songs 200; fresh song afterwards is round 0 | | plan Review fixes (round maintenance), brief s9.1 (concurrent) |
| C4 | Performer vs requester | performer can cancel/replace a song the host reserved for them; a bystander and a guest vs a phoneless singer's song 403; host can | | plan `canModifyReservation` (requester or performer), D10 |
| P1 | Replace own PENDING song | 200; `id`, `created_seq`, `round`, `manual_rank`, `pinned_next` unchanged, status PENDING, new video + title + thumbnail; revision +1; same-key replay 200; 3 rows; queue position unchanged | | brief s8 ("Replacing must retain identity and queue priority"), plan Assumptions (Replace) |
| P2 | Rules | other guest 403, none 401/403/404, unknown/non-uuid 404; missing/both/bad body, gone and invalid replacement 4xx; foreign Origin 403; each refusal leaves the row and revision alone; COMPLETED/CANCELLED/SKIPPED/FAILED/PLAYING/CALLED not replaceable (4xx); NEEDS_REPLACEMENT replaceable and returns to PENDING; host may replace | | plan Approach 1 (allowed for PENDING or NEEDS_REPLACEMENT only) |
| P3 | Replace by versionId | published version 200 (video + version_id set, title from song); PENDING version 4xx, row unchanged | | brief addendum |
| P4 | NEEDS_REPLACEMENT then replaced | while failed it is skipped from the order and listed last; after replace all 5 songs wait again (position: see disagreements) | | plan Approach 1 |

## Host overrides: POST .../reservations/[rid]/{move,play-next}, POST .../performers/[pid]/defer, POST .../queue/{reset,mode}

| ID | Scenario | Expected | Side effects | Source |
|---|---|---|---|---|
| H1 | A D F B C; move F up, A down, new arrival X, reset | A F D B C; F A D B C; X sorts after ranked (F A D B C X); reset: ranks all NULL, order A D F B X C; revision +1 per real move; ranks frozen as exactly 1..n | | plan Approach 1, Assumptions ("Move freezes order into manual_rank 1..n then swaps; new arrivals sort after ranked; Reset clears ranks"), brief s9.3 |
| H2 | Edges and bad targets | first up / last down: no 5xx, order and revision unchanged (200, moved:false); bad direction / empty body / non-string 4xx; unknown / non-uuid 404; guest 403 (even own song); other room's rid 404; COMPLETED 4xx; missing Origin 403; no ranks frozen by refusals | | plan Review fixes (Move up hidden on row 1), handoff gotchas |
| H3 | Replay and race | same key moves once; 3 parallel moves all 200, ranks distinct and exactly 1..5 | | plan Approach 1 (one place computes order), brief s9.3 (backend authoritative) |
| H4 | Move in FIFO; mode switch clears ranks | FIFO move works; both switches clear every manual_rank; order returns to pure rotation / fifo | | plan Assumptions |
| H5 | queue/mode and queue/reset auth + body | guest 403; mode `random`, `{}`, 1, null, `FIFO` 4xx; foreign Origin 403; missing key 4xx; reset without Origin 403; other room's host and no cookie refused; same-key replay emits nothing | | slice 1 conventions, plan Approach 5 |
| H6 | Pending guest and STAGE on all host/guest queue actions | 403 for move, play-next, defer, reset, mode, cancel, replace; no change | | brief s21, plan permission matrix |
| H7 | Pinned song | moving it never reorders it away from the front; replace keeps the pin | | brief s9.1 ("do not displace the announced next"), plan Assumptions (Replace keeps pinned_next) |
| N1 | play-next C, then B | C first; second play-next moves the single pin (exactly 1 pinned row); new arrival does not displace; play-next on the pinned song is harmless; cancelling the pinned row clears the pin | revision +1 | plan Review fixes (Play next clears any other pinned_next; cancelling the pinned row clears the pin), brief s9.1 |
| N2 | Auth / targets / replay / race | guest 403 (even own); unknown/non-uuid 404; COMPLETED 4xx; foreign Origin 403; missing key 4xx; nothing pinned by refusals; replay emits nothing; 4 racing play-nexts leave exactly one pin | | same |
| D1 | Defer Miguel in the 7-song fair queue | D F G A E B C (each of his songs one round later); replay does not defer twice; second defer pushes again (D F G E A B C); COMPLETED rows untouched; revision +1 | | brief s9.3, plan D8, Review fixes ("Defer adds 1") |
| D2 | Defer refusals | guest 403 (even self), foreign Origin 403, unknown person 404, non-uuid 404, another room's person 404 (and its songs untouched); FIFO: 409 envelope, order and revision untouched | | plan Decisions (FIFO defer hidden, task: FIFO 409), slice 1 A4 (404 for foreign ids) |
| D3 | Defer a singer with no songs, and the host | no 5xx, queue unchanged | | robustness |
| F1/F3 | Which rounds count as turns | COMPLETED and SKIPPED count (new song round 1); FAILED and CANCELLED do not (round 0); in a mixed room the order is Y W X Z | | plan Approach 1 |
| F2 | Ranks + cancel + pin | cancelling a ranked song keeps the others' order; pin beats ranks; arrival after; reset clears ranks | | plan Assumptions |
| F4 | A singer holds a NEEDS_REPLACEMENT song | new song round is 0 or 1; recorded not asserted (see disagreements) | | plan Approach 1 vs Assumptions |
| C5 | Mixed race (reserves, cancel, move, play-next, defer, mode x2, reset at once) | no 5xx; created_seq unique; <= 1 pin; ranks distinct; no negative round; event revisions gapless 1..n and equal room revision; snapshot positions 1..n | | brief s9.1 (concurrent submissions), s15 |
| L1 | 60-song queue | snapshot lists all 60 in round blocks, positions 1..60, under 3 s and 100 KB | | plan States (Queue long 50+) |
| Q1 | Mixed statuses | snapshot queue: PLAYING first, then PENDING in order, then NEEDS_REPLACEMENT last; spent rows never listed; position null for non-waiting; `mine` = queue filtered to performer | | `src/lib/snapshot.ts` doc comment, plan Approach (queue ordering) |

## POST /api/rooms/[id]/participants/[pid]/remove (queue effects)

| ID | Scenario | Expected | Side effects | Source |
|---|---|---|---|---|
| RM1 | Remove Miguel (PENDING, one host-reserved for him, one pinned, one NEEDS_REPLACEMENT, one COMPLETED) | 200; his PENDING and NEEDS_REPLACEMENT songs CANCELLED with finished_at; COMPLETED stays; no pinned row remains; queue = Kovie's songs only, untouched (status, round, created_seq); exactly +1 revision; removed guest refused afterwards; a rejoined "Miguel" has no songs | | plan Approach 4 / item 1 ("Host removal cancels that person's pending songs") |
| RM2 | Other-room guest, self-removal, second removal | 404 / 403 / no 5xx; nothing cancelled on refusal | | slice 1 R2/A4 |

## POST /api/rooms/[id]/video-check

| ID | Scenario | Expected | Side effects | Source |
|---|---|---|---|---|
| V1 | Status map | ok -> `{videoId,title,channel,thumbnailUrl,status:"ok",inCatalog:false}`, no key claims playable; gone(404) `gone`; invalid(400) `invalid`; 403 and 401 `embed_off`; 5xx `unknown`; a stub that never answers `unknown` within 8 s; no title invented | | plan Approach 5, 7; ledger #16 (never treat 200 as playable) |
| V2 | URL handling | watch+list+index, Mix (RD), youtu.be+list, m.youtube.com, timestamp: all reduced to the one video id, oEmbed only asked about `https://www.youtube.com/watch?v=<id>`; playlist-only, shorts, vimeo, lookalike host, youtube-in-path, `javascript:`, ftp, text, empty, short id, 169.254.169.254, localhost: 4xx envelope with plain-words message (no zod/stack text), non-YouTube message names YouTube; none reach oEmbed; number/null/object/501-char url, missing url, bad JSON (400), >8 KB (413), foreign/missing Origin (403) refused | | brief addendum ("Playlist and Mix parameters discarded"), plan States (plain words), Review fixes (12.5 tip) |
| V3 | Never fetches the user's URL | canary HTTP listener never contacted (host-spoofing URLs rejected; hostile extra params on a real watch URL ignored); stub sees exactly one request: `url=https://www.youtube.com/watch?v=<id>`, `format=json` | | plan Approach 5 ("built from the validated id only") |
| V4 | Cache | ok/gone/embed_off/invalid rows written to `video_metadata_cache` with the status; further checks do not call oEmbed; unknown (5xx) not cached and re-asked; 31-day-old row refetched and `fetched_at` refreshed; 29-day-old not | | plan Approach 7, ledger #43, handoff gotchas |
| V5 | duplicateOf / inCatalog | other guest's reservation of the same video -> `duplicateOf` naming it; other room: absent; after cancel: absent; catalog (published or pending) video: `inCatalog:true`; unknown: false | | plan Review fixes (Contribution: video-check returns inCatalog), Approach 5 |
| V6 | Rate limit | 20 checks in a minute succeed, 21st 429 envelope "slow down" copy; another guest and the host unaffected | | plan Approach 5 (20/min), Review fixes (429 copy) |
| R14 | Pending / STAGE / removed / stranger | see the reservations table | | |

## GET /api/rooms/[id]/songbook?q=&category=

| ID | Scenario | Expected | Source |
|---|---|---|---|
| B1 | Search | title, UPPER CASE, prefix `tadh`, typo `tadhna`/`tadhanna`, artist, `up dharma`, alias `kiss`, `214`, padded: found; nonsense: empty; song shape `{id,title,artist,categories,versions[{id,videoId,label,channel,isDefault,thumbnailUrl}]}`; only PUBLISHED versions listed (UNAVAILABLE hidden), exactly one default; `reservedTonight` empty when q present | plan Approach 6, Done-when ("typo tadhna -> Tadhana"), brief addendum |
| B2 | Published only | songs whose only versions are PENDING or UNAVAILABLE, a freshly contributed video and unpublished video ids never appear in any query or category; publishing a version makes it appear | brief ("Unapproved contributions do not appear"), plan Approach 5 |
| B3 | Categories, limit | `opm` -> 214, Halik, Tadhana; `christmas` -> Pasko; unknown -> empty; q AND category; empty query <= 20 and starts with the popular picks by rank (Tadhana, Halik, 214); 25 matches cut to 20; whitespace q = empty | plan Approach 5/6, Assumptions |
| B4 | Reserved tonight | empty q only; last 10 distinct videos of this room (12 reserved + a repeat -> the newest 10); entries `{videoId,title,channel,thumbnailUrl}`; other room's songs never shown; fresh room empty | plan Assumptions, Review fixes |
| B5 | Odd input | q 101 chars and category 41 chars 4xx; SQL metacharacters, `%`, `_`, `\`, emoji, bidi, tags, parens: no 5xx, songs table intact; **NUL byte: 500 (claimed bug)**; no cookie refused | plan Approach 5 (zod caps) |
| V7 | Rate limit | 60 searches per minute succeed, 61st 429 envelope; another guest unaffected | plan Approach 5 (search 60/min) |

## Contributions (reserve `contribute`)

| ID | Scenario | Expected | Source |
|---|---|---|---|
| K1 | `contribute{title,artist,version}` on a new link | 201 and live immediately; one `catalog_contributions` row, trimmed suggestions, status PENDING; the row (as JSON) has no guest name, room id, participant id or reservation id; nothing in `karaoke_versions`; not found by song search nor listed; `contribute:{}` stores just the video id; no contribute, no row | brief addendum (never publish names or room info; unpublished until approved; fields optional), plan Review fixes |
| K2 | Dedupe | second contributor of the same video: reservation 201, still one row, first suggestions kept; a video already in `karaoke_versions` (published or pending): no contribution row and no second version row; refused (duplicate 409, blocked video, over-long field) leaves no row; catalog pick with `contribute` never becomes a contribution | plan Review fixes ("Duplicate video ids never create a second catalog row"), brief |
| K3 | 5 concurrent contributors of one video | 5 x 201, one contribution row, 5 reservations (a lost insert race must not fail the reservation) | brief s9 concurrency, plan Review fixes |
| K4 | NUL byte in title/artist/version | refused with a 4xx or cleaned: **currently 500 (claimed bug)** | robustness at trust boundary |

## Cross-cutting

| ID | Scenario | Expected | Source |
|---|---|---|---|
| E1 | SSE: reserve, host move, mode switch while a guest stream is open | each wakes the stream with a `reservation.*`/`queue.*` change within 15 s (the waiter is armed before the call); no credential in any frame | plan Approach (every mutation emits an event), brief s15 |
| I1 | Same Idempotency-Key used by another guest, another room, or with another body | never returns the first guest's reservation or ids; no second row from the reused key | brief s8, slice 1 replay rules |
| X1 | Whole run | every error body is `{error:{code,message[,details]}}` (details only on the 409 duplicate), no 5xx anywhere, no internals in messages | slice 1 X1, plan ApiError `details` |

## Where the sources disagree (reported, not picked)

1. NEEDS_REPLACEMENT after replace: plan Approach 1 says it "becomes next after the pinned next"; Slice 2 Assumptions say replace keeps `round`, `created_seq`, `manual_rank`, `pinned_next` (its old slot). P4 only asserts it is waiting again; observed: old slot (A D X F B C). No playback exists in slice 2, so it is unreachable until slice 3.
2. Round of a singer's next song while they hold a NEEDS_REPLACEMENT song: Approach 1 lists NEEDS_REPLACEMENT as "not turns"; Assumptions say it counts toward maxPending and Replace keeps `round`. F4 allows 0 or 1; observed 1 (the song keeps its slot).
3. maxPending and the host: "host bypasses the limit" (Assumptions) vs D10 "performer owns limit + rotation". Only the host as performer is asserted (R10). Not asserted: host reserving for a guest who is already at the limit.
4. A second cancel of an already CANCELLED song: spec silent. C1 accepts a no-op 200 or a 4xx; observed 200, nothing changes.

## Claimed bugs (see the report for repro and blocking tags)

- **D2** `POST /api/rooms/[id]/performers/[pid]/defer` with a well-formed uuid that is not a person in this room (unknown, or another room's participant) answers 200 `{deferred:0}` instead of 404 `PERSON_NOT_FOUND`. Nothing changes in either room.
- **B5** `GET /api/rooms/[id]/songbook?q=a%00b` (and `category=`) answers 500.
- **K4** `POST /api/rooms/[id]/reservations` with `contribute.title|artist|version` containing a NUL byte answers 500 and the reservation is lost.
- **X1** fails only because B5/K4 produced 5xx.
