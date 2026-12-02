---
version: unreleased
previous: 3.17.0
date: null
breaking: false
migrations: []
areas: [api, ui, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

The plugin takes the shape it needs before plugins move into packages: thin routes and pages over its own services and hooks, and a manifest that sorts its files into engine and scaffold. Nothing an app sees changes: the same routes, statuses, bodies, redirects and order of checks, the same tables (no migration), job, cron, grants, tools, query keys and pages, and the same service API for other plugins. It installs on kit 0.48.0 and later as before.

- **Thin routes.** Each `/api/freeagent` handler and the public OAuth callback calls one service and answers. The checks, queries, activity records and nudges are in `services/requests.ts` (one `…As(ctx, …)` per handler, taking the request context whole) and `services/oauth-callback.ts` (`completeConnectAs`, which answers the redirect URL or throws the 401, with `CONNECT_STATE_PURPOSE` and the state's schema). A characterisation test, `tests/api/routes/freeagent-order.test.ts`, pins every status, error envelope, redirect and the order of the checks; it passed on 3.17.0 before the move.
- **Moved, unchanged:** `api/status.ts` → `services/status.ts`, `api/scheduled.ts` → `services/scheduled.ts`.
- **New files:** `entry.ts` (what the routes and their tests import from the engine; `public.ts` stays the service API other plugins call), `api/mount.ts` (the routers, which the server entry imports), `ui/routes.ts` (the lazy pages, the `/freeagent` route and nav item, the FreeAgent settings tab, which `ui/index.ts` imports), `ui/public.ts` (the hooks the pages import), `ui/hooks/useCallbackToast.ts` (the approval-outcome toast, moved out of `FreeAgentSettings.tsx`).
- **The manifest** declares `scaffold` (the routes, pages, UI mount, CLI, the tests under `tests/api/routes/`, the two mounts and their hashes) and `entries`. A kit that does not read the two keys ignores them.
- **Tests split** by whether they drive the plugin's own routes: `tests/api/freeagent.test.ts` (the engine) and `tests/api/routes/freeagent.test.ts`, sharing the fake FreeAgent in `tests/api/freeagent-fixtures.ts`. No test was removed or changed.
- `jobs/sync.ts` imports `JobOf` from `@rocketflare/shared/plugins/api` rather than `@rocketflare/shared/jobs`.

## How to apply

1. Run `pnpm plugin upgrade freeagent --apply`. No migration and no toml change.
2. Delete the 2 files this release moved or deleted (one you edited: carry the edit to its new place first, see "Conflicts to expect"). `plugin upgrade` on kit 0.52 or earlier leaves them in place. A kit whose `plugin upgrade` removes the files a release no longer ships (the 1.0 line) has already deleted the ones you never edited, and lists the others; the same command then records the deletion:

   ```bash
   git rm \
     apps/web/src/plugins/freeagent/api/scheduled.ts \
     apps/web/src/plugins/freeagent/api/status.ts
   ```
3. If you never edited the plugin, that is all.

## Conflicts to expect

- **You edited `api/routes.ts` or `api/hooks.ts`:** the handler bodies moved into `services/requests.ts` and `services/oauth-callback.ts`. Re-apply a change to what a route checks or writes in the service it now calls; a change to the HTTP surface stays in the route.
- **You imported `CONNECT_STATE_PURPOSE`, `CONNECT_STATE_TTL_SECONDS` or `connectStateSchema` from `api/hooks.ts`:** they are in `services/oauth-callback.ts`.
- **You edited `api/status.ts` or `api/scheduled.ts`:** they moved to `services/` unchanged; re-apply your change there.
- **You edited `ui/index.ts`:** the route, nav and settings tab are now in `ui/routes.ts`.
- **You edited the toast `FreeAgentSettings.tsx` shows on return from FreeAgent:** it is `ui/hooks/useCallbackToast.ts`.
- **You added to `tests/api/freeagent.test.ts`:** a test that calls `/api/freeagent` or `/api/hooks/freeagent` belongs in `tests/api/routes/freeagent.test.ts`.

## Verify

1. `pnpm plugin check` prints no `freeagent:shape:` warning.
2. `pnpm test api apps/web/src/plugins/freeagent` passes, including `routes/freeagent-order.test.ts`.
3. `pnpm db:generate` prints "No schema changes".
4. None of the 2 files step 2 names exists.
