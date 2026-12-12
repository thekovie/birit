# Project Brief — Filipino-first Karaoke Web Application

## 1. Project Overview

Build a modern, production-ready, mobile-first karaoke web application designed primarily for in-person social gatherings in the Philippines.

Filipinos commonly use YouTube as an alternative to traditional karaoke and videoke machines. However, this creates several problems:

- Everyone shares a single device to find songs.
- Song reservations are difficult to organize.
- One person may monopolize the karaoke queue.
- Guests accidentally interrupt playback.
- Someone must constantly operate the playback device.
- Singers do not know when their turn is approaching.
- YouTube Mixes and playlists interfere with the intended song sequence.

The application should solve these problems by transforming an existing TV, projector, or laptop into a dedicated karaoke machine while allowing participants to use their own phones to reserve songs.

**Product proposition: Your phone is the songbook. Your TV is the karaoke machine. Everyone gets their turn.**

### Target audience

- Filipino households
- Barkada gatherings
- Family reunions
- Airbnb outings
- Birthday celebrations
- Private Christmas parties
- Small private gatherings

This is an in-person karaoke application, not an online singing platform or Discord karaoke bot.

### Deadline

The functional MVP must be production-ready by Tuesday, December 15, 2026.

Prioritize completing and testing the entire core user journey before implementing secondary features.

---

## 2. Instructions for the Implementing Agent

Act as a senior full-stack software engineer, product designer, and UI/UX specialist.

Before implementation:

1. Inspect the existing repository, available tooling, development environment, and installed agent skills.
2. Identify and utilize relevant frontend design, UI/UX, accessibility, security, architecture, testing, and code-review skills.
3. Research relevant interaction patterns from established karaoke applications, digital jukeboxes, shared music queues, and modern event applications.
4. Produce an actionable implementation plan.
5. Establish a cohesive design system.
6. Implement the application incrementally, testing each major feature.
7. Conduct a final functional, security, accessibility, and visual review.

Do not merely generate a generic dashboard or scaffolded CRUD application.

Exercise product judgment. If a requirement has a better implementation alternative, document the reasoning and proceed with the most appropriate approach, provided the core product requirements are preserved.

Avoid unnecessary dependencies, premature abstractions, and overengineering.

Do not mark functionality as completed unless it has actually been implemented and tested.

---

## 3. Product Naming and Branding

The application does not yet have an official name.

You are tasked with proposing a memorable and distinctive product name before finalizing the branding.

### Naming criteria

- Short and easy to pronounce.
- Ideally one or two syllables, where appropriate.
- Memorable among Filipino users.
- Associated with singing, music, karaoke, gatherings, or shared experiences.
- Suitable for both Filipino and international audiences.
- Easy to communicate verbally.
- Suitable as a domain name.
- Not overly generic.
- Not confusingly similar to existing karaoke platforms.
- Not dependent on the YouTube brand.
- Capable of supporting future product expansion.

Consider Filipino words, creative combinations, and abstract brand names.

Generate at least 15 candidate names, evaluate them, and shortlist the five strongest candidates.

Where internet access is available, check for obvious existing product conflicts, domain availability, and trademark concerns. Do not claim availability unless verified.

Select a recommended working name with a rationale. Keep the branding configurable so the name can be changed later without extensive refactoring.

### Branding direction

The visual identity should communicate:

- Music
- Celebration
- Friendship
- Energy
- Simplicity
- Filipino hospitality
- Modern technology

Avoid generic microphone logos unless they are executed in a genuinely distinctive manner.

Create an appropriate logo, favicon, application icon, and PWA icon set.

---

## 4. Core Product Principles

### 4.1 In-person karaoke first

The application coordinates participants who are physically present at the same gathering.

Do not implement remote microphone streaming, virtual singing rooms, or Discord integration.

### 4.2 Minimal guest friction

Guests should not be required to:

- Create an account.
- Download an application.
- Verify their email address.
- Complete unnecessary CAPTCHA challenges.
- Understand complicated settings.

The primary guest journey is:

Scan QR → Enter name → Paste YouTube link → Reserve song → Sing.

### 4.3 Independent stage

The playback device must operate independently from the host's phone.

The host should be able to lock their phone, close their browser, or temporarily disconnect without interrupting the karaoke session.

### 4.4 Application-controlled queue

YouTube is the media provider.

The application exclusively controls the reservation queue, singer rotation, and playback sequence.

YouTube must never automatically take over the application's queue.

### 4.5 Reliability over feature count

Prioritize:

- Playback reliability.
- Accurate queue synchronization.
- Session recovery.
- Clear error handling.
- Secure permissions.
- Responsive interfaces.
- Graceful reconnection.

---

## 5. User Roles

### 5.1 Host

The host is the owner and administrator of a karaoke room.

Capabilities:

- Create a room.
- Configure room settings.
- Generate invitation links and QR codes.
- Approve or reject guests.
- Remove guests.
- Lock or unlock the room.
- Enable or disable new reservations.
- Reserve songs.
- Reserve songs for others.
- Manage and reorder reservations.
- Play, pause, resume, restart, and skip songs.
- Configure queue behavior.
- Pair or disconnect a stage device.
- Close the karaoke session.

The host is also permitted to participate as a singer.

### 5.2 Guest

Capabilities:

- Join through a QR code, invitation link, or room code.
- Enter a display name.
- Submit a YouTube video link.
- Preview and confirm the video.
- Reserve songs.
- View the current singer and song.
- View the upcoming queue.
- See their own reservations.
- Cancel their pending reservations.
- Replace an incorrect video while retaining their reservation position.
- Recover an existing session.

Guests must not control shared playback unless explicitly granted permission.

### 5.3 Stage

The stage is the dedicated playback device connected to a TV, projector, or speaker system.

Responsibilities:

- Play embedded YouTube videos.
- Display the current singer.
- Display upcoming singers.
- Display the invitation QR code when appropriate.
- Execute authorized playback commands.
- Report playback state to the backend.
- Report video completion and playback errors.
- Reconnect automatically.
- Continue operating when the host disconnects.

The stage must have separate authentication from guests and hosts.

### 5.4 Co-host — P1

If implementation time permits, allow the host to delegate selected room-management permissions to another participant.

Co-hosts must not automatically receive room ownership or the ability to permanently close the room.

---

## 6. Room Creation and Guest Invitations

### Room creation

Allow a user to create a karaoke room with minimal information:

- Host name.
- Room name, optionally generated automatically.

