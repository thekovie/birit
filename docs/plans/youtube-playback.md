# Plan: YouTube playback reliability, host controls, and sing-along support

Brief, verbatim: [`youtube-playback-brief.md`](youtube-playback-brief.md). Received Mon 2026-12-14. Release deadline: **Tue 2026-12-15**.
Prior work: [`mvp.md`](mvp.md) slices 1–5 (all landed). Handoffs: `docs/handoffs/slice-3-*.md`, `slice-4-*.md`, `slice-5-implementer.md`.

**Owner rule (2026-12-12, still in force):** no AI-tool attribution or co-author lines anywhere: commits, PR bodies, docs, code, metadata.

The brief splits into three slices, one session each (`/workflow:kickoff slice N of docs/plans/youtube-playback.md`).

| Slice | Scope | Priority | Status |
|---|---|---|---|
| 1 | Playback: URL strictness, stage player config, error classification, restart via seek, seek/volume/mute, coordinator hardening, stage reconnect, emergency stage keys | P0 | verified |
| 2 | Sing-along: vocal type on versions + reservations, selector in paste/version sheets, host badges + reminder, room "external vocal removal" setting, replacement reconfirms vocal type | P0 + the P1 setting | planned |
| 3 | P1 rest: Data API preflight + batch catalog validation, alternatives ranked by vocal preference, Open on YouTube, songbook vocal filter, community classifications, revalidation | P1 | planned |

## Slice 1 — Playback reliability and host controls

Status: landed (PR pending)

### Ask ledger (slice 1)

Section numbers point at the verbatim brief. "§" rows are the brief's own words.

