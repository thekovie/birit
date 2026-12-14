# Birit design: Electric Lime

Quiet warm-green surfaces, type-led hierarchy, one lime moment per screen. Lime (olive on light) marks the single primary action, the active tab, whatever is playing now, the focus ring and the mark's lifted dot. Everything else stays neutral. Roughly 80% neutral surface, 15% text and structure, 5% lime.

Tokens live in `src/app/globals.css`; hex twins for icons, manifest and theme-color live in `src/lib/brand.ts`. Components use semantic names, never raw colours.

## 1. Colour tokens

Light is `:root`. Dark applies for `data-theme="dark"` and for `data-theme="system"` under `prefers-color-scheme: dark`. The stage (`.stage-theme`, on `/stage*`) is always dark with a deeper `#0C0E0C` background.

| Token | Dark | Light | Use |
|---|---|---|---|
| `bg` / `surface` / `elevated` | `#141714` / `#232923` / `#2d352d` | `#F5F7F2` / `#FFFFFF` / `#E9EDE6` | Page, sheets and inputs, raised rows and selected controls |
| `fg` / `fg-muted` | `#F5F7F2` / `#A1AB9F` | `#141714` / `#626862` | Text; secondary text and eyebrows (4.5:1 on every surface) |
| `line` / `line-strong` | `#384238` / `#6B786A` | `#DCE2D8` / `#828C80` | Dividers; input and control outlines (3:1, WCAG 1.4.11) |
| `primary` / `on-primary` | `#C9F75D` / `#141714` | `#496C16` / `#FFFFFF` | The one primary action per screen, active states |
| `accent-ink` | `#C9F75D` | `#496C16` | Lime as text or an icon: active tab, NOW SINGING, links |
| `ok` `warn` `bad` (+ `-wash`) | `#7BD88F` `#F5C451` `#FF8A7A` | `#1E7A3C` `#8A5300` `#B42318` | Status; never colour alone, always with text or an icon |
| `ring` | `#C9F75D` | `#496C16` | Focus outline, 2.5px, 2px offset |

Theme: cookie `birit-theme` (`system` default, `light`, `dark`), set from the menu sheet. The server reads it to set `data-theme`, `theme-color` and `color-scheme`. QR codes stay black on white.

## 2. Type scale

- Manrope 700-800: wordmark, h1-h3, sheet titles, stage announcements. Heading tracking `-0.02em`.
- Geist 400-600: everything else, numerals included (`.tabular` for codes, counts, timestamps, queue positions).
- Display `clamp(2.25rem, 11vw, 3.5rem)` (landing), title `clamp(1.75rem, 7vw, 2.5rem)` (invite name), then 28 and 22 for page and sheet titles. Body 17 / 15 / 13.
- `.eyebrow`: Geist 13px/600, `fg-muted`, tracked; the string's own casing stays (UP NEXT, RESERVED TONIGHT).
- Stage sizes (`--text-stage-*`) scale with screen height so 720p to 4K share one layout.

Both fonts are OFL 1.1, variable, self-hosted (`src/app/fonts`, credits in `assets/fonts/README.md`).

## 3. Spacing

Tailwind's 4px grid. Page gutter 20px (`px-5`); related items 8px, groups 16px, sections 24px. Touch targets 44px or more.

## 4. Radii

`sm` 6px, `md` 10px (buttons, inputs, rows, cards, toasts, chips), `lg` 16px (sheet top corners only). `rounded-full` is for dots, the progress track, the switch, the notification badge and the drawer grabber; never for buttons or chips.

## 5. Elevation

0 flat (default; separation by `line` dividers and surface steps), 1 sheet (`--shadow-sheet`), 2 toast (`--shadow-toast`). No glows, gradients or glass.

## 6. Iconography

lucide-react, 1.75 stroke (the lucide default is 2, so set `strokeWidth={1.75}` on new icons), 20px (`size-5`) by default, 24px for the menu button. Icons carry colour of their text (`currentColor`); lime only when the icon is the active state. Always `aria-hidden` next to a label, `aria-label` on icon-only buttons.

## 7. Components

- Button (`buttonVariants`): `primary` (lime / olive), `outline` (surface with `line-strong`), `ghost`, `danger`. Heights 44 (`md`), 52 (`lg`), 44 square (`icon`).
- Inputs: 16px, `line-strong` border, `accent-color: primary` on checkbox and radio.
- Sheet (vaul drawer): `surface`, 16px top radius, grabber. Toast: `elevated`, `bad` border for errors. Confirm: bordered group.
- Rows: dividers, not boxes. Now-card: flat `elevated` surface with a 3px primary left rule.
- Mark: two stems and two dots (the name's i's as two people); the right dot is lifted and takes the accent. Geometry in `src/components/brand/mark.tsx`; `tests/brand-assets.test.ts` keeps the committed SVGs in step (`UPDATE_BRAND=1 pnpm test`). Wordmark: lowercase `birit`, Manrope 800, `-0.045em`, dotless i's with drawn dots, second raised and accent; it exposes `aria-label="Birit"`. Text, titles and manifest stay "Birit".

## 8. Interaction states

Hover only behind `hover:` (capable pointers). Press feedback on `:active` (`scale(0.97)`, 100ms). Focus: `:focus-visible` ring in `ring`. Disabled: 50% opacity, no pointer events. Selected: `elevated` fill or lime for the single active tab. Error: `bad` with text.

## 9. Motion

Tokens `--dur-press` 100, `--dur-quick` 160, `--dur-base` 240, `--dur-sheet` 300 ms; `--ease-out-expo`, `--ease-in-exit`. `prefers-reduced-motion` turns motion off globally.

## 10. Responsive and stage

- Phone first; no sideways scroll at 320px. `dvh`, safe-area insets, 16px inputs, `viewport-fit=cover`, `interactive-widget=resizes-content`.
- `theme-color` and `color-scheme` follow the theme; the iOS status bar is `default`. Manifest colours stay `#141714` (it cannot follow a scheme). The offline page carries its own dark and light blocks and a system font (its CSP blocks fonts).
- Stage / TV: always dark, sized in `vh`, large Manrope announcements, the same lime rules. Checked at 1920x1080 and 1280x720.
