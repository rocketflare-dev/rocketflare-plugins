---
version: unreleased
previous: 4.1.0
date: null
breaking: false
migrations: []
areas: [api, tests]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

Two changes from the kit 1.2 to 1.6.1 audit; nothing an app's code calls changes.

- The three cube tools declare a chat `label` (`CUBE_TOOLS[name].label` in `src/tools/cube-tools.ts`): "Exploring the analytics data", "Checking an analytics query" and "Running an analytics query". Kit 1.6 shows a tool without one by a label guessed from its name, and `analytics_discover`, `analytics_validate` and `analytics_load` have no verb it reads, so a run listed the wire names. `label` is never sent to the model.
- The `analytics.refresh-facts` job's `table` is a Postgres table name of at most 63 characters (`analyticsRefreshFactsPayloadSchema`). Without a `max` the kit's job-payload rule (#389) read it as free text: `pnpm plugin check` warned, and the host's `job-payloads` kit check printed the warning in every app's gate. Nothing enqueues a longer name: the route sends no `table`.

## How to apply

1. Run `pnpm plugin upgrade analytics --apply`. It replaces `packages/plugin-analytics/`; no scaffold file changes.
2. No migration: `pnpm db:generate` writes nothing.

## Conflicts to expect

None.

## Verify

1. `pnpm plugin check analytics` prints no `job analytics.refresh-facts carries \`table\`` warning.
2. `pnpm gate` passes.
