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

Each of the seven chat tools declares a `label`, what the kit chat shows a person while it runs ("Searching FreeAgent transactions", "Preparing a FreeAgent bill"). Kit 1.6 shows a tool without one by a label guessed from its name, which reads only list and search names and showed `freeagent_company`, `freeagent_explain_transaction` and `freeagent_create_bill` as wire names. `label` is never sent to the model and has been part of the kit's `Tool` since 1.0.

## How to apply

1. Run `pnpm plugin upgrade freeagent --apply`. It replaces `packages/plugin-freeagent/`; no scaffold file changes.

## Conflicts to expect

None.

## Verify

1. In chat, ask about the FreeAgent connection: the step reads "Checking the FreeAgent connection".
2. `pnpm gate` passes.
