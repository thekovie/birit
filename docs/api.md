# HTTP API

Every endpoint lives under `src/app/api/`. The app has no other HTTP surface for room state. Live updates use the event stream described in [realtime.md](realtime.md).

## Conventions

### Who may call

| Label | Meaning |
|---|---|
| Anyone | No cookie needed. |
| Guest | A phone with an approved guest seat in the room. |
| Pending | A phone waiting for approval. Only sees its own state. |
| Host | The host's phone cookie. |
| Stage | The stage screen's own cookie (`birit_s_<roomId>`). Phone and host cookies do not work here. |

Phone and host use the cookie `birit_r_<roomId>`. Cookies are HttpOnly and set by the server.

Strangers, expired rooms, and other rooms' cookies get `404`. Removed guests get `403` with the code `REMOVED`.

### Responses

- Success: `{ "data": ... }`, status 200 or 201.
- Error: `{ "error": { "code": "...", "message": "...", "details": { } } }`. `details` appears only on some errors (see the table below).
- Every response sends `Cache-Control: no-store`.

### Mutations

Every `POST` that changes room state needs an `Idempotency-Key` header.

- Key format: 8 to 100 characters, letters, digits, `_`, or `-`.
- A retry with the same key and the same target returns the first result and changes nothing.
- The same key on a different target returns `422 IDEMPOTENCY_KEY_REUSED`.

Routes that do not take a key: `POST /api/stage/pair`, `POST .../stage/pairing`, `POST .../recover`, `POST .../stage/heartbeat`, `POST .../stage/position`. The last two are plain database updates, not room changes.

### Origin check

Any `POST` under `/api/` must send an `Origin` header that matches the request's own origin or `APP_URL`. Otherwise the server returns `403` with code `FORBIDDEN_ORIGIN` before the route runs (`src/proxy.ts`).

### Body limits and validation

- Bodies over 8 KiB return `413 TOO_LARGE`.
- Malformed JSON returns `400 BAD_JSON`.
- A body that fails its schema returns `422 INVALID` with the first problem in plain words.

### Rate limits

Limits are kept in memory, per app instance. A restart clears them.

| Limit | Ceiling | Default source |
|---|---|---|
| Create a party | 20 per hour per address | `NEW_ROOMS_PER_HOUR` |
| Create a party, second tier | 15 times the first tier, same window | `src/server/rooms/limiters.ts` |
| Join a party | 600 per 10 minutes per address | 10 times `JOINS_PER_10_MIN` |
| Join one party | 60 per 10 minutes per address and room | `JOINS_PER_10_MIN` |
| Recover a session | 10 per hour per address and room | `src/server/rooms/limiters.ts` |
| Recover a session, address | 100 per hour per address | `src/server/rooms/limiters.ts` |
| Stage pairing code | 10 per minute per address | `src/server/rooms/limiters.ts` |
| Stage pairing code, shared | 200 per minute across addresses | `src/server/rooms/limiters.ts` |
| Stage pairing code, address | 30 per hour per address | `src/server/rooms/limiters.ts` |
| Room changes | 120 per minute per person | `src/server/limits.ts` |
| Snapshot reads | 120 per minute per person | `src/server/limits.ts` |
| Songbook search | 60 per minute per person | `src/server/limits.ts` |
| Link check (`video-check`) | 20 per minute per person | `src/server/limits.ts` |
| Event streams | 4 per person, 64 per address for phones, 500 in total | `src/server/realtime/hub.ts` |

A limited request returns `429 RATE_LIMITED`. Search and link check use the message "Slow down a little. Try again in a moment."

> Note: the plan and the brief refer to `src/server/auth/limiters.ts`. That file was not found. The limits are in `src/server/limits.ts` and `src/server/rooms/limiters.ts`.

### Common errors

