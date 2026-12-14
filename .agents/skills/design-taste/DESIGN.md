# Design system: salahmohsen.com (cloned from CILAS)

This file points to the system. It holds no token values, so that no value has two homes. For the same reason it has no DESIGN.md token frontmatter. Preferences about how to use the system are in [taste.md](taste.md).

## Overview

The UI is built from Arc components on Arc foundation tokens. Arc's own visual rules are in [the Arc design guide](../arc/design.md).

Three token layers, loaded in this order:

1. [foundation.css](../../../src/components/arc/foundation.css): Arc's tokens.
2. [skin.css](<../../../src/shared/ui/theme/skin.css>): the shared Laravel skin of every frontend page. It sets the colors, radii, shadows, the mono and figure faces, and the calendar's `--calendar-*` look over Arc's names.
3. Per-surface tokens: the public site's frame in [public-theme.css](<../../../src/shared/ui/theme/public-theme.css>).

A shared component that the admin also renders (the calendar, Arc overlays) reads a skin token with a fallback that is Arc's value, so the admin keeps Arc's look.

## Colors

Semantic roles from [foundation.css](../../../src/components/arc/foundation.css), with the frontend values in [skin.css](<../../../src/shared/ui/theme/skin.css>).

## Typography

The type scale, line heights and tracking tokens are in [foundation.css](../../../src/components/arc/foundation.css). The font families are in `src/app/_frontend/styles.css` (text and titles) and [skin.css](<../../../src/shared/ui/theme/skin.css>) (`--font-mono`, and `--font-figures` for figures, dates and small labels: mono in Latin, the text face in Arabic). Arabic overrides belong in the token files, once, not in components.

## Layout

Spacing and control height tokens are in [foundation.css](../../../src/components/arc/foundation.css). Responsive preferences are in [taste.md](taste.md).

## Elevation and depth

Shadow tokens are in [foundation.css](../../../src/components/arc/foundation.css). [skin.css](<../../../src/shared/ui/theme/skin.css>) turns the resting ones off on frontend pages and keeps `--shadow-drag` for a dragged board card.

## Shapes

Radius tokens are in [foundation.css](../../../src/components/arc/foundation.css) (the admin) and [skin.css](<../../../src/shared/ui/theme/skin.css>) (frontend pages).

## Components

Installed Arc components are in `src/components/arc/`. Wrappers for parts that free Arc lacks are in `src/components/sdk/` ([README](../../../src/components/sdk/README.md)). The order of choice is in `AGENTS.md`.

## Do's and don'ts

- Use tokens, not raw values.
- Check light and dark themes, English and Arabic.
