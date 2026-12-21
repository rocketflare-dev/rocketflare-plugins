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

A search provider may declare `claimsSources`: the knowledge-base `documents.source` values it
shows as its own records. A unit that indexes its records into knowledge, so chat and agents find
them, was found twice in ⌘K and on the Search page: once as the record and once as its knowledge
copy under Documents. The built-in documents provider now leaves out every document whose source an
installed provider claims; the knowledge copy stays for chat and agents.

- `claimsSources?: readonly string[]` on the provider contract, optional and additive: at most 50
  values, each 1 to 200 characters (the length of `documents.source`). A provider without it is
  unchanged.
- `claimedSources(ctx)` (`./public`) answers the union of what the installed providers claim, for
  an app whose own document search should leave the same documents out.
- The scaffold's route test proves a claimed source leaves the documents provider while an
  unclaimed one stays.

## How to apply

1. Run `pnpm plugin upgrade global-search --apply`. It replaces `packages/plugin-global-search/`
   and carries the new case into `apps/web/src/plugins/global-search/tests/api/routes/global-search.test.ts`.
2. Optional: a unit whose search provider shows records it also ingests into knowledge adds
   `claimsSources: ['<its source>']` to that provider.

## Conflicts to expect

The route test, in an app that edited it: keep the app's cases and add the `claimsSources` one.

## Verify

1. `pnpm gate` passes.