Advanced settings should be optional and progressively disclosed.

Recommended defaults:

| Setting | Default |
|---|---|
| Room visibility | Private and unlisted |
| Guest approval | Disabled |
| Invitations | Enabled when shared |
| Queue mode | Fair rotation |
| Maximum pending reservations per guest | 3 |
| Automatic playback progression | Enabled |
| Guest playback control | Disabled |
| Transition countdown | 5 seconds |

The room should have:

- A unique internal identifier.
- A human-readable room code.
- A revocable guest invitation token.
- A persistent host session.
- A configurable expiration policy.

### Guest joining

Guests can join through:

- QR code.
- Direct invitation link.
- Manual room code entry.

Prompt only for a display name.

Support Filipino names, nicknames, spaces, Unicode characters, and duplicate display names.

Duplicate names must not cause identity collisions.

If guest approval is enabled, display a waiting-for-approval screen and notify the guest when approved or rejected.

### Invitation security

- Room codes must not grant host permissions.
- Invitation tokens must be separate from stage pairing tokens.
- Hosts must be able to revoke and regenerate invitations.
- Removed participants must not regain their previous privileges through stale tokens.
- Apply sensible rate limits to room creation and joining.
- Use conditional bot protection where justified.

Do not introduce CAPTCHA friction unnecessarily.

---

## 7. YouTube Integration — Mandatory Requirements

### 7.1 Link-based reservations only

The MVP must NOT include integrated YouTube search.

Guests will independently search for their preferred karaoke videos using YouTube and paste the video link into the application.

Provide a clearly labeled shortcut:

"Find a song on YouTube"

Open YouTube externally without unnecessarily losing the user's current room session.

The reservation interface should also provide a paste-from-clipboard action where browser permissions allow it.

Manual pasting must always remain available.

### 7.2 Official embedded playback

Use the official YouTube IFrame Player API.

Do not:

- Download YouTube videos.
- Extract video or audio streams.
- Proxy media through the application backend.
- Block YouTube advertisements.
- Bypass geographic restrictions.
- Circumvent embedding restrictions.
- Obscure required player controls or branding.
- Use unofficial scraping as a dependency.

Videos should stream directly from YouTube to the stage browser.

### 7.3 URL normalization — critical P0 requirement

YouTube frequently includes playlist or Mix parameters when users copy video links.

For example:

    https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=RDdQw4w9WgXcQ&start_radio=1

The application must extract only:

    dQw4w9WgXcQ

The canonical video URL becomes:

    https://www.youtube.com/watch?v=dQw4w9WgXcQ

Discard all unrelated parameters, including:

- list
- index
- start_radio
- si
- t
- start
- end
- autoplay
- feature
- Tracking parameters
- Playlist parameters

Every reservation represents exactly one video.

Every song starts from the beginning unless the host explicitly seeks during playback.

Supported URL formats:

- youtube.com/watch?v=VIDEO_ID
- www.youtube.com/watch?v=VIDEO_ID
- m.youtube.com/watch?v=VIDEO_ID
- youtu.be/VIDEO_ID
- youtube.com/embed/VIDEO_ID
- YouTube video URLs containing Mix parameters.
- YouTube video URLs containing playlist parameters.
- YouTube URLs containing timestamps and tracking parameters.

Reject:

- Playlist-only URLs.
- YouTube Mix URLs without an individual video ID.
- YouTube Shorts for the MVP.
- Non-YouTube URLs.
- Unsupported or malformed URLs.
- Invalid video identifiers.

Security requirements:

- Parse URLs using a proper URL parser.
- Validate the hostname against an explicit allowlist.
- Do not rely on substring matching.
- Validate video IDs using the expected 11-character format.
- Apply server-side validation regardless of frontend validation.
- Never fetch arbitrary user-submitted URLs from the backend.
- Construct metadata requests using trusted endpoints and validated video IDs.

Store the extracted video ID as the canonical media identifier.

Use the equivalent of `player.loadVideoById()`.

Never use `loadPlaylist()` for karaoke reservations.

### 7.4 Video metadata

Retrieve available metadata, including:

- Video title.
- Thumbnail.
- Channel name, when available.
- Video duration, when available.

Prefer a supported, keyless metadata mechanism where practical, such as YouTube oEmbed for basic information.

A YouTube Data API key may be supported as an optional enhancement for richer metadata and preflight validation.

The application must remain functional without a YouTube Data API key.

Do not treat a successful metadata response as proof that the video can be embedded.

Follow applicable YouTube metadata storage and refresh policies.

### 7.5 Playback failures

Handle:

- Deleted videos.
- Private videos.
- Embedding restrictions.
- Geographic restrictions.
- Autoplay restrictions.
- Network interruptions.
- Playback timeouts.
- Player initialization failures.
- Unsupported devices.

If playback fails:

1. Clearly identify the affected reservation.
2. Notify the host and affected singer.
3. Allow retrying or replacing the video.
4. Prevent the entire queue from becoming blocked.
5. Preserve the affected singer's opportunity to sing.
6. Advance to the next playable reservation when appropriate.

Do not endlessly retry failed videos.

---

## 8. Reservation Management

Each reservation must have a unique identifier and reference:

- Room.
- Requester.
- Performer.
- YouTube video ID.
- Available video metadata.
- Creation timestamp.
- Queue ordering information.
- Reservation status.

Suggested lifecycle:

    PENDING
       |
       v
    CALLED
       |
       v
    PLAYING
       |
       +----> COMPLETED
       |
       +----> SKIPPED
       |
       +----> FAILED

Additional states may include CANCELLED, DEFERRED, and NEEDS_REPLACEMENT.

Guests should be able to:

- Reserve a video.
- Preview its metadata.
- Cancel a pending reservation.
- Replace a pending video.
- View reservation status.

Replacing a video must retain its existing reservation identity and queue priority.

A singer must not lose their place simply because they copied the wrong karaoke version.

Detect duplicate video reservations using normalized video IDs.

Duplicates should produce a warning rather than an unconditional rejection, since different participants may legitimately want to sing the same song.

Prevent accidental duplicate submissions caused by double taps, retries, or reconnections.

---

## 9. Queue Management

Implement two mandatory queue modes.

### 9.1 Fair rotation — default

Each singer should receive an opportunity to sing before another singer performs their additional reservations.

Example reservations:

    Miguel: Song A, Song B, Song C
    Kovie:  Song D, Song E
    Rafa:   Song F
    JD:     Song G

