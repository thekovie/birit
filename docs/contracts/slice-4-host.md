# Slice 4 golden contract: host controls (reject, settings, lock/unlock, close, stage disconnect, queue clear)

Derived from the spec, not the code or the diff. Sources: `docs/plans/mvp.md` "Slice 4" (Ask ledger 4.1-4.11 and 4.17, Review fixes R1, R3, R4, R5, R6, R8, R9, Decisions + Build-time answers, Assumptions) and `docs/brief.md` s5.1, s6, s14, s18. `docs/api.md` was written from the code, so it is only a lead: every expectation that rests on api.md alone is marked "api.md lead". Route files were read only for URLs and body shapes. Slice 1-3 conventions (envelope `{error:{code,message[,details]}}`, `Idempotency-Key` + same `Origin` on POST, host cookie `birit_r_<roomId>`, stranger = 404, guest = 403 `FORBIDDEN`, removed = 403 `REMOVED`) are carried from `slice-1-rooms.md`, `slice-2-queue.md`, `slice-3-stage.md`.

Suite: `/Users/kovie/Documents/GitHubRepos/birit/scripts/contract/host.ts` (45 scenarios, about 790 checks, about 100 s).

## Run it

```
# 0. database up; birit_contract exists (slice-1-rooms.md)
docker compose up -d db
# 1. oEmbed stand-in on :3141
OEMBED_STUB_PORT=3141 node scripts/contract/oembed-stub.mjs &
# 2. dev server on :3130, DEFAULT rate limits, fresh process (limiter state is in memory: the whole chain makes more than 300 rooms),
#    stdout to a file so LG1 can read the request log
DATABASE_URL=postgres://birit@localhost:5434/birit_contract APP_URL=http://localhost:3130 TURNSTILE_SITE_KEY= TURNSTILE_SECRET_KEY= \
  OEMBED_URL=http://localhost:3141/oembed PORT=3130 pnpm dev -p 3130 > /tmp/birit-dev.log 2>&1 &
# 3. the suite (clean seed: warms every route, then truncates rooms + catalog tables)
CONTRACT_SERVER_LOG=/tmp/birit-dev.log timeout 300 node scripts/contract/host.ts
CONTRACT_SERVER_LOG=/tmp/birit-dev.log timeout 120 node scripts/contract/host.ts --only RJ1     # one scenario; --only RJ* for a family
```

`npx tsx` is not installed in this repo; like the slice 1-3 suites this one runs under plain `node` (type stripping). Exit 0 all pass, 1 any fail, 2 setup problem. A `timeout` exit of 124 is a FAIL; never retry with a longer timeout. Every request has a 20 s deadline, every SSE wait is raced against its trigger with a 15 s deadline whose error names the scenario, every scenario 60 s. `CONTRACT_SERVER_LOG` is optional: without it LG1 is skipped. `CONTRACT_BASE_URL` (default `http://localhost:3130`), `CONTRACT_DATABASE_URL`, `CONTRACT_OEMBED_STUB` override the defaults.

Regression chain (slice 1-3 suites, same server): restart the server between the suites (fresh limiter state), `export CONTRACT_BASE_URL=http://localhost:3130 CONTRACT_OEMBED_STUB=http://localhost:3141`, then `timeout 400 node scripts/contract/rooms.ts`, `queue.ts`, `stage.ts`. `rooms.ts` needs default limits (C8); `queue.ts` and `stage.ts` pass on default limits too when the server is fresh.

Fixtures: guests join through the API; "live stage" = real pairing API + `stage/start`; PLAYING via stage `report`; NEEDS_REPLACEMENT / finished rows by SQL (`seedRow`). Fingerprint `fp()` = room row (status, settings, revision, seq), participants (approval, removed_at), reservations (status, round), playback row, live credential count, event count, live invites: refused calls must leave it byte-identical. "4xx" = any 400-499; numbers are exact where the spec fixes them.

## Spec disagreements and judgement calls

