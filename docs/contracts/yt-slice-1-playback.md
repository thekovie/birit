# Contract: YouTube playback, slice 1

Amends [slice-3-stage.md](slice-3-stage.md) (K4, V1, A1). Plan: `docs/plans/youtube-playback.md`, slice 1.

## Snapshot (V1 amendment)

`playback` gains `buffering: boolean` for everyone. The host and the stage snapshot also get `commandKind` (`skip|restart|pause|resume|seek|null`), `volume` (0-100) and `muted`. Guests never see `commandKind`, `volume` or `muted`.

## Commands (K4 amendment)

| # | Case | Expected |
|---|---|---|
| Y1 | Restart in PLAYING or PAUSED | `applied:true`; state PLAYING, same reservation, runNo +1, position 0, kind `restart`; queue untouched; a late `ended` from the old run is stale |
| Y2 | Restart or seek while an earlier restart/seek is unacknowledged for under 3 s | `applied:false` |
| Y3 | Restart/seek for a song that is no longer current | `applied:false`, current song untouched |
| Y4 | Seek | position clamped to `[0, durationS-1]`, state and run unchanged, kind `seek` |
| Y5 | Volume, mute, unmute | columns change, `playback.volume` event, no command id; level > 0 unmutes |
| Y6 | `stage/command` | lease-holding stage only; guest/host cookie 404, replaced stage 403, `seek` not accepted (422) |

## Stage reports

| # | Case | Expected |
|---|---|---|
| Y7 | `paused` while PLAYING with no unacknowledged command | adopted (state PAUSED) |
| Y8 | `paused`/`playing` that contradicts state while a command is unacknowledged | ignored |
| Y9 | `buffering` | `buffering` true plus event; cleared by `playing`, `paused`, `ended`, error, restart |
| Y10 | Error 153 | song and queue held, `stageState` `config_error`, no failure recorded, no next song; a later `playing` clears it |
| Y11 | Any failure that ends a song | `reservations.failure` has `{code, availability, reason}` (`UNAVAILABLE` 2/100, `RESTRICTED` 101/150, `TEMPORARY_ERROR` 5/timeout) and one structured `playback.failed` log line |

## Authorization (A1 amendment)

Seek, volume, mute and unmute are host-only: guest 403, stage cookie 404, no cookie 404. The stage cookie is accepted only on `stage/*` routes.

## Golden contract (contract-tester suite)

Suite: `tests/contract-yt-slice-1.db.test.ts` (vitest, direct route-handler calls, `birit_test` truncated before every scenario). Run: `timeout 300 pnpm vitest run tests/contract-yt-slice-1.db.test.ts`. Exit 124 is a FAIL.

Sources: `docs/plans/youtube-playback.md` (ledger 1.15, 1.17, 1.20-1.22, 1.24; Approach "Controls" table; D-A, D-B and the "Answered" lines), brief s3, s6, s7, s8, `docs/api.md` (envelope, 422 INVALID, 400 BAD_JSON/IDEMPOTENCY_KEY, 413), Y1-Y11 above.

Common to every row: a no-op (`applied:false`, `acked:false`, stale report) changes no playback column, writes no room event and leaves the room revision alone. Bodies always carry a fresh `Idempotency-Key` unless stated.

Spec disagreements, not bugs: the task brief says out-of-range volume is 400; `docs/api.md:45` and every other route say schema failure is 422 `INVALID`, so the contract asserts 422. `docs/api.md:566` says a lapsed or replaced stage gets "`applied:false` or 403"; the contract asserts replaced = 403 `REMOVED` (Y6), lapsed lease = `applied:false`.

### Authorization (all routes)

| Scenario | Input | Expected |
|---|---|---|
| Guest on any `playback/*` route | guest cookie | 403 |
| Pending (unapproved) guest | guest cookie | 403 |
| Stage cookie on `playback/*` | stage cookie | 404 |
| No cookie, or another room's host | none / other room's host | 404 |
| `stage/command`, `stage/report`, `stage/ack`, `stage/position`, `GET stage/snapshot` with host, guest, no cookie, another room's stage | | 404 |
| Replaced stage on `stage/command` or `stage/report` | old stage cookie after a new pairing | 403 `REMOVED` |
| Paired but unstarted stage on `stage/report` | | 409 `STAGE_NOT_ACTIVE` |

### playback/restart `{reservationId}`

| Scenario | Expected | Side effects |
|---|---|---|
| PLAYING or PAUSED, current reservation | 200 `{applied:true}` | state PLAYING, runNo+1, positionS 0, kind `restart`, new commandId, buffering false, retries 0, same reservation, queue order and reservation count unchanged, reservation PLAYING, event `playback.command` kind `restart` |
| CALLED or LOADING | `{applied:false}` | none |
| Reservation not current (finished, waiting, unknown uuid) | `{applied:false}` | current song untouched |
| Second restart/seek, earlier one unacked, under 3 s (2.5 s) | `{applied:false}` | none; allowed at 3.5 s or once acked |
| Two simultaneous restarts | exactly one `applied:true` | runNo+1 once, one event |
| Same Idempotency-Key retried (even after ack) | first answer replayed | restarts once; same key, other target: 422 `IDEMPOTENCY_KEY_REUSED` |
| Late `ended`/`paused`/`playing`/`position` carrying the pre-restart runNo | `{applied:false, stale:true}` / `{saved:false}` | song not completed, row unchanged; new runNo position saved |
| Missing/non-uuid reservationId 422; no key 400 `IDEMPOTENCY_KEY`; bad JSON 400 `BAD_JSON`; body over 8 KB 413 | | none |