| # | User's words (quoted) | Planned change | Status |
|---|---|---|---|
| 1.1 | "Ensure that every submitted YouTube URL is normalized to exactly one video ID" + support list (§1) | `parseYouTubeUrl` already covers watch/youtu.be/m./embed/Mix/playlist-with-v and drops all params (`src/lib/youtube.ts:25,30`). No new hosts or paths (`music.youtube.com`, `/v/`, `/shorts/`, `/live/` stay rejected). Add the missing test cases. | done |
| 1.2 | "Reject playlist-only URLs, malformed video IDs, unsupported URLs, and non-YouTube domains" (§1) | Exists (`youtube.ts:7-9,43,55`). Add lookalike-domain and duplicate-across-formats tests. | done |
| 1.3 | "Use the normalized video ID for … duplicate detection, catalog associations, reservations, and playback" (§1) | Already true (`reservations/video.ts:34,50`, `rooms/snapshot.ts:142`). Test that two URL forms of one video hit `DUPLICATE`. | done |
| 1.4 | "Never allow YouTube playlists or Mixes to influence Birit's playback sequence" / "All videos should begin from `0:00`" (§1) | Stage only calls `loadVideoById(id)` (`use-stage-player.ts:225-231`). Test: a Mix URL reserves a single id; stub records no playlist call; `startSeconds` is 0 for a fresh run. | done |
| 1.5 | "`controls: 0` … `disablekb: 1` … `fs: 0` … `playsinline: 1` … `rel: 0` … `enablejsapi: 1`" (§5) | Add the four missing vars at `use-stage-player.ts:140`; e2e asserts the stub's recorded `playerVars`. | done |
| 1.6 | "Configure the correct application origin and referrer behavior" / verify Referrer-Policy, CSP, iframe, production domain (§3, §5) | Current config is right (`next.config.ts:16` strict-origin-when-cross-origin, `origin` var, CSP `frame-src https://www.youtube.com` on `/stage`); non-https `APP_URL` in production already refuses to start (`src/env.ts:41-46`). Document the 153 checklist in `docs/deploy.md`. | done |
| 1.7 | Error table 2/5/100/101/150/153 (§3) | Keep the classification in `stage-reports.ts:114` and `playback.ts:31`. Add `availabilityOf(code)` → `UNAVAILABLE` (2, 100), `RESTRICTED` (101, 150), `TEMPORARY_ERROR` (5, timeout), config (153, never counted against the video). Store it in `reservations.failure`. | done |
| 1.8 | "Handle browser autoplay restrictions separately from video availability errors" (§3) | Exists (`needs_tap` path, `use-stage-player.ts:148`). Test that needs_tap never marks the song failed. | done |
| 1.9 | "Do not permanently blacklist videos due to temporary network interruptions … regional restrictions … configuration problems" (§3) | `countCatalogFailure` counts only 100/101/150 across two rooms (`coordinator.ts:83`). D5 decided: keep 100/101/150 counted (two-room rule). 5/timeout/153 stay uncounted. | done |
| 1.10 | "Implement bounded retries with appropriate timeout handling. Avoid endless loading states" (§3) | Keep 1 server reload for 5/timeout + 20 s no-play timeout + player create retry 5/10/30 s. Add a unit test proving the second non-permanent failure fails the song (`stage-reports.ts:117`, `retries < 1`). | done |
| 1.11 | "Record relevant playback failure information for debugging without exposing technical errors" (§3) | Log `{roomId, reservationId, videoId, code, availability, runNo}` via `src/lib/logger.ts` in `failRun`. Audience copy unchanged. | done |
| 1.12 | "If no replacement is immediately available, defer the affected reservation and continue" (§4) | Exists (NEEDS_REPLACEMENT keeps place; next song called; `coordinator.ts:95`). Covered by test. | done |
| 1.13 | "Provide Birit's own fullscreen or theater-mode functionality" (§5) | Stage: `F` key toggles fullscreen; Start already requests it (`stage-app.tsx:53`). No remote fullscreen (browsers need a gesture on the stage device). | done |
| 1.14 | "Provide a secure emergency playback fallback if the host's remote controls become unavailable" (§5) | D3 decided: stage keys via `stage/command` (Space/R/F single press, N double press within 2 s). | done |
| 1.15 | "Detect unexpected playback state changes. Synchronize actual player state with Birit's playback coordinator" (§5) | Replace the forced re-pause at `use-stage-player.ts:101,236-237` with adopt-then-report: the stage reports `paused`/`playing` only when `commandId == ackedCommandId` and nothing is pending locally; the server ignores a `paused`/`playing` report contradicting `state` while any command is unacked (generalises `stage-reports.ts:87`). Real trigger: a click on the video still toggles play with `controls 0` — named as a YouTube limitation in the final report. | done |
| 1.16 | "The stage must automatically transition to Birit's next-singer announcement … When the reservation queue is empty, return to Birit's idle screen" (§5) | Exists (`endRun`, `coordinator.ts`). Covered by existing e2e; add an explicit empty-queue → idle assertion if missing. | done |
| 1.17 | Mandatory controls "Play. Pause. Resume. Restart Song. Skip Song. Seek. Playback volume. Mute and unmute." (§6) | Add `seek` (one-shot command, target in `positionS`). Volume/mute are reconciled from new `volume`/`muted` columns like pause is from `state` (no command slot). "Play" = the Resume button (songs start themselves after CALLED). Intermission = existing Take a break, unchanged. NowCard gets a host-only seek bar and a volume row (M1). | done |
| 1.17b | "Allow the host or singer to replace the unavailable video. Preserve the singer's reservation and queue priority" (§4, P0 "Reservation replacement") | Exists (`failed-strip.tsx`, `replace-flow.tsx`, `replaceReservation` `reservations/reserve.ts:94`). Add a test: failed → replaced → same `createdSeq`/round, plays in its slot. | done |
| 1.18 | "hosts and co-hosts" (§6, §7) | D2 decided: deferred; hosts only for Tuesday. Listed in the final report. | done |
| 1.19 | "Display the current playback position and total duration" / "Provide immediate feedback when playback commands are acknowledged" / "Avoid optimistic playback states" (§6) | Position exists (`now-card.tsx:120`). The pressed button shows a pending label (`Restarting…`, `Pausing…`, `Resuming…`, `Skipping…`) and is disabled until `ackedCommandId` matches; seek/volume show the value moving to the stage-reported one. Keep the 3 s "Stage not responding" notice. No toast on success. | done |
| 1.20 | "Clearly communicate loading, buffering, disconnected, paused, playing, and error states" (§6) | Migration adds `playback.buffering boolean`; stage reports it only after YT state 3 lasts ≥1.5 s; `playing`/`paused`/`ended`/`error` clear it and `playing` emits an event when clearing. Host and guest label "Buffering…". | done |
| 1.21 | Restart "Restart … from `0:00`. Automatically resume playback … even if … paused … Do not trigger the next-singer announcement … `seekTo(0, true)` followed by `playVideo()`" (§7) | Server keeps bumping `runNo` (so a late `ended`/`position` from before the restart stays stale, `stage-reports.ts:71`) but sets `PLAYING, retries 0, positionS 0, positionAt now`, kind `restart`. Stage: same `reservationId`, video loaded, kind `restart`, command unacked and not locally applied → adopt the new `runNo` without reloading, `seekTo(0,true)` then `playVideo()`, ack when PLAYING and `getCurrentTime() < 3`. This branch runs before the reconcile branch (`use-stage-player.ts:236`). Other `runNo` changes (code-5 retry) still reload. No Loading screen. Update contract K4, `tests/playback.db.test.ts:195-201`, `e2e/stage.spec.ts:44-45`. | done |
| 1.22 | "Prevent duplicate restart commands from causing playback inconsistencies" / "Ensure delayed restart commands cannot restart a different song" (§7, §8) | Already keyed on `reservationId` (`host-commands.ts:19`). Test: A current → B called/playing → `restart(A)` returns `applied:false`, B untouched (same for skip; `playback.db.test.ts:183` covers skip). Double restart: one seek per command id. Guest 403 and stage-cookie refusal on every new route. One-shot commands vs the single command slot: see D-A. | done |
| 1.23 | "Do not introduce a Previous Song feature" (§7) | Not built. | done |
| 1.24 | Coordinator requirements list (§8) | Exists: command ids, server permission check, ack of newest command, stale `runNo`, lease, row lock against double advance. Add: the stage applies a one-shot command (restart, seek) once, when `commandId != ackedCommandId` and != its local applied ref. Snapshot gains `commandKind`, `volume`, `muted`, `buffering` (host + stage; guests get `buffering`); amend contract V1/A1. | done |
| 1.25 | "If the host disconnects, the stage must continue playing and automatically advance" (§8) | Exists (server-driven; host not in loop). e2e: close host page mid-song, `ytEnd`, next song plays. | done |
| 1.26 | "If the stage temporarily disconnects or refreshes, recover the active reservation and approximate playback position" (§8) | Resume exists (`use-stage-player.ts:231`, back 3 s). Extrapolate from `positionAt` (with `serverNow` skew) only when PLAYING, clamp to `durationS - 5` (or `positionS` if duration unknown) so a long-gone stage never seeks past the end; keep the −3 s back-off. | done |
| 1.27 | "Avoid unnecessary high-frequency database writes" (§8) | Position stays at 10 s cadence. Volume/seek send on release, not on drag. Buffering reported only after 1.5 s. | done |
| 1.28 | §9 compliance list ("Do not … Place transparent overlays over the YouTube player …") | No overlay, no stream access, no nocookie trickery. Stage keys listen on the document, not over the iframe. | done |
| 1.29 | §11 test lists: URL validation, playback controls, stage reliability | Unit (`tests/youtube.test.ts`, `tests/playback.db.test.ts`, `tests/stage.db.test.ts`, `tests/host-controls.db.test.ts`) + e2e (`e2e/stage.spec.ts`, yt-stub gains `seekTo/mute/unMute/setVolume/getVolume/isMuted`). | done |
| 1.30 | "perform manual integration testing against actual YouTube embedded playback. Do not consider the feature complete based solely on mocked tests." (§11) | Manual check on the deployed https domain with real videos (karaoke + original MV + one known embed-off) — listed in You need to do; `/workflow:verify` reports it as NOT VERIFIED until done. | planned |
| 1.31 | §10 "Review the actual rendered interfaces" (host controls, stage screens, loading, autoplay, disconnection) | Baseline in `.shots/before/`; `/workflow:verify` QA + ui-critic on the after shots. | planned |
| 1.32 | §13 Final review report | Written at the end of slice 3 (or at whichever slice ships last before Tuesday). | planned |