| Status | Code | When |
|---|---|---|
| 400 | `IDEMPOTENCY_KEY` | Key missing or malformed. |
| 400 | `BAD_JSON` | Body is not JSON. |
| 403 | `FORBIDDEN_ORIGIN` | Origin check failed. |
| 403 | `REMOVED` | The seat was removed, rejected, replaced, or disconnected. `details.reason` says which. |
| 403 | `ROLE_CHANGED` | The seat's role changed. Reload. |
| 403 | `FORBIDDEN` | The caller is not allowed to do this. |
| 404 | `RESERVATION_NOT_FOUND` | Song unknown in this room. |
| 404 | `PERSON_NOT_FOUND` | Person unknown in this room. |
| 409 | `DUPLICATE` | Same video already waiting or singing. `details.existing` describes it. Retry with `allowDuplicate` to reserve anyway. |
| 409 | `RESERVATIONS_CLOSED` | Host has paused reservations. |
| 409 | `LIMIT_REACHED` | Guest already has the maximum waiting songs. |
| 409 | `STAGE_NOT_ACTIVE` | The stage screen has not tapped Start, or it was replaced. |
| 413 | `TOO_LARGE` | Body over 8 KiB. |
| 422 | `INVALID` | Schema failed. |
| 422 | `IDEMPOTENCY_KEY_REUSED` | Key used for a different target. |
| 422 | `LINK_NOT_YOUTUBE`, `LINK_PLAYLIST_ONLY`, `LINK_SHORTS`, `LINK_MALFORMED`, `LINK_INVALID_ID` | Link check refused the input. |
| 429 | `RATE_LIMITED` | See the rate limits above. |
| 500 | `INTERNAL` | Something failed on the server. Logged, not shown. |

Several more codes exist for joining, recovery, and stage pairing. They are listed next to each route.

## Endpoint index

Slice column: the plan slice that introduced the route. Routes marked slice 4 are the host controls added during slice 4.

| Method | Path | Who | Slice |
|---|---|---|---|
| GET | `/api/health` | Anyone | 1 |
| POST | `/api/rooms` | Anyone | 1 |
| GET | `/api/rooms/[id]` | Host, guest, pending | 1 |
| POST | `/api/rooms/[id]/join` | Anyone with the room code | 1 |
| GET | `/api/rooms/[id]/events` | Host, guest, pending, stage | 1 |
| POST | `/api/rooms/[id]/recover` | Anyone with a recovery code | 1 |
| POST | `/api/rooms/[id]/invite/regenerate` | Host | 1 |
| POST | `/api/rooms/[id]/participants/[pid]/approve` | Host | 1 |
| POST | `/api/rooms/[id]/participants/[pid]/reject` | Host | 4 |
| POST | `/api/rooms/[id]/participants/[pid]/remove` | Host | 1 |
| POST | `/api/rooms/[id]/settings` | Host | 4 |
| POST | `/api/rooms/[id]/lock` | Host | 4 |
| POST | `/api/rooms/[id]/unlock` | Host | 4 |
| POST | `/api/rooms/[id]/close` | Host | 4 |
| POST | `/api/rooms/[id]/reservations` | Guest (self), host | 2 |
| POST | `/api/rooms/[id]/reservations/[rid]/cancel` | Owner, host | 2 |
| POST | `/api/rooms/[id]/reservations/[rid]/replace` | Owner, host | 2 |
| POST | `/api/rooms/[id]/reservations/[rid]/move` | Host | 2 |
| POST | `/api/rooms/[id]/reservations/[rid]/play-next` | Host | 2 |
| POST | `/api/rooms/[id]/reservations/[rid]/retry` | Host | 3 |
| POST | `/api/rooms/[id]/reservations/[rid]/drop` | Host | 3 |
| POST | `/api/rooms/[id]/performers/[pid]/defer` | Host | 2 |
| POST | `/api/rooms/[id]/queue/mode` | Host | 2 |
| POST | `/api/rooms/[id]/queue/reset` | Host | 2 |
| POST | `/api/rooms/[id]/queue/clear` | Host | 4 |
| GET | `/api/rooms/[id]/songbook` | Guest, host | 2 |
| POST | `/api/rooms/[id]/video-check` | Guest, host | 2 |
| POST | `/api/rooms/[id]/stage/pairing` | Host | 3 |
| POST | `/api/stage/pair` | Anyone with a pairing code | 3 |
| POST | `/api/rooms/[id]/stage/disconnect` | Host | 4 |
| POST | `/api/rooms/[id]/stage/start` | Stage | 3 |
| POST | `/api/rooms/[id]/stage/heartbeat` | Stage | 3 |
| POST | `/api/rooms/[id]/stage/position` | Stage | 3 |
| POST | `/api/rooms/[id]/stage/ack` | Stage | 3 |
| POST | `/api/rooms/[id]/stage/report` | Stage | 3 |
| GET | `/api/rooms/[id]/stage/snapshot` | Stage | 3 |
| GET | `/api/rooms/[id]/stage/events` | Stage | 3 |
| POST | `/api/rooms/[id]/playback/skip` | Host | 3 |
| POST | `/api/rooms/[id]/playback/restart` | Host | 3 |
| POST | `/api/rooms/[id]/playback/seek` | Host | yt-1 |
| POST | `/api/rooms/[id]/playback/volume` | Host | yt-1 |
| POST | `/api/rooms/[id]/playback/mute` | Host | yt-1 |
| POST | `/api/rooms/[id]/playback/unmute` | Host | yt-1 |
| POST | `/api/rooms/[id]/stage/command` | Stage (lease holder) | yt-1 |
| POST | `/api/rooms/[id]/playback/pause` | Host | 3 |
| POST | `/api/rooms/[id]/playback/resume` | Host | 3 |
| POST | `/api/rooms/[id]/playback/break` | Host | 3 |
| POST | `/api/rooms/[id]/playback/resume-break` | Host | 3 |