### playback/seek `{reservationId, positionS 0..100000}`

| Scenario | Expected | Side effects |
|---|---|---|
| PLAYING / PAUSED | `{applied:true}` | positionS set, state and runNo unchanged, kind `seek`, event `playback.command` kind `seek` |
| Clamp, duration 200 | 100000, 200, 199.5 -> 199; 0 -> 0; 0.5 -> 0.5 | |
| Duration unknown | applied, position as asked | |
| CALLED / LOADING / not current / idle | `{applied:false}` | none |
| Second seek under 3 s unacked | `{applied:false}`, position keeps first | allowed after ack |
| positionS -1, 100001, "30", null, missing; bad reservationId | 422 | none |

### playback/volume `{level int 0..100}`, mute, unmute

| Scenario | Expected | Side effects |
|---|---|---|
| Level 0, 40, 55, 100 in idle/CALLED/PLAYING | `{applied:true}` | volume set; commandId, kind, ackedCommandId, runNo, state unchanged; event `playback.volume` |
| Level above 0 | unmutes | muted false |
| Level 0 | does not unmute | |
| mute / unmute | `{applied:true}` | muted true/false, volume kept, event `playback.volume`, no command id; works with no stage |
| Volume and mute across a song change | kept | |
| -1, 101, 50.5, "50", null, 1e9, missing | 422 `INVALID` | none |
| No key 400; bad JSON 400 | | none |
| Retry with same key | replayed, not re-applied | same key, other level: 422 |

### playback/skip, pause, resume

| Scenario | Expected | Side effects |
|---|---|---|
| Skip current (PLAYING or CALLED) | `{applied:true}` | reservation SKIPPED, next song CALLED, runNo+1; last song: IDLE, reservationId null |
| Second skip of the same song, sequential or simultaneous | `{applied:false}` | one song skipped, one CALLED, one PENDING |
| Pause only from PLAYING, resume only from PAUSED | `{applied:true}` else `{applied:false}` | state and kind set, command id issued, ack accepted |

### stage/command `{kind pause|resume|restart|skip, reservationId}`

| Scenario | Expected | Side effects |
|---|---|---|
| Lease-holding stage, each kind | `{applied:true}` | same effect as the host route; restart obeys the 3 s one-shot hold; second skip `applied:false` |
| Wrong state or unknown reservation | `{applied:false}` | none |
| `seek`, unknown kind, missing kind, non-uuid reservation | 422 | none |
| Replaced stage | 403 `REMOVED` | |
| New stage paired but not started; lapsed lease | `{applied:false}` | none |
| Two simultaneous skips | one applied | one song skipped |

### stage/report

| Scenario | Expected | Side effects |
|---|---|---|
| `paused`, no command unacked (Y7) | applied | PAUSED, position kept, event `playback.paused`; unexpected `playing` likewise (`playback.playing`) |
| `paused` while a resume/restart is unacked; `playing` while a pause is unacked (Y8) | `{applied:false}` | none; adopted once acked |
| `buffering` in CALLED/LOADING/IDLE or when already buffering (Y9) | `{applied:false}` | none |
| `buffering` in PLAYING/PAUSED | applied | buffering true, event `playback.buffering` |
| Clear: `playing` (with event), `paused`, `ended`, code 5 retry, failing error, skip, restart | | buffering false |
| `paused` clears buffering while state is PAUSED | | phones must be told (event or revision bump) |
| Error 2/100 | applied | NEEDS_REPLACEMENT, `failure` `{code, availability UNAVAILABLE}`, next song CALLED runNo+1, one `playback.failed` log with roomId, reservationId, code, availability, runNo |
| Error 101/150 | same | availability RESTRICTED |
| Error 5, "timeout", unknown int | first: LOADING, runNo+1, same song, retries 1; second (new runNo): NEEDS_REPLACEMENT, TEMPORARY_ERROR, next called; first run's echo is stale | |
| Catalog counting | 100/101/150 flag a version UNAVAILABLE after two rooms; 2, 5, 153 never count | |
| Error 153 (Y10, D-B) | applied | song/state/runNo/queue held, host `stageState` config_error, `failure` null, no NEEDS_REPLACEMENT, no next song; guest snapshot has no `stageState` |
| `playing` after 153 | applied | stageState `ok` |
| Host skip after 153 | applied | song SKIPPED, next CALLED |
| `ended`, duplicate (sequential or simultaneous) | one applied, rest stale or false | one COMPLETED, one CALLED, rest PENDING |
| `ended` with empty queue | | IDLE, reservationId null, buffering false |
| `ended` with break pending | | BREAK |
| Bad code string, missing code/runNo/positionS, positionS < 0 or > 100000, unknown kind | 422 | none |

### stage/ack `{commandId uuid}`

| Scenario | Expected | Side effects |
|---|---|---|
| Newest id | `{acked:true}` | ackedCommandId set, event `playback.acked` |
| Older id, unknown id, repeat | `{acked:false}` | none |
| Non-uuid | 422 | |

### Snapshots

| Scenario | Expected |
|---|---|
| Host and stage | `commandKind`, `volume`, `muted`, `buffering` present and identical |
| Room that never played | volume 100, muted false, buffering false, commandKind null |
| Guest | `buffering` present; no `volume`, `muted`, `commandKind`, `stageState` |
| Pending guest | `playback` null |
| After restart, guest | same reservation, positionS 0, same queue |
| Stage snapshot | no `stageState` |
