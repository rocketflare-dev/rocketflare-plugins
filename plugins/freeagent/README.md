# @rocketflare/plugin-freeagent

Connect each organisation's FreeAgent company (UK accounting) and get its books mirrored into your
app, for pages, agents, analytics and the plugins you build on top. An admin approves your
FreeAgent app once, over OAuth. Every hour the plugin syncs the company's bank accounts, bank
transactions, explanations, categories, contacts, bills and invoices into tenant-scoped
`freeagent_*` tables, incrementally. Agents read that mirror and can propose an explanation or a
bill for a person to approve. Other plugins (a receipts matcher, say) explain transactions and
attach receipts through an exported service API, and hear about every sync through the
`freeagent:sync-listeners` extension.

## What it adds

| Area | What you get |
|---|---|
| Connection | One FreeAgent company per organisation. OAuth approval through `POST /api/freeagent/connect` and the public callback `/api/hooks/freeagent/callback` (signed state). Refresh and access tokens stored sealed. A refused refresh token marks the connection **needs reconnecting** |
| Sync | `freeagent.sync`, queued hourly (`18 * * * *`) per connected organisation, after connecting, and by **Sync now**. Incremental by `updated_since`, paged, across every bank account. The first sync reaches back about 400 days for transactions |
| Client | One typed wrapper: always `X-Api-Version: 2026-09-01`, token refresh 2 minutes before expiry (single-flight), bounded back-off on 429 `Retry-After`, `Link` pagination, typed `FreeAgentError`, and the token never sent off the FreeAgent API host |
| UI | **Settings → FreeAgent**: connect, reconnect, disconnect, environment, company, last sync, errors, Sync now. **FreeAgent** page: unexplained transactions and invoices (overdue filter) |
| Agent tools | Read: `freeagent_company`, `freeagent_search_transactions`, `freeagent_list_categories`, `freeagent_list_invoices`, `freeagent_list_bills`. Write, approval required: `freeagent_explain_transaction`, `freeagent_create_bill`, offered only to a requester holding `manage FreeAgent` (owner, admin), and only in agent runs, where the approval gate applies. Chat never offers them. None offered until the organisation is connected |
| Service API | `freeagentClientFor`, `explainTransaction`, `attachToExplanation`, `deleteExplanation`, `createBill`, `listUnexplainedTransactions`: each write updates the mirror row it touched, and each answers 404 `domain_unavailable` while FreeAgent is turned off for the organisation |
| Extension | `freeagent:sync-listeners`: a plugin contributes `{ id, onSync(summary, ctx) }`, called after every successful sync |
| Analytics | When the `analytics` plugin is installed: cubes `FreeAgentTransactions`, `FreeAgentExplanations` (+ `FreeAgentCategories`), `FreeAgentInvoices`, `FreeAgentBills`: spend and income by month and category, unexplained count and amount, outstanding and overdue. Inert without analytics |
| Data | `freeagent_connections`, `freeagent_sync_state` and seven mirror tables, all with row-level security; money as `numeric` |
| CLI | `rocketflare freeagent status` and `rocketflare freeagent sync` |
| Skill | `/freeagent`: registering the app (sandbox and production), secrets, connecting, verifying, troubleshooting |

## Install