Slice 5 adds a moderation page and its routes. Those are not listed here, and this page was not checked against them.

## Health

### GET /api/health

- Who: anyone.
- Response: 200 when the database answers, 503 when it does not.
- Body: `{"ok":true,"database":"ok"}` as shown in [deploy.md](deploy.md).

## Rooms and joining

### POST /api/rooms

Start a party. Sets the host cookie and returns the room id and the host's recovery code.

- Who: anyone. Rate limited per address. A bot check (Turnstile) runs when its keys are set.
- Headers: `Idempotency-Key` (required).
- Body:

| Field | Type | Notes |
|---|---|---|
| `hostName` | string, up to 200 raw | Cleaned to 1 to 30 characters, no control characters. |
| `roomName` | string, optional, up to 200 raw | Defaults to the host's name followed by "Party". |
| `settings` | object, optional | Any of `queueMode` (`fair` or `fifo`), `maxPending` (1 to 10), `guestApproval` (boolean). |
| `turnstileToken` | string, optional | Needed when the bot check is on. |

- Response: 201 `{"data":{"id":"<uuid>","recoveryCode":"<8 characters>"}}`. A retry with the same key returns 200 with the same values.
- Errors: 422 `INVALID_NAME`, 403 `BOT_CHECK_FAILED`, 503 `BOT_CHECK_UNAVAILABLE`, 429 `RATE_LIMITED`.

### GET /api/rooms/[id]

The room snapshot. This is what a phone draws from.

- Who: host, guest, pending. The caller needs a cookie for this room.
- Response: `data` with these keys: `room`, `me`, `participants`, `presence`, `queue`, `mine`, `serverNow`, `playback`, and `stageState` (host only). Shape is defined in `src/lib/snapshot.ts`.
- A pending guest gets empty `participants`, an empty queue, and `playback: null`.
- Also: 404 with no cookie or an unknown room. 403 `REMOVED` with `details.reason`.

### POST /api/rooms/[id]/join

Join with the room code and a name.

- Who: anyone with the room id and code. Rate limited.
- Headers: `Idempotency-Key` (required).
- Body: `code` (string, up to 20 characters), `name` (string, up to 200 raw, cleaned to 1 to 30 characters).
- Response: 201 `{"data":{"id","recoveryCode"}}` with the phone cookie set. A retry with the same key returns 200.
- Notes: a room id that is not a UUID returns 404 `INVITE_NOT_FOUND`. A wrong code returns 404.
- Errors per the contract: 403 `ROOM_LOCKED`, 409 `ROOM_CLOSED`, and 422 `ROOM_FULL` at 200 people. With guest approval on, the new seat is pending.

