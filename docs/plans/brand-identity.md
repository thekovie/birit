# Birit brand identity + link previews

## Slice 1: link previews and the Electric Lime identity

Status: landed (PR pending)

### The ask (verbatim)

> So it seems there is no proper meta description yet including no link previews as well. let's fix that. i have attached a brief as well for a new identity: I want to establish a stronger and more distinctive visual identity for Birit.
>
> (Full brief follows in the kickoff message of 2026-12-14: brand personality; Electric Lime colour identity with dark, light and stage palettes; 80–15–5 distribution; Manrope + Geist Sans; lowercase `birit` wordmark and an abstract mark; UI/UX references Spotify, Apple Music, Raycast, Partiful, Linear; the avoid list; implementation instructions; Tuesday deadline.) Key lines are quoted in the ledger below.

### Ask ledger

| # | User's words | Planned change | Status |
|---|---|---|---|
| 1 | "there is no proper meta description yet" | Sharper `BRAND.description`; per-route `description` on `/`, `/new`, `/i/[code]` | done |
| 2 | "including no link previews as well" | `openGraph` + `twitter` in root metadata; root `opengraph-image.tsx` brand card; `/i/[code]` `generateMetadata` + `opengraph-image.tsx` | done |
| 3 | "Use Electric Lime as the primary brand accent" + the three palettes | New token set in `globals.css`, light / dark / stage scopes; `BRAND_HEX` rewritten | done |
| 4 | "Refine these colors where necessary to satisfy accessibility and contrast requirements" | Add `--line-strong` for input outlines (brief borders are 1.2–1.7:1); status colours re-derived for both themes; axe run in both themes | done |
| 5 | "80–15–5 … Do not overuse Electric Lime" | Lime only on the one primary action, active tab, now-playing, focus ring, mark accent | done |
| 6 | "Manrope … Geist Sans … Prefer self-hosted variable fonts" | Variable woff2 in `src/app/fonts`, `next/font/local`; Barlow, Hanken, DotGothic16 removed; ttf copies in `assets/fonts` for OG images | done |
| 7 | "Use tabular numerals for countdowns, playback timestamps, and queue positions" | `.tabular` utility replaces `.led` at every site listed under Today | done |
| 8 | "Explore a distinctive lowercase `birit` wordmark" + "The logo should be recognizable, scalable, and usable independently" | New `Wordmark` + `LogoMark`; geometry in `mark.tsx` | done |
| 9 | "The logo should work across … favicons, PWA icons, social media assets…" | Regenerate `icon.svg`, apple-icon, pwa-icons, `assets/brand/*.svg`, OG card | done |
| 10 | "Support light mode, dark mode, and system preferences. The dedicated stage should remain dark" | Theme cookie (system default) + toggle; `/stage*` always dark | done |
| 11 | "Establish a centralized design system covering…" (10 items) | `globals.css` tokens + rewritten `DESIGN.md` covering each item | done |
| 12 | "Apply the design system consistently across the entire application" | Every route in the Today table restyled, incl. offline page in `service-worker.ts` | done |
| 13 | "Avoid … Excessive rounded cards and pill-shaped elements … cookie-cutter shadcn" | Pills → 10px radius; cards de-boxed where a divider does; drawer top radius 16px | done |
| 14 | "Review actual rendered interfaces … mobile, desktop, and television" | `/workflow:verify` with before/after shots at 390, 820, 1440, 1920×1080 | done |
| 15 | "Preserve existing functionality and avoid introducing regressions" | No copy or ARIA changes that e2e matches; full e2e + axe green | done |
| 16 | "prioritize … refining existing components over unnecessary architectural changes" | No layout restructures; restyle within existing component tree | done |
| 17 | Reference: UI/UX inspirations (Spotify, Apple Music, Raycast, Partiful, Linear) | Principles only: type-led hierarchy, list rows over cards, precise 4px grid, quiet surfaces | done |
| 18 | "Discover and actively utilize any available UI/UX … skills" | See Skills | done |

