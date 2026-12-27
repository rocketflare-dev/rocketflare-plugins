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

Every tool that changes something in Google starts on Needs approval, and Settings says so; and Google has its own logo.

- In an agent run these tools already asked first, while Settings showed Always allow. Now the setting and what happens agree.
- In chat they now ask first too, before Google's own question where Google has one.
- Always allow leaves only Google's question, in chat and in agent runs. A change Google does not question then happens at once.
- The integration's card, its settings and My connections show Google's mark instead of a letter.

## How to apply

- To keep chat as it was, with Google's question alone, set the tools to Always allow in Settings → Integrations → Google → Tools. A choice an admin already made stays.

## Conflicts to expect

None.

## Verify

- In Settings → Integrations → Google → Tools, the tools that change something show Needs approval where nobody has chosen otherwise.
