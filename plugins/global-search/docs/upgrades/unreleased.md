---
version: unreleased
previous: 4.2.0
date: null
breaking: false
migrations: []
areas: [docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

global-search is deprecated: search is part of the kit from 1.25.0.

- Nothing changes in an app that has it. The kit hides its own search box while this plugin is installed.
- `pnpm plugin list --available` and the README say so.

## How to apply

- To move to the kit's search, follow the `global-search` steps of the kit's 1.25.0 porting note. They can wait.

## Conflicts to expect

None.

## Verify

- `pnpm plugin check global-search` passes.
