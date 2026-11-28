---
version: unreleased
previous: 3.16.0
date: null
breaking: false
migrations: []
areas: [api]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

- `scheduled-facts.test.ts` no longer runs the `15 * * * *` cron for real. Since 3.16.0 the task is per organisation, so a real dispatch rebuilt every tenant the host's whole suite had made, several seconds of writes in a copy's shared test database, which pushed other files' heavy `beforeAll` hooks past their 10 s limit. The test now stubs the task's `run` and asserts the host calls it once under that expression; the next test still runs the rebuild itself for one tenant.

## How to apply

- Take `tests/api/scheduled-facts.test.ts` and `tests/api/fact-table-refresh.test.ts` as they are (a comment only in the second).

## Conflicts to expect

None.

## Verify

- `pnpm test api apps/web/src/plugins/analytics/tests/api/scheduled-facts.test.ts` passes in well under a second.