### Today

- Metadata: `src/app/layout.tsx:30-39` has title, description, metadataBase; **no `openGraph`, `twitter`, `icons`**. `themeColor` single dark value, `colorScheme: "dark"` (`layout.tsx:41-47`). `/i/[code]` has static metadata only (`src/app/i/[code]/page.tsx:16`). No `opengraph-image` anywhere.
- Shareable link: only `/i/{code}`. `findInvite` (`src/server/rooms/join.ts:11-18`) may reveal party name + people count. `/p/[id]` is private. `lookupInvite` rate-limits misses 40/h/IP (`src/server/rooms/invite-lookup.ts:14`).
- `ImageResponse` from `next/og` already used (`src/server/og/app-icon.tsx`); accepts ttf/otf/woff, not woff2 (`node_modules/next/dist/docs/01-app/03-api-reference/04-functions/image-response.md:52`).
- Tokens: `src/app/globals.css:8-71` ("Videoke night": `night/panel/raise`, `ink/ink-soft`, `magenta`, `jeepney`, status). Dark forced (`globals.css:9`). No theme mechanism. No spacing or elevation scale.
- Brand: `src/lib/brand.ts`, `src/components/brand/mark.tsx` (three bars + note dot), `logo.tsx` (uppercase Barlow wordmark). `tests/brand-assets.test.ts` regenerates committed SVGs with `UPDATE_BRAND=1`.
- Fonts: Barlow Condensed, Hanken Grotesk, DotGothic16 woff2 in `src/app/fonts`, loaded `layout.tsx:9-25`.
- Tabular-number sites (`.led`): `reservation-row.tsx:23`, `now-card.tsx:39-40`, `home-tab.tsx:15,86`, `stage-screens.tsx:87,106`, room codes `room-view.tsx:67`, `invite-sheet.tsx:83`, `connect-stage-sheet.tsx:80`, `recovery-card.tsx:24`; plain-text counts `i/[code]/page.tsx:49`, `stage-app.tsx:134`.
- Pills (`rounded-full`) in 17 files, large radii in 11, `shadow-card` in 7; `magenta|jeepney` classes in 24 files.
- Non-CSS colour sites: `layout.tsx:42`, `manifest.ts:13-14`, `app-icon.tsx:10,12`, `service-worker.ts:21-29`, QR at `invite-sheet.tsx:23` and `stage-screens.tsx:43`.
- Routes: `/`, `/new`, `/i/[code]`, `/p/[id]` (room view + sheets), `/stage`, `/stage/[id]`, `/stage-poc`, `/admin`, not-found, SW offline page.
- Mobile baseline: tap highlight, hover gating, 16px inputs, dvh, safe areas, overscroll all present. **Wrong:** single `themeColor`, forced `color-scheme: dark` (`globals.css:9`, `layout.tsx:43`, `service-worker.ts:22`).

### Approach