| Point | Sources | Treatment |
|---|---|---|
| Reject event name | Assumptions: `participant.rejected`; R1 (binding): `participant.removed` with `reason: "rejected"`; api.md: R1 | R1 wins (binding overrides Assumptions). Asserted. |
| Old stage credential | Done-when: "old stage credential 401"; R4: stage maps by `reason`, so the refusal must carry `disconnected` | Asserted 401 or 403, and the envelope must carry `details.reason = "disconnected"` (otherwise the stage screen cannot say why). Implementation: 403 `REMOVED`. |
| Where the reason sits | R1: "the 403 REMOVED envelope carries the reason" (field not named) | `error.details.reason` (api.md lead). |
| Empty settings body `{}` | R6: "accepts reservationsOpen, guestApproval, maxPending only" (partial); api.md: at least one key | 4xx asserted (api.md lead only). |
| Second close / lock / unlock with a new key | spec silent ("idempotent second close" is in the brief for this run) | 200 or 409, and nothing changes (no event, no revision, state kept). Same-key replay must be 200 and identical. |
| Body over 8 KiB on routes that read no body | s18 "unbounded request payloads"; slice-1 J7 covers body routes | settings: 413 exactly (boundary 8192 ok, 8193 refused). Body-less routes: ignored or refused, never 5xx. |
| Clear on an empty queue | spec silent (UI disables the button) | 200 `{cleared:0}` (api.md lead). |
| Disconnect with no stage | spec silent | 200 `{disconnected:false}`, no event (api.md lead). |
| Slice 1 suite assertions made stale by slice 4 | R3 (`activeSongs` in host snapshot), R1 (`details` on REMOVED) | `rooms.ts` S1 now allows `activeSongs`; its X1 allows `details`. Nothing else changed. |

## Access control and headers (each of the seven routes)

Scenarios `AC-<route>` and `HD-<route>` run the same table against `reject` (pending guest as target), `settings` (`{maxPending:5}`), `lock`, `unlock` (room pre-set LOCKED), `close`, `stage/disconnect` (live stage), `queue/clear` (one waiting song).

| ID | Scenario | Expected | Side effects | Source |
|---|---|---|---|---|
| AC-* | approved guest, pending guest | 403 `FORBIDDEN` envelope | `fp()` unchanged | brief s18 ("Server-side role enforcement"), s5.1 (host-only), slice-1 A3/G2 convention (guest = 403) |
| AC-* | removed guest's cookie | 403 `REMOVED` | unchanged | slice-1 R1/M3 |
| AC-* | no cookie; stage cookie under its own name; other room's host (own cookie); other room's host token planted under this room's cookie name; random cookie; unknown room uuid | 404, identical code + message to "room does not exist" (no enumeration) | unchanged | slice-1 S2/S3, brief s18 enumeration + cross-room; slice-3 build notes (stage cookie on host routes = 404) |
| AC-* | stage token planted under the phone cookie name | 403 or 404 | unchanged | slice-3 A5, brief s5.3 |
| AC-* | non-uuid room id | 404 | unchanged | slice-1 J6 |
| AC-* | afterwards | guest, pending guest, stage credential all still valid | | none of the refusals may revoke anything |
| HD-* | Origin none / foreign / `null` / suffix lookalike / other port | 403 envelope | unchanged | brief s18 CSRF, slice-1 C6 |
| HD-* | no key, key under 8 chars, illegal characters, over 100 chars | 4xx | unchanged | slice-1 C3 (key on every write); api.md lead for the 8-100 shape |
| HD-settings | body 9000 bytes; exactly 8192 bytes; 8193 bytes | 413 `TOO_LARGE`; 200; 413 | unchanged for the refused ones | brief s18, slice-1 J7, plan Approach (8 KiB cap) |
| HD-others | 9000-byte body on a body-less route | 200/400/413/422, never 5xx | | brief s18 |

## POST /api/rooms/[id]/participants/[pid]/reject

