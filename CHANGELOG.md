# Changelog

Every release of `rocketflare-plugins`, newest first. The porting instructions for each live in
that plugin's own `plugins/<id>/docs/upgrades/<version>.md`; this file is the human index.
`pnpm plugin upgrade <id>` in a host app reads those notes and walks the `previous` chain, so a
release with no note is a permanent gap every copy has to step over.

**Each plugin has its own version.** A release names one plugin, `## <id> X.Y.Z — <date>`, and is
tagged `<id>-vX.Y.Z` (rocketflare-dev/rocketflare#181). Up to and including `3.14.0` every plugin
shipped at one version under a plain `X.Y.Z` tag; those sections below cover every plugin at once.

## guide 5.0.0 — 2027-01-01

The compiled guide is a data file, `guide.generated.json`, that the app reads when someone first uses the guide. It was a code file that every start-up loaded.
[Porting note](plugins/guide/docs/upgrades/5.0.0.md).

## echo 0.1.0 — 2026-12-30

Post messages and cards from an app into Echo, the team chat, as an integration of the kit: on the app's events, each with an admin's switch, a delivery log and Replay; from the app's own code, with `echoFor(ctx)`; or by an agent, with the `echo_post` tool, which asks first.
[Porting note](plugins/echo/docs/upgrades/0.1.0.md).

## freeagent 5.0.0 — 2026-12-27

FreeAgent is an integration of the kit. An admin connects it in **Settings → Integrations → FreeAgent**, where the kit holds the sealed tokens, their refresh, health and removal, and where the admin sets each of its seven tools to Always allow, Needs approval or Off. A 4.x organisation is moved by a migration and does not connect again.
[Porting note](plugins/freeagent/docs/upgrades/5.0.0.md).

## m365 6.0.0 — 2026-12-27

**Each person can connect their own Microsoft account**, and the assistant works with their calendar, mail and files. It is a new integration, `microsoft`, off until an admin turns it on.
[Porting note](plugins/m365/docs/upgrades/6.0.0.md).

## web-knowledge 5.0.0 — 2026-12-27

Web search is an integration of the kit. An admin sets it up in **Settings → Integrations → Web search**: the provider, how many results a search may return, one key for the organisation, and Always allow, Needs approval or Off for each of the two tools. A 4.x organisation is moved by a migration and nobody gives a key again.
[Porting note](plugins/web-knowledge/docs/upgrades/5.0.0.md).

## issue-reports 5.0.0 — 2026-12-27

**An organisation can have its reports logged in its own GitHub repository, as the organisation.** Where the `github` plugin is installed and an admin has connected the organisation's account, owners and admins choose it in **Settings → Ideas & issues**. They enter a repository, GitHub is asked whether the account may open issues there, and it is used from then on. Without the `github` plugin, or without a choice, reports go to `ISSUE_REPORTS_GITHUB_REPO` with `ISSUE_REPORTS_GITHUB_TOKEN` as before.
[Porting note](plugins/issue-reports/docs/upgrades/5.0.0.md).

## google 0.4.0 — 2026-12-27

The app warns before anyone sets a Google tool that reaches other people to Always allow, and disconnecting an account whose sign-in Google has already ended no longer says that it failed.
[Porting note](plugins/google/docs/upgrades/0.4.0.md).

## inbox 4.1.1 — 2026-12-27

Settings → Inbox is in the Workspace group, not under Integrations: it is the organisation's own address and who may write to it, not an account somebody connects.
[Porting note](plugins/inbox/docs/upgrades/4.1.1.md).

## global-search 4.2.0 — 2026-12-27

`plugin.json` states why the re-ranker keeps its own key and settings tab, so `pnpm plugin check` passes on kit 1.24, and a re-ranker's redirect is no longer followed.
[Porting note](plugins/global-search/docs/upgrades/4.2.0.md).

## github 0.1.0 — 2026-12-27

New: GitHub issues, pull requests, repositories and Actions in chat and agents, each person as their own GitHub account.
[Porting note](plugins/github/docs/upgrades/0.1.0.md).

## google 0.3.0 — 2026-12-27

Every tool that changes something in Google starts on Needs approval, and Settings says so; and Google has its own logo.
[Porting note](plugins/google/docs/upgrades/0.3.0.md).

## web-knowledge 4.1.0 — 2026-12-27

Settings → Web search has a Tools section: Always allow, Needs approval or Off for searching the web and for reading a page.
[Porting note](plugins/web-knowledge/docs/upgrades/4.1.0.md).

## global-search 4.1.1 — 2026-12-27

The settings tab that configures the re-ranking model is called Re-ranking, not Search, which is what it holds.
[Porting note](plugins/global-search/docs/upgrades/4.1.1.md).

## google 0.2.0 — 2026-12-26

Agents can now change things in Google, and every such change waits for a person's yes.
[Porting note](plugins/google/docs/upgrades/0.2.0.md).

## google 0.1.0 — 2026-12-26

The first release. Google Calendar, Tasks, Contacts, Drive, Docs, Sheets, Slides and Gmail as one integration of the kit: each person signs in once with their own account, and an admin turns products on.
[Porting note](plugins/google/docs/upgrades/0.1.0.md).

## connectors 5.0.0 — 2026-12-24

The connection moved to the kit. Connecting, consent, the sealed credentials, token refresh, health and removal are `kit:integrations`: a provider plugin declares an integration (`m365` 5.0.0 does), the admin connects it in **Settings → Integrations**, and connectors only syncs.
[Porting note](plugins/connectors/docs/upgrades/5.0.0.md).

## m365 5.0.0 — 2026-12-24

Microsoft 365 is an integration of the kit. `src/integration.ts` declares it with `defineIntegration`: hosts `graph.microsoft.com` and `login.microsoftonline.com`, OAuth 2 with the admin-consent flow and the client-credentials grant, ownership by the organisation, a `health` probe, and a `completeConsent` hook that carries the consent proof. The admin connects it in **Settings → Integrations**.
[Porting note](plugins/m365/docs/upgrades/5.0.0.md).

## connectors 5.0.0 and m365 5.0.0 — unreleased

The connection moves to the kit's integrations (needs kit 1.15; every Entra app registration adds the redirect URI `<APP_URL>/api/integrations/callback`). `m365` declares Microsoft 365 as an integration, the admin connects it in Settings → Integrations, and `connectors` keeps only the sync: its installations, connections, consent callback and token cache are gone, its sync tables point at the kit's connection with a composite foreign key and cascade, and a data migration moves a 4.x organisation in place with no reconnect. `m365` keeps 4.x's consent proof (the admin signs in once more and the `id_token` is verified) in the kit's two-step consent.
[Porting note: connectors](plugins/connectors/docs/upgrades/unreleased.md) · [m365](plugins/m365/docs/upgrades/unreleased.md).

## analytics 4.2.0 — 2026-12-22

Notebooks: drizzle-cube's agentic notebook, answered by the organisation's own chat model and saved per person. This release needs kit 1.14, whose `openChat` (`@rocketflare/kit-sdk/chat`) hands a library's model loop the organisation's chat model and meters it.
[Porting note](plugins/analytics/docs/upgrades/4.2.0.md).

## global-search 4.1.0 — 2026-12-22

A search provider may declare `claimsSources`: the knowledge-base `documents.source` values it shows as its own records. A unit that indexes its records into knowledge, so chat and agents find them, was found twice in ⌘K and on the Search page: once as the record and once as its knowledge copy under Documents. The built-in documents provider now leaves out every document whose source an installed provider claims; the knowledge copy stays for chat and agents.
[Porting note](plugins/global-search/docs/upgrades/4.1.0.md).

## inbox 4.1.0 — 2026-12-22

`forgetInboxMessagesFrom(ctx, tenantId, address, storage)`, exported from `./server` behind the kill switch like the readers, forgets every message from one address in one organisation: its knowledge documents, its rows (attachments cascade) and its stored objects. It is for a unit that erases a person on request, which until now could not reach the mail inbox kept of them.
[Porting note](plugins/inbox/docs/upgrades/4.1.0.md).

## analytics 4.1.1 — 2026-12-14

Two changes from the kit 1.2 to 1.6.1 audit; nothing an app's code calls changes.
[Porting note](plugins/analytics/docs/upgrades/4.1.1.md).

## freeagent 4.0.1 — 2026-12-14

Each of the seven chat tools declares a `label`, what the kit chat shows a person while it runs ("Searching FreeAgent transactions", "Preparing a FreeAgent bill"). Kit 1.6 shows a tool without one by a label guessed from its name, which reads only list and search names and showed `freeagent_company`, `freeagent_explain_transaction` and `freeagent_create_bill` as wire names. `label` is never sent to the model and has been part of the kit's `Tool` since 1.0.
[Porting note](plugins/freeagent/docs/upgrades/4.0.1.md).

## guide 4.0.1 — 2026-12-14

`search_guide` declares a chat `label`, "Searching the <label>" from the guide's configured label ("Searching the User guide"). Kit 1.6 showed it by its wire name: its label guess reads no verb in `search_guide`. `label` is never sent to the model and has been part of the kit's `Tool` since 1.0.
[Porting note](plugins/guide/docs/upgrades/4.0.1.md).

## inbox 4.0.1 — 2026-12-14

Both chat tools declare a `label`: "Looking up inbox messages" and "Reading an inbox message". Kit 1.6 guessed "Looking up messages" for the first and showed `inbox_get_message` by its own name, as its guess only reads a verb after the plugin's word. `label` is never sent to the model and has been part of the kit's `Tool` since 1.0.
[Porting note](plugins/inbox/docs/upgrades/4.0.1.md).

## web-knowledge 4.0.1 — 2026-12-14

`web_search` and `fetch_page` declare a chat `label`: "Searching the web" and "Reading a web page". Kit 1.6 showed both by their wire names: its label guess reads no verb in either. `label` is never sent to the model and has been part of the kit's `Tool` since 1.0.
[Porting note](plugins/web-knowledge/docs/upgrades/4.0.1.md).

## analytics 4.1.0 — 2026-12-11

drizzle-cube moves from 0.12.2 to 0.17.2, which takes its 2 MB MCP App HTML out of the Worker's startup graph (0.12.2's `drizzle-cube/mcp` imported it statically; from 0.13.0 the caller passes it in), and drizzle-cube itself now loads on first use, taking about 0.8 MB of code out of every cold start, with the same tools, cubes and routes. The dashboards router, the refresh job, the hourly task and the hooks load on first use too, halving what the plugin adds to startup (about 58 kB of code to 29 kB). This release needs kit 1.2, whose mounts take a router loader and whose slots take `lazyHandler`.
[Porting note](plugins/analytics/docs/upgrades/4.1.0.md).