Slice 2 and 3 rows are listed under their own sections below and get full ledgers at their kickoff.

### Today (slice 1)

- **Parser** `src/lib/youtube.ts:30`; exact host allowlist `:7-9`; canonical URL rebuilt from id only `:25` (every tracking/playlist param already dropped); `/shorts/` rejected `:50`; `playlist_only` `:55`. Only caller that parses URLs: `src/app/api/rooms/[id]/video-check/route.ts:29`. Reserve/replace take an 11-char id and re-check with `isVideoId` (`src/server/reservations/video.ts:34`).
- **Player** `src/app/stage/[id]/use-stage-player.ts:137-140`: `playerVars: { rel: 0, playsinline: 1, autoplay: 1, origin }`. Missing `controls/disablekb/fs/enablejsapi`, so YouTube's own controls show today. `YtPlayer` type `src/lib/youtube-player.d.ts:6-16` lacks `seekTo/mute/unMute/setVolume/getVolume/isMuted`.
- **Commands** `src/lib/playback.ts:5` `COMMAND_KINDS = skip, restart, pause, resume`. `src/server/playback/host-commands.ts:19` `target()` checks `requireHost`, `reservationId` match, state whitelist; else 200 `{applied:false}`. `restart` (`:34-38`) is `LOADING, runNo+1, positionS 0` — a full reload on the stage (`use-stage-player.ts:217-230`), which briefly shows Loading.
- **Errors** `stage-reports.ts:114-120`: 153 → `config_error`, uncounted; 2/100/101/150 fail at once; 5/timeout/unknown get one reload then fail uncounted. `countCatalogFailure` (`coordinator.ts:83`) hides a catalog version after failures in two rooms for 100/101/150. Copy: `singerReason`/`hostReason` (`playback.ts:35-42`).
- **Coordinator** one `playback` row per room (`src/server/db/schema.ts:267`); `runMutation` row lock (`src/server/mutations.ts:58`); stale `runNo` reports rejected (`stage-reports.ts:71`); ack accepts newest `commandId` only (`:123`); duplicate ENDED is safe (`:99`, `coordinator.ts:35`).
- **Host UI** `src/components/room/now-card.tsx`: Skip / Restart / Pause-Resume grid (`:122-144`), Take a break, read-only progress (`:120`), "Stage not responding" after 3 s (`:29,56-61`). No seek, volume, mute.
- **Roles** `HOST | GUEST | STAGE` only (`src/lib/permissions.ts:1`; DB CHECKs `schema.ts:64,67,83`). No co-host.
- **Headers** `next.config.ts:13-18` (Referrer-Policy strict-origin-when-cross-origin, X-Frame-Options DENY, HSTS); CSP `src/lib/csp.ts:13-24` (stage-only `frame-src https://www.youtube.com`, `script-src … https://www.youtube.com/iframe_api https://www.youtube.com/s/player/`), applied in `src/proxy.ts:38`. Real YouTube on the deployed domain never verified (`mvp.md:527`).
- **Reconnect** stage reload → "Start the stage" tap → `start` → `loadVideoById({startSeconds: positionS - 3})` (`use-stage-player.ts:231`); `positionS` up to 10 s stale, not extrapolated.
- **e2e stub** `e2e/support/yt-stub.ts` records `create` (with playerVars), `loadVideoById`, `playVideo`, `pauseVideo`, `stopVideo`; exposes `ytEnd`, `ytError(code)`; fixed duration 180.

