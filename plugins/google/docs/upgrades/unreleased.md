---
version: unreleased
previous: 0.2.0
date: null
breaking: false
migrations: []
areas: [api, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

A change in Google takes one answer in an agent run, Google's own, as it does in chat; and Google has its own logo.

- Tools that change something no longer ask before Google does in an agent run. Settings already showed them as Always allow, and now they are.
- A change Google does not question (a task, a draft, an event with no guests) therefore happens at once in an agent run too.
- The integration's card, its settings and My connections show Google's mark instead of a letter.

## How to apply

- To keep a yes before every change in agent runs, set the tools to Needs approval in Settings → Integrations → Google → Tools. That then asks in chat too.

## Conflicts to expect

None.

## Verify

- In Settings → Integrations → Google → Tools, no tool that changes something says it asks in agent runs.