| ID | Scenario | Expected | Side effects | Source |
|---|---|---|---|---|
| RJ1 | Reject a PENDING guest whose stream is open (15 s race) | 200 `{data:{rejected:true}}` (shape: api.md lead); stream gets `session.revoked` reason `rejected`; their cookie 403 `REMOVED` with `details.reason = "rejected"`; recovery code 404; reconnect refused; `/p/[id]` renders the rejected screen ("let you in") | row `approval=REJECTED`, `removed_at` set, all credentials revoked; host list drops the row; other pending guest untouched; one revision; one `participant.removed` event `{participantId, reason:"rejected"}`; invite code unchanged | plan 4.2, R1, H4-5, brief s6 ("notify the guest when ... rejected") |
| RJ2 | Rejected guest joins again with the code | 201; new participant id, approval PENDING; old credential still 403; old row still REJECTED | host sees only the new pending row | plan Assumptions (rejoin gives a fresh PENDING row) |
| RJ3 | Reject, then regenerate invite ("Also make a new invite code") | old code join 404, new code join 201; rejected row stays REJECTED, zero live credentials | | plan D9, S4-D2, Build-time answers |
| RJ4 | Reject an APPROVED guest; the host's pid; the stage seat; unknown uuid; non-uuid; another room's pending guest; an already rejected / removed guest | 409 (`NOT_PENDING`, api.md lead); 403/409; 403/404/409; 404 `PERSON_NOT_FOUND`; 404; 404; 404/409; 404/409 | `fp()` of both rooms unchanged; approved guest, stage, other room's pending guest still valid | task brief; plan R1, 4.2; slice-1 A4 |
| RJ5 | Same-key replay; same key on another pid; 3 parallel rejects; approve racing reject | replay 200 identical, one event; key reuse on another target 422 (or a real reject, never a silent 200); parallel: at least one 200, no 5xx, one event; race ends APPROVED (not removed, has credential) or REJECTED (removed, no credential) | | plan Approach 1 (idempotency keys), slice-2 I1 |
| RJ6 | Reject while the room is LOCKED; reject a guest who was pending before approval was switched off | 200 both; room stays LOCKED | | plan R6 ("approval off leaves existing PENDING guests pending"), Assumptions (lock only stops joins) |
| RM1 | Remove a guest; replace a stage | 403 `REMOVED` with `details.reason` `removed` / `replaced` | | plan R1 (reason on the envelope), regression |

## POST /api/rooms/[id]/settings

| ID | Scenario | Expected | Side effects | Source |
|---|---|---|---|---|
| ST1 | `reservationsOpen:false` | 200; host and guest snapshot `room.settings.reservationsOpen=false`; guest reserve 409 `RESERVATIONS_CLOSED`; back to true: 201 | one revision, one `room.settings` event naming the key only (api.md lead); no other setting moved | plan 4.5, R6, `reserve.ts` ("reservationsOpen enforced") |
| ST1 | `guestApproval:true` then `false` | new join PENDING; after off, the waiting guest stays PENDING and a new join is APPROVED | | plan R6, 4.1 |
| ST1 | `maxPending` 1 then 10; three keys in one patch | guest at limit 409 `LIMIT_REACHED`, host bypasses (201); after 10 the guest can reserve; all three keys applied; `queueMode`, `countdownS`, `autoAdvance`, `guestPlayback` untouched | | plan 4.1, Assumptions (host bypasses the limit; songs per person 1-10), R6 |
| ST2 | Lower `maxPending` below the songs held; same value again | 200; all 3 songs still PENDING; queue unchanged | | plan R6 ("Lowering songs per person never cancels songs") |
| ST3 | unknown key; unknown + valid key; `queueMode`; `locked`; `status`; `autoAdvance`; `guestPlayback`; `countdownS`; `name`; `maxPending` 0, 11, -1, 1.5, "5", null, 1e9, true, [5]; `reservationsOpen` "false", 0, null; `guestApproval` "yes", 1; `__proto__`; array / null / string / number body; `{}`; no body; malformed JSON | 400 or 422 envelope each (malformed JSON 400 `BAD_JSON`); boundaries 1 and 10 accepted | `fp()` unchanged after every refusal (atomic: a valid key next to a bad one is not applied) | plan R6 ("accepts reservationsOpen, guestApproval, maxPending only"; lock has its own routes; queueMode has `/queue/mode`), Assumptions (1-10), brief s18 strict validation |
| ST4 | Settings in a LOCKED room; in a CLOSED room; three parallel patches of different keys | status stays LOCKED; 409 `ROOM_CLOSED`, nothing changes; all three keys land | revisions gap-free | plan R6, slice-2 R12, runMutation lock (plan Approach 1) |
| ST5 | Same-key replay; same key with another body | replay 200 identical, one revision; reuse: 422, or a 200 whose answer matches the applied state | | slice-2 I1 |

