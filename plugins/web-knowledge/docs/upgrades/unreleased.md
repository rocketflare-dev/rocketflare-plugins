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

`web_search` and `fetch_page` declare a chat `label`: "Searching the web" and "Reading a web page". Kit 1.6 showed both by their wire names: its label guess reads no verb in either. `label` is never sent to the model and has been part of the kit's `Tool` since 1.0.

## How to apply

1. Run `pnpm plugin upgrade web-knowledge --apply`. It replaces `packages/plugin-web-knowledge/`; no scaffold file changes.

## Conflicts to expect

None.

## Verify

1. `pnpm gate` passes.
