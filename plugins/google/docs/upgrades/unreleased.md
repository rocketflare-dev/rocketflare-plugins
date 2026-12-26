---
version: unreleased
previous: null
date: null
breaking: false
migrations: []
areas: [api, docs]
touches_surfaces: []
requires_surfaces: []
manual: true
---

## What changed

The first release. Google Calendar, Tasks, Contacts, Drive, Docs, Sheets, Slides and Gmail as one integration of the kit: each person signs in once with their own account, and an admin turns products on.

## How to apply

- Create a Google Cloud client and set `GOOGLE_APPS_CLIENT_ID` and `GOOGLE_APPS_CLIENT_SECRET`: the `google-setup` skill has the steps.

## Conflicts to expect

None.

## Verify

- An admin sees Google in Settings → Integrations and can turn it on.