## POST /api/rooms/[id]/lock and /unlock

| ID | Scenario | Expected | Side effects | Source |
|---|---|---|---|---|
| LK1 | Lock with an open guest stream (15 s race) | 200 `{data:{locked:true}}` (api.md lead); stream hears `room.locked`; host and guest snapshot `room.status=LOCKED`; new join 403 `ROOM_LOCKED`; existing guest reads, reserves, recovers; pending guest still reads and can be approved; second lock 200 or 409 | one revision, event `room.locked`; no participant created; settings untouched | plan 4.4, Assumptions ("Lock does not stop reservations"), slice-1 J9 |
| LK2 | Unlock | 200 `{locked:false}`; OPEN; join 201; removed guest could not rejoin while locked; unlock of an open room 200 or 409, still OPEN | event `room.unlocked` | plan 4.4, slice-1 J9 |
| LK3 | Lock / unlock a CLOSED room | 409 `ROOM_CLOSED`; status stays CLOSED (never reopened) | `fp()` unchanged | plan Assumptions ("Not reversible"), slice-2 R12 |
| LK4 | Same-key replay; 6 parallel lock/unlock | replay 200 identical, one event, no revision; no 5xx; final status equals the last lock/unlock event | revisions gap-free | plan Approach 1 |

## POST /api/rooms/[id]/close

| ID | Scenario | Expected | Side effects | Source |
|---|---|---|---|---|
| CL1 | Close a room with a PLAYING song, a pending guest, a stage, an open guest stream (15 s race) | 200 `{data:{closed:true}}`; stream hears `room.closed`; host, guest and pending guest still read (200) and see `room.status=CLOSED`; host snapshot `playback.state=IDLE`; join 409 `ROOM_CLOSED`; reserve (guest and host) 409 `ROOM_CLOSED`; settings, lock, unlock, queue/clear, queue/mode, stage/disconnect, stage/pairing, invite/regenerate, approve, reject, remove, skip, cancel all 4xx; stage heartbeat/report cannot revive playback or re-take the lease; stage snapshot says CLOSED | `rooms.status=CLOSED`; playback row IDLE and `lease_expires_at` NULL; one `room.closed` event; refused calls leave `fp()` unchanged | plan 4.7, R5, S4-D3, Assumptions (End party), slice-2 R12, slice-3 A4, brief s14 |
| CL2 | Same-key replay; second close with a new key; 4 parallel closes | replay 200 identical; second 200 or 409 with no revision and no second event; parallel: no 5xx, at least one 200, exactly one `room.closed` | | plan Approach 1, brief task ("idempotent second close") |
| CL3 | Close a LOCKED room that has a waiting song | 200; CLOSED; the guest still sees the queue | | plan R5 ("Room stays readable until expiry") |

## POST /api/rooms/[id]/stage/disconnect

