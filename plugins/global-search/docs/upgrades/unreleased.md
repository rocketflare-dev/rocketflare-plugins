---
version: unreleased
previous: 4.1.0
date: null
breaking: false
migrations: []
areas: [ui]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

The settings tab that configures the re-ranking model is called Re-ranking, not Search, which is what it holds.

- Its address is the same, `?tab=search`.

## How to apply

- `apps/web/src/plugins/global-search/ui.ts` is yours: take the new `label` from the suggestion if you want it.

## Conflicts to expect

None.

## Verify

- Settings shows Re-ranking where it showed Search.
