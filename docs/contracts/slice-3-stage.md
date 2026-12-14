# Slice 3 golden contract: stage pairing, playback state machine, commands + acks, auto-progression, failures, break

Derived from the spec, not the code. Sources: `docs/plans/mvp.md` "Slice 3" (Ask ledger, Approach items 1-9, "Review fixes (plan-critic 2026-12-13, binding)" 1-19, Decisions S3-D2/S3-D3, Assumptions, Done when, Build notes) and `docs/brief.md` s5.3, s7.5, s9.1, s10, s12.10, s21. `docs/handoffs/slice-3-backend.md` and the route files were read only for URLs, body field names and snapshot key names. Slice 1-2 conventions (envelope `{error:{code,message}}`, `Idempotency-Key` + same-`Origin` on POST, host cookie `birit_r_<roomId>`) are carried from `docs/contracts/slice-1-rooms.md` and `slice-2-queue.md`.

Suite: `/Users/kovie/Documents/GitHubRepos/birit/scripts/contract/stage.ts` (59 scenarios, about 1000 checks, about 50 s). Uses the slice-2 oEmbed stand-in `/Users/kovie/Documents/GitHubRepos/birit/scripts/contract/oembed-stub.mjs`.

## Run it

```
# 0. database up; birit_contract exists (docs/contracts/slice-1-rooms.md)
docker compose up -d db
# 1. oEmbed stand-in on :3141
OEMBED_STUB_PORT=3141 node scripts/contract/oembed-stub.mjs &
# 2. dev server on :3140 (migrates birit_contract on start); party-sized limits
DATABASE_URL=postgres://birit@localhost:5434/birit_contract APP_URL=http://localhost:3140 TURNSTILE_SITE_KEY= TURNSTILE_SECRET_KEY= \
  OEMBED_URL=http://localhost:3141/oembed NEW_ROOMS_PER_HOUR=2000 JOINS_PER_10_MIN=2000 PORT=3140 pnpm dev -p 3140 &
# 3. the suite (clean seed: warms every route, then truncates rooms + catalog tables)
timeout 300 node scripts/contract/stage.ts
timeout 120 node scripts/contract/stage.ts --only A5      # one scenario; --only F* for a family
```

Exit 0 all pass, 1 any fail, 2 setup problem. A `timeout` exit of 124 is a FAIL; never retry with a longer timeout. Each request has a 20 s deadline, each SSE wait is raced against its trigger with a 15 s deadline naming the scenario, each scenario 60 s (the timeout message lists requests still in flight). Fixed waits: S3 1.5 s (presence settle), D1 11 s (second sweeper tick, proves "once").

Fixtures: guests join through the API; songs/versions (one song with a default PUBLISHED, one alternative PUBLISHED, one UNAVAILABLE version) are inserted per scenario; a "live stage" is made through the real pairing API (host code, `/api/stage/pair`, `stage/start`). Rows in states no route reaches without long chains (NEEDS_REPLACEMENT with rounds) are inserted by SQL. Lease lapse is forced by SQL (`lease_expires_at`), the real 10 s sweeper then acts. "4xx" = any 400-499 (spec does not fix the status); numbers are exact and come from the spec.

Playback truth is read from the `playback` table and `reservations`/`room_events`; the API view comes from the room snapshot (`playback`, `serverNow`, host-only `stageState`, row `failure` / `failureReason` / `altVersions`) and `GET stage/snapshot`.

## POST /api/rooms/[id]/stage/pairing (host) and POST /api/stage/pair

