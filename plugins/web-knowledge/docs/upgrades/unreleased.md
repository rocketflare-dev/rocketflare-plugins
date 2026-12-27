---
version: unreleased
previous: 4.0.1
date: null
breaking: false
migrations: ['web_search_settings: a tools column']
areas: [api, ui, db]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

Settings → Web search has a Tools section: Always allow, Needs approval or Off for searching the web and for reading a page.

- Both start on Always allow, which is how they worked before.
- `web_search_settings` gains `tools`, a jsonb column that defaults to `{}`.

## How to apply

- Generate and run the migration: `pnpm db:generate --name plugin-web-knowledge-<version>`, then `pnpm db:migrate`.

## Conflicts to expect

None.

## Verify

- Set Search the web to Needs approval and ask an agent something current: it asks before it searches.
