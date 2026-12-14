# Brief (verbatim): YouTube Integration, Playback Reliability, and Sing-Along Support

Received 2026-12-14 via `/workflow:kickoff`. Plan: [`youtube-playback.md`](youtube-playback.md).

---

# Birit — YouTube Integration, Playback Reliability, and Sing-Along Support

Improve Birit's YouTube integration, video validation, playback reliability, stage experience, host playback controls, and support for videos containing vocals.

The objective is to make Birit behave like a modern, dedicated karaoke machine powered by YouTube, rather than a conventional embedded YouTube player.

Inspect the existing implementation before making changes. Reuse working functionality, identify gaps, and avoid unnecessary refactoring or regressions.

## 1. YouTube Video Validation

Improve video validation for both manually submitted YouTube links and existing songbook entries.

### URL normalization

Ensure that every submitted YouTube URL is normalized to exactly one video ID.

Support:

- Standard YouTube watch URLs.
- Shortened `youtu.be` URLs.
- Mobile YouTube URLs.
- YouTube embedded URLs.
- YouTube Mix URLs containing an individual video ID.
- Playlist URLs containing an individual video ID.
- URLs containing timestamps and tracking parameters.

Discard all unnecessary parameters, including `list`, `index`, `start_radio`, `si`, `t`, `start`, `end`, and `autoplay`.

Reject playlist-only URLs, malformed video IDs, unsupported URLs, and non-YouTube domains.

Use the normalized video ID for metadata retrieval, duplicate detection, catalog associations, reservations, and playback.

Never allow YouTube playlists or Mixes to influence Birit's playback sequence.

All videos should begin from `0:00` unless the host explicitly seeks to another playback position.

### Preflight validation

Support an optional YouTube Data API key for video metadata and embedding eligibility checks through the `videos.list` endpoint.

Where available, retrieve:

- Video title.
- Thumbnail.
- Channel information.
- Duration.
- Embedding eligibility.
- Geographic restrictions.
- Availability status.

Batch video validation requests where practical, particularly when validating the existing songbook.

The application's core functionality must remain usable without a YouTube Data API key.

Do not introduce integrated YouTube search functionality. Internal songbook search should remain independent of the YouTube search API.

A successful metadata response or `embeddable: true` must not be treated as a guarantee of successful playback.

## 2. Vocal Classification and Sing-Along Support

Birit must not exclusively support instrumental karaoke videos.

Some participants prefer singing along with the original artist, while others use external karaoke equipment capable of reducing or removing vocals.

Support traditional karaoke, original-vocal sing-along sessions, and external vocal-removal setups.

### YouTube link submission

When a guest submits a YouTube link, allow them to indicate whether the selected video contains vocals.

Integrate the following options into the existing song confirmation interface:

- **Instrumental / Karaoke** — Backing track without lead vocals.
- **With Vocals / Sing-Along** — Contains original or lead vocals.
- **Guide Vocals** — Contains supporting or guide vocals.
- **Not Sure** — The user is unsure whether the video contains vocals.

Keep this interaction lightweight. Use a compact selection control rather than introducing a separate mandatory screen.

Default to Not Sure for previously unclassified videos rather than incorrectly assuming that they are instrumental.

If the selected video already exists in the songbook with a known classification, preselect that classification while allowing the guest to override it for their reservation.

Do not automatically reject original music videos, lyric videos, or other videos containing vocals.

A guest must still be able to reserve a video even if they do not know its vocal classification.

Do not infer vocal characteristics solely from keywords in a YouTube video title.

### Reservation-level preferences

Distinguish between the video's actual vocal characteristics and the singer's preferred experience.

A video containing vocals may be used for:

- Singing along with the original artist.
- Singing with guide vocals.
- Singing with external vocal reduction or removal.

For example, a guest may reserve an original music video and request vocal removal using the karaoke speaker.

Store the vocal preference as part of the reservation.

Display relevant vocal information to the host without cluttering the guest interface or audience-facing stage.