1. **Tokens.** Rewrite `globals.css` with semantic names: `bg`, `surface`, `elevated`, `fg`, `fg-muted`, `line`, `line-strong`, `primary`, `on-primary`, `accent-ink` (lime as text/icon: lime on dark, olive on light), status `ok/warn/bad` + washes, `ring`. Light values on `:root`, dark on `[data-theme=dark]` and on `@media (prefers-color-scheme: dark)` under `[data-theme=system]`. Sweep all class usages in one pass (no aliases), by grep, using this map:

   | Old | New |
   |---|---|
   | `bg-night` / `bg-panel` / `bg-raise` | `bg-bg` / `bg-surface` / `bg-elevated` |
   | `text-ink` / `text-ink-soft` | `text-fg` / `text-fg-muted` |
   | `border-rule` / `border-input` | `border-line` / `border-line-strong` |
   | `bg-magenta` `text-on-magenta` `accent-magenta` `border-magenta` `text-magenta-ink` | `bg-primary` `text-on-primary` `accent-primary` `border-primary` `text-accent-ink` |
   | `text-jeepney` on section eyebrows (h2/h3: UP NEXT, RESERVED TONIGHT, admin h2, guests h3, tab headings) | `text-fg-muted` |
   | `text-jeepney` on NOW SINGING (`now-card.tsx:97`, `queue-tab.tsx:77`, `stage-app.tsx:95`) and the active tab | `text-accent-ink` |
   | `text-jeepney` on codes / counts | `text-fg` + `.tabular` |
   | `bg-jeepney`/`text-on-jeepney` (stage status chip, live dot) | `bg-primary`/`text-on-primary` |
   | `border-jeepney/60` | `border-primary/60` |
   | `version-sheet.tsx:34` "Default" | `text-fg-muted` |

   Base palette = the brief's hex values exactly (dark bg `#141714`, surface `#232923`, elevated `#2D352D`, fg `#F5F7F2`, muted `#A1AB9F`, line `#384238`; light bg `#F5F7F2`, surface `#FFFFFF`, elevated `#E9EDE6`, fg `#141714`, muted `#626862`, line `#DCE2D8`). Part A's build briefly substituted its own values; restored 2026-12-14.

   Status tokens (measured):

   | Token | Dark | Light | Min contrast (on bg / surface / elevated / own wash) |
   |---|---|---|---|
   | `ok` / `ok-wash` | `#7BD88F` / `#1C2E20` | `#1E7A3C` / `#E3F2E6` | D 7.3, L 4.5 |
   | `warn` / `warn-wash` | `#F5C451` / `#33291A` | `#8A5300` / `#FBEFD9` | D 7.8, L 5.3 |
   | `bad` / `bad-wash` | `#FF8A7A` / `#3A1F1C` | `#B42318` / `#FCE6E3` | D 5.5, L 5.5 |
   | `line-strong` (input outlines) | `#6B786A` | `#828C80` | D 3.2 on surface, L 3.2 on bg |

   **Stage theme:** a `src/app/stage/layout.tsx` (and stage-poc) wrapper with class `stage-theme`: bg `#0C0E0C`, primary `#C9F75D`, fg `#F5F7F2`, everything else the dark values; sets `color-scheme: dark` and body background so overscroll stays dark; route-level `viewport` pins `themeColor` `#0C0E0C`. Stage has no Drawer/Toast, so no portal escapes. Stage type tokens (`--text-stage-*`) keep their sizes.