| ID | Scenario | Expected | Side effects | Source |
|---|---|---|---|---|
| P1 | Host asks for a code; asks again | 200/201 `{code: 6 digits, expiresAt ~ now+10 min}`; only the newest code redeems (older 4xx) | one `stage_pairings` row per room, stored hashed (not the code) | plan Approach 3, fix 19, ledger 12.10 ("short-lived pairing codes") |
| P2 | Stage redeems in the SAME browser as the host | 200 `{roomId}`; Set-Cookie only `birit_s_<roomId>` (HttpOnly); host cookie value unchanged; same jar is still HOST on `/api/rooms/[id]` and can read `stage/snapshot`; host sees `playback.stage = paired` (was `none`); stage not in participants/presence | one STAGE participant + STAGE credential; `stage.paired` event; no lease, nothing called | plan Today ("Cookie clash"), Approach 2, fix 1, fix 2 |
| P3 | Wrong / expired / already-used code; bad bodies | same status, same error code, same message for the three (one plain message); other bodies (5 or 7 digits, letters, number, null, empty, fullwidth digits) 4xx; malformed JSON 400; foreign Origin 403 | no extra stage participant | plan Approach 3 ("wrong/expired/used code -> one plain message"), slice 1 conventions |
| P4 | 13 wrong codes from one address in a minute | first 10 get the plain refusal, 11th (at most 12th) is 429 envelope; a VALID code from the limited address is 429 too and is not consumed; another address can still redeem it | `used_at` stays NULL | plan Approach 3 ("tiered limiter by address 10/min, 30/h") |
| P5 | New stage pairs while an old stage is live with an open stream | old stream gets `session.revoked` within 15 s; old cookie 4xx on snapshot/start/heartbeat/report; new stage reads snapshot; `playback.stage = paired` | events `participant.removed {participantId: old stage}` then `stage.paired`; exactly one live STAGE participant; old credential revoked | plan Approach 2, fix 3, Assumptions ("newest stage takes over") |
| P6 | 3 parallel claims of one code | exactly one 200, others 4xx | one live stage participant | plan Approach 3 (used code), Done when (pairing: used) |
| P7 | Claim in a CLOSED room | 4xx | no stage participant | slice 1 room lifecycle, brief s14 |

## Access control (host-only / stage-only routes)

| ID | Scenario | Expected | Side effects | Source |
|---|---|---|---|---|
| A1 | pairing, skip, restart, pause, resume, break, resume-break, retry, drop called by: approved guest (403), pending guest (403), stage cookie, no cookie, another room's stage (401/403/404); host with foreign Origin (403) or no key (4xx, not for pairing) | refused with the envelope | revision, playback row and the reservation byte-identical afterwards | plan Approach 5 (`requireHost`), fix 4, Done when ("guest/stage can't skip"), brief s21 |
| A2 | start, report, position, heartbeat, ack, GET snapshot, GET events called by: host cookie only, guest cookie only, nobody, host token planted under the stage cookie name, guest token planted under it, another room's stage token planted, another room's stage cookie | 401/403/404 with the envelope | revision and playback row unchanged | plan Approach 2 (`requireStage` reads only its cookie, checks role STAGE), Done when ("host can't report as stage"), brief s5.3 |
| A5 | A STAGE credential presented under the phone cookie name `birit_r_<room>` on GET snapshot, reserve, skip, songbook | all four refused (401/403/404); the snapshot in particular must not return participants / ids | none | brief s5.3 ("separate authentication from guests and hosts"), plan Approach 2, Build notes ("STAGE cookie on guest/host routes -> 404") |
| A3 | start / report / ack with foreign Origin; without Idempotency-Key; malformed JSON; heartbeat without a key | 403 / 4xx / 400; heartbeat 200 | state unchanged (still CALLED) | slice 1 conventions; plan Approach 4 (position + heartbeat are plain guarded UPDATEs) |
| A4 | CLOSED room: stage `ended`, host skip | 4xx or `applied:false` | no revision change, song stays PLAYING | slice 2 R12/T1 (CLOSED room refuses mutations) |

## Stage routes: start, heartbeat, position, snapshot, events