### External vocal-removal equipment

The initial real-world hardware setup includes a JBL PartyBox 520 with external vocal-removal capabilities.

Introduce an optional room-level setting:

**External vocal removal available**

When enabled:

- Inform guests that the karaoke setup supports external vocal reduction or removal.
- Allow guests to request vocal removal when reserving videos containing vocals.
- Display this request in the host's upcoming queue.
- Provide a subtle reminder to the host before the affected song begins.
- Allow the host to manually configure the external equipment.

When disabled:

- Continue allowing videos containing vocals.
- Treat these videos as ordinary sing-along reservations.
- Do not display unavailable hardware-related options.

The implementation must be hardware-agnostic. Do not unnecessarily couple Birit to JBL or a specific speaker model.

Birit must not imply that it can remotely activate vocal removal unless an officially supported hardware integration has been verified and implemented.

The actual vocal-removal operation will be performed externally by the speaker or other compatible audio equipment.

### Songbook integration

Extend the existing songbook to support different vocal arrangements for the same canonical song.

Possible karaoke versions include:

- Instrumental karaoke.
- Original vocals.
- Guide vocals.
- Duet with supporting vocals.
- Acoustic karaoke.
- Alternative musical keys.

Clearly distinguish verified classifications from community-provided or unverified classifications.

Allow users to discover suitable versions based on their preferences.

Where appropriate, introduce simple songbook filters such as:

- All versions.
- Instrumental.
- With vocals.

Do not unnecessarily complicate the songbook interface with too many filters.

A reservation-level classification override must not automatically modify a globally published songbook entry.

Community-submitted classifications should follow the existing catalog moderation process.

### Data model considerations

Extend the existing media and reservation models where necessary.

Suggested fields include:

- `vocalType`: `INSTRUMENTAL`, `WITH_VOCALS`, `GUIDE_VOCALS`, or `UNKNOWN`.
- `vocalClassificationSource`: verified, curated, user-provided, or unknown.
- `requestVocalRemoval`: boolean.
- `externalVocalRemovalAvailable`: room-level boolean.

Adapt naming and structure to the existing architecture.

Avoid duplicating information unnecessarily.

When a video is replaced, re-evaluate or reconfirm its vocal classification. Preserve the singer's vocal-removal preference only where it remains applicable.

Restarting a song must preserve its existing vocal preferences.

### Playback behavior

Vocal preferences are informational and operational metadata.

Do not attempt to:

- Extract YouTube audio streams.
- Process embedded YouTube audio through unauthorized mechanisms.
- Implement software-based vocal isolation for YouTube videos.
- Modify the embedded player's audio tracks.
- Automatically control external hardware without a verified integration.

Continue using the official YouTube embedded player.

Vocal classification must not affect queue ordering, fair singer rotation, or ordinary playback behavior.

## 3. YouTube Player Error Handling

Properly distinguish and handle YouTube IFrame Player API errors.

| Error | Meaning | Expected behavior |
|---|---|---|
| 2 | Invalid video ID or parameters | Validate the submitted video |
| 5 | HTML5 playback error | Attempt a controlled retry |
| 100 | Deleted, private, or unavailable video | Offer a replacement |
| 101 | Embedding prohibited | Offer an alternative version |
| 150 | Embedding prohibited | Offer an alternative version |
| 153 | Missing HTTP Referer or equivalent client identification | Diagnose application configuration |

Verify the application's:

- Player initialization.
- Application origin.
- HTTP Referer behavior.
- Referrer-Policy.
- Content Security Policy.
- IFrame configuration.
- Production domain configuration.

Handle browser autoplay restrictions separately from video availability errors.

Maintain appropriate video availability states, such as:

- `UNKNOWN`
- `PLAYABLE`
- `RESTRICTED`
- `UNAVAILABLE`
- `TEMPORARY_ERROR`

Do not permanently blacklist videos due to temporary network interruptions, browser issues, regional restrictions affecting only certain users, or application configuration problems.

