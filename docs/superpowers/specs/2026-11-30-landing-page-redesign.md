# Site design system (2026-11-30)

The approved visual system for the Loreum marketing site, docs, and app. It replaces the earlier dark-only design.

## Direction

Sci-fi, matching the hero illustration (`apps/web/public/images/landing/hero.webp`): a figure overlooking a world with holographic panels. Interface surfaces echo those panels with amber corner brackets, an amber status dot, and a soft amber glow.

## Tokens (`apps/web/app/globals.css`)

- Neutrals have no blue cast (chroma at most 0.004). Never navy.
- Light: page `oklch(0.98 0.002 270)`, cards near-white, text ink `oklch(0.22 0.006 270)`. Never pure black text.
- Dark: page graphite `oklch(0.165 0.003 270)`, text off-white `oklch(0.92 0.004 270)`. Never true black with pure white.
- One background per page. Sections, sidebars, and the footer are separated by borders, not tinted bands; cards use the card surface.
- `--signal` is the amber accent: `oklch(0.76 0.15 58)` in dark mode and for primary buttons in both themes (ink text on amber), `oklch(0.66 0.16 54)` for amber text on the light background. Amber is used for dots, rules, numerals, large headline accents, and glows; small labels stay ink because amber fails contrast at small sizes on white.

## Type

- Headings: Sora (`--font-heading`, base `h1`–`h6`, weight 600, tight tracking).
- Body: Onest.
- Labels and indices: JetBrains Mono via the `eyebrow` utility (uppercase, tracked).

## Components

- `components/signal-panel.tsx`: `SignalDot`, `SignalFrame` (corner brackets and glow), `SignalPanel` (framed block with a labelled header bar; optional measurement grid for diagrams only, never behind text).
- `components/page-header.tsx`: eyebrow with dot, display title, lede, actions, ambient glow.
- `components/logo.tsx`: the real logomark (`public/loreum-mark.svg`) as a `currentColor` mask plus the wordmark. Never an invented mark. `app/icon.svg` is the favicon with a light/dark colour switch.
- Primary buttons glow amber (`packages/ui/src/button.tsx`). Selected sidebar items get an amber inset edge, and menu items are separated by a small gap.
- `components/use-theme.tsx`: the `dark` class on `<html>` is the source of truth. An inline script applies the stored choice or the OS preference before paint. The toggle has two states (light and dark); the OS preference is followed until the visitor picks one.

## Layout

- Containers are `max-w-7xl` (docs `max-w-[90rem]`), not narrow columns. Long prose keeps a readable measure inside the wide layout.
- The landing hero's copy column ends at about 40% of the viewport so it never overlaps the holographic panels in the art. Light mode veils the art with the page background; dark mode with graphite.
- Docs use a three-column shell: filterable sidebar, article, and an "On this page" list. The public wiki is being rebuilt on the same pattern.
- No scroll hijacking, scroll snapping, or parallax.

## Copy rules

Oxford comma always. "MCP", never the spelled-out name. No em or en dashes. Claims match what is shipped.

## Rejected

- Dark-only navy theme with a rose accent and Space Grotesk headings.
- A bookish serif (Fraunces) and warm vellum palette: wrong genre for the sci-fi art.
- Generated texture backgrounds and per-section illustrations: they competed with the hero and with text. Only the hero art is kept; other visuals are drawn in code.
