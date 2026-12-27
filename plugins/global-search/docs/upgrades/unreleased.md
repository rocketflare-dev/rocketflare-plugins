---
version: unreleased
previous: 4.1.1
date: null
breaking: false
migrations: []
areas: [api, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

`plugin.json` states why the re-ranker keeps its own key and settings tab, so `pnpm plugin check` passes on kit 1.24, and a re-ranker's redirect is no longer followed.

- Kit 1.24 asks that a service's key belongs to an integration. The re-ranker is a model setting: an admin may point it at a server of their own, and it has no account and no tool. It stays at Settings → Re-ranking.
- **A re-ranker address that redirects stops working**, and search falls back to its own order: following it took the organisation's key and the text searched to wherever it pointed. Save the address it redirects to.
- **Needs kit 1.24**: an older kit does not know these exceptions and refuses the file. 4.1.1 is the release for an older kit. It also works on 1.24, where only `pnpm plugin check` fails.

## How to apply

- Take kit 1.24 first, then `pnpm plugin upgrade global-search --apply`. No migration.

## Conflicts to expect

None.

## Verify

- `pnpm plugin check global-search` passes, and lists the two exceptions with their reason.
