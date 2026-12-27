---
version: unreleased
previous: 5.0.0
date: null
breaking: true
migrations:
  - "adds m365_sync_cursors, m365_directory_users, m365_directory_groups, m365_group_members and m365_calendar_events, each cascading from the kit's connection"
  - "a data fragment opens again the sealed values the connectors 5.0.0 data migration left unreadable"
  - "removing the connectors plugin drops its connectors_* tables"
areas: [plugins, api, ui, cli, tools, data]
touches_surfaces: [settings]
requires_surfaces: []
manual: true
---

## What changed

**Each person can connect their own Microsoft account**, and the assistant works with their calendar, mail and
files. It is a new integration, `microsoft`, off until an admin turns it on.

**The `connectors` plugin is now part of this one.** The directory sync, My calendar and the CLI work as
before under the `m365` id, and `connectors` has no later release.

- The integration `m365` is titled **Microsoft 365 directory sync**. The connection stays: nobody connects
  again.
- Gone with `connectors`: `/api/connectors` (now `/api/m365`), `rocketflare connectors` (now
  `rocketflare m365`), the flag `connectors` (now `m365`), the permission subject `Connector` (now
  `Microsoft365`), the `connectors` skill (now `m365-setup`), and the old address `/settings/connections`.
  My calendar keeps `/calendar`.
- **Fixed:** connecting the directory sync stopped at Microsoft with `AADSTS900144` (no `scope`), before an
  administrator could approve anything. Connecting also waits, up to 25 seconds, for Microsoft to catch up
  with an approval just given, instead of refusing it.
- `connectors`' provider registry is gone. A provider of your own has to become a plugin with its own sync.
- **Repaired:** the connectors 5.0.0 data migration left tokens and an organisation's own app secret unreadable
  when a kit from 1.15 on had sealed them. A fragment opens them again.

**Data:** synced people, groups and events are not copied to the new tables. The next hourly job reads them
again from Microsoft. Removing `connectors` deletes the old copy; anything your app added to those tables
is yours to move first.

## How to apply

Needs kit 1.24. From `connectors` 5 and `m365` 5:

1. `pnpm plugin upgrade m365 --apply`. Its check may name `connectors`, whose `/calendar` page this one now
   has: the next step answers that.
2. `pnpm plugin remove connectors`, and follow what it prints. Then `pnpm install`.
3. `pnpm db:generate --name plugin-m365-6.0.0`. Read the SQL: it adds the five `m365_*` tables and drops the
   `connectors_*` ones.
4. `pnpm db:generate --custom --name plugin-m365-repair`, and paste
   `packages/plugin-m365/migrations/plugin-m365-repair-sealed-values.sql` into the file.
5. `pnpm db:migrate`.
6. Replace `connectors` with `m365` in `FEATURES_DISABLED`, in role grants, in links and in your own imports.
7. To offer people their own account, add the delegated permissions in the README to your Entra app, and
   personal accounts if you want them.

## Conflicts to expect

- Pages and routes under `apps/web/src/plugins/connectors/` that you changed: carry the change to
  `apps/web/src/plugins/m365/`.
- The repair leaves alone an own app secret on an installation somebody has saved since the move, or with no
  stored token beside it. If the sync then says the app was refused, enter the secret again in Settings →
  Integrations → Microsoft 365 directory sync → Configuration.

## Verify

- `pnpm plugin check` and `pnpm gate`.
- Within the hour `rocketflare m365 status` shows people and no problem, with nobody connecting again.
- A person connects under My connections, and chat answers "what is on my calendar this week?".

Tested: the repair, on values sealed by the kit; the first sync of a connection that has none; and a fresh
install. **The whole upgrade of an app from `connectors` 4.x or 5.x was not rehearsed**, so try it on a copy
of your database first.
