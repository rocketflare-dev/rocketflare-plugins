# @rocketflare/plugin-global-search

**Deprecated. Search is part of the kit from 1.25.0:** the same ⌘K box, one results page at `/search`,
and lists and commands from any unit. Do not install this plugin in a new app.

An app that has it keeps working: while it is installed the kit hides its own search box. Moving to the
kit's search is a few steps, in "How to apply" of the
[kit's 1.25.0 note](https://github.com/rocketflare-dev/rocketflare/blob/1.25.0/docs/upgrades/1.25.0.md).
In short: turn each `global-search.providers` entry into `searchLists`, each `global-search.commands` entry
into `search.commands`, choose the re-ranker again under Settings → AI, then `pnpm plugin remove global-search`.
It gets fixes for security only, and no new features.

One ⌘K palette to go anywhere, run a command or find anything a person may see in the app. Press ⌘K
(Ctrl-K elsewhere) on any page, or click the search box in the middle of the top bar, and type. The
first rows appear as you type, with no request: **Go to** (every page and settings tab you may
open, from the kit's own navigation) and **Commands** ("New chat", "Invite people"…). Below them
come the server's results from every registered provider, grouped by kind: the organisation's
**people** (owners and admins), **agents**, your own **chats** and **documents** (keyword and
meaning, through the kit's hybrid search). "Search everything" opens `/search/all`, the full ranked
list with kind filters. Any other unit adds results by declaring a provider under `extensions`,
and commands by declaring them on its UI entry, without importing this plugin. Each organisation
can plug in its own re-ranking model.

## Install

Needs a Rocketflare kit of 1.24 or later (a package plugin on `@rocketflare/kit-sdk`; 3.x is the tree plugin
for kit 0.51 and 0.52), the kit's knowledge base (without an embeddings provider documents are
matched by keyword only, and the palette says so), and `OAUTH_ENCRYPTION_KEY` set in the app only
if an organisation saves a re-ranker key (without it, saving a key answers 503
`encryption_key_missing`).

```bash
pnpm plugin add https://github.com/rocketflare-dev/rocketflare-plugins.git@global-search-v4.2.0 --subdir plugins/global-search
pnpm plugin add … --apply
pnpm db:generate --name plugin-global-search-4.0.0 && pnpm db:migrate
```

The first command prints the plan and stops; `--apply` installs. Then sign in and press ⌘K: type
"sett" for Settings and its tabs, "inv" for Invite people, a colleague's name, an agent's name or
words from a document. As an owner or admin, **Settings → Re-ranking** sets up the re-ranker (a preset,
the organisation's key, **Test**, **Save**; the first complete save turns re-ranking on). Release
notes: `docs/upgrades/` beside this package.

| Area | What you get |
|---|---|
| UI | The header search box (`UiPlugin.header`, centre) and the ⌘K palette: instant **Go to** and **Commands** rows, grouped server results, keyboard navigation, recent items. `/search/all` with kind facets. **Settings → Re-ranking** for owners and admins |
| Providers | `global-search:people` (`manage TenantMember`), `global-search:agents` (`read AgentRun`), `global-search:chats` (the reader's own; `read Conversation`), `global-search:documents` (tenant documents through `searchKnowledge`, one hit per document, deep-linked to its best passage, leaving out the sources another provider claims; `read Document`) |
| Extension points | `extensions['global-search.providers']` (server) and `extensions['global-search.commands']` (UI), both validated with zod at runtime |
| Ranking | Reciprocal Rank Fusion (k = 60) keyed by `href`; optional re-ranking of the top 50 by a Cohere, Voyage AI, Fireworks AI or compatible `/rerank` endpoint |
| API | `GET /api/global-search?q&kinds&limit`, `GET /api/global-search/providers`, `GET/PUT /api/global-search/settings`, `POST /api/global-search/settings/test` |
| Data | `global_search_settings`: one row per organisation, the re-ranker key sealed, row-level security |

## Where it sits

Imports: `@rocketflare/kit-contracts`, `@rocketflare/kit-sdk`. Its tests also import
`@rocketflare/kit-core` and `@rocketflare/kit-testkit` (`devDependencies`).

Imported by: the app's plugin barrels (`apps/web/src/plugins/schema.ts` and
`packages/shared/src/plugins/index.ts` import the package; `server.ts` and `ui.ts` import the
scaffold's assembly files), and its scaffold (below). No other unit imports it: a unit that adds
results or commands declares an object of the published shape (below).

## Folders

| Folder | What lives there |
|---|---|
| `src/` | the engine; at its root the entries `server.ts` (the `ServerPlugin`: the four built-in providers under `extensions`, the grants) and `public.ts`, and `types.ts` (`SearchProviderCtx` / `SearchProvider` bound to the kit's types) |
| `src/contracts/` | the provider contract (`SearchProviderOf`, `SearchProviderKind`, `SearchProviderHit`, `SearchProviderInput`, `SearchProviderCtxOf`) and its zod schemas, the command contract, the wire contracts, the constants (`PROVIDER_TIMEOUT_MS`, `RRF_K`, `DENSE_ONLY_WEIGHT`, `RERANK_*`); `search-text.ts`, `flattenMarkdown` and `cleanSnippet`, shared by the UI and the re-ranker |
| `src/providers/` | the four built-in providers, registered through `extensions` like anyone else's; `match.ts`, the escaped name matching the first three share |
| `src/schema/` | `global_search_settings`: one row per tenant (unique `tenant_id`), `rerank_api_key_enc` = `sealSecret` output, RLS |
| `src/services/` | `registry.ts` (`buildRegistry`, pure validation, and `installedProviders(ctx)` over `extensions(ctx, 'global-search.providers')`, memoised per unit list); `search.ts` (`fanOut`, `fuse`, `globalSearch`, `usableProviders`); `rerank.ts` (the `/rerank` client, `applyRerank`, never throws); `settings.ts` (the only reader and writer of the row, `resolveReranker`); `requests.ts` (one service per route, each taking the request context whole) |
| `src/ui/` | the engine's UI half: the header trigger and the palette (both lazy), `goto.ts` and `commands.ts` (the client-side Go to and Commands, and this plugin's commands for the kit's pages), `searchModel.ts` (pure), the hooks the pages call (`ui/public.ts`) |
| `scaffold/` | the files an app is handed, each at its path in the app (below) |
| `tests/` | the engine's tests, one folder per test project (`config`, `ui`) |

## Public and private

Public is what `package.json` `exports` lists; every other module is private. A plugin has no
kit-internal tier.

- `./server`: `./src/server.ts`, the engine's `ServerPlugin` (no routes) and the provider types; only the server assembly imports it
- `./public`: `./src/public.ts`, what the scaffold's routes and tests call (the request services, `installedProviders`, `setExtraProvidersForTests`, `loadSettingsRow`)
- `./ui`: `./src/ui/index.ts`, the engine's UI half (no pages); only the UI assembly imports it, and it ships in the main bundle
- `./ui/public`: `./src/ui/public.ts`, the hooks and row parts the pages call; lazy, never in the main bundle
- `./contracts`: `./src/contracts/index.ts`, the `SharedPlugin`, the provider and command contracts
- `./schema`: `./src/schema/index.ts`, the table, which the schema barrel re-exports

## How it works

The package is the ENGINE; the SCAFFOLD is the example an app is handed to rewrite. `pnpm plugin
add` copies `scaffold/` into the app once, each file at the path it shows, and from then on those
files are the app's:

- `apps/web/src/plugins/global-search/server.ts`: the server assembly, `withRoutes(globalSearchEngine, { mounts })`
- `apps/web/src/plugins/global-search/ui.ts`: the UI assembly, `withPages(globalSearchUiEngine, { routes, settingsTabs })`
- `apps/web/src/plugins/global-search/api/router.ts`: `/api/global-search`, thin over `./public`
- `apps/web/src/plugins/global-search/ui/pages/SearchPage.tsx`: `/search/all`
- `apps/web/src/plugins/global-search/ui/pages/SearchSettings.tsx`: Settings → Re-ranking
- `apps/web/src/plugins/global-search/tests/api/routes/global-search-order.test.ts`
- `apps/web/src/plugins/global-search/tests/api/routes/global-search.test.ts`
- `apps/web/src/plugins/global-search/tests/ui/routes/search-page.test.tsx`
- `apps/web/src/plugins/global-search/tests/ui/routes/search-settings.test.tsx`

Two halves:

- **Server providers** find THINGS (a document, a person, a chat). `GET /api/global-search` reads
  the providers from the request context's units, keeps those the reader's ability allows, calls
  them in parallel (each with 1.5 s and an `AbortSignal`), fuses the lists with RRF on `href`, and
  re-ranks the head when the organisation configured a re-ranker. A provider that times out, throws
  or answers something that does not parse is a `degraded` entry, never a failed request.
- **The palette's client half** finds PLACES and ACTIONS with no request: destinations from the
  kit's `useNavigationEntries()` (already filtered by `useNavGuard`) and commands from
  `useUiExtensions('global-search.commands')`, each command filtered by its own `guard`. They are
  cosmetic, like the nav: the pages they open still check on the server.

### Adding results from another unit (an entity provider)

A provider is a ranked list of a unit's things. Declare it in the unit's server entry; do not
import this plugin (an app without it installed must still compile):

```ts
export const myServer = {
  shared: myShared,
  extensions: {
    'global-search.providers': [
      {
        id: 'my-plugin:tickets',            // '<your unit id>:<list>'
        label: 'Tickets',
        kinds: [{ kind: 'ticket', label: 'Tickets', badge: 'ticket', tone: 'warning', order: 20 }],
        guard: { action: 'read', subject: 'Ticket' },   // optional; skipped without it
        async search(ctx, { q, pool, kinds, signal }) {
          // ctx: { db, config, env, units, platform, actor, scope, tenantId, userId, isAdmin, can }
          // Filter by ctx.tenantId (and ctx.scope), return at most `pool` hits, best first.
          return [{ kind: 'ticket', title: 'T-1 Login fails', snippet: null, ref: 'T-1', href: '/tickets/T-1' }]
        },
      },
    ],
  },
} satisfies ServerPlugin<typeof myShared>
```

The rules: `id` is `<unit id>:<list>` and the unit half must be the contributing unit's own id;
ids are unique and each `kind` belongs to one provider. `href` is an in-app path (`/…`, never
`//…` or a URL): it is both the link and the fusion key. Pass `signal` to `fetch` and to
`searchKnowledge`. A hybrid provider may set `halves` and a `weight` (0.5 for a hit only the
dense half found) and call `reportSemantic`. Snippets carrying `Label: value` fields declare
`snippetLabels`. A unit that also indexes its records into the knowledge base (so chat and agents
find them) names those `documents.source` values in `claimsSources` (`['my-plugin:ticket']`): the
built-in documents provider then leaves those documents out, so the record is found once, as the
record (`claimedSources(ctx)` in `./public` reads the union). A registration that does not parse is refused loudly: the route answers 500 and
the log names the contributing units; the scaffold's route test fails the host's gate first. Match
an entity by name with an escaped `ILIKE` over the tenant's rows, exact matches first, and add a
two-tenant test.

### Adding a command from another unit

A command is a named place to go, matched in the browser as the reader types. Declare it on the
unit's UI entry (it ships in the main bundle, so it is plain data):

```ts
extensions: {
  'global-search.commands': [
    { id: 'my-plugin:new-ticket', label: 'New ticket', to: '/tickets/new', keywords: ['create'], guard: TICKETS_GUARD },
  ],
},
```

`guard` uses the kit's `NavGuard` vocabulary (`'admin'`, `{ action, subject }`, `{ feature }`, or
a list meaning all of them); `group` sets the heading (default "Commands"). A unit's own pages need
no command: its nav items, settings tabs and Home links already appear under **Go to**. A command
that does not parse, or whose id is outside its unit's namespace, is logged and left out.

## Where a new thing goes

- **A built-in provider**: `src/providers/`, added to `extensions` in `src/server.ts`, with a
  two-tenant case in the scaffold's `tests/api/routes/global-search.test.ts`.
- **A route**: a service in `src/services/requests.ts` that guards first, exported from
  `src/public.ts`; the handler goes in the scaffold's `api/router.ts`.
- **A command for a kit page**: `src/ui/commands.ts`, behind the guard of the page it opens.
- **A field on the provider contract**: optional only (below), in `src/contracts/index.ts`.

## Rules you must not break

- The engine (`src/`) imports only the kit packages a plugin may import and itself: never the
  scaffold, never an app file.
- Tables, job types, events and routes are namespaced with the plugin's id.
- **The provider contract is published and other units build against it structurally.** Changes
  are additive only: a new OPTIONAL field on a provider, a hit or the input (or a new member of the
  context handed to it). Never rename or remove a field, tighten a schema an existing provider
  passes, or change what a field means.
- **Tenant isolation is each provider's.** The fan-out hands a provider the reader's `scope`,
  `tenantId`, `actor` and ability; the built-in documents provider reads only through
  `searchKnowledge(ctx, …)` with no `platformSources`; people are scoped by the membership row,
  never the global user row; chats by tenant AND user.
- **The registry is read from the caller's context** (`installedProviders(ctx)`), never at module
  scope and never from a list the plugin holds.
- **`href` is in-app** (`isInAppHref`). Recent items re-check it on read, so a tampered
  localStorage entry never becomes an off-site link.
- **The re-ranker key** is sealed with `sealSecret`, opened only in `resolveReranker`, and never
  returned (`hasCredential`). The activity row records that a key was set, kept or cleared, never
  its value. A URL change without a new key clears it. Only `https://` URLs are accepted.

## Known gaps

- **The query is embedded once per `searchKnowledge` call.** The documents provider and any other
  provider that calls `searchKnowledge` each embed the same query.
- **The documents list holds at most 20 passages** (`SEARCH_MAX_LIMIT`).
- **Go to and Commands are not on `/search/all`.** They are the palette's instant rows.
- **A person opens Settings → People, not that person** (`&member=<id>`, which the tab ignores).
- **An embeddings outage loses the documents list for that search** (`degraded`, `error`).
- **Re-ranker calls are not metered**; the vendor bills the organisation's key.
- **A provider that ignores its `AbortSignal` keeps running** after its budget.

## Testing it

The engine's tests are in `tests/<project>/` and run in the plugin repository's CI; the
scaffold's tests (real Postgres, the real mount: two-tenant isolation of documents, members, chats
and settings, a person's chats from their other organisation, third-party providers handed the
reader's tenant and actor, guards, timeouts, invalid registrations, the re-ranker, the settings
routes) run in the app's gate. `pnpm --filter @rocketflare/plugin-global-search typecheck`
compiles the package alone.