| ID | Scenario | Expected | Side effects | Source |
|---|---|---|---|---|
| S1 | Paired stage that has not tapped Start sends report/heartbeat/ack | cannot drive playback (4xx or `applied:false`; heartbeat does not take the lease) | no lease, nothing called | plan fix 1 |
| S1 | Start (twice) | 200 `{connected:true}`; lease about 45 s; a waiting song becomes CALLED; host and guest see `playback.stage = connected` | `stage.connected` event; heartbeat renews lease to about 45 s with NO revision bump and NO event | plan Approach 4 (lease 45 s, heartbeat 15 s plain UPDATE), fix 1 |
| S2 | position `{runNo, positionS, durationS}` | 200; saved only in PLAYING/PAUSED of the current run (CALLED, stale run: not saved); bad values (negative, string, missing, 1e9) 4xx | `position_s`/`duration_s` stored; no revision, no event; snapshot shows `positionS`, `durationS`, `positionAt` (epoch ms) | plan Approach 4, fix 7 |
| S3 | `GET stage/snapshot` | keys room{id,name,code,status}, connected, countdownS (room setting), serverNow, playback, current{videoId,title,performerName}, next{performerName,title}, queueCount; `connected` counts guest streams only (stage stream excluded); no participant ids, tokens, recovery codes, waiting reservation ids; no failure/stageState/participants/queue/me/settings | none | plan fix 12, Approach 7 |
| S4 | `GET stage/events` (SSE) | `change` frames with empty payload; `presence` frame carries `{count}` only; no participant id anywhere in the stream | none | plan fix 12 ("presence events carry no participant ids"), Approach 7 |
| S5 | 64 phone streams from one address (16 guests x 4), then a 65th phone stream, then the stage stream from that address | 65th phone stream 503; stage stream 200 | none | plan Approach 2 ("stream subscribe skips the per-address cap for STAGE") |

## Coordinator: POST stage/report, auto-progression, pin

| ID | Scenario | Expected | Side effects | Source |
|---|---|---|---|---|
| C1 | Songs reserved with no stage, then a paired-only stage, then Start | nothing CALLED before Start (state IDLE, rows PENDING); Start calls the head (CALLED, `reservation_id`, runNo >= 1) and pins the next head; the CALLED song leads the snapshot queue | `stage.connected` event | plan Assumptions ("No stage -> nothing CALLED"), Approach 4 `callNextIfReady`, fix 1 |
| C2 | Idle + live stage: reserve; then more reserves | first reserve is CALLED at once, runNo +1; later reserves leave current song and run alone; exactly one active song | | plan Approach 4 |
| C3 | M1 CALLED; Miguel adds M2, M3; Kovie adds K1 (who would outrank M2 by fairness) | M2 pinned when it arrives; order M2 K1 M3 (fair order would be K1 M2 M3); one pin; PLAYING does not reorder; `ended` on M1 (stage request only, no host involved): M1 COMPLETED+finished_at, M2 CALLED with pin cleared, runNo +1, K1 becomes the pin | | brief s9.1 ("do not unexpectedly change ... already announced next"), plan Assumptions, fix 5, ledger 20 |
| C4 | Arrival during PLAYING, a second arrival, an arrival while PAUSED | first arrival pinned, only one pin | | plan fix 5 |
| C5 | Cancel the pinned song; remove the pinned song's performer | new head of the order pinned, exactly one pin (none when queue empty) | | plan fix 5 |
| C6 | `ended` -> next; duplicate `ended` (same runNo, new key); same-key replay; `ended` after IDLE; reserve afterwards; `ended` without positionS | COMPLETED + next CALLED; duplicates 200 and change nothing (state, runNo, revision, events); replay returns the first answer; empty queue -> IDLE with no current; later reserve CALLED at once; missing positionS 4xx | | plan Approach 4 ("Ends are idempotent"), Done when, fix 6 |
| C7 | Reports of every kind with runNo older, newer, +100, -1 | 200 `{applied:false}`; playback row, revision, events unchanged | | plan Approach 4 ("runNo != current is a 200 no-op"), brief s10 stale events |
| C8 | loading, playing, player-initiated paused / playing, bad bodies | CALLED -> LOADING (reservation still CALLED) -> PLAYING (reservation PLAYING, duration stored); paused without a command: PAUSED at that position, `commandId` stays null, reservation PLAYING; bad bodies (no kind, unknown kind, paused without positionS, negative, string runNo, error without code, code "boom"/1.5) 4xx | | plan Approach 4, fix 6 |
| C9 | 4 guests reserve in parallel on an idle live stage | all 201; exactly one CALLED; one new run; exactly one pin; 3 PENDING | | plan Approach 4 (`callNextIfReady` only acts when idle) |
| C10 | 3 parallel `ended` for one run | all 200; one COMPLETED, next CALLED, third untouched; one new run | | plan Approach 4, brief s10 |
| C11 | Host `play-next` on a non-head song with a pin set | exactly one pin, on the chosen song; current song undisturbed | | plan fix 5 ("after ... host reorder") |
| C12 | Remove a guest whose song is PLAYING | song continues, their waiting song CANCELLED, playback undisturbed, pin moves, next singer follows | | plan Assumptions ("Removing a guest ... lets it finish") |
| C13 | play-next, then mode fair -> fifo -> fair | pin stays on the played-next song, first in both modes; one pin; CALLED song untouched; cancel of the CALLED song refused 4xx for guest and host | | brief s9.1, plan Approach 4 |

