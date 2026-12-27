---
version: unreleased
previous: 0.3.0
date: null
breaking: false
migrations: []
areas: [api, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

The app warns before anyone sets a Google tool that reaches other people to Always allow, and disconnecting an account whose sign-in Google has already ended no longer says that it failed.

- **Needs kit 1.24.** 0.3.0 goes on working on it unchanged.
- The warning is on creating and changing an event, sending, replying to and forwarding mail, sharing a file, asking for access and answering a comment. Choices already made stay.
- Disconnecting still ends the sign-in at Google. Google ends everything the account allowed the Google Cloud project, so the same person's connection in another organisation of the app, or in another environment that shares the project, asks to be reconnected. That second one can now be disconnected without the note "the service could not be told to revoke access".
- The README and the `google-setup` skill say that AI tool connections must be on, that a person may choose for their own account, and what disconnecting ends.

## How to apply

- `pnpm plugin upgrade google --apply`. No migration, and nobody connects again.
- Where two environments share one Google Cloud project, consider one each: `packages/plugin-google/README.md`, "Limits".

## Conflicts to expect

None.

## Verify

- In Settings → Integrations → Google → Tools, choosing Always allow for `create_event` shows the warning before it is saved.