| ID | Scenario | Expected | Side effects | Source |
|---|---|---|---|---|
| DS1 | Disconnect a live stage that is PLAYING, stage stream open (15 s race) | 200 `{data:{disconnected:true}}` (api.md lead); stream gets `session.revoked` reason `disconnected`; old cookie refused (401/403) on snapshot with `details.reason="disconnected"`, and on start, heartbeat, report, stream; host sees `playback.stage=none`; guests untouched | stage seat `removed_at` set, credential revoked, no live stage seat; `lease_expires_at` NULL; playback state, run and current reservation kept; no reservation changed; event `participant.removed {participantId: stage, reason:"disconnected"}` | plan 4.6, R4, Assumptions ("playback state kept") |
| DS1 | Re-pair afterwards | new code redeems 200; Start 200; snapshot 200; host sees `connected`; old cookie stays dead; exactly one live stage seat | | plan Assumptions ("re-pairing resumes"), task |
| DS2 | No stage at all; a paired-but-not-started stage; twice; same-key replay | 200 `{disconnected:false}` with no revision (api.md lead); paired stage cookie dead, stage `none`; second 200 `disconnected:false`; replay identical, nothing emitted; host can ask for a new pairing code afterwards | | plan 4.6; task |
| DS3 | Replay after a new stage paired; 3 parallel disconnects | replay returns the stored answer and does NOT kill the new stage; parallel all 200, exactly one `disconnected:true`, one removal event | | slice-2 I1 (replay never re-applies) |

## POST /api/rooms/[id]/queue/clear

| ID | Scenario | Expected | Side effects | Source |
|---|---|---|---|---|
| QC1 | 2 PENDING + 1 NEEDS_REPLACEMENT + 1 CALLED + COMPLETED/SKIPPED/FAILED/CANCELLED rows | 200 `{data:{cleared:3}}`; CALLED kept; the three CANCELLED with `finished_at`; finished rows untouched; queue shows only the CALLED song; reserving works again | playback untouched; one revision; one `queue.cleared` event `count:3`; host snapshot `activeSongs` follow (1 and 0) | plan 4.7, Assumptions ("Clear queue cancels PENDING + NEEDS_REPLACEMENT only; CALLED/PLAYING keep going"), R6 (count in the confirm), R3 |
| QC2 | A PLAYING song and one waiting song; clear twice; brand-new room | `cleared:1`, PLAYING kept and playback PLAYING; second clear 200 `cleared:0`; new room 200 `cleared:0` | | same; api.md lead for 0 |
| QC3 | Same-key replay after a new song was reserved; 3 parallel clears | replay identical, new song stays PENDING, nothing emitted; parallel counts add up to the number waiting, none left | | slice-2 I1, plan Approach 1 |

## Snapshot additions, request log, envelope, rate limit, key reuse

| ID | Scenario | Expected | Source |
|---|---|---|---|
| AS1 | Songs in all 8 statuses for one guest | host snapshot `activeSongs` = PENDING+CALLED+PLAYING+NEEDS_REPLACEMENT = 4; others 0; guests' participants lists have no `activeSongs` | plan R3 ("sent in the host snapshot only") |
| AS2 | Away, here, pending and rejected guests | host list = approved (Away included, `connected:false`) + pending, no rejected; guests never see pending/rejected; `presence` counts open streams only (1) while 3 are approved | plan R3, 4.9, slice-1 A1 |
| KX1 | One key on two routes (lock/close, settings/lock, unlock/settings, clear/disconnect); a guest's reserve key reused by the host on close | second call is 422, or a 200 that is its own answer and really applied; never the first answer | plan Approach 1, slice-2 I1 |
| RL1 | 130 host settings changes in a minute | no 5xx; at least one 429 `RATE_LIMITED`; state equals the last accepted change | brief s18 (rate limits on sensitive endpoints); api.md lead for 120/min per person |
| LG1 | Server log after the whole run (needs `CONTRACT_SERVER_LOG`) | `request` JSON lines with `method`, `path`, `status`, `ms`, `roomId`; no GETs; none for `stage/heartbeat|position|ack`; 200, 403 and 404 all logged; reject and close logged; no body/cookie/header fields; no session token or recovery code (every one seen in the run is searched for) anywhere in the file | plan R8, 4.17 |
| X1 | Every error response of the run | `{error:{code,message[,details]}}`; no 5xx; no internals leaked | slice-1 X1 |

Not covered here: the 503 `DRAINING` path and SIGTERM drain (R9, needs a production build; `scripts/shutdown-check.mjs`), `/p/[id]` no-store and CSP headers beyond a manual look, UI states, PWA.