## POST /api/rooms/[id]/playback/{skip,restart,pause,resume} and POST stage/ack

| ID | Scenario | Expected | Side effects | Source |
|---|---|---|---|---|
| K1 | Skip in CALLED, in PLAYING, last song | 200 `{applied:true}`; song SKIPPED (+finished_at), next CALLED, runNo +1; late `ended` of the skipped run is stale; last skip -> IDLE | fresh uuid `command_id`, kind `skip`, `commandAt` epoch ms, `playback.command` event | plan Approach 5, fix 6, ledger 19b |
| K2 | Same reservationId skipped twice sequentially, replayed with the same key, and 3 times in parallel | second is 200 `applied:false`; exactly one song skipped each time; parallel: exactly one `applied:true` | | plan Approach 5 ("double skip skips one"), Done when |
| K3 | skip/restart/pause/resume with a waiting song's id or an unknown uuid; bad bodies | 200 `applied:false`, row byte-identical, no revision; `{}`, non-uuid, null, number 4xx; resume while PLAYING `applied:false` | | plan Approach 5 ("a skip whose reservationId isn't current is a no-op") |
| K4 | Restart in PLAYING, replay of the same key, stale run reports, restart from PAUSED | `applied:true`; state PLAYING (amended: yt-slice-1-playback.md Y1), same song, runNo +1, position 0, kind `restart`, new command id; replay restarts once; old run's `ended` stale; new run's `playing` -> PLAYING; restart from PAUSED -> run +2 | | plan Approach 5 ("Restart: run_no+1, same reservation, state LOADING, position 0"), Done when |
| K5 | Pause, pause again, ack paths, resume, end | pause: PAUSED, reservation stays PLAYING, same run, kind `pause`, command pending (snapshot `commandId` != `ackedCommandId`); pause while PAUSED `applied:false`, no new command id; ack of unknown id / malformed / missing: harmless or 4xx, nothing set; ack of the real id: `acked_command_id` set, exactly one event, snapshot shows it; second ack no-op; resume: PLAYING, new command id, position kept (33 s), song then ends COMPLETED | | plan Approach 5, fix 6, fix 7 |
| K6 | pause while CALLED / LOADING | `applied:false`, row unchanged | | plan fix 8 table (Pause off in CALLED/LOADING) |
| K7 | Skip, `ended` and a second skip race on one run | all 200; first song finished once (SKIPPED or COMPLETED), second CALLED, third PENDING, one new run | | brief s10 (double skip, idempotent completion) |
| K8 | A full cycle (loading, playing, ended, twice) with no host request | both songs COMPLETED, room IDLE | | ledger 4 (host never in the loop), Done when item 14 |

## Failures (stage `error` reports), notices, retry / drop / replace

