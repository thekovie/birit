# Live updates

Every phone and the stage screen show the same room. The server is the only source of truth. Live updates tell clients when to look again. They do not carry the new state.

## The parts

| Part | What it does | Where |
|---|---|---|
| Event log | One row per committed room change. Stored in Postgres. | `room_events`, `src/server/db/schema.ts` |
| Revision | A counter per room. Goes up by one for each committed change. Gap-free. The event id is the revision. | `rooms.revision` |
| Commit | Runs under a row lock on the room. Writes the event, bumps the revision, and sends a Postgres notify. | `src/server/mutations.ts` (`runMutation`, `commitEvent`) |
| Hub | Keeps the open streams in memory. Listens for notifies. Tracks presence and stream caps. | `src/server/realtime/hub.ts` |
| Stream | One SSE response per open screen. Replays missed events, then sends new ones. | `src/server/realtime/stream.ts` |
| Replay | Reads events after a cursor, up to 200. Asks for a resync when history is missing or too long. | `src/server/realtime/events.ts` |
| Snapshot | The full room state for a phone, or the stage's own view. | `GET /api/rooms/[id]`, `GET .../stage/snapshot` |

A notify can be lost without losing data. The stream always reads from the event log, so a missed notify only adds delay.

## How a change reaches a phone

1. A phone sends a `POST`. It carries an `Idempotency-Key`.
2. The server locks the room row and applies the change.
3. The server writes the event, bumps the revision, and sends the notify. All in one transaction. The notify is sent only if the transaction commits.
4. The hub wakes each open stream for that room.
5. The stream reads the event log after its cursor and sends `event: change`.
6. The phone refetches the full snapshot. Several changes at once trigger one fetch, plus one more if something arrived during it.

The stage does the same, but its stream strips payloads. It refetches its own snapshot.

## Wire format

Each stored event is one frame:

```
id: <revision>
event: change
data: {"id":<revision>,"roomId":"...","type":"...","revision":<revision>,"at":"<ISO time>","payload":{...}}
```

Other frames:

| Frame | When |
|---|---|
| `retry: 3000` | First frame on every stream. Tells the browser how long to wait before reconnecting. |
| `event: resync` | Replay cannot be done. The client fetches the snapshot. |
| `event: presence` | Connected people changed. Sent about one second after things settle. |
| `event: session.revoked` | The seat was removed, rejected, replaced, or disconnected. The stream closes after this. |
| `: ping` | Every 20 seconds. Keeps idle connections open through proxies. |

Reconnects send `Last-Event-ID`. The first connection sends `?after=<revision>` from the snapshot it rendered. A cursor that is too old, or a gap in the log, gives a resync. Replay stops at 200 events.

## Event types

Stored events are the ones in the table below. Each one comes from a committed change. The payload is shown as written in the code.

The stage stream sends `payload: {}` for every event. Phones get the payload as shown.

| Type | Payload | Sent when |
|---|---|---|
| `room.settings` | Only the keys that changed | Settings saved. |
| `room.locked` | `{}` | Room locked. |
| `room.unlocked` | `{}` | Room unlocked. |
| `room.closed` | `{}` | Party ended. |
| `room.invite_regenerated` | `{}` | Room code and invite rotated. |
| `participant.joined` | `{participantId}` | A host adds a singer with no phone. Phone joins also use this type (payload not checked). |
| `participant.approved` | `{participantId}` | Guest approved. |
| `participant.removed` | `{participantId, reason}` | `reason` is `removed`, `rejected`, `replaced` (an earlier stage was swapped out), or `disconnected` (host turned the stage off). |
| `stage.paired` | `{}` | A stage screen redeemed a pairing code. |
| `stage.connected` | `{}` | A stage took the lease with `stage/start`. |
| `stage.disconnected` | `{}` | The lease ran out. Sent once by the sweeper. |
| `stage.notice` | `{}` | The stage reported a notice: needs a tap, configuration problem, player error, or player OK. |
| `reservation.created` | `{reservationId, performerId}` | A song was reserved. |
| `reservation.cancelled` | `{reservationId, performerId}` | A waiting song was cancelled. |
| `reservation.replaced` | `{reservationId}` | A song got a new video. |
| `reservation.retried` | `{reservationId}` | Host sent a failed song back to the queue. |
| `reservation.dropped` | `{reservationId}` | Host dropped a failed song. |
| `queue.moved` | `{reservationId, direction}` | Host moved a song up or down. |
| `queue.play_next` | `{reservationId}` | Host pinned a song as next. |
| `queue.deferred` | `{performerId}` | Host deferred a singer. |
| `queue.reset` | `{}` | Manual order cleared. |
| `queue.mode` | `{queueMode}` | Queue mode changed. |
| `queue.cleared` | `{count}` | Host cleared the waiting songs. |
| `playback.advanced` | `{}` | The queue changed and the next song was called, with no other event for that change. |
| `playback.command` | `{kind}` where `kind` is `skip`, `restart`, `pause`, `resume`, or `seek` | Host sent a playback command. |
| `playback.break` | `{}` | Break requested. |
| `playback.break_ended` | `{}` | Break ended. |
| `playback.loading` | `{}` | Stage started loading a song. |
| `playback.playing` | `{}` | Stage reports the song is playing. |
| `playback.paused` | `{}` | Stage reports the song paused on its own. |
| `playback.ended` | `{}` | Stage reports the song ended. |
| `playback.failed` | `{}` | Stage reports a failure. |
| `playback.acked` | `{}` | Stage acknowledged a command. |
| `playback.volume` | `{}` | Host changed volume or mute. |
| `playback.buffering` | `{}` | Stage's player has stalled for 1.5 s or more. `playing`, `paused`, `ended` or an error clear it. |

