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

The plugin takes the shape it needs before plugins move into packages: thin routes and pages over its own services and hooks, and a manifest that sorts its files into engine and scaffold. Nothing an app sees changes: the same routes, statuses, bodies, redirects and order of checks, the same tables (no migration), job, cron, grants, query keys and pages. It installs on kit 0.48.0 and later as before.

- **Thin routes.** Each `/api/connectors` handler and the public consent callback validates, calls one service and answers. The checks, queries, activity records and nudges are in `services/connections.ts` (one `…As(ctx, …)` per handler, taking the request context whole) and `services/consent-callback.ts` (`completeConsentAs`, which answers the redirect URL). A characterisation test, `tests/api/routes/connectors-order.test.ts`, pins every status, error envelope, redirect and the order of the checks; it passed on 3.16.0 before the move.
- **Moved, unchanged:** `api/consent.ts` → `services/consent.ts`, `api/scheduled.ts` → `services/scheduled.ts`.
- **New files:** `public.ts` (what the routes and their tests import from the engine), `api/mount.ts` (the routers, which the server entry imports), `ui/routes.ts` (the lazy pages, the calendar route and nav item, the Connections settings tab, which `ui/index.ts` imports), `ui/public.ts` (the hooks the pages import), `ui/hooks/useCallbackToast.ts` (the consent-outcome toast, moved out of `ConnectionsSettings.tsx`).
- **The manifest** declares `scaffold` (the routes, pages, UI mount, CLI, the tests under `tests/{api,ui}/routes/`, the two mounts and their hashes) and `entries`. A kit that does not read the two keys ignores them.
- **Tests split** by whether they drive the plugin's own routes: `tests/api/connectors.test.ts` (the engine) and `tests/api/routes/connectors.test.ts`, sharing the fake vendor in `tests/api/connectors-fixtures.ts`; the UI test moves to `tests/ui/routes/`. No test was removed or changed.
- `jobs/sync.ts` imports `JobOf` from `@rocketflare/shared/plugins/api` rather than `@rocketflare/shared/jobs`.

## How to apply

1. Run `pnpm plugin upgrade connectors --apply`. No migration and no toml change.
2. Delete the 3 files this release moved or deleted (one you edited: carry the edit to its new place first, see "Conflicts to expect"). `plugin upgrade` on kit 0.52 or earlier leaves them in place. A kit whose `plugin upgrade` removes the files a release no longer ships (the 1.0 line) has already deleted the ones you never edited, and lists the others; the same command then records the deletion:

   ```bash
   git rm \
     apps/web/src/plugins/connectors/api/consent.ts \
     apps/web/src/plugins/connectors/api/scheduled.ts \
     apps/web/src/plugins/connectors/tests/ui/connections-settings.test.tsx
   ```
3. If you never edited the plugin, that is all.

## Conflicts to expect

- **You edited `api/routes.ts` or `api/hooks.ts`:** the handler bodies moved into `services/connections.ts` and `services/consent-callback.ts`. Re-apply a change to what a route checks or writes in the service it now calls; a change to the HTTP surface stays in the route.
- **You edited `api/consent.ts` or `api/scheduled.ts`:** they moved to `services/` unchanged; re-apply your change there.
- **You edited `ui/index.ts`:** the routes, nav and settings tab are now in `ui/routes.ts`.
- **You edited the toast `ConnectionsSettings.tsx` shows on return from consent:** it is `ui/hooks/useCallbackToast.ts`.
- **You added to `tests/api/connectors.test.ts`:** a test that calls `/api/connectors` or `/api/hooks/connectors` belongs in `tests/api/routes/connectors.test.ts`.

## Verify

1. `pnpm plugin check` prints no `connectors:shape:` warning.
2. `pnpm test api apps/web/src/plugins/connectors` passes, including `routes/connectors-order.test.ts`.
3. `pnpm db:generate` prints "No schema changes".
4. None of the 3 files step 2 names exists.