| ID | Scenario | Expected | Side effects | Source |
|---|---|---|---|---|
| F1 | Catalog song fails with 100 while another singer waits | song NEEDS_REPLACEMENT keeping its round, `failure.code` 100; next song CALLED, runNo +1; version `failure_count` 1, `last_failure_rooms = [room]`, still PUBLISHED; host row: `failure{code,reason}` (reason plain: removed/private), `altVersions` = only the other PUBLISHED version (not the failed, not UNAVAILABLE), snapshot has `stageState`; performer row: `failureReason` plain, `altVersions`, NO `failure` object, no `stageState`; other guest: none of failure / failureReason / altVersions / stageState, playback block has no codes; stage snapshot no failure detail | a `playback.*` event | plan Approach 6 table, fix 9, fix 11, ledger 44, brief s7.5 |
| F2 | Codes 101, 150, 2 on catalog songs (and 150 on a pasted video) | NEEDS_REPLACEMENT at once; reasons: 101/150 "embedding", 2 "valid video"; catalog count +1 for 101 and 150, 0 for 2; host sees the code; empty queue -> IDLE; pasted video also NEEDS_REPLACEMENT | | plan Approach 6, fix 11 |
| F3 | Version fails in room A, is retried and fails in A again, then fails in room B; room C reserves it | A twice: `failure_count` 1, PUBLISHED, `last_failure_rooms=[A]`; B: count 2, UNAVAILABLE; room C reserve 4xx | | ledger 44 ("2 distinct rooms -> UNAVAILABLE"), fix 13 ("once per distinct room") |
| F4 | Code 5, stale error of the old run, second code 5; next song with "timeout" twice | first: LOADING, runNo +1, `retries` 1, same song (not failed); old-run error stale; second: NEEDS_REPLACEMENT, code 5, never counted for the catalog, performer reason "wouldn't load", next song CALLED; the next song gets its own single retry; second timeout fails it; IDLE | | plan Approach 6 table ("one retry max"), ledger 17/44, brief s7.5 ("Do not endlessly retry") |
| F5 | Code 153 | NEEDS_REPLACEMENT, not counted; host `stageState = config_error`, host reason "Stage configuration problem"; performer reason plain without stage wording; other guest sees no `config_error` / `stageState` | | plan Approach 6 table (153), fix 11 |
| F6 | needs_tap, player_error, config_error, player_ok notices in LOADING | host `stageState` follows; song, state, run untouched (not a failure); host told by one event each; repeat of the same notice emits nothing; guest never sees `stageState`; version stays PUBLISHED; a real `playing` clears to `ok` | | plan Approach 6 ("autoplay blocked: not a failure"), fix 13 |
| F7 | Failure with empty queue; performer replaces the failed song | NEEDS_REPLACEMENT then IDLE; replace by the performer -> CALLED at once, failure cleared | | plan Approach 4/6 (`callNextIfReady` after replace) |
| F8 | Host retry | 200; NEEDS_REPLACEMENT -> PENDING, failure null, round kept, order by stored round and age (RA RB RC); performer 403; retry of a PENDING song 409; unknown id 404; replay same key emits nothing; no stage -> nothing called; idle + live stage -> CALLED at once | `reservation.*` event | plan fix 4, fix 10, Assumptions ("Try again") |
| F9 | Host drop | 200; -> FAILED + finished_at; the performer's later PENDING and NEEDS_REPLACEMENT rounds each drop by 1, other performers untouched; performer 403; drop of PENDING 409; replay/second drop do not decrement twice; 3 parallel drops: exactly one 200, others 409, rounds decrement once | one revision | plan fix 4 ("decrements later PENDING + NEEDS_REPLACEMENT rounds like cancel") |
| F10 | FU3: cancel a PENDING song with the performer's NEEDS_REPLACEMENT row after it | later NEEDS_REPLACEMENT and PENDING rows each move one round forward (no shared round) | | ledger FU3 |
| F11 | Replace a failed catalog song | other guest 403; UNAVAILABLE version 4xx; performer replaces with the alternative version: PENDING, new `version_id`/`video_id`, failure null, round kept; it becomes the pinned next when it is the only one waiting | | plan fix 9 (`/replace {versionId}`), fix 10 |
| F12 | Host replaces a failed song of round 1 while VC (pinned, round 0), VD (round 0) wait | order VC (pin), VD, replaced (round 1); pin unchanged | | plan fix 10 ("re-enter by stored round, not force-placed after the pinned next") |

