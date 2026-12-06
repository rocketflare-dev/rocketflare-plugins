---
version: unreleased
previous: 3.15.0
date: null
breaking: true
migrations: []
areas: [plugins, api, ui, agents]
touches_surfaces: []
requires_surfaces: [feature-agents]
manual: true
---

## What changed

issue-reports is a plugin package on `@rocketflare/kit-sdk` for kit 1.x: the engine is
`packages/plugin-issue-reports/` (`@rocketflare/plugin-issue-reports`), and the status route, the
two pages and their tests are scaffold the app owns. 3.x stays the tree plugin for kit 0.51 and
0.52.

- The engine names no route and no page: the scaffold's `apps/web/src/plugins/issue-reports/server.ts`
  attaches the status router with `withRoutes`, and `ui.ts` attaches the two pages and the
  "Feedback" nav group with `withPages`. `api/mount.ts` and `ui/routes.ts` are gone; the nav guard
  `ISSUE_REPORTS_GUARD` is exported by `ui.ts`.
- The engine's exports are `issueReportsEngine` (`./server`) and `issueReportsUiEngine` (`./ui`);
  the assemblies export `issueReportsServer` and `issueReportsUi` as before.
- The agent adapts its context with `agentCtx` from `@rocketflare/kit-sdk/ai`.
- The UI hooks parse agent runs with the app's agent contracts, `useAgentContracts()` from
  `@rocketflare/kit-sdk/ui-kit`, instead of importing the app's `@rocketflare/shared/ai/agents`;
  the `AgentRun` and `AgentRunWithEvents` types come from
  `@rocketflare/kit-contracts/registry/agents`.
- The agent key, the prompt key, the route, the config keys and the query keys are unchanged; there
  are still no tables.
- `plugin.json` names the kit releases the plugin supports as `"kit": ">=1.0.0 <2"` in place
  of `minKit`, as kit 1.0 reads it.

## How to apply

- On kit 1.x, move from the tree to the package in two steps, as `pnpm plugin upgrade
  issue-reports` prints them: keep the diffs it writes of any file you changed under
  `apps/web/src/plugins/issue-reports/`, `pnpm plugin remove issue-reports`, then
  `pnpm plugin add https://github.com/rocketflare-dev/rocketflare-plugins.git@issue-reports-v4.0.0 --subdir plugins/issue-reports`.
  The two `ISSUE_REPORTS_GITHUB_*` secrets stay as they are.
- Carry any edit you made to the route or the pages into the same file in the new scaffold; an
  edit to the old `api/mount.ts` or `ui/routes.ts` goes into `server.ts` or `ui.ts`.
- Code of your own that imported `issueReportsServer` from the plugin's `index.ts` imports it from
  `apps/web/src/plugins/issue-reports/server.ts`; `ISSUE_REPORTS_GUARD` and `issueReportsUi` come
  from `apps/web/src/plugins/issue-reports/ui.ts`.

## Conflicts to expect

Only in scaffold files the app edited: the route, the two pages, and the two mounts, which become
the assembly files.

## Verify

- `pnpm test api src/plugins/issue-reports` passes.
- `TEST_KIT_PACKAGES=plugin-issue-reports pnpm test config ui packages/plugin-issue-reports` passes.
- `pnpm plugin check` exits 0.