Implement bounded retries with appropriate timeout handling. Avoid endless loading states and retry loops.

Record relevant playback failure information for debugging without exposing technical errors or stack traces to the audience.

## 4. Intelligent Video Replacement and Fallback

A single unavailable video must never stop the entire karaoke session.

When a video fails to play:

1. Identify the affected reservation.
2. Determine whether the issue is temporary or a genuine playback restriction.
3. Attempt a controlled retry where appropriate.
4. Check Birit's internal songbook for alternative approved versions of the same song.
5. Notify the host and affected singer.
6. Allow the host or singer to replace the unavailable video.
7. Preserve the singer's reservation and queue priority.
8. If no replacement is immediately available, defer the affected reservation and continue with the next playable song.

When recommending replacement videos, consider the singer's existing vocal preference.

For example:

- Prefer instrumental versions if the singer selected instrumental karaoke.
- Include original-vocal versions if the singer prefers singing along.
- Include vocal versions where external vocal-removal equipment is available and the singer has requested it.

Do not silently substitute a different musical key, arrangement, or vocal classification without confirmation.

Allow users to paste a replacement YouTube link if no suitable catalog version is available.

Provide an optional **Open on YouTube** manual fallback where appropriate. Clearly communicate that playback outside Birit requires manual completion handling and cannot be reliably controlled through the embedded player API.

### Songbook integration

- Flag known unavailable or restricted versions.
- Exclude known unplayable versions from recommendations where appropriate.
- Recommend alternative verified versions.
- Maintain availability check timestamps.
- Allow previously restricted or unavailable versions to be revalidated.
- Distinguish permanent video removal from temporary or environment-specific playback failures.

Do not attempt to bypass genuine YouTube embedding restrictions.

## 5. Dedicated Stage Playback Experience

The stage should behave like a dedicated karaoke machine rather than an interactive YouTube website.

All routine playback operations should be performed through Birit's authorized host and co-host interfaces.

The audience-facing stage should remain distraction-free and prioritize the karaoke video, lyrics, current singer, and upcoming singer information.

### YouTube player configuration

Use officially supported YouTube IFrame Player API parameters where applicable:

- `controls: 0` — Hide standard YouTube playback controls.
- `disablekb: 1` — Disable YouTube player keyboard shortcuts.
- `fs: 0` — Disable the native YouTube fullscreen button.
- `playsinline: 1` — Maintain inline playback on supported devices.
- `rel: 0` — Limit related video recommendations to the same channel when shown.
- `enablejsapi: 1` — Enable programmatic playback management.

Configure the correct application origin and referrer behavior.

Provide Birit's own fullscreen or theater-mode functionality for the dedicated stage.

### Stage interaction requirements

- Minimize unnecessary direct interaction with the YouTube player.
- Hide standard playback controls where officially supported.
- Prevent unintended YouTube keyboard shortcuts.
- Avoid redundant Birit playback controls on the audience-facing stage.
- Provide a local activation control when browser autoplay policies require user interaction.
- Provide a secure emergency playback fallback if the host's remote controls become unavailable.
- Detect unexpected playback state changes.
- Synchronize actual player state with Birit's playback coordinator.
- Avoid conflicting commands and playback synchronization loops.

The stage must automatically transition to Birit's next-singer announcement when a song finishes.

When the reservation queue is empty, return to Birit's idle screen.

Never allow YouTube recommendations, playlists, or Mixes to determine the next song.

Some YouTube-provided interactions may remain available despite supported player configurations. Acknowledge this limitation and design around it.

### Vocal preference reminders

Do not unnecessarily display vocal classification or external audio configuration information on the audience-facing stage.

Host-specific audio reminders should primarily appear within the host interface.

A singer requesting external vocal removal should not be forced to interact with the stage device.

## 6. Host and Co-host Playback Controls

Birit must provide a centralized playback control interface for authorized hosts and co-hosts.

Mandatory playback controls:

- Play.
- Pause.
- Resume.
- Restart Song.
- Skip Song.
- Seek.
- Playback volume.
- Mute and unmute.

Additional stage controls should include fullscreen or theater mode, intermission, and automatic queue progression settings where appropriate.

Fullscreen operations that require local browser interaction must be handled appropriately on the stage device.

Playback volume refers to the embedded YouTube player's volume, not the physical speaker's master volume or microphone amplification.

### UI/UX requirements

- Make primary playback controls immediately accessible.
- Clearly distinguish Restart, Play/Pause, and Skip.
- Use intuitive icons with accessible labels.
- Display the current song and singer.
- Display the current playback position and total duration when available.
- Provide immediate feedback when playback commands are acknowledged.
- Clearly communicate loading, buffering, disconnected, paused, playing, and error states.
- Disable controls when the requested action is unavailable.
- Avoid optimistic playback states that contradict the actual stage player state.
- Display relevant vocal preferences for the current and upcoming reservations.
- Surface external vocal-removal requests when applicable.
- Preserve Birit's established design system, Electric Lime identity, typography, and component consistency.
- Ensure controls are comfortable to operate on mobile devices.
- Avoid unnecessary confirmation dialogs for frequent, non-destructive operations.

Guests must not be able to issue unauthorized playback commands.

## 7. Restart Song Feature — P0

Provide a dedicated **Restart Song** action within Birit's host and co-host playback controls.

This is particularly important during karaoke sessions when singers miss their cue, are not ready, or want another attempt.

### Expected behavior

- Restart the currently active karaoke video from `0:00`.
- Automatically resume playback after restarting, even if the song was previously paused.
- Retain the current singer.
- Retain the current reservation.
- Retain the reservation's vocal classification and vocal-removal preference.
- Preserve the upcoming queue and singer rotation.
- Do not create a new reservation.
- Do not count restarting as an additional performance.
- Do not trigger the next-singer announcement.
- Do not trigger the transition countdown.
- Synchronize the updated playback position across connected clients.
- Prevent duplicate restart commands from causing playback inconsistencies.

Use the official YouTube IFrame Player API through `seekTo(0, true)` followed by `playVideo()`, with appropriate handling for asynchronous player behavior.

### UI/UX requirements

- Place Restart alongside the primary playback controls.
- Use an intuitive restart icon, such as Lucide's `RotateCcw`.
- Clearly distinguish Restart from Skip and Previous Song.
- Provide visual feedback after the stage acknowledges the command.
- Do not require a confirmation dialog.
- Disable Restart when no song is currently active.
- Restrict Restart to authorized hosts and co-hosts.

Do not introduce a Previous Song feature for the meantime, since replaying a completed song could interfere with the singer rotation.

Restarting must affect only the currently active song, never the reservation queue.

## 8. Playback Coordination and Real-time Synchronization

All playback commands must be handled through Birit's playback coordinator rather than relying on direct interaction with the embedded YouTube player.

The backend remains authoritative for reservations, permissions, queue ordering, and playback lifecycle.

The stage remains authoritative for actual YouTube player state and playback observations.

### Requirements

- Assign unique identifiers to playback commands.
- Associate commands with the active playback session.
- Validate permissions server-side.
- Require stage acknowledgments where appropriate.
- Handle duplicate commands idempotently.
- Reject stale commands.
- Ignore events originating from previous playback sessions.
- Prevent multiple clients from simultaneously advancing the queue.
- Prevent duplicate completion events from advancing the queue twice.
- Ensure delayed restart commands cannot restart a different song.
- Ensure delayed skip commands cannot skip a different song.
- Synchronize playback state across connected clients.
- Synchronize reservation vocal preferences across relevant interfaces.
- Avoid unnecessary high-frequency database writes.
- Recover authoritative room state following reconnection.

If the host disconnects, the stage must continue playing and automatically advance through the reservation queue while connected to the backend.

