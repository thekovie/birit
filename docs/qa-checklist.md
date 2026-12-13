# Manual QA checklist: real devices before a party

Run this on the real devices you will use on the night. The automated suites use a mocked YouTube player. They cannot show real playback, the TV, or the phones' own browsers.

Work top to bottom. Check a box only after you saw the result on the device.

## 1. Deploy and setup

Follow [deploy.md](deploy.md) first. These are the checks it asks for.

- [ ] `https://birit.thekovie.com/api/health` shows `{"ok":true,"database":"ok"}`.
- [ ] The container log shows no startup error. Coolify only says "unhealthy" when something is wrong.
- [ ] Postgres allows `CREATE EXTENSION pg_trgm`. Migration 0001 fails at boot without it. (Carried from slices 2 and 4.)
- [ ] `APP_URL` is exactly `https://birit.thekovie.com`, with no trailing slash.
- [ ] Cloudflare DNS for `birit` is "DNS only". A proxied record makes every guest share one address and hit the join limit.
- [ ] If Turnstile is on: starting a party shows the check and succeeds. If it is off, the start screen has no check.

## 2. Stage: laptop to TV over HTTPS

This is the first real test of YouTube on the real origin. Do it before the party, not on the night.

- [ ] Open `https://birit.thekovie.com/stage-poc` on the laptop. Press Start. A karaoke video loads and plays with sound.
- [ ] If you see "Video unavailable" or error 153, stop and report it. 153 points to a referrer or embedding setting. Keep the code in the report.
- [ ] Start a party on a phone. Scan the invite QR with a second phone. Both show up under People within a second or two.
- [ ] Open the stage at `/stage` on the laptop. Enter the 6-digit code from the host's phone. The stage moves to the start screen.
- [ ] Press "Start the stage". The stage takes the lease and the host's card shows the stage as connected.
- [ ] Connect the laptop to the TV. The stage fills the screen with no scroll bars or cut-off edges.
- [ ] Read the idle screen from across the room. The QR code scans from a distance. The room code is readable.
- [ ] Browser full screen works from the start screen, if the browser allows it.
- [ ] Keep the stage tab open and visible the whole time. Hidden tabs are throttled and can stall playback. Do not switch tabs on the laptop.
- [ ] Play two songs back to back. The transition screen shows the singer's name, then the video plays and the stage moves on by itself.

## 3. Stage: playback and failures

- [ ] Lock the host phone in the middle of a song. The song keeps playing on the TV. (Done when item 17.)
- [ ] Close the host's browser in the middle of a song. The song keeps playing. Reopen it and the controls come back.
- [ ] Pause and resume from the host phone. The TV follows, and the host card shows the state.
- [ ] Skip from the host phone. The next singer's transition starts. Tap Skip twice quickly. Only one song is skipped.
- [ ] Restart a song from the host phone. It starts from the beginning.
- [ ] Reserve a video with embedding turned off. The stage shows the error card (no codes on screen). The singer's screen says the owner turned off embedding. The host sees the song under "Needs attention". The queue moves on.
- [ ] On the host phone, use Try again, Replace, or Drop on the failed song. Each one works.
- [ ] Trigger a playback error with a removed or private video. The queue still moves on. (Done when item 19.)
- [ ] If the autoplay block appears, the stage shows "Tap to start". Tap it. The video plays. The host sees "Stage needs a tap" until it does.
- [ ] Refresh the stage tab in the middle of a song. It resumes the same song at about the same position.
- [ ] With no songs waiting, the TV returns to the idle QR screen. (Done when item 20.)
- [ ] Take a break from the host card. The TV shows the break screen with the QR. Guests can still reserve. Resume the break. The next song is called.
- [ ] Open the stage in a second tab. The first stage shows "This screen was replaced". Only one stage runs at a time.

## 4. Network drops

- [ ] Turn on airplane mode on one guest phone for about 30 seconds during a party. Turn it off. The phone shows reconnecting, then live, and its queue is correct without a manual refresh. (From the R10 manual rows.)
- [ ] Turn off Wi-Fi on the stage laptop for about 60 seconds during a song. The stage reconnects. The song resumes. The host sees "Stage disconnected" while it is away.

## 5. Browsers and phones

- [ ] Join through the Messenger in-app browser on a phone. Reserve a song. (R10 manual row.)
- [ ] Join on an iOS Safari phone. Reserve a song. Check the paste field and the Paste button. Paste works, or the field takes manual paste when permission is denied. (Done when iOS Safari.)
- [ ] Join on an Android phone with Chrome. Reserve a song. (Covers the second platform.)
- [ ] Switch from the Birit tab to the YouTube app and back. Your place in the room and your songs are still there.
- [ ] Refresh the guest page. The guest keeps the same name and songs.
- [ ] Two guests with the same name both join. Each keeps their own songs.

## 6. Host phone lock and sleep

- [ ] Lock the host phone during playback. The song keeps going. Unlock. The host card shows the current song. (Done when item 17.)
- [ ] Put the host phone in a pocket for 10 minutes during a party. Take it out. The host card is still correct.

## 7. Video edge cases

- [ ] Paste a YouTube link with a playlist or Mix part (`&list=`). Only one video is reserved.
- [ ] Paste a playlist-only link. The app refuses it with a plain sentence.
- [ ] Paste a Shorts link. The app refuses it with a plain sentence.
- [ ] Paste a video with embedding disabled. The app reserves it with a warning. The stage fails it and the queue moves on.

## 8. Guest approval, lock, reject, remove

Turn on guest approval in Party settings first.

- [ ] A new guest sees the waiting screen. The host sees them under Guests, Pending.
- [ ] Approve a guest. Their screen changes to the room without a refresh.
- [ ] Reject a waiting guest. Their screen says the host did not let them in. They can join again later.
- [ ] Remove an approved guest who has waiting songs. Their songs are cancelled. Their phone shows a removed screen.
- [ ] Lock the room. A new phone with the code cannot join. People already in can still use the room. Unlock. A new phone can join.
- [ ] Turn reservations off in Party settings. Guests cannot reserve. The host still can. Turn them on again.
- [ ] Regenerate the invite code from the Remove sheet. The old code no longer joins. Existing guests stay in.

## 9. Installing and offline

- [ ] Install Birit to the home screen on Android from the browser menu. It opens full screen with the app icon.
- [ ] Install Birit to the home screen on iOS Safari from the Share menu. It opens with the app icon.
- [ ] Turn on airplane mode, open the installed app, and check the offline page. It says you are offline and offers Try again.
- [ ] Turn off airplane mode. Try again works.
- [ ] After a new deploy, reopen the installed app. It shows the new version. (The plan says the cache is replaced on each build.)

## 10. End of the party

- [ ] Press End party from the Menu on the host phone and confirm. Every guest phone shows "This party has ended". The stage shows its closed screen.
- [ ] The host can still open the room and see the ended screen.
- [ ] Ending the party does not delete the data. Data stays until the cleanup job removes it after 7 days.

## 11. Not yet

These belong to later work. Do not block the party on them.

- [ ] Delete `/stage-poc` after the stage smoke test passes. The plan keeps it until then (decision S3-D4).
- [ ] Set `ADMIN_TOKEN` in Coolify once the moderation page exists (slice 5).
- [ ] Optional: add `YOUTUBE_API_KEY` for song length and a playability check. The app works without it.
- [ ] Optional: IPOPHL trademark search for the name.