### GET /api/rooms/[id]/events

Live update stream. See [realtime.md](realtime.md).

- Who: host, guest, pending, stage (the stage uses its own cookie).
- Query: `after=<revision>`, or the `Last-Event-ID` header on reconnect.
- Response: `text/event-stream`. 503 `TOO_MANY_STREAMS` when a cap is reached.

### POST /api/rooms/[id]/recover

Restore a session with a recovery code.

- Who: anyone with the room id and a code. Rate limited.
- Body: `code` (string, up to 20 characters). Lowercase and grouped forms are accepted.
- Response: 200 `{"data":{"id","role","recoveryCode"}}` with a new phone cookie. The old cookie and the used code stop working.
- Errors: 404 `RECOVERY_INVALID` for a wrong code. A pending guest who recovers stays pending.

### POST /api/rooms/[id]/invite/regenerate

Rotate the room code and invite link.

- Who: host.
- Headers: `Idempotency-Key`.
- Response: 200 `{"data":{"code":"<new code>"}}`.
- Effect: the old code and link stop working for newcomers. People already in keep their cookies.
- Event: `room.invite_regenerated`.

## Guests and approval

### POST /api/rooms/[id]/participants/[pid]/approve

- Who: host. `pid` must be a guest in this room.
- Response: 200 `{"data":{"approved":true}}`. Approving someone already approved changes nothing.
- Event: `participant.approved`.
- Errors: 404 `PERSON_NOT_FOUND`. 403 when the target is the host.

### POST /api/rooms/[id]/participants/[pid]/reject

Turn away a pending guest.

- Who: host.
- Response: 200 `{"data":{"rejected":true}}`.
- Effect: the guest's cookies and recovery codes stop working. Their seat is marked removed with approval `REJECTED`. The guest's screen says the host did not let them in. Joining again by link creates a new pending seat.
- Errors: 409 `NOT_PENDING` when the guest is already in. Use remove instead.
- Event: `participant.removed` with `reason: "rejected"`.

### POST /api/rooms/[id]/participants/[pid]/remove

- Who: host. Cannot remove the host.
- Response: 200 `{"data":{"removed":true}}`.
- Effect: the guest's cookies stop working. Their pending and "needs a new video" songs are cancelled. Songs already sung stay. A song being sung now is not cut off.
- Event: `participant.removed` with `reason: "removed"`.

## Settings and room state

### POST /api/rooms/[id]/settings

Change the party settings sheet values.

- Who: host.
- Headers: `Idempotency-Key`.
- Body: at least one of `reservationsOpen` (boolean), `guestApproval` (boolean), `maxPending` (integer 1 to 10). Other keys are refused.
- Response: 200 with the values sent.
- Notes: lowering `maxPending` never cancels songs. Turning approval off leaves waiting guests waiting.
- Event: `room.settings`, with only the changed keys.

Turn order (fair or first come) is set by `POST /queue/mode`, not here. Lock is set by its own routes.

### POST /api/rooms/[id]/lock and POST /api/rooms/[id]/unlock

- Who: host.
- Response: 200 `{"data":{"locked":true}}` or `{"locked":false}`.
- Effect: a locked room refuses new joins. People already in are not affected. Reservations are a separate switch.
- Events: `room.locked`, `room.unlocked`.

### POST /api/rooms/[id]/close

End the party.

- Who: host. The client asks for confirmation first.
- Headers: `Idempotency-Key`.
- Response: 200 `{"data":{"closed":true}}`.
- Effect: the room becomes `CLOSED`. Changes are refused after this. Playback goes idle, and the stage loses its lease. The data stays readable until the room expires and cleanup deletes it (7 days by default, per [deploy.md](deploy.md)). Closing cannot be undone.
- Event: `room.closed`.

## Reservations and songbook

### POST /api/rooms/[id]/reservations

Reserve one song.