Expected order:

    1. Miguel - Song A
    2. Kovie  - Song D
    3. Rafa   - Song F
    4. JD     - Song G
    5. Miguel - Song B
    6. Kovie  - Song E
    7. Miguel - Song C

The implementation must define deterministic behavior for:

- Late-arriving singers.
- Newly submitted reservations.
- Guests who leave.
- Cancelled reservations.
- Failed videos.
- Deferred singers.
- Assisted reservations.
- Host overrides.
- Switching queue modes.
- Concurrent submissions.

Maintain stable ordering where possible.

Do not unexpectedly change the current song or already announced next singer when another guest joins.

### 9.2 Classic FIFO

Songs are played in the order they were reserved, similar to a traditional videoke machine.

### 9.3 Host overrides

The host can:

- Move a song to the next position.
- Reorder pending songs.
- Remove a reservation.
- Skip a song.
- Defer a singer.
- Restart a song.
- Switch queue modes.

Overrides should be explicit and reflected immediately across connected devices.

Do not implement the queue as an uncontrolled mutable array shared among clients.

The backend must be authoritative.

---

## 10. Stage Playback Architecture

The stage is responsible for actual YouTube playback.

The server is responsible for:

- Determining the next reservation.
- Authorizing commands.
- Maintaining room state.
- Preventing concurrent or duplicate transitions.

Recommended playback state machine:

    +-----------+
    |   IDLE    |
    +-----+-----+
          |
          | Reservation available
          v
    +-----------+
    |   CALLED  |
    +-----+-----+
          |
          | Countdown / host confirmation
          v
    +-----------+
    |  LOADING  |
    +-----+-----+
          |
          v
    +-----------+      +-----------+
    |  PLAYING  |<---->|  PAUSED   |
    +-----+-----+      +-----------+
          |
          | Ended / skipped / failed
          v
    +-----------+
    |TRANSITION |
    +-----+-----+
          |
          +----> Next reservation
          |
          +----> IDLE if queue is empty

### Important behavior

- Only one active stage device should control playback per room.
- Use a renewable stage lease or equivalent mechanism.
- Handle stale stage connections.
- Commands should have unique identifiers.
- Commands should be acknowledged by the stage.
- Playback-completion events must be idempotent.
- Ignore stale events from previous playback sessions.
- A double skip must not unintentionally skip two songs.
- A disconnected host must not interrupt playback.
- A refreshed stage should recover the current reservation.
- If possible, recover the approximate playback position.
- If autoplay is blocked, present a clear local activation control.

When the queue is empty, return to the idle screen.

Do not automatically play YouTube recommendations or Mix entries as part of the karaoke queue.

---

## 11. UI/UX Design Direction

Use available UI/UX, frontend design, accessibility, and visual review skills throughout implementation.

The ASCII wireframes below communicate information hierarchy and functionality. They are not pixel-perfect designs.

Improve upon them where appropriate.

### Visual style

Create a distinctive, polished, consumer-facing application.

The design should feel like a modern music and social experience, rather than a corporate management dashboard.

Consider:

- Bold but controlled typography.
- A distinctive visual identity.
- Strong contrast.
- Dark theater-oriented stage design.
- Mobile-first layouts.
- Thoughtful micro-interactions.
- Generous touch targets.
- Consistent spacing.
- Meaningful empty states.
- Intentional animation.
- Accessible color combinations.
- Reduced-motion support.
- Responsive behavior.
- Skeleton loading states where appropriate.

Avoid:

- Generic AI-generated dashboard aesthetics.
- Excessive gradients.
- Excessive glassmorphism.
- Gratuitous decorative cards.
- Tiny text.
- Unnecessary badges.
- Overly complex navigation.
- Excessive animations.
- Icon-only controls without accessible labels.
- Visual clutter during playback.

Use a coherent design system with reusable typography, spacing, color, elevation, and interaction tokens.

The guest interface should support both light and dark environments if practical.

The stage should prioritize a dark, distraction-free presentation.

---

## 12. UI Wireframes

### 12.1 Landing page

    +--------------------------------------+
    | [LOGO] PRODUCT NAME        [Join]     |
    |                                      |
    |       Your next karaoke party       |
    |            starts here.              |
    |                                      |
    |    Your phone is the songbook.       |
    |    Your TV is the karaoke machine.   |
    |                                      |
    |     [ Start a Karaoke Party ]        |
    |     [     Join a Party      ]        |
    |                                      |
    |   01. Connect a screen               |
    |   02. Invite your friends            |
    |   03. Reserve songs and sing         |
    |                                      |
    |       No app installation needed.    |
    +--------------------------------------+

The landing page should immediately explain the product.

Avoid lengthy marketing sections before the primary actions.

### 12.2 Create room

    +--------------------------------------+
    | < Back          Create a party       |
    |                                      |
    | Your name                            |
    | [ Kovie                            ] |
    |                                      |
    | Party name                           |
    | [ Barkada Christmas Party          ] |
    |                                      |
    | v Advanced settings                  |
    |                                      |
    | Fair singer rotation           [ON]  |
    | Maximum reservations            [3]  |
    | Require guest approval       [OFF]  |
    |                                      |
    | [          Create party            ] |
    +--------------------------------------+

Advanced settings should not obstruct the initial creation flow.

### 12.3 Join room

    +--------------------------------------+
    |              [ LOGO ]                |
    |                                      |
    |          You're invited to           |
    |       Barkada Christmas Party        |
    |                                      |
    |          8 people connected          |
    |                                      |
    | What should we call you?             |
    | [ Your name                        ] |
    |                                      |
    | [           Join party             ] |
    |                                      |
    | Already joined before?               |
    | Recover your session                 |
    +--------------------------------------+

The join page must feel welcoming and require minimal interaction.

### 12.4 Guest home

    +--------------------------------------+
    | [LOGO] Barkada Party            [...]|
    | Room: KTV826     Live - 8 people     |
    +--------------------------------------+
    | NOW SINGING                          |
    |                                      |
    | [Thumb]  Bakit Ngayon Ka Lang        |
    |          Miguel                      |
    |                                      |
    | =========----------    Playing      |
    +--------------------------------------+
    | YOUR TURN                            |
    |                                      |
    | You have 2 songs reserved.           |
    | Your next turn is in 3 songs.        |
    |                                      |
    | [        + Reserve a song          ] |
    +--------------------------------------+
    | YOUR RESERVATIONS              2/3   |
    |                                      |
    | #3   214                       [...] |
    |      Rivermaya                       |
    |                                      |
    | #7   Narda                     [...] |
    |      Kamikazee                       |
    +--------------------------------------+
    | Home       Queue       Reserve       |
    +--------------------------------------+

