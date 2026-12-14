---
version: unreleased
previous: 4.0.0
date: null
breaking: false
migrations: []
areas: [api]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

`search_guide` declares a chat `label`, "Searching the <label>" from the guide's configured label ("Searching the User guide"). Kit 1.6 showed it by its wire name: its label guess reads no verb in `search_guide`. `label` is never sent to the model and has been part of the kit's `Tool` since 1.0.

## How to apply

1. Run `pnpm plugin upgrade guide --apply`. It replaces `packages/plugin-guide/`; no scaffold file changes.

## Conflicts to expect

None.

## Verify

1. `pnpm gate` passes.
