# Seed catalog sources

Date: 2026-12-14

## Song selection

The song list was assembled from editorial "most-sung videoke / best Filipino karaoke songs" lists and music publications, then cross-checked against how widely karaoke uploads exist for each song. These are editorial picks, not usage counts. Popular ranks (1-20) are a judgement call by the catalog author, not published chart data.

- https://www.timezonegames.com/en-ph/blog/top-25-all-time-best-karaoke-songs-to-sing-in-the-philippines/ - Time Zone, top 25 all-time karaoke songs to sing in the Philippines.
- https://www.pep.ph/news/local/videoke-songs-opm-a722-20200613 - PEP.ph, OPM videoke songs (Aegis big-note songs, classics).
- https://billboardphilippines.com/?p=57440 and https://billboardphilippines.com/?p=23111 - Billboard Philippines, OPM karaoke/songs coverage.
- https://singa.com/blog/tagalog-karaoke-songs/ - Singa, Tagalog karaoke songs.
- https://singa.com/blog/videoke - Singa, essential videoke tracks (My Way and the "My Way killings").
- https://www.singking.com/blog/global-karaoke-10-great-tagalog-karaoke-songs-from-the-philippines - Sing King, 10 great Tagalog karaoke songs.
- https://www.globe.com.ph/blog/opm-songs-for-karaoke - Globe, OPM songs for karaoke.
- https://kubo.com.ph/?p=2174 - Kubo, timeless hits Pinoys sing during videoke sessions (Odette Quesada era, Tito and Tita favorites).
- https://shopee.ph/blog/?p=10016 - Shopee Philippines, best Christmas songs for karaoke (Ang Pasko Ay Sumapit).

## Video IDs and verification

- Every `videoId` was copied from a youtube.com watch URL returned by a web search (search restricted to youtube.com results). No id was typed from memory. No YouTube watch or search HTML pages were fetched, and no scraping was used.
- On 2026-12-14 every id was checked against the public YouTube oEmbed endpoint (`https://www.youtube.com/oembed?url=...&format=json`, about one request per 300 ms). An id was kept only if it returned HTTP 200 and its oEmbed `title` contained the song title (or an alias), case- and diacritic-insensitively, and also contained "karaoke", "minus one" or "instrumental" (the rule `pnpm catalog:verify` enforces; the committed `verify-report.json` is 93/93 ok). `channel` is the oEmbed `author_name`. All ids were re-checked once more after the file was written (0 failures).
- Versions with key-shifted, piano-only, acoustic, medley, part-only or vocal-guide titles, and auto-generated "Topic" or VEVO channels, were not chosen. No musical keys are stored.
- oEmbed success is NOT proof the video can be embedded or will play on a given TV, and a video can be removed or region-blocked later. Spot-play every default version in the app before relying on it.
- Version labels are generic ("Karaoke", "Duet karaoke", "Minus one", "HD karaoke", ...); a "(alternate)" label means a second upload from a different channel, with nothing known about its key.
