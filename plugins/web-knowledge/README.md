# @rocketflare/plugin-web-knowledge

Web search for agents and chat, on each organisation's own key with a search provider: Tavily, Brave
Search, Exa, Serper or Firecrawl. It is one integration of the kit, **Web search**, and brings two tools:

| Tool | What it does | Starts |
|---|---|---|
| `web_search` | asks the provider and answers titles, addresses and snippets | Always allow |
| `web_fetch_page` | reads one public page as text, a window at a time | Always allow |

An admin chooses the provider, gives one key for the organisation and sets each tool to Always allow,
Needs approval or Off. Everyone whose role may read integrations is then offered the tools in chat, in
agent runs and over the app's MCP server (a tool on Needs approval is not offered over MCP). No other
organisation is.

## Install

Needs kit 1.24 or later with `integrations` in `FEATURES_ENABLED`, `OAUTH_ENCRYPTION_KEY` set, and a key
with one of the providers. No binding or other plugin.

```bash
pnpm plugin add web-knowledge            # the plan
pnpm plugin add web-knowledge --apply
pnpm db:generate --name plugin-web-knowledge && pnpm db:migrate
```

Then, as an owner or admin, **Settings → Integrations → Web search**: choose the provider, save, connect
with the key. The `web-knowledge-setup` skill walks through it. From a terminal,
`pnpm cli integrations settings web` shows the choices.

## Which provider

Tavily, Exa and Firecrawl also read pages, with JavaScript, so `web_fetch_page` goes through them. With Brave
Search and Serper, or when a provider cannot read one page, the app fetches the page itself, without the key.

A key is checked when it is given, on Test, and hourly while nothing uses it. The check searches nothing:
Tavily and Firecrawl say what the account has used, and the others are sent a request with no query, which
they refuse only after they have accepted the key.

## What a page read directly may be

`src/services/fetch-page.ts` treats the address as a stranger's. It takes only `http` and `https` on the default
ports, and refuses an address with a password in it, any IP address however it is written, `localhost`,
single-word names and private suffixes (`.local`, `.internal`…). It checks each of at most five redirects the
same way, reads 2 MB in 15 seconds, and accepts HTML, text, JSON and, where the platform converts documents, PDF.

Which addresses the model may ask for at all is the tool's source rule (`egressGuard`): one a person wrote, or one
`web_search` returned. Any other asks a person in an agent run, and is refused in chat and over MCP. An admin's
Always allow does not lift it.

## Where it sits

Imports: `@rocketflare/kit-contracts`, `@rocketflare/kit-sdk`. Its tests also import
`@rocketflare/kit-core` and `@rocketflare/kit-testkit` (`devDependencies`).

Imported by: the app's plugin barrels. It has no scaffold, route, job or page of its own.

## Folders

| Folder | What lives there |
|---|---|
| `src/integration.ts` | the declaration: each provider's hosts and where its key goes, the settings, the tools |
| `src/contracts/` | the providers, `webSearchSettingsSchema`, `webKnowledgeShared` |
| `src/services/` | `providers/`, one adapter each (search, page reading, the check of a key); `search.ts`, the provider chosen, read at each call; `fetch-page.ts`, the guarded direct read |
| `src/tools/` | the two tools; a failure comes back as `{ error, message, hint }` (`errors.ts`) |
| `src/ui/` | the old settings address, which opens the integration's page |
| `src/schema/` | `web_search_settings`, empty since 5.0.0; the next major version drops it |
| `migrations/` | the data fragment of 5.0.0 |

Public is what `package.json` `exports` lists: `./server`, `./ui`, `./contracts`, `./schema`.

## Where a new thing goes

- **A provider**: `WEB_SEARCH_PROVIDERS` and `WEB_SEARCH_PROVIDER_INFO` (`src/contracts/`), its hosts and header in
  `src/integration.ts`, and an adapter in `src/services/providers/` with its `check`. A missing adapter does not
  compile. Add it to `CHECKS` in `tests/config/providers.test.ts` and to `HOSTS` and `keyIn` in
  `tests/api/web-fixtures.ts`.
- **A tool**: `src/tools/`, built in `web-tools.ts`, with its `egress` answer declared and a name that starts with `web_`.

## Rules you must not break

- **An adapter calls through the integration's client**, never `fetch`: the client pins the host and holds the key.
- **A page is fetched with `fetch`**, never through the client: a page is never sent the key.
- **Building the tools calls nobody and reads no settings.** Settings builds them to list them.
- **A check must not cost a search.** It runs hourly for each idle organisation.
- **`web_fetch_page` never checks where an address came from.** The kit's judge sees the whole run or chat; a
  handler sees one call.
- **Page text is scanned in linear time** (`stripMarkup`). Never put a lazy or backreferencing regex over a
  whole page: pages are written by strangers.

## Known gaps

- `guardUrl` checks names, not addresses. A public name that resolves to a private address gets through,
  because a Worker has no DNS API. On Cloudflare's network a Worker cannot reach private space anyway; under
  `wrangler dev` it can.
- A page that needs JavaScript cannot be read with Brave Search or Serper.
- There is no key for the whole deployment and no usage ledger: each organisation's provider bills it.
- A provider's results are its own words, and are not checked.

## Testing it

The tests are in `tests/<project>/` and run in the plugin repository's CI, and in an app with
`pnpm test --kit plugin-web-knowledge`.