Stream-only frames, not stored: `resync`, `presence`, `session.revoked`.

The brief listed suggested event names such as `queue:updated` and `playback:updated`. The code uses the names above instead. The brief said these names are illustrative.

## Presence

- "Here now" is the number of open phone streams per person, grouped by participant. Two open tabs count as one person.
- It lives in memory only. It is not stored and not a revision. A restart clears it, and people reconnect and show up again.
- It is debounced by one second.
- Phones receive the list of connected participant ids. The stage receives only a count. Presence never includes the stage itself.

## Polling fallback

When a stream is not live, the client polls the snapshot every 10 seconds. This covers networks and proxies that block event streams.

- Phones: when a stream is refused outright, the client waits 5 seconds, then doubles the wait up to 60 seconds before retrying.
- Stage: retries after 5 seconds.
- A failed snapshot fetch retries after 3 seconds.

Phones show the stream state (`connecting`, `live`, `reconnecting`). The connection pill is the UI for this state. The pill component itself was not read for this page.

Phone and stage end states:

- Phone: a `session.revoked`, or a 403 or 404 from the snapshot, shows a removed or rejected end screen.
- Stage: `session.revoked` with `reason: "disconnected"` shows "disconnected". Other revocations show "replaced". A closed room shows the closed screen.

## Stage commands and acknowledgements

The server does not push commands. The stage reads state from its snapshot and makes its player match.

1. The host sends a command, for example skip. The server sets a new `commandId` on the playback row and sends `playback.command`.
2. The stage's player does the work.
3. Once the player matches the state the command asked for, the stage posts `stage/ack` with that `commandId`.
4. The server records the ack. Only the newest command can be acked, and only once.

The host's phone shows the command as pending until the ack arrives. The plan says the host then sees "Stage not responding" after 3 seconds without an ack. That text was not checked in the code for this page.

The stage acks a command whenever the player matches the commanded state, however old the command is, so a host's "Stage not responding" notice clears once a stage that briefly dropped out catches up (`src/app/stage/[id]/use-stage-player.ts`).

Restart and seek are one-shot commands: the stage applies each command id once, in place (`seekTo`, plus `playVideo` for restart), and acks when the position matches. Volume and mute are columns the stage reconciles to on every snapshot and after every load; they have no command and no ack. The stage reports a `paused` or `playing` change it did not cause only when no command is unacknowledged, and the server ignores such a report while one is. Error 153 holds the song and the queue (`stageState` `config_error`) until a `playing` report or a host Skip.

Player rules in `use-stage-player.ts`:

- Only `loadVideoById` is used. Playlists are never loaded.
- The player stops and hides when a run ends.
- The player must be ready within 10 seconds. If not, it retries after 5, 10, then 30 seconds.
- A song must report playing within 20 seconds of loading. Otherwise it fails with `timeout`.
- Autoplay blocked: the stage shows a tap button and reports `needs_tap`.

## Leases, heartbeats, and the sweeper

- A stage holds a lease of 45 seconds. Each heartbeat renews it. The stage sends a heartbeat every 15 seconds.
- A heartbeat that returns `connected: false` means the lease already lapsed. The stage calls `stage/start` again.
- The stage saves its position every 10 seconds so a reload can resume it. A reload resumes 3 seconds before the saved point.
- The sweeper runs every 10 seconds. It finds leases that ran out and clears them. It sends `stage.disconnected` once per lapse. It skips closed and expired rooms. Playback state is kept, so a stage that comes back resumes the song.

The plan says the sweeper runs from the instance start-up code. That was not checked in this pass.

## Stage startup

The plan says a paired stage takes the lease when its screen taps Start. It also says the stage calls start again on each page load. The stage page code was not read for this page.

Two rules from the plan:

- Pairing does not start playback. Only `stage/start` does.
- A newer stage always replaces an older one. The old stage's stream gets `session.revoked`.

## Limits

| Limit | Value | Source |
|---|---|---|
| Streams per instance | 500 | `MAX_STREAMS` in `hub.ts` |
| Streams per person | 4 | `MAX_STREAMS_PER_PARTICIPANT` |
| Streams per address (phones) | 64 | `MAX_STREAMS_PER_ADDRESS`. The stage is exempt. |
| Stream lifetime | 15 minutes, then the browser reconnects | `MAX_STREAM_MS` in `stream.ts` |
| Presence debounce | 1 second | `PRESENCE_DEBOUNCE_MS` |

When a cap is reached, the server returns `503 TOO_MANY_STREAMS`.

## Limits of this design

- Everything live is in one app instance. The hub, presence, stream caps, and rate limits are all in memory. The notify and event log are in Postgres. The plan keeps the app as a single instance.
- A stage that stops heartbeating is flagged at the first sweep after its 45 second lease runs out. Until then, the room shows it as connected.
- Live updates depend on the proxy passing event streams. Coolify's proxy is noted in [deploy.md](deploy.md) as passing them. The polling fallback covers the rest.
