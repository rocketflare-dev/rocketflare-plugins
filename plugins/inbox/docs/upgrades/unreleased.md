---
version: unreleased
previous: 3.16.0
date: null
breaking: false
migrations: []
areas: [api, ui, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

The plugin takes the shape it needs before plugins move into packages: thin routes over its own services, pages over its hooks, and a manifest that sorts its files into engine and scaffold. Nothing an app sees changes: the same routes, statuses, bodies, download headers and order of checks, the same tables (no migration), email handler, job, grants, tools, query keys and pages, and the same readers and consumer contract for other plugins. It installs on kit 0.48.0 and later as before.

- **Thin routes.** Each `/api/inbox` handler validates, calls one service and answers. The checks, queries, downloads, activity records and nudges are in `services/requests.ts` (one `…As(ctx, …)` per handler, taking the request context whole and the raw path id), with the helpers `api/routes.ts` held. A characterisation test, `tests/api/routes/inbox-order.test.ts`, pins every status, error envelope, download header and the order of the checks; it passed on 3.16.0 before the move.
- **Moved, unchanged:** `api/settings.ts` → `services/settings.ts`.
- **New files:** `entry.ts` (what the routes and their tests import from the engine; `public.ts` stays the readers other plugins call), `api/mount.ts` (the router, which the server entry imports), `ui/routes.ts` (the lazy pages, the `/inbox` route and nav item, the Inbox settings tab, which `ui/index.ts` imports), `ui/public.ts` (the hooks the pages import).
- **The manifest** declares `scaffold` (the routes, pages, UI mount, CLI, the tests under `tests/api/routes/`, the two mounts and their hashes) and `entries`. A kit that does not read the two keys ignores them.
- **Tests moved** to `tests/api/routes/`: each api test file sets the inbox up through `PUT /api/inbox/settings`, so each drives the plugin's own routes. No test was removed or changed; their imports now go through `entry.ts`.
- `jobs/parse.ts` imports `JobOf` from `@rocketflare/shared/plugins/api` rather than `@rocketflare/shared/jobs`.

## How to apply

1. Run `pnpm plugin upgrade inbox --apply`. No migration and no toml change.
2. Delete the 4 files this release moved or deleted (one you edited: carry the edit to its new place first, see "Conflicts to expect"). `plugin upgrade` on kit 0.52 or earlier leaves them in place. A kit whose `plugin upgrade` removes the files a release no longer ships (the 1.0 line) has already deleted the ones you never edited, and lists the others; the same command then records the deletion:

   ```bash
   git rm \
     apps/web/src/plugins/inbox/api/settings.ts \
     apps/web/src/plugins/inbox/tests/api/forwarded.test.ts \
     apps/web/src/plugins/inbox/tests/api/inbox.test.ts \
     apps/web/src/plugins/inbox/tests/api/sender-trust.test.ts
   ```
3. If you never edited the plugin, that is all.

## Conflicts to expect

- **You edited `api/routes.ts`:** the handler bodies moved into `services/requests.ts`. Re-apply a change to what a route checks, reads or writes in the service it now calls; a change to the HTTP surface stays in the route.
- **You edited `api/settings.ts`:** it moved to `services/settings.ts` unchanged; re-apply your change there.
- **You edited `ui/index.ts`:** the route, nav and settings tab are now in `ui/routes.ts`.
- **You added a test under `tests/api/`:** the plugin's api tests are now under `tests/api/routes/`; move yours beside them if it calls `/api/inbox`.

## Verify

1. `pnpm plugin check` prints no `inbox:shape:` warning but `role-name` for `services/knowledge.ts` (the owner fallback, unchanged).
2. `pnpm test api apps/web/src/plugins/inbox` passes, including `routes/inbox-order.test.ts`.
3. `pnpm db:generate` prints "No schema changes".
4. None of the 4 files step 2 names exists.