### Approach (slice 1)

Extend the existing coordinator in place: new command kinds ride the same `commandId` → stage → `ack` path, restart becomes an in-place seek on the same run, and volume/mute become room-level playback fields the stage applies on every load. No new service, no new session table.

- Rejected: a separate "playback session" id table with per-command history. `runNo` + `reservationId` + `commandId` already make every stale case a no-op; a table adds writes and nothing the tests need.
- Rejected: keeping restart as a reload. The brief names `seekTo(0,true)` + `playVideo()`, and the reload flashes Loading on the TV.

**Data changes (migration `0005_playback_controls`, additive; rollback = drop the three columns):** `playback.volume smallint not null default 100` (CHECK 0–100), `playback.muted boolean not null default false`, `playback.buffering boolean not null default false`. `command_kind` is plain text (`schema.ts:277`), so only TS `COMMAND_KINDS` gains `seek`.

**Controls:**

| Control | Allowed states | Server writes | Stage does | Ack when |
|---|---|---|---|---|
| restart (command) | PLAYING, PAUSED | `PLAYING, runNo+1, retries 0, positionS 0, positionAt now` | in-place `seekTo(0,true)`; `playVideo()` (ledger 1.21) | PLAYING and `getCurrentTime() < 3` |
| seek (command) `{positionS}` | PLAYING, PAUSED | `positionS` clamped to `[0, durationS-1]`, `positionAt now`; state unchanged | `seekTo(s,true)` | `abs(currentTime - s) < 3` |
| volume `{level 0–100}` | any | `volume`; `muted false` if level > 0 (no command slot) | reconcile `setVolume(level)` on every snapshot and after every load | stage posts ack when `abs(getVolume() - level) <= 1` |
| mute / unmute | any | `muted` (no command slot) | reconcile `mute()`/`unMute()` | `isMuted()` matches |

