---
version: unreleased
previous: 4.1.0
date: null
breaking: false
migrations: []
areas: [ui]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

Settings → Inbox is in the Workspace group, not under Integrations: it is the organisation's own address and who may write to it, not an account somebody connects.

- Its address is the same, `/settings?tab=inbox`, and so is everything on it.

## How to apply

- `apps/web/src/plugins/inbox/ui.ts` is yours: if you changed it, take the new `group` from the suggestion if you want it.

## Conflicts to expect

None, unless you edited the package.

## Verify

- Settings shows Inbox under Workspace, and not under Integrations.
