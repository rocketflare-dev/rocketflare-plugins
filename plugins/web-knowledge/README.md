# @rocketflare/plugin-web-knowledge

Web search for agents and chat, on each organisation's own search API key. An admin picks a
provider in **Settings → Web search**, saves a key, tests it and turns it on. From then on, that
tenant's agent runs and chat turns carry two more tools, `web_search` and `fetch_page`. No other
tenant gets them.

## Install

Needs a Rocketflare 1.x kit (a package plugin on `@rocketflare/kit-sdk`; 3.x is the tree plugin
for kit 0.51 and 0.52), `OAUTH_ENCRYPTION_KEY` set in the app (without it, saving a key answers 503
`encryption_key_missing`), and one provider API key per organisation. No binding or other plugin.

```bash
pnpm plugin add https://github.com/rocketflare-dev/rocketflare-plugins.git@web-knowledge-v4.0.1 --subdir plugins/web-knowledge
pnpm plugin add … --apply
pnpm db:generate --name plugin-web-knowledge-4.0.0 && pnpm db:migrate
```

The first command prints the plan and stops; `--apply` installs. Then, as an owner or admin, open
**Settings → Web search**, paste a key (the first key saved turns search on), press **Test**, and
ask the chat something that needs the web. `rocketflare web-knowledge status` shows the provider,
whether a key is stored and whether search is on. Owners and admins manage the settings; members
and support read them. Release notes: `docs/upgrades/` beside this package.

## Where it sits

Imports: `@rocketflare/kit-contracts`, `@rocketflare/kit-sdk`. Its tests also import
`@rocketflare/kit-core` and `@rocketflare/kit-testkit` (`devDependencies`).

Imported by: the app's plugin barrels (`apps/web/src/plugins/schema.ts` and
`packages/shared/src/plugins/index.ts` import the package; `server.ts`, `ui.ts` and the CLI barrel
import the scaffold's assembly files), and its scaffold (below). No other unit calls `./public`.

## Folders

| Folder | What lives there |
|---|---|
| `src/` | the engine; at its root the entries `server.ts` (the `ServerPlugin`: grants and the per-tenant `tools`) and `public.ts` |
| `src/contracts/` | the provider list and info (`WEB_SEARCH_PROVIDER_INFO`, which the page reads directly), the settings contracts, `webKnowledgeShared` (subject `WebSearchConfig`) |
| `src/schema/` | `web_search_settings`: one row per tenant (unique `tenant_id`), `api_key_enc` = `sealSecret` output, RLS |
| `src/services/` | `settings.ts`, the only reader and writer of the row (`nextSettings` holds the update rules as a pure function); `requests.ts`, one service per route, each taking the request context whole; `providers/`, one adapter per provider normalised to `SearchHit`; `fetch-page.ts`, `guardUrl` and the direct fetch |
| `src/tools/` | `web_search` (a recorded acceptance, `egressAccepted`) and `fetch_page` (a source rule, `egressGuard`); failures come back as `{ error, message, hint }` (`errors.ts`) |
| `src/ui/` | the engine's UI half: query keys, and the hooks the page calls (`ui/public.ts`) |
| `scaffold/` | the files an app is handed, each at its path in the app (below) |
| `tests/` | the engine's tests, one folder per test project (`api`, `config`) |

## Public and private

Public is what `package.json` `exports` lists; every other module is private. A plugin has no
kit-internal tier.

- `./server`: `./src/server.ts`, the engine's `ServerPlugin` (no routes); only the server assembly imports it
- `./public`: `./src/public.ts`, what the scaffold's routes and tests call
- `./ui`: `./src/ui/index.ts`, the engine's UI half (no pages); only the UI assembly imports it, and it ships in the main bundle
- `./ui/public`: `./src/ui/public.ts`, the hooks the settings page calls; lazy, never in the main bundle
- `./contracts`: `./src/contracts/index.ts`, the `SharedPlugin` and its schemas
- `./schema`: `./src/schema/index.ts`, the table, which the schema barrel re-exports

## How it works

The package is the ENGINE; the SCAFFOLD is the example an app is handed to rewrite. `pnpm plugin
add` copies `scaffold/` into the app once, each file at the path it shows, and from then on those
files are the app's:

- `apps/web/src/plugins/web-knowledge/server.ts`: the server assembly, `withRoutes(webKnowledgeEngine, { mounts })`
- `apps/web/src/plugins/web-knowledge/ui.ts`: the UI assembly, `withPages(webKnowledgeUiEngine, { settingsTabs })`
- `apps/web/src/plugins/web-knowledge/api/routes.ts`: `GET/PUT /api/web-knowledge/settings` and `POST /settings/test`, thin over `./public`
- `apps/web/src/plugins/web-knowledge/ui/pages/WebSearchSettings.tsx`: the settings page, lazy, in its own `Suspense`
- `apps/web/src/plugins/web-knowledge/tests/api/routes/web-knowledge-order.test.ts`
- `apps/web/src/plugins/web-knowledge/tests/api/routes/web-knowledge.test.ts`
- `apps/web/src/plugins/web-knowledge/tests/ui/routes/web-search-settings.test.tsx`
- `apps/cli/src/plugins/web-knowledge/index.ts`: `rocketflare web-knowledge status [--json]`; read-only by design, keys do not belong in shell history

`tools` reads the tenant's row on every chat turn and agent run (one indexed lookup) and returns
`[]` unless the row is enabled **and** has a key, so a model is never shown a tool that could only
answer "not configured". The key is opened only inside a tool's handler, when a call is made.

An admin chooses for each tool in Settings → Web search → Tools: Always allow (where both start), Needs approval, which stops
for a person before each call, or Off, which never offers it. `webTools` applies the choice. Whatever it is, `fetch_page` still
asks about, or refuses, an address that neither a person wrote nor `web_search` returned.

`fetch_page` uses the provider's own extraction when it has one (Tavily, Exa, Firecrawl).
Otherwise the Worker fetches the page itself behind `guardUrl` (http/https only, default ports, no
IP literals, no localhost or private suffixes), with manual redirects that run the guard again on
every hop and a 2 MB cap, and turns HTML or PDF into markdown with the platform's document
converter (`toolCtx(ctx).platform.converter`; Workers AI on Cloudflare). Without a converter HTML
falls back to a tag strip and a PDF is refused.

## Where a new thing goes

- **A provider**: add it to `WEB_SEARCH_PROVIDERS` and `WEB_SEARCH_PROVIDER_INFO`
  (`src/contracts/`); write its adapter in `src/services/providers/` (`SEARCH_ADAPTERS` is a
  `Record` over the provider type, so a missing adapter is a compile error); add a case to
  `tests/config/providers.test.ts`, including the status-mapping loop. `provider` is stored as
  text, so a new provider needs no migration.
- **A route**: a service in `src/services/requests.ts` that guards first, exported from
  `src/public.ts`; the handler goes in the scaffold's `api/routes.ts`.
- **A tool**: `src/tools/`, built in `web-tools.ts`, with its `egress` answer declared.

## Rules you must not break

- The engine (`src/`) imports only the kit packages a plugin may import and itself: never the
  scaffold, never an app file.
- Tables, job types, events and routes are namespaced with the plugin's id.
- **The key never leaves the server.** Routes answer `hasCredential`. The activity row records
  `key: keep|clear|set`, never the value. The key is opened only inside a tool handler or the test
  route, at the moment of the outbound call, never in the `tools` builder.
- **`fetch_page` reads only what the person wrote or `web_search` returned.** Its source rule
  (`egressGuard`) is judged by the kit before the handler runs; never check provenance in the
  handler: the kit's judge sees the whole run or chat, this handler sees one call.
- **Page text is scanned in linear time** (`stripMarkup`). Never put a lazy or backreferencing
  regex over a whole page: pages are written by strangers.
- **Every adapter takes `fetch` from its call**, so tests inject one and nothing reaches a
  provider. In production pass `(input, init) => fetch(input, init)`: an unbound `fetch` called as
  a method throws "Illegal invocation" on Workers.

## Known gaps

- `guardUrl` checks names, not addresses. A public hostname that resolves to a private address
  gets through, because a Worker has no DNS API. On Cloudflare's network a Worker cannot reach
  private space anyway; under `wrangler dev` it can.
- There is no platform-wide fallback key and no usage ledger: each organisation brings its own key
  and the provider bills it.
- Without provider extraction (Brave, Serper), `fetch_page` cannot read JavaScript-rendered pages.

## Testing it

The engine's tests are in `tests/<project>/` and run in the plugin repository's CI; the
scaffold's tests run in the app's gate. `pnpm --filter @rocketflare/plugin-web-knowledge
typecheck` compiles the package alone.