- Who: an approved guest for themselves, or the host for anyone.
- Headers: `Idempotency-Key`.
- Body:

| Field | Type | Notes |
|---|---|---|
| `videoId` | 11 characters | From a pasted link (see `video-check`). Give this or `versionId`, not both. |
| `versionId` | UUID | A songbook version. Give this or `videoId`. |
| `allowDuplicate` | boolean, optional | Reserve even when the video is already waiting or singing. |
| `performerId` | UUID, optional | Who sings. Guests may only name themselves. |
| `newPerformerName` | string, up to 100, optional | Host only. Adds a singer with no phone. |
| `contribute` | object, optional | `title`, `artist`, `version`, each up to 100. Sends the video to the unpublished contribution list. |

- Response: 201 `{"data":{"id","position","performerId"}}`. `position` counts waiting songs from 1. A retry with the same key returns 200.
- Event: `reservation.created`.
- Errors: 409 `DUPLICATE`, 409 `RESERVATIONS_CLOSED`, 409 `LIMIT_REACHED`, 403 for a guest naming someone else, 403 for a pending or stage seat, 404 `PERSON_NOT_FOUND` for an unknown or unapproved performer.
- Link health: a video oEmbed reports as gone (404) or invalid (400) is refused. A video reported as embedding off (401 or 403) is reserved with a warning. An oEmbed server error still reserves the song, with no title.

### POST /api/rooms/[id]/reservations/[rid]/cancel

- Who: the song's requester or performer, or the host.
- Response: 200 `{"data":{"id"}}`.
- Allowed only while the song is waiting or needs a new video. A song being sung returns 409 `NOT_CANCELLABLE`. Cancelling twice changes nothing.
- Event: `reservation.cancelled`.

### POST /api/rooms/[id]/reservations/[rid]/replace

Swap the video on a waiting song. The song keeps its place in the queue.

- Who: the requester or performer, or the host.
- Headers: `Idempotency-Key`.
- Body: `videoId` or `versionId`, plus `allowDuplicate` if needed.
- Response: 200 `{"data":{"id"}}`.
- Allowed on `PENDING` and `NEEDS_REPLACEMENT`. Any other status returns 409 `NOT_REPLACEABLE`.
- A replaced song that needed a new video goes back to `PENDING` and keeps its round.
- Event: `reservation.replaced`.

### POST /api/rooms/[id]/reservations/[rid]/move

- Who: host.
- Body: `direction` (`up` or `down`).
- Response: 200 `{"data":{"moved":true|false}}`. `moved` is false at the ends of the queue, next to a pinned song, or on a pinned song.
- The first move freezes the current order as manual ranks. Later arrivals sort after ranked songs.
- Errors: 409 `NOT_PENDING` for a song that is not waiting.
- Event: `queue.moved`.

### POST /api/rooms/[id]/reservations/[rid]/play-next

- Who: host.
- Response: 200 `{"data":{"pinned":true}}`.
- Effect: this song becomes the next one. Only one song is pinned per room. Pinning a song releases the earlier pin.
- Event: `queue.play_next`.

### POST /api/rooms/[id]/reservations/[rid]/retry

Try a song that failed again.

- Who: host.
- Response: 200 `{"data":{"id"}}`.
- Effect: the song goes back to `PENDING` with its stored round. It is not pinned.
- Errors: 409 `NOT_FAILED` when the song is not waiting for a new video.
- Event: `reservation.retried`.

### POST /api/rooms/[id]/reservations/[rid]/drop

Give up on a song that failed.

- Who: host.
- Response: 200 `{"data":{"id"}}`.
- Effect: the song becomes `FAILED`. The same singer's later waiting songs move one round earlier.
- Errors: 409 `NOT_FAILED`.
- Event: `reservation.dropped`.

### POST /api/rooms/[id]/performers/[pid]/defer

Move a singer's waiting songs one round later.

- Who: host.
- Response: 200 `{"data":{"deferred":n}}`.
- Fair rotation only. In first come order it returns 409 `DEFER_NEEDS_FAIR`.
- Unknown person: the code returns 404 `PERSON_NOT_FOUND`. The contract run recorded a 200 with `deferred: 0` for this case as a claimed bug. Re-run the check to confirm (see [report.md](report.md)).
- Event: `queue.deferred`.