If the stage temporarily disconnects or refreshes, recover the active reservation and approximate playback position where possible.

Do not introduce unnecessary architectural complexity if the existing playback coordinator can be extended reliably.

## 9. YouTube Platform Compliance

Use officially supported YouTube player configurations and APIs.

Do not:

- Bypass genuine embedding restrictions.
- Extract video or audio streams.
- Download unauthorized YouTube media.
- Introduce unofficial video extraction dependencies.
- Proxy YouTube audiovisual content through Birit's backend.
- Block or interfere with advertisements.
- Place transparent overlays over the YouTube player to intercept interactions.
- Conceal mandatory YouTube branding.
- Block required player interactions.
- Manipulate the cross-origin iframe through unsupported techniques.
- Circumvent geographic or age-related restrictions.
- Implement unauthorized software-based vocal removal.

The goal is to minimize unintended interaction with the embedded player while preserving compliance and playback reliability.

External hardware-based vocal reduction should remain independent of the YouTube player and Birit's application architecture.

## 10. UI/UX and Design Review

Discover and actively utilize available UI/UX, frontend design, accessibility, and visual review skills.

Preserve and reinforce Birit's established visual identity:

- Electric Lime as the primary brand accent.
- Restrained use of accent colors.
- Manrope for branding and display typography.
- Geist Sans for operational interfaces.
- Clean, modern, consumer-facing design.
- Consistent light and dark modes.
- Distraction-free dark stage interface.

Review the actual rendered interfaces for:

- Host playback controls.
- Co-host playback controls.
- Guest reservation management.
- Video validation and preview.
- Vocal classification selection.
- Sing-along reservations.
- External vocal-removal requests.
- Room-level audio equipment settings.
- Songbook version selection.
- Unavailable video notifications.
- Alternative version selection.
- Song replacement.
- Stage playback.
- Stage idle screen.
- Stage transition screen.
- Loading and buffering states.
- Autoplay activation.
- Stage disconnection and reconnection.

### Vocal selection UX

Make the distinction between instrumental karaoke and videos with vocals immediately understandable.

Prefer familiar, concise labels such as:

- Instrumental
- With vocals
- Guide vocals
- Not sure

If external vocal removal is available and relevant to the selected video, progressively disclose the additional option to request it.

Do not show irrelevant options or technical audio terminology to ordinary guests.

Avoid turning a simple song reservation into a complicated configuration process.

Make error states understandable to ordinary users.

Avoid displaying raw YouTube error codes unless they are presented within an appropriate technical troubleshooting interface.

Test on mobile and desktop browsers, with particular attention to laptop-connected TVs and projectors.

Maintain readable typography, accessible contrast, comfortable touch targets, and consistent interaction patterns.

## 11. Automated Testing and Acceptance Criteria

Add or update automated tests covering the following scenarios.

### URL validation

- Regular YouTube URLs.
- Shortened URLs.
- Mobile URLs.
- YouTube Mix URLs.
- Playlist URLs containing individual video IDs.
- Timestamp and tracking parameter removal.
- Playlist-only URL rejection.
- Invalid video IDs.
- Malicious lookalike domains.
- Duplicate detection across different URL formats.

### Vocal classification and sing-along support

- Guests can reserve instrumental karaoke videos.
- Guests can reserve videos containing original vocals.
- Guests can reserve videos containing guide vocals.
- Guests can reserve unclassified videos.
- Known songbook classifications are preselected appropriately.
- Guests can override vocal classification for their own reservations.
- Reservation overrides do not unintentionally modify the public songbook.
- Original music videos are not automatically rejected.
- Vocal preferences are visible to authorized hosts.
- External vocal-removal options appear only when applicable.
- Rooms without vocal-removal equipment remain fully functional.
- Vocal-removal requests persist across reconnections.
- Restarting preserves vocal preferences.
- Replacing a video appropriately reconfirms its classification.
- Alternative recommendations consider the singer's vocal preferences.
- Vocal classifications do not affect queue ordering.
- Birit does not falsely indicate that it has activated external vocal-removal equipment.

