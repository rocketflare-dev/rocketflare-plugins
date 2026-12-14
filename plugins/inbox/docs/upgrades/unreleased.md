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

Both chat tools declare a `label`: "Looking up inbox messages" and "Reading an inbox message". Kit 1.6 guessed "Looking up messages" for the first and showed `inbox_get_message` by its own name, as its guess only reads a verb after the plugin's word. `label` is never sent to the model and has been part of the kit's `Tool` since 1.0.

## How to apply

1. Run `pnpm plugin upgrade inbox --apply`. It replaces `packages/plugin-inbox/`; no scaffold file changes.

## Conflicts to expect

None.

## Verify

1. `pnpm gate` passes.