`setVolume` is a no-op on iOS Safari; the stage is a laptop, so only an iOS stage would show "Stage not responding" for volume. Noted in the report. `YtPlayer` typing (`youtube-player.d.ts:6-16`) and the e2e stub gain `seekTo/getCurrentTime/setVolume/getVolume/mute/unMute/isMuted`; the stub-call allowlist at `e2e/stage.spec.ts:50` is widened.

**Stage emergency keys (if D3 = keys):** new route `POST /api/rooms/[id]/stage/command` with `requireStage` and a zod enum `pause|resume|restart|skip`; `target()` gets an `as: "stage"` flag that requires `actor.participantId === pb.stageParticipantId` (lease holder). The `playback/*` routes and `requireHost` are untouched, so contract A1 (stage cookie refused there) stays true. A lapsed-lease stage gets `applied:false`. Keys: Space pause/resume, R restart, N skip, F fullscreen; no-op outside PLAYING/PAUSED (F always works); `e.repeat` ignored. A cross-origin iframe swallows keys once focused, so on `window.blur` with the iframe as `document.activeElement` the stage calls `window.focus()`.

**Error 153 (D-B):** `applyError` for 153 sets `stageState config_error` and leaves the reservation and state as they are (no `failRun`, no next song). A later `playing` report clears `config_error`; a host Skip ends the song as usual. Singer sees nothing new.

### Reuse (slice 1)

- `target()`, `command()`, `patchPlayback`, `runMutation` for every new command (`host-commands.ts:14-21`).
- Route pattern `src/app/api/rooms/[id]/playback/restart/route.ts` for `seek`, `volume`, `mute`, `unmute` (one route file each, same shape).
- `tryAck()` (`use-stage-player.ts:56`) for the new acks.
- `Progress` in `now-card.tsx` gains an `editable` prop: host gets a native `<input type="range">` styled like the current bar; guests keep the read-only bar.
- `logger.ts` for failure records.

### Not doing (slice 1)

- Co-host role, unless D2 says otherwise.
- `autoAdvance` / `guestPlayback` settings consumers (stored, unused today; brief says "where appropriate" — the server already auto-advances).
- Remote fullscreen from the host phone (browsers require a gesture on the stage device).
- Any vocal field (slice 2), Data API / Open on YouTube / revalidation (slice 3).
- Previous Song (brief says not to).
- New URL hosts/paths (`/shorts/`, `/live/`, `music.youtube.com`, `/v/`): not in the brief's support list.
- Reordering the NowCard buttons or changing which is filled (today Skip · Restart · Pause, Resume filled).
- "Enhanced playback diagnostics" (P1) beyond the structured failure log; "Additional stage layout refinements" (P1): parked after slice 3, listed in the final report.

### States (slice 1)