### POST /api/rooms/[id]/queue/mode

- Who: host.
- Body: `mode` (`fair` or `fifo`).
- Response: 200 `{"data":{"queueMode":"fair|fifo"}}`.
- Effect: clears manual ranks. Stored rounds stay, so switching back loses nothing.
- Event: `queue.mode`.

### POST /api/rooms/[id]/queue/reset

- Who: host.
- Response: 200 `{"data":{"reset":true|false}}`.
- Effect: clears manual ranks and returns to rotation order.
- Event: `queue.reset` (only when ranks were cleared).

### POST /api/rooms/[id]/queue/clear

Cancel every waiting song.

- Who: host. The client asks for confirmation first.
- Response: 200 `{"data":{"cleared":n}}`.
- Effect: cancels `PENDING` and `NEEDS_REPLACEMENT` songs. The song being sung keeps going.
- Event: `queue.cleared`, with `count`.

### GET /api/rooms/[id]/songbook

Search the internal songbook.

- Who: approved guest or host.
- Query: `q` (up to 100 characters), `category` (up to 40 characters).
- Response: 200 `{"data":{"songs":[...],"reservedTonight":[...]}}`.
  - Each song: `id`, `title`, `artist`, `categories`, and `versions` (each with `id`, `videoId`, `label`, `channel`, `isDefault`, `thumbnailUrl`).
  - Only published versions appear. Unavailable and pending versions never do.
  - Up to 20 songs. With an empty query, the list starts with the popular picks.
  - `reservedTonight` lists the last 10 distinct videos reserved in this room. It is empty when `q` is set.
- Errors: 429 `RATE_LIMITED`. 422 when a value is too long.

### POST /api/rooms/[id]/video-check

Check a pasted YouTube link before reserving.

- Who: approved guest or host. Rate limited.
- Body: `url` (string, up to 500 characters).
- Parsing: the server reads the video id from the link, drops playlist and tracking parameters, and asks oEmbed about the canonical watch URL built from that id only. It never fetches the link the user sent.
- Response: 200 `{"data":{"videoId","title","channel","thumbnailUrl","status","duplicateOf","inCatalog"}}`.
  - `status`: `ok`, `gone` (oEmbed 404), `invalid` (oEmbed 400), `embed_off` (oEmbed 401 or 403), or `unknown` (server error or timeout).
  - `ok` does not mean the video can play. Only the stage's player confirms that.
  - `duplicateOf` names the existing reservation in this room, when one exists.
  - `inCatalog` is true when the video is already a songbook version or a pending contribution.
- Errors: 422 with a `LINK_*` code and a plain sentence for non-YouTube links, playlist-only links, Shorts, malformed links, and invalid ids.

## Admin

Song moderation behind `ADMIN_TOKEN`. Without the variable every route here (and the `/admin` page) answers `404`. The session is the cookie `birit_admin` (HttpOnly, 8 hours, stored hashed). These routes take no `Idempotency-Key`; a repeat answers `409`. Non-GET requests need the same-origin check like every other API route.

### POST /api/admin/session

Sign in. Body `{ "token": "..." }`. Response 200 `{"data":{"signedIn":true}}` and the cookie. Errors: 401 `BAD_TOKEN`, 429 `RATE_LIMITED` (5 tries a minute per address, 50 for everyone).

### DELETE /api/admin/session

Sign out: removes the session and the cookie. Response 200.

### POST /api/admin/contributions/[id]/approve

Publish a guest's suggestion. Body `{ "title", "artist", "label"?, "makeDefault"? }`. A missing or blank label becomes "Karaoke". Title and artist are required (422 `INVALID`: "Add a title and an artist."). The song is found by title and artist ignoring case, or created. The version becomes the song's default when it has no published default, or when `makeDefault` is true. A video that is already a version is not added twice; the suggestion is still closed.

