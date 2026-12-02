# The analytics plugin's UI (D19/D20, moved here by D31 Phase C)

This was `apps/web/src/ui/CLAUDE.md`'s "Analytics dashboards" section while analytics was part of
the kit. Nothing about the UI changed when it moved — what changed is where it lives and what it
may import. Two rules the host enforces and this file assumes:

- **`ui/index.ts` and its mount `ui/routes.ts` ship in the MAIN bundle**, so every page below
  arrives as `lazy(() => import(...))` (in `ui/routes.ts`) and the only host module either may
  import is `@/plugins/api/ui-wiring` — the WIRING half of the UI kit (types, one helper, one hook).
  `tests/config/plugins.test.ts` reads their source.
- **Pages are scaffold, hooks and components engine** (`plugin.json` `scaffold` / `entries`): a
  page imports them through `ui/public.ts`. `DashboardListPage` is the one exception: that entry
  also carries drizzle-cube, which the list page must not load, so it imports its hook module and
  form modal directly.
- **Pages and their components import `@/plugins/api/ui`**, the COMPONENTS half: the whole
  `components/shared` barrel, `LoadingIndicator`, `api`/`ApiError`, the formatters, `useAuth`,
  `usePermissions`, `useGroups`, `showToast`. A page is lazy, so it ships in its own chunk.
- **The browser may import `../dashboards/registry`, never the engine's template registry
  (`../services/dashboard-templates`)** — that one composes every plugin's templates and so reads
  the SERVER plugin barrel, which drags `postgres` into the UI bundle. Measured; the build says so.

Paths below are relative to `apps/web/src/plugins/analytics/`.

## Analytics dashboards (Phase 4, D19/D20)

- **GM wrote no chart code.** drizzle-cube renders everything: `AnalyticsDashboard` (react-grid-layout
  editor, portlet editor with its own query builder, drill-down, charts) and `AnalysisBuilder`
  (`/analytics/explore`). The kit owns the glue only: pages, hooks over `/api/analytics/*`
  (`@rocketflare/shared/analytics`), the provider wiring and the theme mapping. drizzle-cube 0.12.2 client
  API actually used: `CubeProvider` from `drizzle-cube/client/providers` (`apiOptions`,
  `queryClient`, `features`), `AnalyticsDashboard` (`config`, `editable`, `dashboardFilters`,
  `onDashboardFiltersChange`, `onConfigChange`, `onSave`, `loadingComponent`), `AnalysisBuilder`
  + `AnalysisBuilderRef` (`getAnalysisConfig()`), types `DashboardConfig`/`PortletConfig`/`CubeApiOptions`/
  `FeaturesConfig` from `drizzle-cube/client`, and `drizzle-cube/client/styles.css`.
- **Same-origin cookie auth**: `CubeClientProvider` passes `apiOptions = { apiUrl:
  '/cubejs-api/v1', credentials: 'include', headers: { 'X-Requested-With': 'fetch' } }` — the
  library's `CubeClient` forwards both to every `fetch` (it defaults to `include` anyway; the
  header is the kit's marker). No token. drizzle-cube runs its queries on a BUNDLED TanStack Query
  (separate React context), so the app's `QueryCache.onError` never sees a cube failure: the
  provider hands it `createCubeQueryClient()`, whose `onError` maps a `status === 401`
  (`CubeQueryError`) to `notifyUnauthorized(new ApiError(...))` → the global D20 handler. Both that
  and `setUnauthorizedHandler` come off `@/plugins/api/ui`. Our hooks
  rendered inside `CubeProvider` still resolve the APP client (different context) — that is why
  `DashboardLoader` can call `useAutosaveDashboardConfig` from inside it.
- **Bundle discipline**: nothing under `pages/analytics/**` or `components/analytics/**` may be
  imported from the main bundle; `App.tsx` lazy-loads the three pages and `DashboardListPage`
  deliberately imports no drizzle-cube runtime (it lists rows; the library loads with the view /
  explore chunks — Vite emits a `DashboardLoader-*.js` shared by both, plus per-chart chunks; it is
  the largest thing the UI ships, which is exactly why it is lazy). `grep recharts
  dist/ui/assets/index-*.js` must stay at 0 — that check, not a byte count, is the guardrail.
  The `dev.aliases` entry in `plugin.json` points `@nivo/heatmap` (an OPTIONAL peer the heat-map chunk names an export of —
  the build fails without it) at `ui/lib/nivo-heatmap.tsx`, which renders a notice; install the
  package and drop the alias to enable heat maps.