The primary guest actions should be immediately visible.

Do not require guests to navigate multiple screens just to reserve a song.

### 12.5 Reserve song

    +--------------------------------------+
    | < Back          Reserve a song       |
    |                                      |
    | What are you singing next?           |
    |                                      |
    | YouTube video link                   |
    | [ https://youtu.be/...      ] [Paste]|
    |                                      |
    | Copy a karaoke or videoke video      |
    | link from YouTube.                   |
    |                                      |
    | [          Preview song            ] |
    |                                      |
    | [      Find a song on YouTube      ] |
    |                                      |
    | Tip: Playlist and Mix links are      |
    | automatically reduced to one song.   |
    +--------------------------------------+

Make the instructions understandable to non-technical users.

Do not expose video IDs or URL normalization terminology unnecessarily.

### 12.6 Reservation confirmation

    +--------------------------------------+
    | < Back           Confirm song        |
    |                                      |
    | +----------------------------------+ |
    | |                                  | |
    | |         VIDEO THUMBNAIL          | |
    | |                                  | |
    | +----------------------------------+ |
    |                                      |
    | 214 - Rivermaya Karaoke Version      |
    | YouTube Channel                      |
    |                                      |
    | Who's singing?                       |
    | [ Kovie                          v ] |
    |                                      |
    | [          Reserve song            ] |
    | [       Use a different link       ] |
    +--------------------------------------+

If duration is available, display it.

Clearly communicate if metadata cannot be retrieved.

Do not present unavailable metadata as verified information.

### 12.7 Shared queue

    +--------------------------------------+
    | < Back          Song queue      [...]|
    |                                      |
    | Fair rotation          8 songs left  |
    +--------------------------------------+
    | PLAYING                              |
    | [Thumb]  Song A                      |
    |          Miguel                      |
    +--------------------------------------+
    | UP NEXT                              |
    | 1 [Thumb]  Song B                    |
    |            Rafa                      |
    |                                      |
    | 2 [Thumb]  Song C                    |
    |            JD                        |
    |                                      |
    | 3 [Thumb]  214                       |
    |            You                       |
    |                                      |
    | 4 [Thumb]  Song E                    |
    |            Donny                     |
    +--------------------------------------+
    | Home       Queue       Reserve       |
    +--------------------------------------+

Highlight the current user's reservations through clear typography or subtle visual treatment.

Do not rely solely on color.

### 12.8 Host control center

    +--------------------------------------+
    | [LOGO] Barkada Party       [Settings]|
    | Stage connected         8 guests     |
    +--------------------------------------+
    | NOW PLAYING                          |
    |                                      |
    | [Thumb]  214                         |
    |          Kovie                       |
    |                                      |
    | ========------------  01:42 / 04:12  |
    |                                      |
    | [Restart]  [Pause/Play]  [Skip]       |
    +--------------------------------------+
    | [Invite] [Guests] [Stage] [Reserve]  |
    +--------------------------------------+
    | UPCOMING QUEUE                       |
    | Fair rotation                  [...] |
    |                                      |
    | :: 1. Narda - Rafa             [...] |
    | :: 2. Beer - Miguel            [...] |
    | :: 3. Song C - JD              [...] |
    |                                      |
    | [ Manage all reservations ]         |
    +--------------------------------------+
    | Host      Queue      Guests          |
    +--------------------------------------+

The host interface should prioritize operational efficiency.

Common actions should require minimal taps.

Destructive actions such as closing the room or clearing the entire queue require confirmation.

### 12.9 Guest management

    +--------------------------------------+
    | < Back          Participants         |
    |                                      |
    | [ Search participants              ] |
    |                                      |
    | Pending approval (2)                 |
    |                                      |
    | Ana              [Approve] [Reject]  |
    | Luis             [Approve] [Reject]  |
    |                                      |
    | Connected participants (8)           |
    |                                      |
    | Kovie         Host              [...]|
    | Miguel        3 reservations    [...]|
    | Rafa          1 reservation     [...]|
    | JD            No reservations   [...]|
    |                                      |
    | [ Lock room ]     [ Invite guests ]  |
    +--------------------------------------+

Support disconnected participants without unnecessarily removing their reservations.

### 12.10 Stage pairing

    +--------------------------------------+
    | < Back          Connect a stage      |
    |                                      |
    | Connect your TV, laptop, or          |
    | projector to this karaoke room.     |
    |                                      |
    | [ Open stage on this device ]        |
    |                                      |
    | OR                                   |
    |                                      |
    | Visit: your-app.example/stage        |
    |                                      |
    | Enter this pairing code:             |
    |                                      |
    |              826 419                 |
    |                                      |
    | Waiting for stage connection...      |
    +--------------------------------------+

Use short-lived pairing codes or secure pairing tokens.

Support opening the stage in a new browser tab for a laptop connected to a projector.

### 12.11 Stage — idle screen

    +------------------------------------------------------------+
    | [LOGO]                                     Barkada Party    |
    |                                                            |
    |                                                            |
    |                    WHO'S SINGING NEXT?                      |
    |                                                            |
    |                        +----------+                         |
    |                        |          |                         |
    |                        | QR CODE  |                         |
    |                        |          |                         |
    |                        +----------+                         |
    |                                                            |
    |                 Scan to reserve your song                  |
    |                                                            |
    |                    ROOM CODE: KTV826                       |
    |                                                            |
    | 8 participants connected                                   |
    +------------------------------------------------------------+

The QR code must be sufficiently large to scan from a reasonable distance.

Provide a readable room code and short joining URL as fallbacks.

### 12.12 Stage — singer transition

    +------------------------------------------------------------+
    | [LOGO]                                            UP NEXT  |
    |                                                            |
    |                                                            |
    |                           KOVIE                            |
    |                                                            |
    |                            214                             |
    |                         Rivermaya                          |
    |                                                            |
    |                             5                              |
    |                                                            |
    |                  Get your microphone ready!                |
    |                                                            |
    | Next after Kovie: Rafa                                     |
    +------------------------------------------------------------+

Make this screen energetic but readable.

The singer's name should be the dominant information.

Avoid lengthy transitions that interrupt the flow of the party.

### 12.13 Stage — playback

    +------------------------------------------------------------+
    | NOW SINGING: KOVIE                   214 - Rivermaya        |
    +------------------------------------------------------------+
    |                                                            |
    |                                                            |
    |                                                            |
    |                   YOUTUBE EMBEDDED PLAYER                  |
    |                                                            |
    |                      Karaoke video                         |
    |                                                            |
    |                                                            |
    |                                                            |
    +------------------------------------------------------------+
    | UP NEXT: RAFA - NARDA                6 SONGS REMAINING      |
    +------------------------------------------------------------+

The embedded player must occupy most of the available screen.

Do not obscure the YouTube player, its lyrics, branding, advertisements, or required controls with custom overlays.

Place custom metadata outside the player.

Provide an optional theater layout with minimal surrounding metadata.

### 12.14 Stage — intermission

    +------------------------------------------------------------+
    | [LOGO]                                     Barkada Party    |
    |                                                            |
    |                                                            |
    |                    TAKING A SHORT BREAK                    |
    |                                                            |
    |                  Reserve your next song!                   |
    |                                                            |
    |                         [QR CODE]                          |
    |                                                            |
    |                     7 songs in queue                       |
    |                                                            |
    +------------------------------------------------------------+

Allow reservations to continue while playback is paused for a break.

### 12.15 Stage — playback error

    +------------------------------------------------------------+
    |                                                            |
    |                 THIS VIDEO COULDN'T PLAY                   |
    |                                                            |
    |                  Preparing the next song...                |
    |                                                            |
    |                  Singer has been notified.                 |
    |                                                            |
    +------------------------------------------------------------+

Avoid exposing technical stack traces or player error codes to the audience.

Provide actionable details on the host and affected guest interfaces.

---

## 13. Responsive Design and Accessibility

Design explicitly for:

- Small smartphones, including 320px-wide viewports.
- Common Android and iOS devices.
- Messenger and other in-app browsers.
- Tablets.
- Desktop browsers.
- 720p stage displays.
- 1080p stage displays.
- 4K televisions.

Requirements:

- No unintended horizontal scrolling.
- Proper mobile safe-area handling.
- Large touch targets.
- Keyboard-accessible controls.
- Visible focus indicators.
- Meaningful screen-reader labels.
- Accessible form validation.
- Appropriate contrast.
- Reduced-motion support.
- Screen orientation handling.
- Clear loading and disconnected states.
- Readable stage typography from several meters away.

Test actual rendered interfaces at multiple viewport sizes.

Do not consider the UI complete solely because the components compile.

---

## 14. Session Persistence and Recovery

Learn from common problems encountered in room-based applications such as Salo.

Guests frequently join through Messenger's in-app browser, switch to YouTube, return to the application, or accidentally close the browser.

Implement:

- Persistent participant identifiers.
- Secure session credentials.
- Automatic session restoration when available.
- A recovery mechanism for lost browser sessions.
- Reconnection snapshots.
- Graceful handling of expired sessions.
- Protection against name-based impersonation.

Never use the display name as the authentication mechanism.

A guest named Miguel must not be able to claim another Miguel's reservations simply by entering the same name.

Consider short recovery codes as a lightweight MVP solution.

Email-based recovery and permanent accounts may be deferred.

The host must also be able to recover their room session without exposing administrative credentials to guests.

---

## 15. Real-time Communication

Use WebSockets or an equivalent real-time protocol.

All connected clients should receive relevant updates without manually refreshing.

Suggested client-to-server events:

    room:join
    room:leave
    room:settings:update
    participant:approve
    participant:reject
    participant:remove
    reservation:create
    reservation:cancel
    reservation:replace
    reservation:reorder
    playback:command
    stage:pair
    stage:heartbeat
    stage:playback-state
    stage:playback-ended
    stage:playback-error
    stage:command-ack

Suggested server-to-client events:

    room:snapshot
    room:updated
    participant:updated
    participant:removed
    queue:updated
    reservation:updated
    playback:updated
    playback:command
    stage:connected
    stage:disconnected
    session:revoked
    error

These event names are illustrative. Establish consistent contracts appropriate to the selected architecture.

Requirements:

- Server-authoritative state.
- Per-room authorization.
- Typed event payloads.
- Input validation.
- State versioning.
- Idempotency.
- Reconnection support.
- Stale event rejection.
- Command acknowledgments.
- Appropriate heartbeat intervals.
- No unnecessary high-frequency database writes.

Avoid broadcasting sensitive host or stage credentials.

---

## 16. Suggested Technical Architecture

Inspect the repository and existing infrastructure before making final stack decisions.

Recommended starting point:

| Layer | Suggested technology |
|---|---|
| Language | TypeScript |
| Frontend | React + Vite |
| Styling | Tailwind CSS |
| UI primitives | Accessible component primitives or shadcn/ui |
| Backend | Fastify or equivalent |
| Real-time | Socket.IO |
| Database | PostgreSQL |
| ORM | Drizzle or Prisma |
| Validation | Zod or equivalent |
| Video playback | YouTube IFrame Player API |
| Metadata | YouTube oEmbed, optional Data API |
| Testing | Vitest + Playwright |
| Deployment | Docker + Coolify |
| CI/CD | GitHub Actions + GHCR |
| PWA | Web manifest and service worker |

Prefer a modular monolith.

Redis is optional and should not be introduced unless justified by actual scaling, distributed state, or rate-limiting requirements.

Reuse proven architectural patterns from Salo if its repository is available and accessible.

Do not copy unrelated Salo functionality or inherit known issues.

### Architecture diagram

    +-------------+ +-------------+ +-------------+
    |    HOST     | |    GUESTS   | |    STAGE    |
    | Mobile/Web  | | Mobile/Web  | | TV/Projector|
    +------+------+ +------+------+ +------+------+
           |               |               |
           +---------------+---------------+
                           |
                    HTTPS / WebSocket
                           |
              +------------+------------+
              |       APPLICATION       |
              |                         |
              | Auth / Room Management  |
              | Participant Management  |
              | Reservation Service     |
              | Queue Engine            |
              | Playback Coordinator    |
              | YouTube Metadata        |
              +------------+------------+
                           |
                    +------+------+
                    | PostgreSQL  |
                    +-------------+

    Stage Browser ------------------> YouTube
                 Direct media playback

The application backend must not relay video streams.

### Media provider abstraction

Although YouTube is the only supported provider in the MVP, avoid unnecessarily coupling the room and queue architecture to YouTube-specific metadata.

Use a lightweight media provider boundary where beneficial.

Do not implement additional providers.

---

## 17. Data Model

Suggested entities:

### Room

- ID
- Public room code
- Name
- Status
- Host participant ID
- Settings
- Creation timestamp
- Expiration timestamp
- State version

### Participant

- ID
- Room ID
- Display name
- Role
- Approval status
- Session credential reference
- Join timestamp
- Last active timestamp

### Invitation

- ID
- Room ID
- Secure token reference
- Expiration
- Revocation status

### StageDevice

- ID
- Room ID
- Pairing credential reference
- Connection status
- Lease expiration
- Last heartbeat

### MediaReference

- ID
- Provider
- External video ID
- Available title
- Available thumbnail
- Available duration
- Metadata refresh timestamp

### Reservation

- ID
- Room ID
- Requester participant ID
- Performer participant ID
- Media reference
- Status
- Queue ordering metadata
- Creation timestamp
- Completion timestamp
- Failure information

### PlaybackSession

- ID
- Room ID
- Reservation ID
- Active stage ID
- Playback status
- Approximate playback position
- Start timestamp
- Last update timestamp
- State version

### RoomEvent — where useful

- ID
- Room ID
- Actor
- Event type
- Timestamp
- Relevant metadata

Refine the schema as required.

Use appropriate indexes, foreign keys, unique constraints, transactional updates, and migration tooling.

---

## 18. Security Requirements

Implement appropriate protections against:

- Unauthorized host actions.
- Unauthorized stage pairing.
- Guest impersonation.
- Session fixation.
- Token theft and replay.
- Room enumeration.
- Invitation abuse.
- Cross-room access.
- Cross-site scripting.
- CSRF where applicable.
- SSRF through submitted URLs.
- WebSocket authorization bypasses.
- Unbounded request payloads.
- Queue spam.
- Duplicate submissions.
- Malicious display names.
- Unrestricted room creation.

Requirements:

- Secure, unpredictable session credentials.
- Appropriate cookie or token security.
- Server-side role enforcement.
- Strict input validation.
- Safe rendering of user-provided data.
- Rate limits on sensitive endpoints.
- Secure environment variable handling.
- HTTPS in production.
- No secrets committed to Git.
- Appropriate content security policies compatible with YouTube embeds.

The host must be able to revoke compromised invitations and remove disruptive participants.

Do not rely on hidden frontend controls as a security mechanism.

---

## 19. PWA and Browser Behavior

Implement PWA support if it does not compromise the deadline.

Desired features:

- Installable application.
- Appropriate icons.
- Theme colors.
- Cached application shell.
- Faster loading on weak connections.
- Graceful offline indicators.
- Reliable update behavior.

Do not cache or download YouTube media.

Support switching between the application and YouTube without unnecessarily losing room state.

Future enhancement:

Register the installed PWA as a share target on supported platforms so users can submit videos directly from YouTube's Share menu.

This is not a P0 requirement.

---

## 20. Feature Priorities

### P0 — Mandatory for Tuesday

- [ ] Product naming and basic branding.
- [ ] Responsive landing page.
- [ ] Room creation.
- [ ] Persistent host session.
- [ ] QR invitations.
- [ ] Room code and invitation joining.
- [ ] Guest names and unique participant identities.
- [ ] Optional guest approval.
- [ ] Guest removal.
- [ ] Room locking.
- [ ] Stage pairing.
- [ ] Dedicated stage interface.
- [ ] YouTube link submission.
- [ ] Strict YouTube URL normalization.
- [ ] YouTube Mix and playlist parameter removal.
- [ ] Video metadata preview.
- [ ] Song reservations.
- [ ] Reservation cancellation.
- [ ] Video replacement without losing position.
- [ ] Real-time shared queue.
- [ ] Fair singer rotation.
- [ ] Classic FIFO queue mode.
- [ ] Host queue overrides.
- [ ] Play, pause, resume, restart, and skip.
- [ ] Automatic playback progression.
- [ ] Singer transition screen.
- [ ] Stage idle screen with QR code.
- [ ] Playback failure handling.
- [ ] Session persistence.
- [ ] Basic session recovery.
- [ ] Stage reconnection.
- [ ] Server-side permissions.
- [ ] Responsive UI testing.
- [ ] Automated core-flow testing.
- [ ] Docker and production deployment configuration.

### P1 — Implement if core functionality is stable

- [ ] Co-host permissions.
- [ ] Assisted reservations for non-phone users.
- [ ] Configurable transition countdown.
- [ ] Intermission mode.
- [ ] Singer defer controls.
- [ ] Estimated waiting time.
- [ ] Session ending time.
- [ ] Last-call mode.
- [ ] In-app turn notifications.
- [ ] PWA installation.
- [ ] Additional accessibility improvements.
- [ ] Additional stage layout options.

### Deferred until after Tuesday

- Integrated YouTube search.
- Searchable karaoke catalog.
- YouTube search API quota management.
- Curated OPM songbooks.
- Traditional song numbers.
- Permanent user accounts.
- Personal favorites.
- Cross-session singing history.
- Push notifications.
- Duet invitations.
- Audience reactions.
- Karaoke Wrapped.
- Singing scores.
- Pitch detection.
- Key and tempo adjustment.
- Microphone processing.
- Remote karaoke.
- Discord integration.
- Native mobile or smart TV applications.
- Commercial KTV features.
- Additional media providers.

Do not implement deferred functionality at the expense of P0 reliability.

---

## 21. Testing and Acceptance Criteria

Implement automated tests for critical business logic and end-to-end flows.

### YouTube URL tests

| Input scenario | Expected result |
|---|---|
| Regular YouTube watch URL | Extract one video ID |
| Shortened URL | Extract one video ID |
| Mobile URL | Extract one video ID |
| Embedded URL | Extract one video ID |
| YouTube Mix URL | Discard Mix parameters |
| Playlist video URL | Discard playlist parameters |
| Timestamp URL | Start from beginning |
| Tracking parameters | Discard parameters |
| Playlist-only URL | Reject |
| Shorts URL | Reject |
| Non-YouTube URL | Reject |
| Malicious lookalike hostname | Reject |
| Malformed video ID | Reject |
| Multiple URL formats for same video | Normalize consistently |

### Queue tests

- FIFO ordering is correct.
- Fair rotation provides equitable opportunities.
- Concurrent reservations do not overwrite each other.
- Cancelled songs are not played.
- Replacement preserves reservation position.
- New singers are handled deterministically.
- Host overrides are respected.
- Queue mode changes do not interrupt playback.
- Failed videos do not permanently block the queue.
- Duplicate playback completion events advance the queue only once.

### Permissions tests

- Guests cannot issue unauthorized playback commands.
- Guests cannot approve or remove other guests.
- Guests cannot modify another guest's reservation.
- Guest invitation tokens cannot pair a stage.
- Stage credentials cannot grant host access.
- Removed participants lose their privileges.
- Participants cannot access unrelated rooms.

### Session recovery tests

- Guest refresh retains identity.
- Guest switches to YouTube and returns.
- Multiple guests use the same display name.
- Host refresh retains host permissions.
- Host disconnect does not stop playback.
- Stage reconnect restores the current reservation.
- Backend restart preserves persisted room state.
- Temporary network failures recover gracefully.

### Playback tests

- Stage loads a valid video.
- Playback begins after required user activation.
- Host can pause and resume playback.
- Host can restart a song.
- Host can skip a song.
- Video completion advances to the next reservation.
- Playlist parameters never affect playback.
- Empty queue returns to the idle screen.
- Invalid videos produce understandable errors.
- Double commands do not cause unintended transitions.

Where automated testing of real YouTube playback is unreliable, use deterministic player mocks and additionally perform documented manual integration tests.

### UI review

Use available browser and frontend testing capabilities to inspect:

- Landing page.
- Room creation.
- Guest joining.
- Reservation submission.
- Queue.
- Host controls.
- Guest management.
- Stage pairing.
- Stage idle.
- Stage playback.
- Error states.
- Loading states.
- Disconnected states.

Review actual screenshots at multiple viewport sizes.

Resolve layout issues, readability problems, inaccessible controls, and inconsistent component styling before release.

---

## 22. Performance Targets

Proposed acceptance targets:

| Metric | Target |
|---|---|
| Room creation | Under 30 seconds for the user |
| Guest joining | Under 15 seconds for the user |
| Reservation submission | Minimal interaction after obtaining a link |
| Queue synchronization | Under 1 second on a healthy connection |
| Lost reservations after reconnect | Zero |
| Unauthorized playback commands | Zero |
| Mandatory guest accounts | None |
| Mandatory installation | None |
| Application-hosted video streaming | None |

Measure performance where practical.

Do not claim targets are achieved without testing.

Optimize for ordinary mobile devices and unreliable Philippine mobile network conditions.

---

## 23. Deployment Requirements

Prepare production deployment compatible with Coolify.

Include:

- Production Dockerfile.
- Docker Compose configuration if appropriate.
- Environment variable documentation.
- Database migration instructions.
- Health-check endpoint.
- Persistent database configuration.
- WebSocket-compatible reverse proxy configuration.
- Build instructions.
- Production start instructions.
- Structured application logs.
- Graceful shutdown behavior.
- GitHub Actions workflow if appropriate.
- GHCR integration if appropriate.

Provide an `.env.example` containing required and optional settings without exposing secrets.

Document how to deploy the application from a fresh environment.

Ensure HTTPS and production origin configuration work with the YouTube embedded player.

Do not deploy to external infrastructure without the necessary access and authorization.

---

## 24. Implementation Schedule

### Saturday, December 12

Foundation and technical validation:

- Naming and branding direction.
- Repository and tooling review.
- Project scaffolding.
- Data model.
- Room and participant sessions.
- Real-time communication.
- YouTube URL normalization.
- Embedded player proof of concept.
- Stage pairing.

### Sunday, December 13

Core karaoke functionality:

- Guest invitations and joining.
- Song reservation flow.
- Queue engine.
- Fair rotation and FIFO.
- Host controls.
- Stage playback state machine.
- Automatic progression.
- Playback error handling.

### Monday, December 14

Reliability, design, and deployment:

- Session recovery.
- Reconnection handling.
- UI/UX refinement.
- Responsive testing.
- Security review.
- End-to-end tests.
- Docker configuration.
- Production deployment preparation.

### Tuesday, December 15

Release validation:

- Production smoke tests.
- Multi-device tests.
- Real YouTube playback tests.
- TV/projector tests.
- Host disconnection tests.
- Critical bug fixes.
- First live karaoke session.

These are milestone priorities, not authorization to postpone unfinished critical functionality until a specific date.

Implement incrementally and maintain a usable application throughout development.

---

## 25. Definition of Done

The MVP is complete only when the following journey works reliably:

1. A host opens the application.
2. The host creates a karaoke room.
3. The host connects a laptop to a TV or projector.
4. The laptop is paired as the stage.
5. The stage displays a guest invitation QR code.
6. Multiple guests scan the QR code.
7. Guests enter their names without creating accounts.
8. Guests independently find karaoke videos on YouTube.
9. Guests paste YouTube links into the application.
10. URLs containing Mix or playlist parameters are normalized correctly.
11. Guests preview and reserve individual videos.
12. Reservations appear across all devices in real time.
13. Fair rotation determines the singer sequence.
14. The stage announces the next singer.
15. The stage plays the selected YouTube video.
16. The host remotely controls playback.
17. The host locks their phone without stopping karaoke.
18. Completed videos automatically advance to the next reservation.
19. An unavailable video does not permanently interrupt the party.
20. The stage returns to its idle screen when the queue is empty.

The application should be usable for an extended real-world karaoke session with minimal host intervention.

---

## 26. Final Deliverables

Provide:

1. Working application source code.
2. Product name and branding rationale.
3. Cohesive visual design system.
4. Responsive host, guest, and stage interfaces.
5. Database schema and migrations.
6. API and real-time event documentation.
7. Automated tests.
8. Docker deployment configuration.
9. Environment variable documentation.
10. Deployment guide.
11. Manual QA checklist.
12. Known limitations and remaining issues.
13. Post-MVP feature recommendations.

Include a final implementation report containing:

- Completed features.
- Partially implemented features.
- Deferred features.
- Test results.
- Architectural decisions.
- Security considerations.
- Known bugs.
- YouTube integration limitations.
- Deployment status.

Do not conceal incomplete functionality.

---

## 27. Final Product Direction

This application should feel like a modern replacement for a traditional Filipino videoke machine, without requiring users to purchase dedicated karaoke hardware.

The experience should be enjoyable, straightforward, and dependable.

The host should enjoy the party instead of operating the karaoke machine all night.

Guests should spend more time singing and less time figuring out how to reserve songs.

Prioritize the fundamentals, execute the design exceptionally well, and ensure the core experience is ready for Tuesday.

**YouTube owns the media. Our application owns the queue.** # Implementation Addendum — Community-Powered Karaoke Songbook

## Objective

Introduce a lightweight internal karaoke catalog that allows guests to discover and reserve previously curated or contributed songs without requiring YouTube Data API search integration.

YouTube remains the exclusive media provider for the MVP.

The application must support both internal catalog search and manual YouTube link submission.

## P0 Requirements

### Internal Songbook

- Implement a searchable internal song catalog.
- Support search by song title, artist, and aliases.
- Implement case-insensitive and partial matching.
- Use PostgreSQL-native search capabilities.
- Consider pg_trgm for typo tolerance.
- Do not introduce Elasticsearch, vector databases, or external search infrastructure.
- Do not implement direct YouTube search.
- Keep manual YouTube link submission available at all times.

### Seed Catalog

Create an extensible initial karaoke songbook.

Target 100–200 popular songs, prioritizing the quality and availability of individual karaoke versions over total catalog size.

Research popular Filipino karaoke songs using reputable independent references, karaoke popularity lists, and music publications.

Prioritize:

- OPM classics.
- Modern OPM.
- International karaoke classics.
- Filipino birit favorites.
- Tito and tita favorites.
- Duets.
- Christmas songs.

Provide at least one verified YouTube karaoke video reference per published song.

Where practical, provide additional versions for particularly popular songs.

Never fabricate YouTube video IDs, metadata, musical keys, or playback availability.

Do not use unofficial YouTube scraping.

If automated verification is unavailable, provide a documented manual catalog verification process.

Support importing and updating catalog entries through CSV or JSON seed files.

Seed imports must be idempotent and must not overwrite community contributions.

### Data Model

Distinguish canonical songs from individual karaoke videos.

Introduce or extend:

- Song.
- SongAlias.
- KaraokeVersion.
- CatalogContribution.
- VideoMetadataCache.
- Reservation.

Each song may have multiple karaoke versions.

Each karaoke version must reference exactly one normalized YouTube video ID.

A karaoke version may exist without a canonical song association.

The reservation system must remain functional independently of catalog moderation.

### Songbook UI

Make the songbook the primary song discovery interface.

Include:

- Prominent search bar.
- Popular curated picks.
- Category filters.
- Recently reserved songs within the current room.
- Song title and artist.
- Available karaoke versions.
- Quick reservation action.
- Persistent option to paste a YouTube link.

Selecting a song with multiple versions should provide an intuitive version selector.

Where an approved default version exists, allow quick reservation.

If no matching songs are found, guide the user toward submitting a YouTube link.

Suggested wireframe:

    +--------------------------------------+
    | Songbook                        [...]|
    | Barkada Christmas Party              |
    +--------------------------------------+
    | [ Search song or artist...         ] |
    | [ + Paste a YouTube link           ] |
    |                                      |
    | Popular  OPM  English  Christmas >  |
    |                                      |
    | POPULAR PICKS                        |
    |                                      |
    | [Img] 214                       [+]  |
    |       Rivermaya - 3 versions         |
    |                                      |
    | [Img] Tadhana                   [+]  |
    |       UDD - 2 versions               |
    |                                      |
    | [Img] Halik                     [+]  |
    |       Aegis - 1 version              |
    |                                      |
    +--------------------------------------+
    | Songbook      Queue       My Songs   |
    +--------------------------------------+

Suggested empty search state:

    +--------------------------------------+
    | [ Search: uncommon song            ] |
    |                                      |
    |       Can't find your song?          |
    |                                      |
    | Find it on YouTube and paste its     |
    | link to reserve it.                  |
    |                                      |
    | [ Find on YouTube ]                  |
    | [ Paste a link    ]                  |
    +--------------------------------------+

Use available UI/UX, frontend design, accessibility, and visual review skills to improve these concepts.

### Community Contributions

When guests submit a new YouTube link, allow them to optionally contribute the video reference to the shared songbook.

Never publish a user's name, private room information, or private reservation history as part of a catalog contribution.

New contributions should remain unpublished until approved through a moderation process.

Do not block immediate private-room reservations while moderation is pending.

Normalize and deduplicate submitted YouTube video IDs.

Allow contributors to suggest song title, artist, and version information.

Do not require guests to complete these additional fields merely to reserve a song.

### YouTube Compliance

Separate independently maintained song information and first-party application data from YouTube API metadata.

Refresh or remove stored API metadata in accordance with applicable YouTube policies.

Respect embedding restrictions, advertisements, branding, and copyright requirements.

Never download, proxy, extract, or store unauthorized YouTube media.

Do not use scraped YouTube view counts, engagement metrics, or unauthorized derived statistics for recommendations.

### Catalog Reliability

Support unavailable and unplayable catalog entries.

When a previously published video becomes unavailable:

- Flag the affected version.
- Prevent recommending a known unavailable version.
- Offer alternative approved versions.
- Preserve existing reservation handling.
- Allow manual link replacement.

Do not mark a video permanently unavailable based solely on a temporary network interruption.

## P1 Requirements

Implement if P0 functionality is stable:

- Contribution review workflow.
- Community reports for incorrect karaoke versions.
- First-party song recommendation logic, subject to compliance review.
- Recently added songs.
- Additional curated categories.
- Better fuzzy matching.
- Catalog management dashboard.
- Scheduled metadata and availability refresh jobs.
- Explicitly verified musical key and arrangement classifications.

## Acceptance Criteria

- Guests can reserve a predefined song without leaving the application.
- Guests can search for songs by title or artist.
- Catalog searches do not consume YouTube search API quota.
- Guests can select alternative karaoke versions.
- Guests can submit videos not present in the catalog.
- New links are normalized to individual YouTube video IDs.
- Playlist and Mix parameters are discarded.
- Duplicate videos do not produce duplicate catalog entries.
- Private room reservations are not automatically published.
- Unapproved contributions do not appear in the public songbook.
- Unavailable videos are handled gracefully.
- The application remains usable without a YouTube Data API key.

## Deadline and Scope

The deadline remains Tuesday, December 15, 2026.

Prioritize core karaoke playback, room management, reservations, and a basic searchable seed catalog.

If necessary, launch with 50–100 verified songs rather than delaying release to populate a larger catalog.

Do not sacrifice playback reliability or session security to implement advanced recommendation algorithms.

The long-term objective is to establish a useful, community-powered Filipino karaoke songbook that becomes more comprehensive as the platform grows.