- Response: 200 `{"data":{"created":true}}` (`false` when the video was already in the catalog).
- Errors: 401 `UNAUTHORIZED`, 404 `NOT_FOUND`, 409 `ALREADY_REVIEWED`.

### POST /api/admin/contributions/[id]/reject

Reject a pending suggestion. The video can't be suggested again. Errors: 401, 404, 409 `ALREADY_REVIEWED`.

### POST /api/admin/versions/[id]/restore

Put a hidden (`UNAVAILABLE`) video back on the songbook and reset its failure history. Errors: 401, 404, 409 `NOT_UNAVAILABLE`.

## Stage pairing and the stage screen

### POST /api/rooms/[id]/stage/pairing

Make a code that connects a stage screen.

- Who: host. No `Idempotency-Key`.
- Response: 201 `{"data":{"code":"<6 digits>","expiresAt":"<ISO time>"}}`.
- Notes: the code lasts 10 minutes. A new code replaces the old one, so only the newest works. The server stores a hash of the code, not the code.

### POST /api/stage/pair

Redeem a code on the stage screen.

- Who: anyone with a valid code. Rate limited per address and shared.
- Body: `code` (exactly 6 digits).
- Response: 200 `{"data":{"roomId"}}`. Sets the stage cookie `birit_s_<roomId>`. The stage does not get the host's cookie.
- Errors: 422 `PAIRING_CODE_INVALID` for a wrong, expired, used, or closed-room code. Every case gets the same message. 429 when limited.
- Effect: a hidden stage seat is created. Any earlier stage in the room is removed in the same change. The new stage is only "paired" until it calls `stage/start`.
- Events: `participant.removed` with `reason: "replaced"` (for the earlier stage), then `stage.paired`.

### POST /api/rooms/[id]/stage/disconnect

Turn the stage off from the host's phone.

- Who: host.
- Headers: `Idempotency-Key`.
- Response: 200 `{"data":{"disconnected":true|false}}`.
- Effect: the stage's cookie stops working and the lease is cleared. Playback state is kept. Pairing again resumes the song.
- Event: `participant.removed` with `reason: "disconnected"`.

### POST /api/rooms/[id]/stage/start

Take the stage lease.

- Who: stage.
- Headers: `Idempotency-Key`.
- Response: 200 `{"data":{"connected":true}}`.
- Effect: sets the lease (45 seconds), then calls the next waiting song if the stage is idle. Other stage actions return 409 `STAGE_NOT_ACTIVE` until this succeeds.
- Event: `stage.connected`.

### POST /api/rooms/[id]/stage/heartbeat

Renew the lease.

- Who: stage. No `Idempotency-Key`.
- Response: 200 `{"data":{"connected":true|false}}`. `false` means the lease had already lapsed. Call `start` again.
- Not a room change: no revision, no event.

### POST /api/rooms/[id]/stage/position

Save where the song is, for a reload.

- Who: stage. No `Idempotency-Key`.
- Body: `runNo` (integer), `positionS` (0 to 100000), `durationS` (optional, 0 to 100000).
- Response: 200 `{"data":{"saved":true|false}}`. Saved only while the current run is playing or paused.
- Not a room change: no revision, no event.

### POST /api/rooms/[id]/stage/ack

Confirm that the stage carried out a command.

- Who: stage.
- Headers: `Idempotency-Key`.
- Body: `commandId` (UUID).
- Response: 200 `{"data":{"acked":true|false}}`. Only the newest command can be acked, and only once.
- Event: `playback.acked`.

### POST /api/rooms/[id]/stage/report

Report what the player does.

- Who: stage.
- Headers: `Idempotency-Key`.
- Body: a `kind` and a `runNo`. The `kind` decides the other fields:

| `kind` | Other fields | Meaning |
|---|---|---|
| `loading` | none | The player started loading the song. |
| `playing` | `positionS`, `durationS` (optional) | The song is playing. |
| `paused` | `positionS` | The player paused. |
| `ended` | `positionS` | The song finished. |
| `error` | `code` (a number, or `"timeout"`) | The player failed. |
| `needs_tap`, `config_error`, `player_error`, `player_ok` | none | Notices for the host. |

