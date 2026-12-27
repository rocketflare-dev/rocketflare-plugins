---
version: unreleased
previous: 4.1.0
date: null
breaking: true
migrations:
  - "a data fragment moves each organisation's provider, sealed key, number of results and tool choices to the kit's integration tables and empties web_search_settings (dropped in the next major version)"
areas: [plugins, api, ui, cli, tools, data]
touches_surfaces: [settings]
requires_surfaces: []
manual: true
---

## What changed

Web search is an integration of the kit. An admin sets it up in **Settings → Integrations → Web
search**: the provider, how many results a search may return, one key for the organisation, and Always
allow, Needs approval or Off for each of the two tools. A 4.x organisation is moved by a migration and
nobody gives a key again.

- **Needs kit 1.24 and `integrations` in `FEATURES_ENABLED`.** 4.x needed neither. Without the flag there
  is no web search at all.
- **`fetch_page` is now `web_fetch_page`.** The kit puts an integration's id in front of its tools' names.
  `web_search` keeps its name.
- **A key is checked when it is given.** A wrong one is refused and not kept. The check is a request that searches
  nothing. An idle connection is checked again each hour.
- **The key belongs to the provider.** Choosing another deletes it, which Settings says before saving.
- **People need `read Integration`** to be offered the tools. Every built-in role that can chat has it; a
  role your app added may not.
- **The settings page, its routes, the CLI command and the subject `WebSearchConfig` are gone.**
  `/settings?tab=web-search` opens the integration's page.
- A search waits out a provider's rate limit for up to 30 seconds, twice, before it gives up; it gave up at once
  before. The provider has 30 seconds to answer, not 15. Reading a page directly is as it was, every
  protection included.

For a plugin or an app of your own that builds on this one:

- Gone: `./public` (`webSearchSettings`, `getWebSearchSettingsAs`, `testWebSearchAs`,
  `updateWebSearchSettingsAs`, `loadRow`) and `./ui/public` (the hooks and query keys).
- Gone from `./contracts`: `WEB_SEARCH_CONFIG_SUBJECT`, `WEB_SEARCH_SETTINGS_ENTITY`, the settings, update, test and
  tool-mode schemas, and `description` and `extracts` in `WEB_SEARCH_PROVIDER_INFO`. New:
  `WEB_INTEGRATION_ID` and `webSearchSettingsSchema`.
- `./server` exports `webKnowledgeServer` (was `webKnowledgeEngine`) and `./ui` exports `webKnowledgeUi` (was
  `webKnowledgeUiEngine`).
- `./schema` still has the table `webSearchSettings`, without the type `WebSearchSettingsRow`. It is empty.
- The routes `/api/web-knowledge/*` are gone: `GET /api/integrations` and
  `PUT /api/integrations/web/installation` do their work.

## How to apply

1. Add `integrations` to `FEATURES_ENABLED` in both tomls (and `.dev.vars`) if it is not there.
2. `pnpm plugin upgrade web-knowledge --apply`.
3. Delete what the upgrade leaves, because those files import what is gone:
   `apps/web/src/plugins/web-knowledge/` and `apps/cli/src/plugins/web-knowledge/`. Keep a file of your own there.
   Check that no barrel (`apps/web/src/plugins/server.ts`, `ui.ts`, `apps/cli/src/plugins/index.ts`) still
   imports them.
4. `pnpm db:generate --name plugin-web-knowledge-5.0.0`. From 4.1.0 it finds nothing to change; from 4.0.x it adds
   the column `tools`.
5. `pnpm db:generate --custom --name plugin-web-knowledge-integrations`, and paste
   `packages/plugin-web-knowledge/migrations/plugin-web-knowledge-on-integrations.sql` into the file.
6. `pnpm db:migrate`, which runs them in that order. Running the fragment again changes nothing.
7. Deploy the Worker with the migration. Between the two, agents and chat have no web tools.
8. `OAUTH_ENCRYPTION_KEY` must be the one 4.x sealed with, or be kept as the kit's previous key.
9. In your own agents, prompts, evals and tests, change `fetch_page` to `web_fetch_page`, a source rule (`urlFrom`) that
   names it included. Change a link to `/settings?tab=web-search` to `/settings/integrations/web`.

What the migration does with each organisation:

- One that searched goes on searching: same provider, key, limit and tool choices.
- One that had search turned off keeps its key, and stays off.
- One with no key keeps its provider and its choices, and an admin turns it on and gives a key.
- 4.x held one key per organisation, so there is never a second one to choose between.
- One that already set up web search on 5.0.0 keeps that. Its old row stays in `web_search_settings`, unused.

## Conflicts to expect

- The scaffold files you edited: they are deleted in step 3, so copy out what you added first.

## Verify

1. `pnpm plugin check` passes.
2. Settings → Integrations → Web search shows the provider as connected, with nobody having given a key,
   and **Test** says it is healthy.
3. Ask the chat something that needs the web: it answers with links.
4. `select count(*) from web_search_settings` answers 0.
