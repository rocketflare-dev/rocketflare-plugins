---
version: unreleased
previous: 3.16.0
date: null
breaking: false
migrations: []
areas: [api, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

`fetch_page` carries a source rule the kit judges and `web_search` records why its egress is acceptable, so the plugin passes kit 0.51.0's trifecta refusal; it now needs kit 0.51.0 or later.

- `fetch_page` declares `egressGuard: { urlInput: 'url', urlFrom: ['user', 'web_search'] }`. The kit, not the handler, decides each call: a URL the person wrote or `web_search` returned in the same run or chat runs; any other asks a person in an agent run and is refused in chat and over MCP (`egress_refused`); a URL carrying a credential or a long opaque value is always refused.
- `web_search` declares `egressAccepted` naming the configured provider: the query goes to the search provider the organisation set up with its own key. The agent inventory shows the reason.
- `tools/reachable-urls.ts` is gone with the handler's own check. A search URL from an earlier turn of the same chat can now be read, and an agent run can read an unsourced URL once a person approves it.
- `minKit` is 0.51.0.

## How to apply

1. Upgrade the kit to 0.51.0 first.
2. Run `pnpm plugin upgrade web-knowledge --apply`. No migration, no toml change.

## Conflicts to expect

- Code of yours that imported `reachableUrls` or passed `reachable` in `WebToolDeps` drops it: `webTools(ctx, search, fetch?)` is unchanged.

## Verify

1. `pnpm plugin check` prints no `web-knowledge:` warning or failure.
2. `pnpm test api apps/web/src/plugins/web-knowledge` passes.
