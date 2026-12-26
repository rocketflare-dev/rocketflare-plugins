---
version: unreleased
previous: 0.1.0
date: null
breaking: false
migrations: []
areas: [api, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

Agents can now change things in Google, and every such change waits for a person's yes.

- Tools that change something are offered in agent runs as well as in chat. In a run each one asks first, then Google's own question follows where Google has one.
- Whoever may approve that agent's calls answers: its `approvers`, else the organisation's admins.
- Chat is unchanged: Google's question alone.
- Needs kit 1.22, where an agent run can put a service's question to a person.

## How to apply

- Upgrade the kit to 1.22 or later first.
- Agents that are given an organisation's tools now get Google's writing tools too. For an agent that must not have them, set the tools to Off in Settings → Integrations, or leave them out where the agent picks its tools.

## Conflicts to expect

None.

## Verify

- In Settings → Integrations → Google → Tools, a tool that changes something says it asks in agent runs.