2. **Scales and roles.** Manrope 700–800: wordmark, h1 on landing / invite / not-found / admin, stage announcements, sheet titles. Geist: everything else; section eyebrows are Geist 13px/600 tracked caps. Display sizes fluid: `clamp(2.25rem, 11vw, 3.5rem)`, `clamp(1.75rem, 7vw, 2.5rem)`, 28, 22; Geist 17/15/13. Headings sentence case: `uppercase` removed from `page.tsx:18`, `guests-tab.tsx:102,140`, `admin/page.tsx:18`; source strings unchanged (e2e matches them). 4px spacing (Tailwind default). Radii: `--radius-sm 6px`, `--radius-md 10px`, `--radius-lg 16px` (sheets only); existing `rounded-lg` card sites move to `rounded-md`. `rounded-full` stays only on dots, spinners, the drawer grabber, avatars; buttons, icon buttons, `connection-pill.tsx` and the menu button become `rounded-md`. Elevation: 0 flat, 1 sheet (`--shadow-sheet`), 2 toast. Motion tokens kept. `.tabular` utility (`font-variant-numeric: tabular-nums`) at every `.led` site plus `page.tsx:35`, `code-form.tsx:27`, `pair-form.tsx:64`, `stage-poc.tsx:113`, `i/[code]/page.tsx:49`, `stage-app.tsx:134`.
3. **Fonts.** Manrope + Geist variable woff2 (latin) via `next/font/local`, `weight: "600 800"` / `"400 600"`, from `@fontsource-variable` v5 (OFL 1.1, credited in `assets/fonts/README.md`). OG fonts: latin static ttf instances (Manrope 800, Geist 400 and 600) in `assets/fonts/`, read via `readFile(join(process.cwd(), "assets/fonts/…"))`. After `pnpm build`, assert `.next/standalone/assets/fonts/*.ttf` exist; if not, add `outputFileTracingIncludes` for both OG routes. `next/og` silently falls back to its own font, so check the rendered PNG.
4. **Mark + wordmark** per D1; geometry in `mark.tsx`. The wordmark is an inline SVG (`role="img" aria-label="Birit"`) from the same geometry, reused by OG (satori) and the offline page. Lowercase `birit` appears **only** in the graphic wordmark and OG art; all text, titles, `og:site_name`, manifest and aria labels stay "Birit". Regenerate committed assets with `UPDATE_BRAND=1`. Update `tests/brand-assets.test.ts` and `BRAND_HEX` keys (`bg`, `bgStage`, `primary`, `primaryLight`, `fg`) together.
5. **Theme** per D2: cookie `birit-theme` (`system|light|dark`, default `system`; `path=/`, 1 year, `SameSite=Lax`, not HttpOnly), read in `layout.tsx` to set `data-theme` on `<html>`. `generateViewport` reads it: `light`/`dark` → one `themeColor`, `system` → light/dark media pair; `colorScheme` matches. Control: radiogroup "Theme: System / Light / Dark" (44px targets) in `menu-sheet.tsx` under the recovery section, above End party; sets the cookie and updates `data-theme` immediately. `appleWebApp.statusBarStyle` → `default`. Manifest `theme_color`/`background_color` stay `#141714` (cannot be scheme-aware).
6. **Components.** Button (primary lime/olive, secondary = elevated, ghost, danger; `rounded-md`; heights unchanged), Input/select/checkbox (`line-strong`, `accent-color: primary`), drawer (top radius 16px), toast, tabs, list rows, now-card. **`.spot` deleted**; now-card becomes a flat `elevated` surface with a 3px primary left rule, no `shadow-card`. De-boxing: landing "How it works" steps and `reservation-row` become divider rows; sheets, now-card, recovery card, toast and confirm keep a surface. Then each route.
7. **Offline page** (`service-worker.ts`): dark default, light via `@media (prefers-color-scheme: light)`, `<meta name="color-scheme" content="dark light">`, system font stack + inline SVG wordmark (CSP `default-src 'none'` blocks fonts; do not add `font-src`), `rounded` 10px not pill. `tests/service-worker.test.ts:29` updated to `#141714` and asserts the light block.
8. **Previews.** Root metadata gets `openGraph` {siteName "Birit", locale `en_PH`, type website, title, description} and `twitter` {card `summary_large_image`, title, description}; **no fixed `openGraph.url`**. Root `src/app/opengraph-image.tsx` (1200×630 brand card, M1). `/i/[code]`: `generateMetadata` (React `cache`d `lookupInvite`, shared with the page) restates the whole `openGraph` (title, description, url `/i/${code}`, siteName, locale, type) and `twitter`, because nested objects are replaced, not merged (`generate-metadata.md:1378`). Its `opengraph-image.tsx` makes its own lookup (separate HTTP request), sets `Cache-Control: public, max-age=300` if the convention allows, else accept. LOCKED / CLOSED / missing / limited → root title/description and the generic card. Names with characters outside the latin subset → generic card text, `<title>` still carries the name. `src/proxy.ts:50` matcher also excludes `opengraph-image`.
9. **Tests.** `axeClean` (`e2e/support/a11y.ts`) loops `["light","dark"]` via `page.emulateMedia`; docstring fixed. One new e2e: `/stage` stays dark under emulated light. One unit/e2e check of `og:*` tags on `/` and `/i/<code>`.
10. **Docs.** `DESIGN.md` rewritten (all ten system items); `docs/design.md` "Look" section → short pointer naming the new direction and today's date; `assets/fonts/README.md`.

