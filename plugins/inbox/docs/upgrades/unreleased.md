---
version: unreleased
previous: 3.17.0
date: null
breaking: true
migrations: []
areas: [plugins, api, ui, tools, jobs]
touches_surfaces: []
requires_surfaces: []
manual: true
---

## What changed

inbox is a plugin package on `@rocketflare/kit-sdk` for kit 1.x: the engine is
`packages/plugin-inbox/` (`@rocketflare/plugin-inbox`), and the authed routes, the two pages, the
CLI commands and the route tests are scaffold the app owns. 3.x stays the tree plugin for kit 0.48
to 0.52.

- The engine names no authed route: the scaffold's `apps/web/src/plugins/inbox/server.ts`
  attaches `/api/inbox` with `withRoutes`, and `ui.ts` attaches the page, its nav item and the
  Settings → Inbox tab with `withPages`. `api/mount.ts` and `ui/routes.ts` are gone.
- The catch-all email handler stays the engine's. `receiveMessage` takes the runtime's message as
  `PluginEmailMessage` (`@rocketflare/kit-sdk/email`; Cloudflare's `ForwardableEmailMessage` in the
  app) and reads only the kit's neutral members of it.
- The scaffold reaches the engine through `@rocketflare/plugin-inbox/public` (the old `entry.ts`).
  The two readers other plugins call behind the kill switch (the old `public.ts`) are
  `src/gated.ts`, re-exported by `@rocketflare/plugin-inbox/server` as before.
- Consumers are read from the job context's units (`extensions(ctx, key)`), so
  `inboxConsumers(ctx)` takes the context; `parseMessage`'s default reads them from its own.
- A file ingested into the knowledge base with no settings editor is owned by the oldest holder of
  the app's top role, asked of `ctx.contracts.roles`, no longer by the role name `owner`.
- `toolCtx` and the knowledge calls come from `@rocketflare/kit-sdk`; the settings and delete
  activity rows are written with `recordActivityAs`, naming the actor.
- The engine's exports are `inboxEngine` (`./server`) and `inboxUiEngine` (`./ui`); the assemblies
  export `inboxServer` and `inboxUi` as before.
- The tables, their columns, the routes, the job, the tool names and the query keys are unchanged:
  no migration.
- `plugin.json` names the kit releases the plugin supports as `"kit": ">=1.0.0 <2"` in place
  of `minKit`, as kit 1.0 reads it.

## How to apply

- On kit 1.x, move from the tree to the package in two steps: keep a diff of any file you changed
  under `apps/web/src/plugins/inbox/`, `pnpm plugin remove inbox` (its tables stay), then
  `pnpm plugin add https://github.com/rocketflare-dev/rocketflare-plugins.git@inbox-v4.0.0 --subdir plugins/inbox`.
- Carry any edit you made to the routes, the pages or the CLI commands into the same file in the
  new scaffold; an edit to the old `api/mount.ts` or `ui/routes.ts` goes into `server.ts` or
  `ui.ts`.
- A plugin that consumes mail imports `inboxExtensions` from `@rocketflare/plugin-inbox/contracts`
  and `InboxConsumer`, `InboxParsedMessage`, `readInboxAttachment` and `readInboxHtml` from
  `@rocketflare/plugin-inbox/server`, not `@rocketflare/shared/plugins/inbox/index` and
  `@/plugins/inbox`.

## Conflicts to expect

Only in scaffold files the app edited: the routes, the pages, the CLI commands, the route tests,
and the two mounts, which become the assembly files.

## Verify

- `pnpm test api apps/web/src/plugins/inbox` passes, including `routes/inbox-order.test.ts`.
- `pnpm plugin check` exits 0, with no `role-name` warning for `services/knowledge.ts`.
- `pnpm db:generate` prints "No schema changes".