| Surface | State | After |
|---|---|---|
| Host NowCard (phone 412, desktop 1280) | idle, CALLED (countdown), LOADING, PLAYING, BUFFERING, PAUSED, command sent / acked / not responding, stage disconnected, config error (153), on break | M1 |
| Host NowCard | restart pressed while PAUSED | Restart button shows "Restarting…" until ack, then state reads Playing at 0:0x; no countdown |
| Host NowCard | seek dragged | readout follows thumb; command on release; bar snaps to the stage-reported position after ack |
| Host NowCard | muted | speaker icon shows muted, slider dimmed |
| Guest NowCard | playing / paused | unchanged (no controls), shows Buffering label too |
| Stage 1280×720, 1920×1080 | playing | no YouTube control bar (controls 0); Birit chrome unchanged |
| Stage | restart | no Loading screen, video jumps to 0:00 |
| Stage | after reload mid-song | Start tap → resumes ≈ extrapolated position − 3 s |
| Stage | autoplay blocked | existing "Tap to start" (no failure) |
| Stage | emergency keys (per D3) | no on-stage feedback beyond the player itself, unless D3 picks the double-press skip (then one line "Press N again to skip" top-right for 2 s) |

### Decisions (slice 1)

**Answered 2026-12-14 (all recommendations taken):** D1 three slices, 1+2 by Tuesday · D2 co-host deferred · D3 keys with double-press N · D4/M1 scrub bar + volume row, matches · D5 100/101/150 counted · D6 responsive only · D-A disable until ack, server refuses a second one-shot command while one is unacked · D-B 153 holds the queue (song stays in place, host notice, no further songs called until a success or host Skip).