### Copy

| Where | Text |
|---|---|
| `BRAND.tagline` | Your phone is the songbook. Your TV is the karaoke machine. (unchanged) |
| `BRAND.description` / `/` description / OG / twitter description | Turn any TV into a karaoke night. Guests join from their phones, line up songs, and take turns fairly. No app to install. |
| `/` title | Birit · Your phone is the songbook. Your TV is the karaoke machine. (unchanged) |
| `/new` title / description | Start a party · Birit / Make a room, put it on the TV, and share the link. Takes a minute. |
| `/i/[code]` OPEN title | Join {name} · Birit |
| `/i/[code]` OPEN description | You're invited to a Birit party. Join from your phone and add your songs. No app to install. |
| Invite fallback title / description | Join a party · Birit / root description |
| OG alt (root) | Birit: your phone is the songbook, your TV is the karaoke machine. |
| OG alt (invite) | Invitation to {name} on Birit |

Rejected: keeping old token names as aliases to new values — smaller diff, but leaves `magenta`/`jeepney` lying about what they are, against the "centralized design system" ask.

### Reuse

- `ImageResponse` + `MarkShapes` pattern in `src/server/og/app-icon.tsx` for the OG cards.
- `lookupInvite` for invite metadata and image.
- `buttonVariants` stays the single button style source (also used on Links).
- `UPDATE_BRAND=1 pnpm test` to regenerate SVGs.
- `axeClean` / `expectNoOverflow` in `e2e/support/a11y.ts` for both themes.

### Not doing

- No layout restructures, new screens, or flow changes.
- No copy changes that e2e matches (ALL-CAPS stage labels stay as source strings).
- `/stage-poc` only gets the token sweep.
- No sitemap (only `/` and `/new` are public; not asked).
- No illustration, gradient, glow, or new animation beyond token-based transitions.

### States

| Surface | Must look right in |
|---|---|
Widths pair with baseline names: phone 390, tablet 820, desktop 1440, tv1080 1920×1080, hd720 1280×720; plus 320 overflow (e2e already runs it).

| Surface | Must look right in |
|---|---|
| `/`, `/new`, `/i/[code]`, not-found | light, dark; 320 / phone / tablet / desktop |
| `/p/[id]` home, queue (empty, long titles), songbook, guests, every sheet, toast ok/error, left room | light, dark; 320 / phone / tablet |
| Menu sheet theme control | System, Light, Dark selected |
| `/stage` pair, `/stage/[id]` idle, transition countdown, playing, break, disconnected | stage theme, also under emulated light; tv1080 and hd720 |
| `/admin` signed out / in | light, dark; desktop / phone |
| Offline page | dark and light (prefers-color-scheme) |
| OG `/` | 1200×630 brand card, PNG < 300KB |
| OG `/i/[code]` | OPEN with name (30-char max name, `src/lib/name.ts:1`); emoji/non-latin name → generic card; LOCKED/CLOSED/missing → brand card |

Baseline gaps: `.shots/before` has no stage idle/transition/playing/break/disconnected, offline page, left-room, or OG shots (no OG exists). Accepted: those get after-shots only.

### Decisions

- **D1 Mark.** Options A Lifted tittle / B Open b / C Rising chorus, drawn in `.shots/mockups/logo-concepts.html`. Recommend A: it is built from the name's own two i's (so mark and wordmark are one idea), reads as two people with one lifting a note (voice + togetherness, brief "collective singing, human connection"), and is legible at 16px. Answer: **A Lifted tittle** (2026-12-14)
- **D2 Theme control.** (a) cookie with System / Light / Dark control in the room menu sheet; other pages follow the cookie or system; (b) system preference only. Recommend (a): brief says "Support light mode, dark mode, and system preferences", and `layout.tsx:28` is already `force-dynamic` so the cookie costs no flash. Answer: **(a) System/Light/Dark toggle in the menu sheet**
- **D3 Invite preview content.** (a) party name only; (b) name + people count; (c) generic card. Recommend (a): Messenger/Viber cache previews for days, so a count goes stale; `join.ts:18` allows both, but the page is live and the preview is not. Answer: **(a) party name only**
- **D4 Mobile scope.** Responsive only / Responsive + native feel / Mobile-first. Recommend *Responsive + native feel*: audit found only theme-color, color-scheme and iOS status-bar gaps, all fixed in Approach 5. Answer: **Responsive + native feel**

