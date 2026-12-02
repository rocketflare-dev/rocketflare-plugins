---
version: unreleased
previous: 3.17.0
date: null
breaking: false
migrations: []
areas: [api, ui, docs, tests]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

The plugin is ready for plugins to move into packages, with no change an app that installed it can see: the routes are thin, the manifest sorts every file into engine and scaffold, and the dashboard templates reach the engine as examples. Same kit floor (0.50.0); no migration.

- The `/api/analytics` routes are thin: each handler validates, calls one service in `services/pages.ts` with the request context whole and the raw path id, and answers. The role check, the id check, the row lookup, the template rule, the activity row and the nudge moved into those services, in the order the routes had them. Every path, status, error envelope and response body is the same. `/cubejs-api` calls one service, `serveCubeApiAs` in `services/cube-api.ts`, and its router moved from `api/routes/cube-api.ts` to `cubes/api.ts`.
- The manifest sorts the plugin's files into engine and scaffold (`scaffold`, `entries`). Scaffold: the dashboard routes (`api/**`), the pages (`ui/pages/**`), the UI mount `ui/routes.ts`, the example dashboard templates (`dashboards/**`), the CLI, and the tests that drive the routes (`tests/{api,ui}/routes/**`). Everything else is engine, `/cubejs-api` included: it is the plugin's own query surface, not an example. The engine reaches the scaffold only through `api/mount.ts` and `ui/routes.ts`. The scaffold reaches the engine through three entries: `public.ts`, `ui/public.ts`, and `ui/public-light.ts`, a second UI entry with the hooks and the form modal only, which `DashboardListPage` imports so that it does not load drizzle-cube (`ui/public.ts` also carries the dashboard components, which do). `entries.ui` lists both UI files. The three role-count measures of `cubes/tenant-users.ts` are recorded in `shapeExceptions`: they count memberships for reporting and decide no access. Kits before 1.0 ignore `scaffold`, `entries` and `shapeExceptions`.
- The plugin's own dashboard templates are examples. The plugin contributes them to its own `analytics:dashboardTemplates` extension key from its mount, the same way another plugin does. The registry (`DASHBOARD_TEMPLATES()`, `getTemplate`, `listTemplates`) moved from `dashboards/index.ts` to `services/dashboard-templates.ts`, along with the `DashboardTemplate` type. Every tenant gets the same templates as before, in the same order, and a contributed key that duplicates one still throws.
- Files moved: `api/hooks.ts` → `services/hooks.ts`, `api/scheduled.ts` → `services/scheduled.ts`, `api/routes/cube-api.ts` → `cubes/api.ts`. The pages, nav and Home link moved from `ui/index.ts` to `ui/routes.ts`. `ui/index.ts` still exports `analyticsUi` and `ANALYTICS_GUARD`.
- The dashboard hooks no longer pass the deprecated `showSuccessToast` / `successMessage` request options. They show the same notices themselves ("Dashboard created", "Dashboard saved", "Dashboard reset to its template"), at the same moment. The delete call drops the option and shows nothing; it never did, because the kit's client returns before its success notice on a 204.
- `jobs/refresh-facts.ts` imports `JobOf` from `@rocketflare/shared/plugins/api`, which both kits export, instead of `@rocketflare/shared/jobs`.
- Tests: route tests moved under `tests/api/routes/` and `tests/ui/routes/`. The tenant-creation case of `analytics-pages.test.ts` became `tests/api/tenant-seed.test.ts`. Two characterisation files are new: `tests/api/routes/analytics-pages-order.test.ts` and `tests/api/cube-api-order.test.ts`. No assertion changed.
- Nothing else changed: no table, column, job type, cron, event, query key, grant, tool, contract or `minKit`.

**Known behaviour, unchanged.** The three reads, `GET /api/analytics/pages`, `GET /api/analytics/pages/:id` and `GET /api/analytics/templates`, assert no action, as their routes never did: a signed-in member whose role has no analytics grant can still read the dashboard definitions it may see (names, layouts, the queries they hold), though not the data, which `/cubejs-api` guards. This release keeps that answer byte for byte; changing it would change who gets a 403, so it is left for a later release to decide.

## How to apply

1. An app that never edited the plugin: `pnpm plugin upgrade analytics --apply`. There is no migration: `pnpm db:generate` writes nothing.
2. Delete the 7 files this release moved or deleted (one you edited: carry the edit to its new place first, steps 3 to 7). `plugin upgrade` on kit 0.52 or earlier leaves them in place. A kit whose `plugin upgrade` removes the files a release no longer ships (the 1.0 line) has already deleted the ones you never edited, and lists the others; the same command then records the deletion:

   ```bash
   git rm \
     apps/web/src/plugins/analytics/api/hooks.ts \
     apps/web/src/plugins/analytics/api/routes/cube-api.ts \
     apps/web/src/plugins/analytics/api/scheduled.ts \
     apps/web/src/plugins/analytics/tests/api/analytics-pages.test.ts \
     apps/web/src/plugins/analytics/tests/api/dashboard-visibility.test.ts \
     apps/web/src/plugins/analytics/tests/ui/analytics-pages.test.tsx \
     apps/web/src/plugins/analytics/tests/ui/dashboard-view.test.tsx
   ```
3. An app that edited `api/routes/analytics-pages.ts`: keep your edits on the thin handlers. Each handler's logic is now in the matching `…As` service in `services/pages.ts`, so move any change you made to a check, a query or an activity row into that service.
4. An app that edited `api/routes/cube-api.ts`, `api/hooks.ts` or `api/scheduled.ts`: carry the edit to the new file (`services/cube-api.ts` for the handler body, `services/hooks.ts`, `services/scheduled.ts`).
5. An app that edited `ui/index.ts` (routes, nav, Home link): carry the edit to `ui/routes.ts`.
6. An app that added its own templates in `dashboards/`: they still go there, spread into `ANALYTICS_TEMPLATES` in `dashboards/registry.ts`. An app that imported `DASHBOARD_TEMPLATES`, `listTemplates` or `getTemplate` from `dashboards` imports them from `services/dashboard-templates.ts`.
7. An app whose pages imported hooks or components from `../hooks/…` or `../components/…` may keep those imports or switch them to `../public`. Both work.

## Conflicts to expect

- `api/routes/analytics-pages.ts` → the handlers shrink to one service call each → take the new file, then re-apply your change in `services/pages.ts`.
- `ui/index.ts` → the routes and nav moved out → take the new file, and put your routes and nav in `ui/routes.ts`.
- `dashboards/index.ts` → it now exports the plugin's contribution, not the registry → take the new file.

## Verify

1. `pnpm plugin check` exits 0. Kit 0.52 reports no warning for analytics. On a kit that sorts plugins (the 1.0 line) analytics reports no `shape:` warning: the `role-name` finding in `cubes/tenant-users.ts` is shown as a note with its recorded reason. It still warns that `recordActivity` and `dispatchScheduled` are deprecated, because their replacements (`recordActivityAs`, `runCron`) are not in kit 0.52.
2. `pnpm db:generate --name check` writes no migration.
3. `pnpm test` passes, including `tests/api/cube-isolation.test.ts` and the two new characterisation files.
4. `/analytics` lists the Organisation Overview dashboard for a new organisation, and creating a dashboard still shows "Dashboard created".
5. None of the 7 files step 2 names exists.
