# Birit design: Videoke night

A dark karaoke room seen from a phone. One memorable thing per screen: the magenta spotlight on whoever is singing.

## Color (tokens in `src/app/globals.css`, hex twins in `src/lib/brand.ts`)

| Token | Use |
|---|---|
| `night` / `panel` / `raise` | Page, cards, raised cards (ink-navy, three steps) |
| `ink` / `ink-soft` | Text; secondary text (both pass 4.5:1 on every surface) |
| `magenta` / `on-magenta` | The one primary action per screen |
| `magenta-ink` | Magenta used as text or an icon on dark |
| `jeepney` | Accent: codes, "now", live state, focus ring |
| `ok` / `warn` / `bad` (+ washes) | Status. Never color alone: always with text or an icon |

Dark only. No light theme.

## Type

- Display: Barlow Condensed 700/800, for headings and the wordmark. Tall and loud, like a karaoke title card.
- Body: Hanken Grotesk 400/600, readable at small sizes on a phone.
- LED: DotGothic16, dot-matrix numerals for room codes, recovery codes and counts (`.led`).

All three are OFL 1.1 and self-hosted (`src/app/fonts`).

## Shape and motion

- Radius `1rem` for cards, full pills for buttons. Touch targets 44px or more. Inputs 16px (no iOS zoom).
- Press feedback on `:active`, hover only behind `hover:`. Motion tokens `--dur-*`, `--ease-*`. `prefers-reduced-motion` turns it off globally.
- Phone shell uses `dvh` and safe-area insets. No horizontal scroll at 320px.

## Mark

Three rounded bars rising left to right (a level meter, a rising vocal line). The two short bars are magenta; the tallest bar and the note dot above it are jeepney yellow. Geometry lives in `src/components/brand/mark.tsx`; `tests/brand-assets.test.ts` keeps the committed SVGs in step (`UPDATE_BRAND=1 pnpm test` rewrites them).