- **Theme**: drizzle-cube styles itself from `--dc-*` variables; `index.css` re-points every one at
  a kit token under `:root[data-theme="rocketflare-light"], :root[data-theme="rocketflare-dark"]` (specificity
  (0,2,0) beats the library's `:root` and `html.dark` regardless of stylesheet order; the values are
  `var()`s that flip with the theme, so one block covers both). Its chart palettes decide dark from
  `data-theme="dark"` or a `dark` class on `<html>`, so `CubeClientProvider` mirrors `rocketflare-dark` into
  that class while mounted (`syncDarkClass`) — the kit's own CSS never reads `.dark`. `index.css`
  also `@source`s `node_modules/drizzle-cube/dist/client/**/*.js` (the rule for JSX-shipping
  dependencies); measured effect: the library's utilities are `dc:`-prefixed and precompiled into
  its own stylesheet, so the scan generates no drizzle-cube class — only stray-word DaisyUI
  components (`stat`, `steps`, `tooltip`, `vc`…), i.e. pure cost on `index-*.css`.
- **Editing & autosave**: `DashboardLoader` keeps the config as local state (seeded from the row,
  re-seeded when the server row changes and nothing is dirty — a reset arrives that way). In edit
  mode each `onConfigChange` schedules ONE debounced whole-config `PATCH` (`DASHBOARD_AUTOSAVE_MS`
  = 1.5 s); the editor's `onSave`, leaving edit mode and unmount flush it; while dirty a
  `beforeunload` guard warns (no data router, so no `useBlocker`). Edit / rename / reset / delete /
  create / recreate are `manage Dashboard` (admin+); the route and nav are `read Analytics`.
  Template pages (`templateKey !== null`) offer "Reset to template", never delete (server: 403
  `template_page`); user pages the reverse. "Start from template" copies the config from the
  pure `src/dashboards` registry client-side (`getTemplate(key).config` → `POST /pages`).
- **Fact-table freshness is admin-only** (`GET /api/analytics/facts/status`, admin+): a member must
  never request it. Pass `useFactTableStatus({ enabled: can('manage', 'Dashboard') })`, or call it
  only inside a component rendered under that check (`{canManage && <FactTableFreshness />}` in
  `DashboardListPage`) — never `enabled: true` from a component every reader mounts.
- **Date range** is URL state (`useDashboardDateFilter`), never a store: the page buttons emit
  `'last 7|30|90 days'` or an ISO pair, and drizzle-cube's own filter bar may set any relative
  range its server parses (`?range=rel&rel=last 3 months`, checked against `RELATIVE_RANGE`). The
  server rejects anything else with a 400, so anything unparseable falls back to 90 days.
  `dashboardDateFilters(config, range)` returns override copies of the `isUniversalTime` filters,
  `values` and `dateRange` both; `AnalyticsDashboard dashboardFilters` merges them by id, so a KPI
  with its own window is untouched. The bar's changes come back through
  `onDashboardFiltersChange`; without that callback drizzle-cube disables a host-owned filter.
- **Explore → Save to dashboard** (admin+): `ref.getAnalysisConfig()` becomes a portlet
  (`analysisConfig`, the canonical format) appended as a full-width `rows` entry with mirrored
  x/y/w/h (`appendPortlet`, pure) and saved with `PATCH /pages/:id`.
- Tests: `routes/analytics-pages` (no library needed), `routes/dashboard-view` (mocks `drizzle-cube/client`,
  `drizzle-cube/client/providers` and the stylesheet with stand-ins that fire the same callbacks;
  the debounce is asserted with real timers, `waitFor` timeout 4 s), `date-filter` (pure + hook
  URL sync via `renderHook` in a `MemoryRouter`), `cube-client-provider` (mounts the REAL
  `CubeProvider` against `stubFetch` — asserts the library's own request carries the credentials
  and header, and that a 401 reaches `setUnauthorizedHandler`; stub `window.matchMedia` first).
  Fixtures: `tests/ui/helpers/analytics.ts`.