## Break (S3-D2): POST playback/break, playback/resume-break

| ID | Scenario | Expected | Side effects | Source |
|---|---|---|---|---|
| B1 | Break while PLAYING | 200; song keeps PLAYING with `breakPending=true`; second break harmless; on `ended` state BREAK, nobody called, no current, pending cleared; reservations continue (PENDING); stage snapshot `state=BREAK`; stage Start during BREAK does not end it; resume-break calls the next singer; resume-break when not on break 200 no-op | | S3-D2 detail, ledger 12.14 |
| B2 | Break while IDLE; break while CALLED | IDLE: straight to BREAK, reserve not called, resume-break calls the head; CALLED: the announced singer is not cancelled, state unchanged until the song ends, then BREAK | | S3-D2 detail ("an announced singer is never cancelled") |
| B3 | Break then resume-break while pending; break pending then skip | cancel clears the flag and next is called as usual; skip with a pending break -> BREAK, next not called | | Build notes ("Cancel break"), S3-D2 ("then state BREAK instead of calling next"), Approach 4 (every end-of-song transition) |
| B4 | Break pending, current song fails | NEEDS_REPLACEMENT, next not called, BREAK | | S3-D2, Approach 6 (after failure `callNextIfReady`, never in BREAK) |

## Lease, sweeper, snapshots

| ID | Scenario | Expected | Side effects | Source |
|---|---|---|---|---|
| D1 | Lease forced to lapse mid-song | within 15 s the host stream hears `stage.disconnected`; lease NULL, stage participant kept, state/run/song kept; host and guest `playback.stage = disconnected`; heartbeat answers `connected:false`; only ONE `stage.disconnected` event across sweeps; a reservation while lapsed is not called; Start: same song, same run, `connected` again | one event | plan fix 2, Assumptions ("lease lapses mid-song -> state kept, resumes on reconnect"), Approach 4 |
| D2 | Lease NULL while IDLE | reservation stays PENDING; Start calls it | | plan Assumptions (no stage -> nothing CALLED) |
| V1 | Room snapshot for host, approved guest, pending guest | all: `serverNow` epoch ms; host and guest `playback{state, reservationId, runNo, positionS, positionAt, durationS, commandId, commandAt, ackedCommandId, breakPending, stage}`; only host has `stageState`; pending guest: `playback = null`, empty queue/mine, learns nothing about the song | | plan fix 7, fix 8, fix 11, Approach 8 |
| V2 | Snapshot before any playback | host and guest see `IDLE`, stage `none`, nothing current | | plan fix 2 (stage: none), Approach 1 (row created lazily) |
| X1 | Every error response seen in the run | `{error:{code,message[,details]}}`; no 5xx; no internals leaked | | slice 1 conventions |

## Open spec points (not asserted, for the owner)

1. Fix 13 says a player-init failure leaves the reservation untouched and adds "Catalog: `failure_count` +1 once per distinct room", while ledger 44 says temporary player/network problems never count. F6 only asserts the version never becomes UNAVAILABLE from a stage-side notice.
2. Handoff says STAGE cookie on guest/host routes is 404. The suite holds that to be the intent (A5) and it fails today.
3. Status codes for the new routes (201 for pairing, 200 for no-ops, 409 `NOT_FAILED`) come from the handoff and plan wording ("409 NOT_FAILED"), not from the spec; the suite asserts 409 for retry/drop of a non-failed row.
4. Spec does not say whether acking an older (superseded) command id must be refused; not asserted. Unknown error codes (not 2/5/100/101/150/153/"timeout") are not in the spec table; not asserted.
5. `stage/pairing` and `/api/stage/pair` need no Idempotency-Key (the code is not idempotent by design, Build notes); the other new POST routes do.
