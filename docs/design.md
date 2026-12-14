# Design: name, brand, and look

This page explains why the product is called Birit and why it looks the way it does. The visual rules themselves live in [DESIGN.md](../DESIGN.md). Do not copy them here.

## Name

**Birit** is the working name. The owner chose it on 2026-12-12 (decision D1).

Birit means belting the high note. It is two syllables, Filipinos know the word, and it sounds energetic. It is also easy to say over loud music.

### Shortlist

The naming study started with 17 candidates and kept five.

| Name | Meaning | Why it stayed or went |
|---|---|---|
| **Birit** | belting the high note | Recommended. Shortest and most energetic. |
| Salitan | taking turns | Says the product promise directly. Strongest runner-up. |
| Tagay | the passed-around shot round | Turn-taking fits, but the alcohol link hurts family use. |
| Biritan | a belting session | Longer form of Birit. |
| Isa Pa | "one more" | Two words, and the spelling is ambiguous. |

### Name checks

| Check | Result |
|---|---|
| Web search for each name plus "karaoke app" | No karaoke app found for the shortlisted names. |
| Domain `birit.app` | DNS shows no nameservers. Probably unregistered. **Not verified available.** |
| Domain `birit.com` | Taken (2005), per the naming study. |
| Trademark (IPOPHL) | **Not done.** Optional item in the plan. |
| App domain in use | `birit.thekovie.com`, set up on 2026-12-12. |

### Where the name lives

The plan says the name, tagline, and domain are set in one config file, `src/lib/brand.ts`, with hex values in `BRAND_HEX`. A rename should then mean one file and a regenerated icon set.

## Look

Since 2026-12-14 the look is **Electric Lime**: warm-green neutrals in light, dark and an always-dark stage, one lime moment per screen, Manrope and Geist, and a lifted-dot mark. It replaced "Videoke night" (chosen 2026-12-13). The full system is in [DESIGN.md](../DESIGN.md).

## Code and data model

| Area | Where |
|---|---|
| Schema (Drizzle) | `src/server/db/schema.ts` |
| Migrations | `drizzle/` (the first migration is `drizzle/0000_init.sql`) |
| Brand config | `src/lib/brand.ts` |
| Design tokens | `src/app/globals.css` |
| Mark geometry | `src/components/brand/mark.tsx` |

The migrations run when the app starts. Slice 2 adds a migration that needs the `pg_trgm` extension. See [deploy.md](deploy.md) and the QA checklist.