### Assumptions

- Room codes and recovery codes move from DotGothic16 to Geist with `tabular-nums` and wide tracking (brief limits fonts to two).
- Stage eyebrow labels ("NOW SINGING") keep their source strings; styled as small tracked Geist caps.
- Default theme is `system`, so the e2e suite (Playwright defaults to light) now runs light; axe covers both.
- Stage text sizes unchanged; "readable from distance" is met by contrast and Manrope weight, not bigger type.
- QR codes stay black on white for scan reliability.
- Light-mode lime moments use `primary` olive `#496C16`; the lime itself appears in light mode only as the mark accent on a dark tile (PWA icon, OG card).
- Old fonts deleted; `assets/fonts/README.md` credits updated (both new fonts OFL 1.1).
- No AI-tool attribution in metadata, docs, or commits (`docs/plans/mvp.md:18`).

### Done when

- `pnpm typecheck`, `pnpm lint`, `pnpm test`, `pnpm e2e` green (axe runs in light and dark).
- `curl -s localhost:3000/ | grep -E 'og:|twitter:'` shows title, description, image, url, site_name, card; same for `/i/<code>`.
- `/opengraph-image` and `/i/<code>/opengraph-image` render 1200×630 PNGs.
- `grep -rnE '\bled\b|font-led|magenta|jeepney|barlow|hanken|bg-night|--night|\.spot' src` returns nothing.
- After `pnpm build`: `.next/standalone/assets/fonts/*.ttf` exist; `node .next/standalone/server.js` serves `/opengraph-image` in Manrope (checked visually), PNG < 300KB.
- Manual: before/after shots of every row in States.

### Skills

- `frontend-design:frontend-design`, `impeccable`: identity, type, avoiding templated look.
- `ui-ux-pro-max:design-system`: token structure.
- `accessibility` / `frontend-a11y`: contrast in both themes, focus rings.
- `mobile-native`: theme-color, color-scheme.
- `ecc:seo`: OG / Twitter completeness.

### Build notes

- Handoffs: `docs/handoffs/brand-identity-part-a.md`, `.handoffs/birit/handoff-brand-b-135006.md`.
- Invite OG alt is static "Invitation to a Birit party" (the `alt` export cannot see the name); page title and og:title still carry the name.
- A missing invite code renders not-found, so its HTML carries root metadata.

### You need to do

- [ ] After deploy, remove and re-add the home-screen app on iOS: installed icons don't refresh.
- [ ] After deploy, paste an invite link in Messenger / Viber to refresh their preview cache (Facebook Sharing Debugger re-scrape for the old card).

### Mockups

- Mark concepts: `/Users/kovie/Documents/GitHubRepos/birit/.shots/mockups/logo-concepts.html`
- Layout is unchanged per ledger row 16, so no screen wireframes. OG card:

```
M1 OG default (1200×630, bg #141714)
+--------------------------------------------------------------+
|  [mark] birit                                                |
|                                                              |
|  Your phone is the songbook.                (Manrope 800, 72)|
|  Your TV is the karaoke machine.                             |
|                                                              |
|  birit.thekovie.com                         (Geist, muted)   |
+--------------------------------------------------------------+

M2 OG invite (OPEN)
+--------------------------------------------------------------+
|  [mark] birit                                                |
|  You're invited to                          (Geist, muted)   |
|  Kovie's Saturday birit night…              (Manrope 800, 80)|
|  Join from your phone. No app to install.                    |
+--------------------------------------------------------------+
```