## analytics 4.0.0 — 2026-12-07

analytics is a plugin package on `@rocketflare/kit-sdk` for kit 1.x: the engine is `packages/plugin-analytics/` (`@rocketflare/plugin-analytics`), and the dashboard routes, the three pages, the example dashboard templates, the CLI commands, the assemblies and their tests are scaffold the app owns. 3.x stays the tree plugin for kit 0.50 to 0.52.
[Porting note](plugins/analytics/docs/upgrades/4.0.0.md).

## connectors 4.0.0 — 2026-12-07

connectors is a plugin package on `@rocketflare/kit-sdk` for kit 1.x: the engine is `packages/plugin-connectors/` (`@rocketflare/plugin-connectors`), and the routes, the consent callback, the two pages, the CLI commands and their tests are scaffold the app owns. 3.x stays the tree plugin for kit 0.48 to 0.52.
[Porting note](plugins/connectors/docs/upgrades/4.0.0.md).

## freeagent 4.0.0 — 2026-12-07

freeagent is a plugin package on `@rocketflare/kit-sdk` for kit 1.x: the engine is `packages/plugin-freeagent/` (`@rocketflare/plugin-freeagent`), and the authed routes, the two pages, the CLI commands and their tests are scaffold the app owns. 3.x stays the tree plugin for kit 0.48 to 0.52.
[Porting note](plugins/freeagent/docs/upgrades/4.0.0.md).

## global-search 4.0.0 — 2026-12-07

global-search is a plugin package on `@rocketflare/kit-sdk` for kit 1.x: the engine is `packages/plugin-global-search/` (`@rocketflare/plugin-global-search`), and the route, the two pages and their tests are scaffold the app owns. 3.x stays the tree plugin for kit 0.51 and 0.52.
[Porting note](plugins/global-search/docs/upgrades/4.0.0.md).

## guide 4.0.0 — 2026-12-07

guide is a plugin package on `@rocketflare/kit-sdk` for kit 1.x: the engine is `packages/plugin-guide/` (`@rocketflare/plugin-guide`), and the routes, the reader's pages, the assembly and their tests are scaffold the app owns. 3.x stays the tree plugin for kit 0.51 and 0.52.
[Porting note](plugins/guide/docs/upgrades/4.0.0.md).

## inbox 4.0.0 — 2026-12-07

inbox is a plugin package on `@rocketflare/kit-sdk` for kit 1.x: the engine is `packages/plugin-inbox/` (`@rocketflare/plugin-inbox`), and the authed routes, the two pages, the CLI commands and the route tests are scaffold the app owns. 3.x stays the tree plugin for kit 0.48 to 0.52.
[Porting note](plugins/inbox/docs/upgrades/4.0.0.md).

## issue-reports 4.0.0 — 2026-12-07

issue-reports is a plugin package on `@rocketflare/kit-sdk` for kit 1.x: the engine is `packages/plugin-issue-reports/` (`@rocketflare/plugin-issue-reports`), and the status route, the two pages and their tests are scaffold the app owns. 3.x stays the tree plugin for kit 0.51 and 0.52.
[Porting note](plugins/issue-reports/docs/upgrades/4.0.0.md).

## m365 4.0.0 — 2026-12-07

