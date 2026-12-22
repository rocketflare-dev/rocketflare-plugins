---
version: unreleased
previous: 4.1.1
date: null
breaking: false
migrations:
  - "analytics_notebooks — one agentic notebook per row: tenant_id, title, config (jsonb, the library's NotebookConfig), visibility (default 'groups', so private to its author), created_by_user_id, timestamps; index (tenant_id, updated_at); RLS policy"
  - "analytics_notebook_groups — (notebook_id, group_id) grants of a notebook shared with groups, tenant-scoped, cascading from both; RLS policy"
areas: [api, ui, schema, docs, tests]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

Notebooks: drizzle-cube's agentic notebook, answered by the organisation's own chat model and saved per person. This release needs kit 1.14, whose `openChat` (`@rocketflare/kit-sdk/chat`) hands a library's model loop the organisation's chat model and meters it.

- `POST /cubejs-api/v1/agent/chat` (engine, `src/cubes/api.ts` and `src/services/notebook-chat.ts`) runs drizzle-cube's `handleAgentChat` with `kitChatProvider` (`src/services/agent-provider.ts`), an `LLMProvider` over the kit's `ChatClient`. `openChat(c, { unitId: 'analytics' })` refuses before the stream as the kit's envelopes (404 `domain_unavailable`, 429 `ai_budget_exceeded`, 503 `ai_not_configured`); inside it, `run` records each model call as `feature: 'chat'`, `domain: 'analytics'`, and re-checks the caps before the next call. A cap crossed mid-answer ends the stream with one `error` event saying the budget is spent; any other failure with a generic message, never the provider's text. The agent's cube queries run as the reader, each under the cube statement timeout. Rate limit: 20 a minute per person.
- `analytics_notebooks` and `analytics_notebook_groups`, and `analyticsNotebookVisibility` (`analytics:notebook`) beside the dashboards' entry in `visibilityResources`. A new notebook is `groups` with no grants: its author and admin-level readers see it, because its config holds answers computed under its author's access.
- `/api/analytics/notebooks` (scaffold routes over the engine's `src/services/notebooks.ts`): list and read through the visibility predicate (a hidden notebook is 404); create for anyone with `read Analytics`; `PATCH`, `PUT /:id/visibility` and `DELETE` for its author or `manage Dashboard`, else 403 `not_notebook_author`. A member shares only with groups they are in (the kit's 403 `group_not_yours`).
- Contracts (`./contracts`): `analyticsNotebookSchema`, `analyticsNotebookSummarySchema`, `analyticsNotebookListResponseSchema`, `createAnalyticsNotebookRequestSchema`, `updateAnalyticsNotebookRequestSchema`, `notebookChatRequestSchema`. Services (`./public`): `list…`, `get…`, `create…`, `update…`, `setAnalyticsNotebookVisibilityAs`, `delete…`; the tables. UI hooks (`./ui/public`, `./ui/public-light`): `useAnalyticsNotebooks`, `useAnalyticsNotebook`, `useCreateAnalyticsNotebook`, `useUpdateAnalyticsNotebook`, `useSetNotebookVisibility`, `useDeleteAnalyticsNotebook`, `useAutosaveNotebook` (one save in flight), `notebookTitleFromPrompt`. Query keys: `analyticsKeys.notebooks` in the dashboards family.
- Scaffold pages: `/analytics/notebooks` (a composer that starts a notebook from a question, and the saved notebooks with who can see each) and `/analytics/notebooks/:id` (the notebook, autosaved, renamed and shared by its author; read-only for anyone else). A **Notebooks** nav item beside **Analytics**. The composer's suggested questions are about the plugin's own cubes.
- Tests: the engine's `agent-provider.test.ts` and `notebook-chat.test.ts`, the scaffold's `tests/api/routes/notebooks.test.ts` (visibility and another organisation) and `tests/ui/routes/notebooks.test.tsx`. `cube-isolation.test.ts` seeds each contributed isolation case before running every template's queries, and `tenant-seed.test.ts` and the scaffold's `analytics-pages.test.ts` assert the plugin's own template rather than the whole list, so an app with contributed templates passes them.
- `plugin.json`'s kit range is `>=1.14.0 <2`.

## How to apply

1. Take kit 1.14 first (`pnpm kit:upgrade`); its `open-chat` note adds `openChat`.
2. Run `pnpm plugin upgrade analytics --apply`. It replaces `packages/plugin-analytics/` and adds the scaffold's notebook pages and tests. If the app edited the scaffold's `ui.ts` or `api/routes/analytics-pages.ts`, add the two notebook routes and the nav item, and the six `/notebooks` handlers, by hand (each calls one service from `@rocketflare/plugin-analytics/public`).
3. `pnpm db:generate --name plugin-analytics-notebooks`, read the SQL (two tables, two RLS policies), then `pnpm db:migrate`.
4. If the app has cubes of its own, rewrite `NOTEBOOK_SUGGESTIONS` in `apps/web/src/plugins/analytics/ui/pages/NotebookComposer.tsx` with questions about its data.

## Conflicts to expect

- `apps/web/src/plugins/analytics/ui.ts` → two routes and a nav item added → keep the app's edits and add them.
- `apps/web/src/plugins/analytics/api/routes/analytics-pages.ts` → the notebook handlers added before the templates → keep the app's edits and add them.

## Verify

1. `TEST_KIT_PACKAGES=plugin-analytics pnpm test` passes, `notebook-chat.test.ts` included.
2. `pnpm test api apps/web/src/plugins/analytics/tests/api/routes/notebooks.test.ts` passes.
3. With a chat model configured, `/analytics/notebooks` starts a notebook from a question and the answer streams.
4. `pnpm gate` passes.
