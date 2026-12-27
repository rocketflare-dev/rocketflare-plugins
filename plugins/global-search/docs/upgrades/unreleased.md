---
version: unreleased
previous: 4.1.1
date: null
breaking: false
migrations: []
areas: [docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

`plugin.json` states why the re-ranker keeps its own key and settings tab, so `pnpm plugin check` passes on kit 1.24. Nothing in the app changes.

- Kit 1.24 asks that a service's key belongs to an integration. The re-ranker is a model setting: an admin may point it at a server of their own, and it has no account and no tool. It stays at Settings → Re-ranking.
- **Needs kit 1.24**: an older kit does not know these exceptions and refuses the file. 4.1.1 is the release for an older kit. It also works on 1.24, where only `pnpm plugin check` fails.

## How to apply

- Take kit 1.24 first, then `pnpm plugin upgrade global-search --apply`. No migration.

## Conflicts to expect

None.

## Verify

- `pnpm plugin check global-search` passes, and lists the two exceptions with their reason.
