# Song catalog

The songbook comes from `catalog/seed.json`, a list of songs with one or more YouTube karaoke videos each. Sources for the song list are in `catalog/SOURCES.md`. No video id is ever invented: every id comes from a real YouTube link and must pass `pnpm catalog:verify`.

## How the import runs

On every server start, after the database tables are updated, the app reads the bundled `seed.json` and adds it to the database (log line `catalog imported` with the counts). It is safe to repeat:

- New songs and videos are added as published. Songs match by title and artist, ignoring case.
- A video from the seed that is already there gets its label and channel refreshed. Its status is never touched, so a video hidden after playback errors stays hidden until you restore it on `/admin`.
- A video that a guest suggested and you approved is never overwritten.
- A seed default video only becomes the default if the song has none yet.
- Nothing is ever deleted. To remove a song or video, use SQL.

Set `CATALOG_IMPORT=off` to skip the import. A failed import is logged and the app still starts.

## Add a song by hand

1. Find a karaoke video on YouTube in a normal browser. Copy the 11-character id from `watch?v=<id>`.
2. Add an entry to `catalog/seed.json`: `title`, `artist`, `aliases` (other spellings people search), `categories` (only: Popular, OPM, English, Birit, Duets, Tito & Tita, Christmas), `popularRank` (only for songs in Popular), and `versions` with `videoId`, `label` (what the video says it is, for example "Karaoke"; never claim a key you didn't hear), `isDefault` (exactly one per song).
3. Run `pnpm catalog:verify` (needs internet). Each video must answer YouTube's public oEmbed check and its title must name the song (or an alias) and say karaoke, minus one or instrumental. The script fills in each channel, writes `catalog/verify-report.json`, and exits 1 if anything failed. It never deletes: remove the failing entries yourself and run it again until it exits 0.
4. Run `pnpm test`. It checks the seed rules and that every id is `ok` in the report.
5. Commit the seed and the report.

## Spot-play on the TV

The check proves a video exists, not that it plays embedded, in key, or well. After a deploy, reserve about ten seeded songs on the real TV and watch the first seconds of each. When one fails, the app hides it after two parties hit the error. Restore or leave it on `/admin`, then fix or replace it in the seed.

## Moderation on `/admin`

Set `ADMIN_TOKEN` and open `/admin`. Suggestions from guests wait there (nothing a guest suggests reaches the songbook until you approve it). Approve needs a title and an artist. Reject can't be undone: nobody can suggest that video again. Videos hidden after playback errors are listed below with a Restore button.