m365 is a plugin package on `@rocketflare/kit-sdk` for kit 1.x: `packages/plugin-m365/` (`@rocketflare/plugin-m365`), with no scaffold. 3.x stays the tree plugin for kit 0.48 to 0.52.
[Porting note](plugins/m365/docs/upgrades/4.0.0.md).

## web-knowledge 4.0.0 — 2026-12-07

web-knowledge is a plugin package on `@rocketflare/kit-sdk` for kit 1.x: the engine is `packages/plugin-web-knowledge/` (`@rocketflare/plugin-web-knowledge`), and the routes, the settings page, the CLI command and their tests are scaffold the app owns. 3.x stays the tree plugin for kit 0.51 and 0.52.
[Porting note](plugins/web-knowledge/docs/upgrades/4.0.0.md).

## web-knowledge 3.18.1 — 2026-12-05

The plugin's order tests (`tests/api/routes/web-knowledge-order.test.ts`) match the start of the kit's validation message (`Invalid json…`) instead of the whole string. Kit 1.0 names the failing fields in that message; the tests now pass on 0.52.x and on 1.0. No behaviour change.
[Porting note](plugins/web-knowledge/docs/upgrades/3.18.1.md).

## analytics 3.18.0 — 2026-12-02

The plugin is ready for plugins to move into packages, with no change an app that installed it can see: the routes are thin, the manifest sorts every file into engine and scaffold, and the dashboard templates reach the engine as examples. Same kit floor (0.50.0); no migration.
Upgrade the kit to 0.52.2 first, then `pnpm plugin upgrade analytics`. Check its hourly cron once: on kits 0.6.0 to 0.52.1 `plugin add` reported `15 * * * *` written to the tomls and never wrote it; kit 0.52.2 writes it, and the porting note gives the check and the repair.
[Porting note](plugins/analytics/docs/upgrades/3.18.0.md).

## connectors 3.17.0 — 2026-12-02

The plugin takes the shape it needs before plugins move into packages: thin routes and pages over its own services and hooks, and a manifest that sorts its files into engine and scaffold. Nothing an app sees changes: the same routes, statuses, bodies, redirects and order of checks, the same tables (no migration), job, cron, grants, query keys and pages. It installs on kit 0.48.0 and later as before.
[Porting note](plugins/connectors/docs/upgrades/3.17.0.md).

## freeagent 3.18.0 — 2026-12-02

The plugin takes the shape it needs before plugins move into packages: thin routes and pages over its own services and hooks, and a manifest that sorts its files into engine and scaffold. Nothing an app sees changes: the same routes, statuses, bodies, redirects and order of checks, the same tables (no migration), job, cron, grants, tools, query keys and pages, and the same service API for other plugins. It installs on kit 0.48.0 and later as before.
[Porting note](plugins/freeagent/docs/upgrades/3.18.0.md).

## inbox 3.17.0 — 2026-12-02

The plugin takes the shape it needs before plugins move into packages: thin routes over its own services, pages over its hooks, and a manifest that sorts its files into engine and scaffold. Nothing an app sees changes: the same routes, statuses, bodies, download headers and order of checks, the same tables (no migration), email handler, job, grants, tools, query keys and pages, and the same readers and consumer contract for other plugins. It installs on kit 0.48.0 and later as before.
[Porting note](plugins/inbox/docs/upgrades/3.17.0.md).

## guide 3.17.0 — 2026-12-02

The guide's routes and reader pages are thin, and its manifest sorts every file into engine and scaffold, ready for plugins to move into packages. An app that installed the guide and never edited it sees no difference: every route answers what it did, byte for byte, and the reader renders the same.
[Porting note](plugins/guide/docs/upgrades/3.17.0.md).

## global-search 3.15.0 — 2026-12-02

Global search's routes are thin and its manifest sorts every file into engine and scaffold, ready for plugins to move into packages. Its first release under its own tag, `global-search-v3.15.0`. An app that installed it and never edited it sees no difference: every route answers what it did, byte for byte, and the pages render the same.
[Porting note](plugins/global-search/docs/upgrades/3.15.0.md).

## web-knowledge 3.18.0 — 2026-12-02

Web knowledge's routes are thin and its manifest sorts every file into engine and scaffold, ready for plugins to move into packages. An app that installed it and never edited it sees no difference: every route answers what it did, byte for byte, the tools are offered as before, and the settings page renders the same.
[Porting note](plugins/web-knowledge/docs/upgrades/3.18.0.md).

## issue-reports 3.15.0 — 2026-12-02

Issue reports' route and pages are thin and its manifest sorts every file into engine and scaffold, ready for plugins to move into packages. An app that installed it and never edited it sees no difference: the status route answers what it did, byte for byte, and both pages render the same.
[Porting note](plugins/issue-reports/docs/upgrades/3.15.0.md).

## m365 3.15.0 — 2026-12-02

The manifest sorts the plugin's files into engine and scaffold, ready for plugins to move into packages. m365 has no route, page or command of its own, so every file is engine. No code changed.
[Porting note](plugins/m365/docs/upgrades/3.15.0.md).

## web-knowledge 3.17.0 — 2026-11-30

`fetch_page` carries a source rule the kit judges and `web_search` records why its egress is acceptable, so the plugin passes kit 0.51.0's trifecta refusal; it now needs kit 0.51.0 or later.
[Porting note](plugins/web-knowledge/docs/upgrades/3.17.0.md).

## analytics 3.17.0 — 2026-11-29

Needs kit 0.50.0: the `@nivo/heatmap` alias moves from `coreEdits` into the manifest's `dev` block, and `/cubejs-api` is proxied in dev from `apiPrefixes`; `plugin upgrade` removes the lines older releases wrote into `vite.config.ts`.
[Porting note](plugins/analytics/docs/upgrades/3.17.0.md).

## analytics 3.16.1 — 2026-11-28

A test-only fix: the hourly fact-table cron test no longer rebuilds every tenant in a copy's shared test database, which had pushed other suites' setup hooks past their time limit.
[Porting note](plugins/analytics/docs/upgrades/3.16.1.md).

## analytics 3.16.0 — 2026-11-28