- Response: 200 `{"data":{"applied":true|false,"stale":true}}`. A `runNo` that is not the current run returns `applied: false, stale: true` and changes nothing.
- Errors: 409 `STAGE_NOT_ACTIVE`.
- Failure codes: 2, 100, 101, and 150 mark the song as needing a new video at once. 100, 101, and 150 also count against the catalog version. Code 5 and timeouts get one reload. 153 is a stage setup problem. See [realtime.md](realtime.md) and the slice 3 contract.

### GET /api/rooms/[id]/stage/snapshot

What the stage screen draws.

- Who: stage.
- Response: `data` with `room` (`id`, `name`, `code`, `status`, `revision`), `connected`, `countdownS`, `serverNow`, `playback`, `current`, `next`, and `queueCount`.
- Excludes: participant ids, tokens, recovery codes, and reservation ids for waiting songs.

### GET /api/rooms/[id]/stage/events

Live update stream for the stage. Same stream as phones get, with payloads removed and no participant ids. See [realtime.md](realtime.md).

## Playback commands (host)

All five take a body with `reservationId` (UUID) except `break` and `resume-break`. Each returns 200 `{"data":{"applied":true|false}}`. A command that targets a song that is no longer current returns `applied: false` and changes nothing.

| Route | Body | Applies when | Effect | Event |
|---|---|---|---|---|
| `POST .../playback/skip` | `reservationId` | Song is called, loading, playing, or paused | Song is skipped. Next song is called. | `playback.command` with `kind: "skip"` |
| `POST .../playback/restart` | `reservationId` | Playing or paused | State becomes playing, run number +1, position 0, same song. The stage seeks to 0:00 on the same player (no reload). Returns `applied:false` while an earlier restart or seek is unacknowledged for under 3 s. | `playback.command`, `kind: "restart"` |
| `POST .../playback/seek` | `reservationId`, `positionS` (0-100000) | Playing or paused | Jumps to `positionS`, clamped to `[0, durationS-1]`; play/pause unchanged. Same unacknowledged-command refusal as restart. | `playback.command`, `kind: "seek"` |
| `POST .../playback/volume` | `level` (integer 0-100) | Any time | Sets the room's player volume; a level above 0 also unmutes. No command id and no ack. | `playback.volume` |
| `POST .../playback/mute`, `.../unmute` | none | Any time | Sets or clears mute. No command id and no ack. | `playback.volume` |
| `POST .../stage/command` | `kind` (`pause`, `resume`, `restart`, `skip`), `reservationId` | Same states as the host route of that name | The stage screen's keyboard fallback. Only the stage that holds the lease; a replaced or lapsed stage gets `applied:false` or 403. | `playback.command` |
| `POST .../playback/pause` | `reservationId` | Playing | Pauses. The song stays the current song. | `playback.command`, `kind: "pause"` |
| `POST .../playback/resume` | `reservationId` | Paused | Resumes from the same position. | `playback.command`, `kind: "resume"` |
| `POST .../playback/break` | none | Any time | When idle, goes on break now. When a song is on, goes on break after it ends. | `playback.break` |
| `POST .../playback/resume-break` | none | On break or break pending | Ends the break (or cancels a pending one) and calls the next song. | `playback.break_ended` |

Skipping twice quickly skips one song, not two.

Errors for all six: 403 for a non-host. Body errors: 422 `INVALID` when `reservationId` is not a UUID.

## Event stream frames

Frames on `GET .../events` and `GET .../stage/events`:

| Frame | Sent when |
|---|---|
| `event: change` with the event as JSON | A stored room event is committed. |
| `event: resync` | The client missed too much to replay, or history is gone. Fetch the snapshot. |
| `event: presence` | Who is connected changed (debounced 1 second). |
| `event: session.revoked` with `reason` | The seat was removed, rejected, replaced, or disconnected. The stream then closes. |
| `: ping` | Every 20 seconds, to keep proxies from dropping the stream. |

The full event types and payloads are in [realtime.md](realtime.md).