**Answered after build (2026-12-14):** volume/mute have no stage ack (host shows the saved value; iOS `setVolume` no-op can't false-alarm) · on 153 the TV shows a neutral "Hang on — Getting the stage ready. The host is on it." notice instead of "Loading…". Implementer handoff: `.handoffs/birit/handoff-yt-slice-1-160000.md`.


- **D1 Slice split for Tuesday.** Options: (a) three slices as above, ship 1 and 2 before Tuesday, 3 after; (b) one combined slice. Recommendation (a): each slice fits one session, and P0 is split across 1 and 2.
- **D2 Co-host.** Options: (a) defer — hosts only for Tuesday; (b) host can promote a guest to co-host (participant flag, playback + queue controls only). Recommendation (a): role is baked into DB CHECKs (`schema.ts:64,83`) and `runMutation`'s role check (`mutations.ts:65`); the MVP plan already deferred co-host (`mvp.md` row 9). Brief §6/§7 say "hosts and co-hosts".
- **D3 Emergency stage fallback.** Options: (a) stage keys (Space/R/F single press, N double press within 2 s with a one-line hint); (b) keys, N single press; (c) F only. Recommendation (a): laptop keyboard by the TV, no overlay (§9), own stage route; one stray N would otherwise end a singer's song.
- **D-A Two commands in flight.** One command slot: a seek/restart sent before the stage acks the previous command overwrites it. Options: (1) host UI disables the playback buttons until ack or 3 s, and the server returns `applied:false` for a new one-shot command while one is unacked; (2) last write wins, the lost one shows "Stage not responding". Recommendation (1): brief §5 "Avoid conflicting commands".
- **D-B Error 153 drains the queue.** Today 153 → `failRun` (`stage-reports.ts:115`): the song goes NEEDS_REPLACEMENT, the next song is called and fails the same way, so every singer hears their video "wouldn't load". Options: (1) on 153 keep the reservation in place, show the host the config notice, stop calling songs until a success or a host Skip; (2) keep behaviour, fix singer copy only. Recommendation (1): brief §3 "Do not permanently blacklist videos due to … application configuration problems".
- **D4 Seek control.** Options: (a) scrub bar (native range) replacing the read-only progress bar; (b) −10 s / +10 s buttons. Recommendation (a): one control, covers "skip the long intro" in a single drag; 44 px touch height.
- **D5 Which failures count against a catalog version.** Today 100/101/150 count (two rooms → hidden). Options: (a) keep 100 + 101/150 counted (embedding off is global, not regional); (b) count only 100. Recommendation (a): 101/150 are owner settings that apply everywhere; region blocks surface as 100/150 only rarely and still need two rooms.
- **D6 Mobile scope.** Options: responsive only / responsive + native feel / mobile-first. Recommendation *responsive only*: the audit found the native-feel baseline already in place (viewport, theme-color, tap highlight, 16 px inputs, dvh, safe areas: `layout.tsx:36-47`, `globals.css:147-194`).

### Assumptions (slice 1)

- URL support set unchanged; only tests added.
- Volume is the embedded player's volume, room-wide, on the `playback` row (survives stage reload and song changes).
- Code 5 keeps exactly one reload; the second non-permanent failure fails the song.
- `stage-poc` is left as is (dev-only page).
- "Restarting preserves vocal preferences" (§11) is a slice 2 test; slice 1 restart writes no reservation data.

### Mockups (slice 1) — text sketch

**M1 Host NowCard, PLAYING (phone 412 px)**: today's card with two rows added (seek, volume). Button order and styles unchanged.

```
┌─ NOW SINGING ─────────────────────────── Playing ┐   ← Playing / Paused / Buffering… / Loading / Getting ready
│ [thumb] Bakit Ngayon Ka Lang                      │
│         Kuya Ben                                  │
│                                                   │
│ 1:12 ●━━━━━━━━━○──────────────────────── 4:05     │  ← host: range input, 44px hit area; guests: read-only bar
│                                                   │
│ [ ⏭ Skip ] [ ⟲ Restart ] [ ❚❚ Pause ]             │  ← unchanged; Resume filled when paused (as today)
│                                                   │
│ 🔊 ━━━━━━━━━━━━━○────  [🔇 Mute]                   │  ← new: volume slider + mute toggle (aria-pressed)
│                                                   │
│ ☕ Take a break                                    │
│ Next after Kuya Ben: Ate Joy                      │
│ ⚠ Stage not responding   (only when unacked > 3s) │
└───────────────────────────────────────────────────┘
```

Other states, one rule each:
- **PAUSED:** label "Paused"; third button is filled `▶ Resume`; seek and volume active.
- **BUFFERING:** label "Buffering…"; otherwise as PLAYING.
- **Command pending:** pressed button reads `Skipping…` / `Restarting…` / `Pausing…` / `Resuming…`; playback buttons disabled (per D-A) until ack. No toast.
- **Seek dragging:** thumb and left readout follow the finger; bar stops extrapolating while dragging; command on release; after ack it follows the stage again.
- **Duration unknown:** no seek bar (as today, `now-card.tsx:120`); volume row still shown.
- **Muted:** 🔇 icon, slider dimmed, Mute pressed.
- **CALLED / LOADING:** no seek bar, no volume row; Restart and Pause disabled; Skip enabled (as today).
- **Stage disconnected / 153 / player error:** existing amber notice line; seek, volume, Restart, Pause disabled; Skip enabled.
- **IDLE / ON BREAK:** unchanged.
- **Desktop 1280:** same card in the existing column.

### Done when (slice 1)

Automated (each wrapped in `timeout`, exit 124 = FAIL):
- `timeout 300 pnpm typecheck`, `timeout 300 pnpm lint`
- `timeout 600 pnpm test` — new cases in `tests/youtube.test.ts` (music.youtube.com, `/v/`, lookalikes `youtube.com.evil.com`, `yo0tube.com`, `youtube.co`, `xn--` punycode, duplicate across 5 URL forms), `tests/host-controls.db.test.ts` (seek/volume/mute; restart while playing/paused keeps runNo and reservation and queue; restart for a finished song no-op; guest restart → 403; duplicate skip skips one), `tests/stage.db.test.ts` (unexpected pause adopted; stale ack ignored; availability recorded per code; 5 → one reload then fail; needs_tap never fails a song), `tests/playback.db.test.ts` (empty queue → IDLE; duplicate ENDED advances once).
- `CI=1 timeout 590 pnpm e2e` — `e2e/stage.spec.ts`: playerVars include controls 0/disablekb 1/fs 0/playsinline 1/rel 0/enablejsapi 1/origin; restart calls `seekTo(0,true)` + `playVideo` and no `loadVideoById`; seek/volume/mute reach the stub; host page closed mid-song → next song still loads after `ytEnd`; stage reload resumes with `startSeconds` ≈ extrapolated and clamped; Mix URL reserve → single id; play/pause/resume reach the stub; `ytError(153)` handled per D-B; player create failure → `player_error` then `player_ok`; queue continues after `ytError(100)`; late `ended` after restart is ignored; guest snapshot after restart shows same reservation, `positionS 0`, same queue; replaced video keeps its slot.

Manual:
- Real YouTube on the deployed https domain: one karaoke video, one original MV, one embed-disabled video (expect 101/150 → NEEDS_REPLACEMENT, queue continues), restart/seek/volume/mute from a phone, stage reload mid-song.
- Check that no YouTube control bar shows on the TV and the end screen never auto-plays another video.

Baseline: `.shots/before/` (31 states + geometry JSON). After shots: `cp .shots/baseline-spec.ts e2e/zz-baseline.spec.ts && CI=1 BASELINE_OUT=after timeout 590 pnpm e2e e2e/zz-baseline.spec.ts; rm e2e/zz-baseline.spec.ts` (sandbox off).

### Skills (slice 1)

- `database-migrations` — 0005 migration, widened CHECK.
- `contract-first` — new command routes and snapshot fields (`docs/contracts/slice-3-stage.md` pattern; new `docs/contracts/yt-slice-1-playback.md`).
- `e2e-testing` — stub extensions, race each awaited event against its trigger with ~15 s deadline.
- `frontend-a11y` — slider labels (`aria-valuetext` "1 minute 12 seconds of 4 minutes 5 seconds"), `aria-pressed` on mute, live region for ack.
- `security-review` — STAGE credential gaining four commands via its own route (D3), server-side role checks.
- `impeccable` / `make-interfaces-feel-better` — NowCard control hierarchy within `DESIGN.md` tokens.

### You need to do (slice 1)

- [ ] Migration `0005_playback_controls` runs automatically at server start (`src/instrumentation-node.ts:15`); confirm the production deploy restarts the app.
- [ ] `APP_URL` in production must be the exact https origin the TV loads (mismatch → YouTube error 153).
- [ ] Manual real-YouTube check on the deployed domain (list in Done when).

## Slice 2 — Sing-along support (outline; full plan at its kickoff)

Status: planned

Brief §2, §6 vocal rows, §10 vocal UX, §11 vocal tests, P0 vocal rows + P1 "Room-level external vocal-removal setting" and "requests and host reminders". Research already done (`karaoke_versions` has `label` only, `schema.ts:204`; reservation inputs `reservations/schema.ts:4-22`; paste sheet confirm `paste-link-sheet.tsx:171-235`; `VersionSheet` `version-sheet.tsx:17`; settings sheet `settings-sheet.tsx:12`; `tests/rooms.db.test.ts:35` asserts the exact settings keys; settings go to guests in `rooms/snapshot.ts:110`). Open at its kickoff: where vocal type lives for pasted videos (reservation only vs metadata cache), seed backfill (`catalog/seed.json` labels "Karaoke"/"Instrumental karaoke"), selector layout, host badge + reminder layout.

## Slice 3 — P1 rest (outline)

Status: planned

Data API `videos.list` with optional `YOUTUBE_API_KEY` (`src/env.ts`, beside `src/server/youtube/oembed.ts`, widen `video_metadata_cache` status CHECK `schema.ts:145,238`), batch catalog validation (extend `scripts/catalog/verify.ts`), alternatives ranked by vocal preference (`loadAlternatives`, `rooms/snapshot.ts:15`), Open on YouTube in `FailedStrip`, songbook vocal filter, community vocal classifications through `catalog_contributions`, revalidate UNAVAILABLE versions, final §13 report.

## Follow-ups

Slice 1: `.shots/follow-ups.md` (4 items). Golden contract: `docs/contracts/yt-slice-1-playback.md`; suite `tests/contract-yt-slice-1.db.test.ts` (93 scenarios).
