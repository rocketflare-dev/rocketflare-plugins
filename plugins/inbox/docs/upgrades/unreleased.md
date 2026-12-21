---
version: unreleased
previous: 4.0.1
date: null
breaking: false
migrations: []
areas: [api]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

`forgetInboxMessagesFrom(ctx, tenantId, address, storage)`, exported from `./server` behind the
kill switch like the readers, forgets every message from one address in one organisation: its
knowledge documents, its rows (attachments cascade) and its stored objects. It is for a unit that
erases a person on request, which until now could not reach the mail inbox kept of them.

- "From" is the parsed `From:` address, or the envelope sender when the message had no `From:`,
  compared case-insensitively. Mail the address only forwarded (`forwarded_by`) stays.
- Every read and delete filters by `tenantId`: another organisation's mail from the same address
  is never touched. It answers 404 `domain_unavailable` while inbox is off for the organisation.
- It checks no role (the caller decides who may erase), logs nothing and writes no activity row,
  so the erasure does not itself keep the address. It answers how many messages it forgot.
- `ForgetStorage` is the slice of `ctx.storage()` it uses (`list`, `deleteMany`).

## How to apply

1. Run `pnpm plugin upgrade inbox --apply`. It replaces `packages/plugin-inbox/`; no scaffold file
   changes.

## Conflicts to expect

None.

## Verify

1. `pnpm gate` passes.