Analytics stops for an organisation that turned it off (kit 0.48.0's kill switch), and `pnpm plugin check` no longer warns about it. The plugin needs kit 0.48.0 or later.
[Porting note](plugins/analytics/docs/upgrades/3.16.0.md).

## freeagent 3.17.0 — 2026-11-28

FreeAgent stops for an organisation that turned it off (kit 0.48.0's kill switch), including when another plugin calls its service API, and `pnpm plugin check` no longer warns about it. The plugin needs kit 0.48.0 or later.
[Porting note](plugins/freeagent/docs/upgrades/3.17.0.md).

## web-knowledge 3.16.0 — 2026-11-28

`pnpm plugin check` no longer warns that `webTools` is exported without `definePublic`. The plugin needs kit 0.48.0 or later.
[Porting note](plugins/web-knowledge/docs/upgrades/3.16.0.md).

## connectors 3.16.0 — 2026-11-28

Connectors stops for an organisation that turned it off (kit 0.48.0's kill switch), and `pnpm plugin check` no longer warns about it. The plugin needs kit 0.48.0 or later (it declared 0.29.0 before).
[Porting note](plugins/connectors/docs/upgrades/3.16.0.md).

## inbox 3.16.0 — 2026-11-28

The two readers other plugins call stop for an organisation that turned inbox off (kit 0.48.0's kill switch), and `pnpm plugin check` no longer warns about them. The plugin needs kit 0.48.0 or later.
[Porting note](plugins/inbox/docs/upgrades/3.16.0.md).

## guide 3.16.0 — 2026-11-28

The daily index task says it spans every organisation, so kit 0.48.0's config test no longer warns about it. The plugin needs kit 0.48.0 or later.
[Porting note](plugins/guide/docs/upgrades/3.16.0.md).

## connectors 3.15.0 — 2026-11-28

The sync cron runs hourly, at `17 * * * *`, instead of every 15 minutes (`*/15 * * * *`).
[Porting note](plugins/connectors/docs/upgrades/3.15.0.md).

## freeagent 3.16.0 — 2026-11-28

The sync cron runs hourly, at `18 * * * *`, instead of every 30 minutes (`*/30 * * * *`).
[Porting note](plugins/freeagent/docs/upgrades/3.16.0.md).

## analytics 3.15.0 — 2026-11-28

Analytics' cube tools answer `egress` and `readsContent`, so `pnpm plugin check` no longer warns about them, and the plugin needs kit 0.47.0 or later.
[Porting note](plugins/analytics/docs/upgrades/3.15.0.md).

## freeagent 3.15.0 — 2026-11-28

FreeAgent's tools answer `egress` and `readsContent`, so `pnpm plugin check` no longer warns about them, and the plugin needs kit 0.47.0 or later.
[Porting note](plugins/freeagent/docs/upgrades/3.15.0.md).

## guide 3.15.0 — 2026-11-28

Guide's `search_guide` tool answers `egress` and `readsContent`, so `pnpm plugin check` no longer warns about it, and the plugin needs kit 0.47.0 or later.
[Porting note](plugins/guide/docs/upgrades/3.15.0.md).

## inbox 3.15.0 — 2026-11-28

Inbox's tools answer `egress` and `readsContent`, so `pnpm plugin check` no longer warns about them, and the plugin needs kit 0.47.0 or later.
[Porting note](plugins/inbox/docs/upgrades/3.15.0.md).

## web-knowledge 3.15.0 — 2026-11-28

Web knowledge's tools answer `egress` and `readsContent`, so `pnpm plugin check` no longer warns about them, and the plugin needs kit 0.47.0 or later.
[Porting note](plugins/web-knowledge/docs/upgrades/3.15.0.md).

## 3.14.0 — 2026-11-22

**analytics** — Analytics imports `react-router` instead of `react-router-dom`, as the kit has since 0.25.0, so it no longer needs the host to keep `react-router-dom` installed (#40).
[Porting note](plugins/analytics/docs/upgrades/3.14.0.md).

**connectors** — No change to connectors: this release carries the analytics, freeagent, guide, inbox and web-knowledge changes, and every plugin in this repository ships at one version.
[Porting note](plugins/connectors/docs/upgrades/3.14.0.md).

**freeagent** — FreeAgent's pager reads a single-quoted `rel='next'`, so a mirrored list no longer stops after 100 rows; a full resync re-reads what it missed, and tools register under `tools` (kit 0.41.0) (#38).
[Porting note](plugins/freeagent/docs/upgrades/3.14.0.md).

**global-search** — No change to global-search: this release carries the analytics, freeagent, guide, inbox and web-knowledge changes, and every plugin in this repository ships at one version.
[Porting note](plugins/global-search/docs/upgrades/3.14.0.md).

**guide** — Guide registers its tools under `tools` instead of the deprecated `agentTools`, which `pnpm plugin check` warned about, and so needs kit 0.41.0 or later.
[Porting note](plugins/guide/docs/upgrades/3.14.0.md).

**inbox** — Inbox registers its tools under `tools` instead of the deprecated `agentTools`, which `pnpm plugin check` warned about, and so needs kit 0.41.0 or later. (rocketflare-plugins#39, item 5)
[Porting note](plugins/inbox/docs/upgrades/3.14.0.md).

**issue-reports** — No change to issue-reports: this release carries the analytics, freeagent, guide, inbox and web-knowledge changes, and every plugin in this repository ships at one version.
[Porting note](plugins/issue-reports/docs/upgrades/3.14.0.md).

**m365** — No change to m365: this release carries the analytics, freeagent, guide, inbox and web-knowledge changes, and every plugin in this repository ships at one version.
[Porting note](plugins/m365/docs/upgrades/3.14.0.md).

**web-knowledge** — Web knowledge registers its tools under `tools` instead of the deprecated `agentTools`, which `pnpm plugin check` warned about, and so needs kit 0.41.0 or later.
[Porting note](plugins/web-knowledge/docs/upgrades/3.14.0.md).

## 3.13.3 — 2026-11-22

**analytics** — No change to analytics: this release carries the global-search and connectors test changes, and every plugin in this repository ships at one version.
[Porting note](plugins/analytics/docs/upgrades/3.13.3.md).

**connectors** — The connectors API test shares the host's `api` module registry: it drops a `// @vitest-isolate` marker it did not need.
[Porting note](plugins/connectors/docs/upgrades/3.13.3.md).

**freeagent** — No change to freeagent: this release carries the global-search and connectors test changes, and every plugin in this repository ships at one version.
[Porting note](plugins/freeagent/docs/upgrades/3.13.3.md).

**global-search** — The plugin's API tests pass in a host where another installed plugin also registers search providers, such as `guide`, and share the host's `api` module registry.
[Porting note](plugins/global-search/docs/upgrades/3.13.3.md).

**guide** — No change to guide: this release carries the global-search and connectors test changes, and every plugin in this repository ships at one version.
[Porting note](plugins/guide/docs/upgrades/3.13.3.md).

**inbox** — No change to inbox: this release carries the global-search and connectors test changes, and every plugin in this repository ships at one version.
[Porting note](plugins/inbox/docs/upgrades/3.13.3.md).

**issue-reports** — No change to issue-reports: this release carries the global-search and connectors test changes, and every plugin in this repository ships at one version.
[Porting note](plugins/issue-reports/docs/upgrades/3.13.3.md).

**m365** — No change to m365: this release carries the global-search and connectors test changes, and every plugin in this repository ships at one version.
[Porting note](plugins/m365/docs/upgrades/3.13.3.md).

**web-knowledge** — No change to web-knowledge: this release carries the global-search and connectors test changes, and every plugin in this repository ships at one version.
[Porting note](plugins/web-knowledge/docs/upgrades/3.13.3.md).

## 3.13.2 — 2026-11-21

**analytics** — The analytics manifest now carries a one-line `description`, which the kit's `pnpm plugin list --available` prints in place of the README's opening line.
[Porting note](plugins/analytics/docs/upgrades/3.13.2.md).

**connectors** — The connectors manifest now carries a one-line `description`, which the kit's `pnpm plugin list --available` prints in place of the README's opening line.
[Porting note](plugins/connectors/docs/upgrades/3.13.2.md).

**freeagent** — The freeagent manifest now carries a one-line `description`, which the kit's `pnpm plugin list --available` prints in place of the README's opening line.
[Porting note](plugins/freeagent/docs/upgrades/3.13.2.md).

**global-search** — The global-search manifest now carries a one-line `description`, which the kit's `pnpm plugin list --available` prints in place of the README's opening line.
[Porting note](plugins/global-search/docs/upgrades/3.13.2.md).

**guide** — The guide manifest now carries a one-line `description`, which the kit's `pnpm plugin list --available` prints in place of the README's opening line.
[Porting note](plugins/guide/docs/upgrades/3.13.2.md).

**inbox** — The inbox manifest now carries a one-line `description`, which the kit's `pnpm plugin list --available` prints in place of the README's opening line.
[Porting note](plugins/inbox/docs/upgrades/3.13.2.md).

**issue-reports** — The issue-reports manifest now carries a one-line `description`, which the kit's `pnpm plugin list --available` prints in place of the README's opening line.
[Porting note](plugins/issue-reports/docs/upgrades/3.13.2.md).

**m365** — The m365 manifest now carries a one-line `description`, which the kit's `pnpm plugin list --available` prints in place of the README's opening line.
[Porting note](plugins/m365/docs/upgrades/3.13.2.md).

**web-knowledge** — The web-knowledge manifest now carries a one-line `description`, which the kit's `pnpm plugin list --available` prints in place of the README's opening line.
[Porting note](plugins/web-knowledge/docs/upgrades/3.13.2.md).

## 3.13.1 — 2026-11-21

**analytics** — Analytics' agent guide names the removed `db:refresh-facts` and `db:check-facts` web scripts without a runnable `pnpm` command, so the kit's `/rf-agent-docs` check stops failing in every host that installs it.
[Porting note](plugins/analytics/docs/upgrades/3.13.1.md).

**connectors** — No change to connectors: this release exists because the repository released `analytics` and every plugin here ships at the repository's version.
[Porting note](plugins/connectors/docs/upgrades/3.13.1.md).

**freeagent** — No change to freeagent: this release exists because the repository released `analytics` and every plugin here ships at the repository's version.
[Porting note](plugins/freeagent/docs/upgrades/3.13.1.md).

**global-search** — No change to global-search: this release exists because the repository released `analytics` and every plugin here ships at the repository's version.
[Porting note](plugins/global-search/docs/upgrades/3.13.1.md).

**guide** — No change to guide: this release exists because the repository released `analytics` and every plugin here ships at the repository's version.
[Porting note](plugins/guide/docs/upgrades/3.13.1.md).

**inbox** — No change to inbox: this release exists because the repository released `analytics` and every plugin here ships at the repository's version.
[Porting note](plugins/inbox/docs/upgrades/3.13.1.md).

**issue-reports** — No change to issue-reports: this release exists because the repository released `analytics` and every plugin here ships at the repository's version.
[Porting note](plugins/issue-reports/docs/upgrades/3.13.1.md).

**m365** — No change to m365: this release exists because the repository released `analytics` and every plugin here ships at the repository's version.
[Porting note](plugins/m365/docs/upgrades/3.13.1.md).

**web-knowledge** — No change to web-knowledge: this release exists because the repository released `analytics` and every plugin here ships at the repository's version.
[Porting note](plugins/web-knowledge/docs/upgrades/3.13.1.md).

## 3.13.0 — 2026-11-20

**analytics** — Analytics offers drizzle-cube's own MCP tools through the app's MCP server as `analytics_discover`, `analytics_validate` and `analytics_load`, and drops its own `/mcp`, which kit 0.41.0 owns.
[Porting note](plugins/analytics/docs/upgrades/3.13.0.md).

**connectors** — No change to connectors: this release exists because the repository released `analytics` and every plugin here ships at the repository's version.
[Porting note](plugins/connectors/docs/upgrades/3.13.0.md).

**freeagent** — No change to freeagent's behaviour: this release exists because the repository released `analytics` and every plugin here ships at the repository's version, and it carries one test-only lint fix.
[Porting note](plugins/freeagent/docs/upgrades/3.13.0.md).

**global-search** — No change to global-search: this release exists because the repository released `analytics` and every plugin here ships at the repository's version.
[Porting note](plugins/global-search/docs/upgrades/3.13.0.md).

**guide** — No change to guide: this release exists because the repository released `analytics` and every plugin here ships at the repository's version.
[Porting note](plugins/guide/docs/upgrades/3.13.0.md).

**inbox** — No change to inbox: this release exists because the repository released `analytics` and every plugin here ships at the repository's version.
[Porting note](plugins/inbox/docs/upgrades/3.13.0.md).

**issue-reports** — No change to issue-reports: this release exists because the repository released `analytics` and every plugin here ships at the repository's version.
[Porting note](plugins/issue-reports/docs/upgrades/3.13.0.md).

**m365** — No change to m365: this release exists because the repository released `analytics` and every plugin here ships at the repository's version.
[Porting note](plugins/m365/docs/upgrades/3.13.0.md).

**web-knowledge** — No change to web-knowledge: this release exists because the repository released `analytics` and every plugin here ships at the repository's version.
[Porting note](plugins/web-knowledge/docs/upgrades/3.13.0.md).

## 3.12.0 — 2026-11-11

**web-knowledge** — `fetch_page` now sends the URL it checked: a `#fragment` is dropped before the page is requested, so the request never carries text the reachable-URL check did not compare.
[Porting note](plugins/web-knowledge/docs/upgrades/3.12.0.md).

**global-search** — A re-ranker key saved before any base URL is now cleared when a base URL is first set without the key, as a key already was on any other base-URL change: a key belongs to one endpoint.
[Porting note](plugins/global-search/docs/upgrades/3.12.0.md).

## 3.11.0 — 2026-11-10

`fetch_page` now reads a URL the person typed in chat or in an agent run's input, as well as the URLs `web_search` returned; it still refuses any URL the model composed.
[Porting note](plugins/web-knowledge/docs/upgrades/3.11.0.md).

## 3.10.1 — 2026-11-10

Ask the Guide no longer shows raw footnote marks such as `[^2]` or an empty bullet at the end of an answer, and finds the citations block however the model formats its header.
[Porting note](plugins/guide/docs/upgrades/3.10.1.md).

## 3.10.0 — 2026-11-10

**guide** — First release of `guide`: an in-app user guide about the app itself, written by the developer's coding agent and kept in sync with the code by a Claude Code Stop hook.
[Porting note](plugins/guide/docs/upgrades/3.10.0.md).

**global-search** — First release of `global-search`: a ⌘K palette in the header and a `/search/all` page over every registered search provider, fused with RRF and optionally re-ranked per organisation.
[Porting note](plugins/global-search/docs/upgrades/3.10.0.md).

## 3.9.0 — 2026-11-09

**analytics** — Analytics limits the activity cube to admins, caps batch size, sets a statement timeout and stops recording a creator on template pages.
[Porting note](plugins/analytics/docs/upgrades/3.9.0.md).

**connectors** — A connection now requires provider-authenticated proof of the external organisation, and one external organisation backs one workspace.
[Porting note](plugins/connectors/docs/upgrades/3.9.0.md).

**freeagent** — FreeAgent write tools now follow the requester's `manage` permission, and the OAuth callback re-reads the admin who started it.
[Porting note](plugins/freeagent/docs/upgrades/3.9.0.md).

**inbox** — Inbox tightens which senders it accepts, bounds how far one delivery can split, and holds released addresses for 90 days.
[Porting note](plugins/inbox/docs/upgrades/3.9.0.md).

**issue-reports** — Filed issues now carry a per-organisation marker that search, lookup and comment enforce, and the review page shows what goes to GitHub.
[Porting note](plugins/issue-reports/docs/upgrades/3.9.0.md).

**m365** — Microsoft 365 consent now completes only on a verified sign-in by an administrator of the claimed tenant.
[Porting note](plugins/m365/docs/upgrades/3.9.0.md).

**web-knowledge** — `fetch_page` now reads only URLs `web_search` returned in the same turn or run, and page text extraction is a bounded linear scan.
[Porting note](plugins/web-knowledge/docs/upgrades/3.9.0.md).

## 3.8.2 — 2026-11-08

**analytics** — The analytics UI guide now says fact-table freshness is requested by admins only; no code changed.
[Porting note](plugins/analytics/docs/upgrades/3.8.2.md).

**connectors** — No change to connectors. This release exists because `freeagent` typechecks on kit 0.25.0 and later again, and every plugin here ships at the repository's version.
[Porting note](plugins/connectors/docs/upgrades/3.8.2.md).

**freeagent** — freeagent typechecks on kit 0.25.0 and later again: its two schema-parsing helpers named zod 3's `z.ZodTypeDef`, which zod 4 (the kit's from 0.25.0) does not have.
[Porting note](plugins/freeagent/docs/upgrades/3.8.2.md).

**inbox** — No change to inbox. This release exists because `freeagent` typechecks on kit 0.25.0 and later again, and every plugin here ships at the repository's version.
[Porting note](plugins/inbox/docs/upgrades/3.8.2.md).

**issue-reports** — No change to issue-reports. This release exists because `freeagent` typechecks on kit 0.25.0 and later again, and every plugin here ships at the repository's version.
[Porting note](plugins/issue-reports/docs/upgrades/3.8.2.md).

**m365** — No change to m365. This release exists because `freeagent` typechecks on kit 0.25.0 and later again, and every plugin here ships at the repository's version.
[Porting note](plugins/m365/docs/upgrades/3.8.2.md).

**web-knowledge** — No change to web-knowledge. This release exists because `freeagent` typechecks on kit 0.25.0 and later again, and every plugin here ships at the repository's version.
[Porting note](plugins/web-knowledge/docs/upgrades/3.8.2.md).

## 3.8.1 — 2026-11-03

**analytics** — `GET /api/analytics/facts/status` reports only the caller's organisation. It used to read `MAX()` across every tenant, so an organisation's admin saw when any other organisation last had activity, and a busy tenant could hide another's stale fact table.
[Porting note](plugins/analytics/docs/upgrades/3.8.1.md).

**connectors** — No change to connectors. This release exists because `analytics` scopes `GET /api/analytics/facts/status` to the caller's organisation, and every plugin here ships at the repository's version.
[Porting note](plugins/connectors/docs/upgrades/3.8.1.md).

**freeagent** — No change to freeagent. This release exists because `analytics` scopes `GET /api/analytics/facts/status` to the caller's organisation, and every plugin here ships at the repository's version.
[Porting note](plugins/freeagent/docs/upgrades/3.8.1.md).

**inbox** — No change to inbox. This release exists because `analytics` scopes `GET /api/analytics/facts/status` to the caller's organisation, and every plugin here ships at the repository's version.
[Porting note](plugins/inbox/docs/upgrades/3.8.1.md).

**issue-reports** — No change to issue-reports. This release exists because `analytics` scopes `GET /api/analytics/facts/status` to the caller's organisation, and every plugin here ships at the repository's version.
[Porting note](plugins/issue-reports/docs/upgrades/3.8.1.md).

**m365** — No change to m365. This release exists because `analytics` scopes `GET /api/analytics/facts/status` to the caller's organisation, and every plugin here ships at the repository's version.
[Porting note](plugins/m365/docs/upgrades/3.8.1.md).

**web-knowledge** — No change to web-knowledge. This release exists because `analytics` scopes `GET /api/analytics/facts/status` to the caller's organisation, and every plugin here ships at the repository's version.
[Porting note](plugins/web-knowledge/docs/upgrades/3.8.1.md).

## 3.8.0 — 2026-11-03

**analytics** — analytics now compiles on React 19 with React Router 7 as well as on React 18 with Router 6, so a host can move to either. Imports stay on `react-router-dom`. drizzle-cube moves from 0.8.3 to 0.12.2, which declares React 19 and fixes a stored XSS in markdown portlets (GHSA-g3qv-p2w6-c95h).
[Porting note](plugins/analytics/docs/upgrades/3.8.0.md).

**connectors** — No change to connectors. This release exists because `analytics` moves to drizzle-cube 0.12.2 and compiles on React 19 with React Router 7, and every plugin here ships at the repository's version.
[Porting note](plugins/connectors/docs/upgrades/3.8.0.md).

**freeagent** — No change to freeagent. This release exists because `analytics` moves to drizzle-cube 0.12.2 and compiles on React 19 with React Router 7, and every plugin here ships at the repository's version.
[Porting note](plugins/freeagent/docs/upgrades/3.8.0.md).

**inbox** — No change to inbox. This release exists because `analytics` moves to drizzle-cube 0.12.2 and compiles on React 19 with React Router 7, and every plugin here ships at the repository's version.
[Porting note](plugins/inbox/docs/upgrades/3.8.0.md).

**issue-reports** — No change to issue-reports. This release exists because `analytics` moves to drizzle-cube 0.12.2 and compiles on React 19 with React Router 7, and every plugin here ships at the repository's version.
[Porting note](plugins/issue-reports/docs/upgrades/3.8.0.md).

**m365** — No change to m365. This release exists because `analytics` moves to drizzle-cube 0.12.2 and compiles on React 19 with React Router 7, and every plugin here ships at the repository's version.
[Porting note](plugins/m365/docs/upgrades/3.8.0.md).

**web-knowledge** — No change to web-knowledge. This release exists because `analytics` moves to drizzle-cube 0.12.2 and compiles on React 19 with React Router 7, and every plugin here ships at the repository's version.
[Porting note](plugins/web-knowledge/docs/upgrades/3.8.0.md).

## 3.7.0 — 2026-10-24

**analytics** — No change to analytics. This release exists because `inbox` splits forwarded-as-attachment email into messages of their own, and every plugin here ships at the repository's version.
[Porting note](plugins/analytics/docs/upgrades/3.7.0.md).

**connectors** — No change to connectors. This release exists because `inbox` splits forwarded-as-attachment email into messages of their own, and every plugin here ships at the repository's version.
[Porting note](plugins/connectors/docs/upgrades/3.7.0.md).

**freeagent** — No code change to freeagent. The duplicated `docs/plugins/freeagent/upgrades/` copy inside the plugin directory, left there by `pnpm plugin export` in 3.6.0, is removed.
[Porting note](plugins/freeagent/docs/upgrades/3.7.0.md).

**inbox** — Forwarded-as-attachment email is split: each embedded `message/rfc822` part becomes an inbox message of its own, so consumers and the knowledge base see one message per forwarded email instead of an `.eml` attachment they skip.
[Porting note](plugins/inbox/docs/upgrades/3.7.0.md).

**issue-reports** — No change to issue-reports. This release exists because `inbox` splits forwarded-as-attachment email into messages of their own, and every plugin here ships at the repository's version.
[Porting note](plugins/issue-reports/docs/upgrades/3.7.0.md).

**m365** — No change to m365. This release exists because `inbox` splits forwarded-as-attachment email into messages of their own, and every plugin here ships at the repository's version.
[Porting note](plugins/m365/docs/upgrades/3.7.0.md).

**web-knowledge** — No change to web-knowledge. This release exists because `inbox` splits forwarded-as-attachment email into messages of their own, and every plugin here ships at the repository's version.
[Porting note](plugins/web-knowledge/docs/upgrades/3.7.0.md).

## 3.6.0 — 2026-10-24

**analytics** — No change to analytics: this release exists because `inbox` and `freeagent` ship for the first time, and every plugin here ships at the repository's version.
[Porting note](plugins/analytics/docs/upgrades/3.6.0.md).

**connectors** — No change to connectors: this release exists because `inbox` and `freeagent` ship for the first time, and every plugin here ships at the repository's version.
[Porting note](plugins/connectors/docs/upgrades/3.6.0.md).

**freeagent** — First release of `freeagent`: an organisation connects its FreeAgent company over OAuth, and its books are mirrored every 30 minutes for pages, agents, analytics and other plugins.
[Porting note](plugins/freeagent/docs/upgrades/3.6.0.md).

**inbox** — First release of `inbox`: organisations receive forwarded email through Cloudflare Email Routing, with an allow-list, authentication checks, parsed attachments, forwarding-confirmation codes and a consumer extension for other plugins.
[Porting note](plugins/inbox/docs/upgrades/3.6.0.md).

**issue-reports** — No change to issue-reports: this release exists because `inbox` and `freeagent` ship for the first time, and every plugin here ships at the repository's version.
[Porting note](plugins/issue-reports/docs/upgrades/3.6.0.md).

**m365** — No change to m365: this release exists because `inbox` and `freeagent` ship for the first time, and every plugin here ships at the repository's version.
[Porting note](plugins/m365/docs/upgrades/3.6.0.md).

**web-knowledge** — No change to web-knowledge: this release exists because `inbox` and `freeagent` ship for the first time, and every plugin here ships at the repository's version.
[Porting note](plugins/web-knowledge/docs/upgrades/3.6.0.md).

## 3.5.1 — 2026-10-22

**analytics** — `minKit` rises from 0.13.0 to 0.17.1, because before kit 0.17.1 `plugin check` compares dependency ranges as strings and fails analytics as soon as `react-grid-layout` or `react-is` publishes a newer release inside the declared range.
[Porting note](plugins/analytics/docs/upgrades/3.5.1.md).

**connectors** — No change to connectors: this release exists because `analytics` raised its `minKit` to 0.17.1, and every plugin here ships at the repository's version.
[Porting note](plugins/connectors/docs/upgrades/3.5.1.md).

**issue-reports** — No change to issue-reports: this release exists because `analytics` raised its `minKit` to 0.17.1, and every plugin here ships at the repository's version.
[Porting note](plugins/issue-reports/docs/upgrades/3.5.1.md).

**m365** — No change to m365: this release exists because `analytics` raised its `minKit` to 0.17.1, and every plugin here ships at the repository's version.
[Porting note](plugins/m365/docs/upgrades/3.5.1.md).

**web-knowledge** — No change to web-knowledge: this release exists because `analytics` raised its `minKit` to 0.17.1, and every plugin here ships at the repository's version.
[Porting note](plugins/web-knowledge/docs/upgrades/3.5.1.md).

## 3.5.0 — 2026-10-22

**analytics** — No change to analytics: this release exists because `issue-reports` ships for the first time, and every plugin here ships at the repository's version.
[Porting note](plugins/analytics/docs/upgrades/3.5.0.md).

**connectors** — No change to connectors: this release exists because `issue-reports` ships for the first time, and every plugin here ships at the repository's version.
[Porting note](plugins/connectors/docs/upgrades/3.5.0.md).

**issue-reports** — The first release: Ideas & issues, where anyone on the team talks a bug or an idea through with an agent that asks until it is clear, checks for an existing issue, and logs it on GitHub once they approve the draft.
Contributed by [Mosaic Data](https://mosaicdata.ai/) ([#11](https://github.com/rocketflare-dev/rocketflare-plugins/pull/11)).
[Porting note](plugins/issue-reports/docs/upgrades/3.5.0.md).

**m365** — No change to m365: this release exists because `issue-reports` ships for the first time, and every plugin here ships at the repository's version.
[Porting note](plugins/m365/docs/upgrades/3.5.0.md).

**web-knowledge** — No change to web-knowledge: this release exists because `issue-reports` ships for the first time, and every plugin here ships at the repository's version.
[Porting note](plugins/web-knowledge/docs/upgrades/3.5.0.md).

## 3.4.2 — 2026-09-30

**analytics** — The dashboard-visibility test's setup delete now names the tenant, so an app with analytics installed passes the kit's `unscoped-allowlist` scan.
[Porting note](plugins/analytics/docs/upgrades/3.4.2.md).

**connectors** — No change to connectors: this release exists because `analytics` fixed a test that failed the kit's tenant-isolation scan, and every plugin here ships at the repository's version.
[Porting note](plugins/connectors/docs/upgrades/3.4.2.md).

**m365** — No change to m365: this release exists because `analytics` fixed a test that failed the kit's tenant-isolation scan, and every plugin here ships at the repository's version.
[Porting note](plugins/m365/docs/upgrades/3.4.2.md).

**web-knowledge** — No change to web-knowledge: this release exists because `analytics` fixed a test that failed the kit's tenant-isolation scan, and every plugin here ships at the repository's version.
[Porting note](plugins/web-knowledge/docs/upgrades/3.4.2.md).

## 3.4.1 — 2026-09-27

**analytics** — The cube API passes the request's database handle to drizzle-cube in a form that type-checks against kit 0.15.0, whose `Database` is driver-neutral; without it an app with analytics fails `pnpm typecheck` after taking that kit.
[Porting note](plugins/analytics/docs/upgrades/3.4.1.md).

**connectors** — No change to connectors: this release exists because `analytics` needed a type fix to compile against kit 0.15.0's driver-neutral `Database`, and every plugin here ships at the repository's version.
[Porting note](plugins/connectors/docs/upgrades/3.4.1.md).

**m365** — No change to m365: this release exists because `analytics` needed a type fix to compile against kit 0.15.0's driver-neutral `Database`, and every plugin here ships at the repository's version.
[Porting note](plugins/m365/docs/upgrades/3.4.1.md).

**web-knowledge** — No change to web-knowledge: this release exists because `analytics` needed a type fix to compile against kit 0.15.0's driver-neutral `Database`, and every plugin here ships at the repository's version.
[Porting note](plugins/web-knowledge/docs/upgrades/3.4.1.md).

## 3.4.0 — 2026-09-27

**analytics** — Analytics now reads raw `db.execute()` results in a driver-neutral way, so it works on the kit's current postgres.js driver and on the Neon serverless driver the kit moves to in 0.15.0.
[Porting note](plugins/analytics/docs/upgrades/3.4.0.md).

**web-knowledge** — No change to web-knowledge: this release exists because `analytics` was made to work with both database drivers the kit may run, and every plugin here ships at the repository's version.
[Porting note](plugins/web-knowledge/docs/upgrades/3.4.0.md).

**connectors** — No change to connectors: this release exists because `analytics` was made to work with both database drivers the kit may run, and every plugin here ships at the repository's version.
[Porting note](plugins/connectors/docs/upgrades/3.4.0.md).

**m365** — No change to m365: this release exists because `analytics` was made to work with both database drivers the kit may run, and every plugin here ships at the repository's version.
[Porting note](plugins/m365/docs/upgrades/3.4.0.md).

## 3.3.0 — 2026-09-27

**analytics** — Analytics now ships four Claude Code skills for drizzle-cube: `analytics`, `analytics-cubes`, `analytics-queries` and `analytics-dashboards`.
[Porting note](plugins/analytics/docs/upgrades/3.3.0.md).

**web-knowledge** — No change to web-knowledge: this release exists because the repository added skills to `connectors` and `analytics`, and every plugin here ships at the repository's version.
[Porting note](plugins/web-knowledge/docs/upgrades/3.3.0.md).

**connectors** — Connectors now ships a `connectors` Claude Code skill that drives Microsoft 365 setup end to end, and Settings → Connections shows each audience only the steps it can act on.
[Porting note](plugins/connectors/docs/upgrades/3.3.0.md).

**m365** — No change to m365: this release exists because the repository added skills to `connectors` and `analytics`, and every plugin here ships at the repository's version.
[Porting note](plugins/m365/docs/upgrades/3.3.0.md).

## 3.2.0 — 2026-09-26

**analytics** — No change to analytics: this release exists because the repository released `connectors` and `m365` and every plugin here ships at the repository's version.
[Porting note](plugins/analytics/docs/upgrades/3.2.0.md).

**web-knowledge** — No change to web-knowledge: this release exists because the repository released `connectors` and `m365` and every plugin here ships at the repository's version.
[Porting note](plugins/web-knowledge/docs/upgrades/3.2.0.md).

**connectors** — The first release: organisation-level connections to Microsoft 365 / Google Workspace (D34, phase 1 — directory and calendar, org-wide, app-only, delta polling). Provider-neutral: a provider plugin (`m365`) contributes the vendor conversation through `extensions`; this plugin owns every row, route, cursor and schedule.
[Porting note](plugins/connectors/docs/upgrades/3.2.0.md).

**m365** — The first release: Microsoft 365 as a `connectors` provider (D34, phase 1). An organisation admin grants the deployment's multi-tenant Entra app admin consent once; the directory (`users/delta`, `groups/delta` with memberships) and the Outlook calendars of people who are members of this app (`calendarView/delta` over a rolling −30…+90 day window) then sync every 15 minutes, app-only.
[Porting note](plugins/m365/docs/upgrades/3.2.0.md).

## 3.1.0 — 2026-09-18

**analytics** — No change to analytics: this release exists because the repository released `web-knowledge` and every plugin here ships at the repository's version.
[Porting note](plugins/analytics/docs/upgrades/3.1.0.md).

**web-knowledge** — The first release: web search for agents and chat on each organisation's own key (Tavily, Brave, Exa, Serper or Firecrawl), configured in Settings → Web search and offered only to tenants that turn it on.
[Porting note](plugins/web-knowledge/docs/upgrades/3.1.0.md).

## 3.0.0 — 2026-09-18

**Compatibility is observed now, not declared**: `requires.kit` and `requires.pluginApi` are gone, replaced by a top-level `minKit` of `0.8.0` and a derived `uses` block, so this release installs only into kit 0.8.0 or later.
[Porting note](plugins/analytics/docs/upgrades/3.0.0.md).

## 2.0.1 — 2026-09-18

**2.0.0 could not be installed with a green gate**: its anchor still said `1.0.2`, so every install
reported a version mismatch against the recorded surface and exited 1, taking the whole host gate
down with it.
[Porting note](plugins/analytics/docs/upgrades/2.0.1.md).

## 2.0.0 — 2026-09-18

**This plugin is written against the kit's plugin API now**: it declares `requires.pluginApi: "1"`,
which moves it from *warned* to *checked*, and its floor moves to kit `>=0.7.0`, the release that
introduced the contract.
[Porting note](plugins/analytics/docs/upgrades/2.0.0.md).

## Before this repository existed

`analytics` was released from `rocketflare-dev/rocketflare-plugin-analytics` as **1.0.0**, **1.0.1**
and **1.0.2**. Those tags are still there and still installable; anyone pinned to one is
undisturbed. This repository starts at 1.0.2 — the same code, at a new address — and continues
the numbering from there.

| Release | What it was |
|---|---|
| 1.0.2 | The floor moves to kit 0.6.1, because 0.6.0 could never host this plugin with a green gate. [Note](plugins/analytics/docs/upgrades/1.0.2.md) |
| 1.0.1 | Installing this plugin no longer leaves the host unable to build: it declares the two `apps/web/vite.config.ts` lines it needs as `coreEdits[]`, which kit 0.6.1 applies on install and reverts on removal. [Note](plugins/analytics/docs/upgrades/1.0.1.md) |
| 1.0.0 | The first release: analytics as a plugin — dashboards, four tenant-scoped cubes, one fact table, three UI routes and three CLI commands, all of it the Rocketflare kit's §8 up to 0.5.0. [Note](plugins/analytics/docs/upgrades/1.0.0.md) |