Needs a Rocketflare 1.x kit (a package plugin on `@rocketflare/kit-sdk`; 3.x is the tree plugin for
kit 0.48 to 0.52), a FreeAgent app registered at [dev.freeagent.com](https://dev.freeagent.com)
with the redirect URI `{APP_URL}/api/hooks/freeagent/callback`, `OAUTH_ENCRYPTION_KEY` (the kit's
bootstrap sets it) and the kit's `JOBS_QUEUE`.

```bash
pnpm plugin add https://github.com/rocketflare-dev/rocketflare-plugins.git@freeagent-v4.0.0 --subdir plugins/freeagent
pnpm plugin add … --apply
pnpm db:generate --name plugin-freeagent-4.0.0 && pnpm db:migrate
```

The first command prints the plan and stops; `--apply` installs. Then set the three keys,
`FREEAGENT_CLIENT_ID`, `FREEAGENT_CLIENT_SECRET` and `FREEAGENT_ENVIRONMENT` (`sandbox` |
`production`, unset means `sandbox`), in `apps/web/.dev.vars` locally and with `wrangler secret
put` deployed. All three are declared as secrets so no toml edit is needed; the environment is not
sensitive and may go under `[vars]` in both tomls instead. `pnpm provision cloudflare <env>` writes
the `18 * * * *` cron. Run `/freeagent` for the walk-through. Release notes: `docs/upgrades/`
beside this package.

## Where it sits

Imports: `@rocketflare/kit-contracts`, `@rocketflare/kit-sdk`. Its tests also import
`@rocketflare/kit-core` and `@rocketflare/kit-testkit` (`devDependencies`).

Imported by: the app's plugin barrels (`apps/web/src/plugins/schema.ts` and
`packages/shared/src/plugins/index.ts` import the package; `server.ts`, `ui.ts` and the CLI barrel
import the scaffold's assembly files), its scaffold (below), and any plugin that builds on the
service API or the sync listeners through `./server` and `./contracts`.

## Folders

| Folder | What lives there |
|---|---|
| `src/` | the engine; at its root the entries `server.ts` (the `ServerPlugin`: the public OAuth callback, job, cron, tools, grants, cubes, and the service API re-exported for other plugins), `public.ts` (the scaffold's door) and `gated.ts` (the service API behind the kill switch) |
| `src/api/` | `hooks.ts`, the public OAuth callback router, mounted by the engine at `/api/hooks/freeagent` |
| `src/contracts/` | `freeagentShared` (subject `FreeAgent`), the schemas the routes, pages and CLI parse, `freeagentExtensions`, the error codes |
| `src/cubes/` | the analytics cubes, as plain data under `analytics:*` keys, with their isolation cases |
| `src/jobs/` | the `freeagent.sync` handler, an adapter over `services/sync.ts` |
| `src/schema/` | the nine `freeagent_*` tables, each with `tenantIsolation()` |
| `src/services/` | `client.ts` (every FreeAgent call), `connection.ts` and `tokens.ts` (sealed tokens, refresh), `sync.ts`, `mirror.ts` (every mirror write), `writes.ts` (the service API's writes), `requests.ts` (one service per route), `oauth-callback.ts`, `scheduled.ts` (the cron's `perTenantTask`) |
| `src/tools/` | the agent tools, each with its `egress` answer |
| `src/ui/` | the engine's UI half: query keys, and the hooks the pages call (`ui/public.ts`) |
| `src/testing/` | `./testing`: the fake FreeAgent, its canned books and a direct connection, for the engine's and the scaffold's tests |
| `skills/` | the `/freeagent` skill |
| `scaffold/` | the files an app is handed, each at its path in the app (below) |
| `tests/` | the engine's tests, one folder per test project (`api`, `config`) |

## Public and private

Public is what `package.json` `exports` lists; every other module is private. A plugin has no
kit-internal tier.

- `./server`: `./src/server.ts`, the engine's `ServerPlugin` (`freeagentEngine`, its authed routes left to the scaffold) and the service API other plugins call
- `./public`: `./src/public.ts`, what the scaffold's routes and tests call
- `./ui`: `./src/ui/index.ts`, the engine's UI half (no pages); only the UI assembly imports it, and it ships in the main bundle
- `./ui/public`: `./src/ui/public.ts`, the hooks the pages call; lazy, never in the main bundle
- `./contracts`: `./src/contracts/index.ts`, the `SharedPlugin`, its schemas and `freeagentExtensions`
- `./schema`: `./src/schema/index.ts`, the tables, which the schema barrel re-exports
- `./testing`: `./src/testing/index.ts`, test support only; nothing the Worker loads imports it

## How it works

OAuth (`services/requests.ts` connect → FreeAgent → `services/oauth-callback.ts`) → sealed tokens
on `freeagent_connections` → `freeagent.sync` (cron `18 * * * *`, "Sync now", the callback) →
`services/sync.ts` → the `freeagent_*` mirror → agent tools, the page, cubes, and every
`freeagent:sync-listeners` extension, read from the job context's units at call time.

The package is the ENGINE; the SCAFFOLD is the example an app is handed to rewrite. `pnpm plugin
add` copies `scaffold/` into the app once, each file at the path it shows, and from then on those
files are the app's:

- `apps/web/src/plugins/freeagent/server.ts`: the server assembly, `withRoutes(freeagentEngine, { mounts })`
- `apps/web/src/plugins/freeagent/ui.ts`: the UI assembly, `withPages(freeagentUiEngine, { routes, nav, settingsTabs })`
- `apps/web/src/plugins/freeagent/api/routes.ts`: `/api/freeagent` (status, connect, disconnect, sync now, the two lists), thin over `./public`
- `apps/web/src/plugins/freeagent/ui/pages/FreeAgentPage.tsx` and `FreeAgentSettings.tsx`: lazy
- `apps/web/src/plugins/freeagent/tests/api/routes/freeagent-order.test.ts`
- `apps/web/src/plugins/freeagent/tests/api/routes/freeagent.test.ts`
- `apps/cli/src/plugins/freeagent/index.ts`: `rocketflare freeagent status|sync`

The public callback is the engine's, not the scaffold's: FreeAgent redirects to the path the engine
registers (`redirectUri`), so an app that moved it would break connecting.

## Building on it

```ts
import { freeagentExtensions } from '@rocketflare/plugin-freeagent/contracts'
import {
  attachToExplanation,
  explainTransaction,
  type FreeAgentSyncListener,
  listUnexplainedTransactions,
} from '@rocketflare/plugin-freeagent/server'

const rematch: FreeAgentSyncListener = {
  id: 'receipts',
  async onSync(summary, ctx) {
    await ctx.enqueue({ type: 'receipts.match', payload: { tenantId: summary.tenantId } })
  },
}

// in a job:
const open = await listUnexplainedTransactions(ctx, tenantId, { from: '2026-04-06' })
const explanation = await explainTransaction(ctx, tenantId, {
  bankTransactionUrl: open[0].url,
  categoryUrl, // from freeagent_categories
  grossValue: open[0].unexplainedAmount, // signed like the transaction
  datedOn: open[0].datedOn,
  description: 'Train ticket',
})
await attachToExplanation(ctx, tenantId, explanation.url, {
  bytes, filename: 'receipt.pdf', contentType: 'application/pdf',
})

export const receiptsEngine = {
  // …
  extensions: freeagentExtensions({ syncListeners: [rematch] }),
}
```

Declare `requires: { plugins: ["freeagent"] }` in your `plugin.json`. Writes throw
`FreeAgentError`; branch on `err.code` (`needs_reconnect`, `rate_limited`, `validation`, …).

## Who sees what

Every member can see the FreeAgent page and the mirrored books, and their agent runs get the read
tools. Owners and admins connect, disconnect and sync, and only their runs are offered the two write
tools; each call still waits for a person to approve it.

## Where a new thing goes

- **A route**: a service in `src/services/requests.ts` that guards first, exported from
  `src/public.ts`; the handler goes in the scaffold's `api/routes.ts`.
- **A mirrored resource**: its table in `src/schema/`, its mapper in `services/mapping.ts`, its
  pass in `services/sync.ts`, written through `services/mirror.ts`.
- **A tool**: `src/tools/freeagent-tools.ts`, with its `egress` answer declared.
- **A cube**: `src/cubes/`, with an isolation case beside it.

## Rules you must not break

- The engine (`src/`) imports only the kit packages a plugin may import and itself: never the
  scaffold, never an app file.
- Tables, job types, events and routes are namespaced with the plugin's id.
- **Every FreeAgent call goes through `FreeAgentClient`** (`services/client.ts`): it sends
  `X-Api-Version: 2026-09-01`, refreshes tokens, waits out 429s (bounded), follows `Link`
  pagination and refuses any URL off the connection's API host. Never `fetch` FreeAgent directly.
- **`fetch` is injected.** Services take `deps` (default `freeagentHttp`); tests pass a fake, and
  route tests swap `freeagentHttp.fetch` for one test. No test reaches FreeAgent.
- **Tokens are sealed** (`sealSecret`) in `*_enc` columns, never returned, never logged, nor are
  approval codes. Log a `FreeAgentError.code`, not a body.
- **`invalid_grant` → `needs_reconnect`**, recorded on the row; the cron skips it, tools vanish.
- **Money is a decimal string** end to end (`numeric` columns, zod `decimalStringSchema`). Never
  `Number()` an amount.
- **Mirror rows are keyed `(tenant_id, url)`** and written only through `services/mirror.ts`
  (`upsertMirror`), by the sync and by every write; a write updates the row it touched.
- **The cron is a `perTenantTask`** (`services/scheduled.ts`): the kit calls it once per
  organisation, never where FreeAgent is turned off, and every query in it names that tenant.
- **The service API other plugins import is `./gated.ts`**, re-exported by `./server`: each
  function wrapped in `definePublic`, same signature, refusing while FreeAgent is off for the
  organisation. The plugin's own code calls the unwrapped `services/`.
- **Cubes are plain data** contributed under `analytics:*` keys: no import of analytics or
  drizzle-cube, inert without it.
- **Listeners** (`FreeAgentSyncListener`) are called after a successful sync; a throw is logged and
  does not fail the sync. They must be quick and idempotent.

## Known gaps

- One FreeAgent company per organisation; no accountancy-practice (multi-client) API.
- Polling only (FreeAgent has no webhooks): changes appear within the hour, or on Sync now. Hourly
  rather than faster because each tick reads Postgres, and a sub-hourly one keeps a Neon compute
  awake.
- The first sync mirrors about 400 days of transactions and explanations; older history is not
  fetched.
- A deleted contact, bill or invoice stays in the mirror (FreeAgent's `updated_since` does not
  report deletions). Explanations deleted in FreeAgent are reconciled through their transaction.
- No per-user rate-limit budgeting beyond the bounded 429 back-off; a very large first sync may
  span several queue retries.
- Disconnecting deletes the mirror as well as the tokens.
- The connection's activity row is written as the public actor: the callback request is
  unauthenticated, and the admin the signed state proved is the row's `userId`.

## Testing it

The engine's tests are in `tests/<project>/` and run in the plugin repository's CI; in an app they
run on request: `TEST_SEALED_PACKAGES=plugin-freeagent pnpm test`. The scaffold's tests run in the
app's gate. `pnpm --filter @rocketflare/plugin-freeagent typecheck` compiles the package alone.