### Video validation and error handling

- Successful metadata retrieval.
- Missing optional API key.
- Unavailable metadata.
- Restricted embedding.
- Deleted or private videos.
- Temporary network failures.
- Autoplay restrictions.
- Player initialization failures.
- Error 153 configuration problems.
- Bounded retry behavior.
- Alternative karaoke version selection.
- Replacement without losing reservation priority.
- Queue continuation after playback failures.

### Playback controls

- Play and pause.
- Resume.
- Seek.
- Volume adjustment.
- Mute and unmute.
- Restart while playing.
- Restart while paused.
- Repeated restart commands.
- Unauthorized restart attempts.
- Stale restart commands.
- Restart position synchronization.
- Reservation and queue preservation after restart.
- Skip handling.
- Duplicate skip prevention.

### Stage reliability

- Stage initialization.
- Host disconnection without playback interruption.
- Stage reconnection.
- Playback session restoration.
- Duplicate completion events.
- Stale playback events.
- Automatic next-song progression.
- Empty queue returning to the idle screen.
- Prevention of YouTube Mix or playlist progression.

Use deterministic player mocks for automated tests where appropriate, and perform manual integration testing against actual YouTube embedded playback.

Do not consider the feature complete based solely on mocked tests.

## 12. Implementation Priorities

### P0 — Mandatory

- Strict YouTube URL normalization.
- Correct individual video playback.
- YouTube error classification and handling.
- Production origin and referrer configuration.
- Dedicated stage player configuration.
- Authorized remote playback controls.
- Restart Song functionality.
- Playback command synchronization.
- Automatic queue progression.
- Failed video handling.
- Reservation replacement.
- Queue preservation.
- Stage reconnection.
- Vocal classification during YouTube link submission.
- Instrumental and With Vocals reservation options.
- Support for guide vocals and unknown classifications.
- Host visibility of reservation vocal preferences.
- Appropriate persistence of vocal preferences.
- Core automated and manual playback testing.

### P1 — Implement if P0 is stable

- Optional YouTube Data API preflight validation.
- Batch songbook availability validation.
- Intelligent alternative version recommendations.
- Periodic catalog availability revalidation.
- Manual Open on YouTube fallback.
- Enhanced playback diagnostics.
- Room-level external vocal-removal setting.
- External vocal-removal requests and host reminders.
- Songbook vocal classification filters.
- Community-contributed vocal classifications.
- Additional stage layout refinements.

### Deferred

- Direct YouTube search integration.
- Software-based vocal isolation.
- Direct JBL PartyBox integration.
- Automated external speaker configuration.
- Microphone audio processing.
- Musical pitch manipulation.
- Advanced audio effects.
- Additional media providers.

Given the Tuesday release deadline, prioritize playback reliability, security, and the actual karaoke experience over secondary improvements.

Do not sacrifice the working core application to introduce unnecessary abstractions or elaborate UI changes.

## 13. Final Review

After implementation, provide a concise report containing:

- Features implemented.
- Existing functionality improved.
- Tests added and results.
- Manual YouTube playback validation results.
- Instrumental and original-vocal playback validation.
- Vocal classification implementation details.
- External audio equipment limitations.
- Security considerations.
- Known limitations of the official YouTube player.
- Remaining issues.
- Deferred improvements.
- Database migrations, if applicable.
- Any configuration or environment variables required for production.

Be transparent about functionality that could not be fully implemented or verified.

The final experience should allow the host to control the karaoke session remotely without constantly interacting with the stage device or embedded YouTube player.

Birit should accommodate different singing preferences rather than restricting everyone to traditional instrumental karaoke.

Whether participants want to sing using backing tracks, sing along with their favorite artists, or use external vocal-removal equipment, the reservation and playback experience should remain equally straightforward.

**YouTube provides the media. Birit provides the remote control, owns the queue, and manages the entire karaoke experience.**
