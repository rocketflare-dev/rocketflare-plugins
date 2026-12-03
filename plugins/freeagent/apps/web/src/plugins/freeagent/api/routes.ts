/**
 * `/api/freeagent` — the authenticated mount: status, connect, disconnect, sync now, and the two
 * mirror lists the FreeAgent page shows (unexplained transactions, recent invoices).
 *
 * **Thin**: each handler validates, calls ONE service in `../services/requests.ts` with the request
 * context whole, and answers. It guards nothing itself — the action, the tenant, the connection's
 * state, the activity and the nudges are the service's — so an app that rewrites this file (it is
 * scaffold: the plugin's manifest copies it into the app as an example) cannot drop a check. It
 * reaches the services through the plugin's entry for its scaffold (`../entry.ts`), never past it.
 *
 * Connecting is a browser round trip through FreeAgent: `POST /connect` answers the approve URL
 * with a SIGNED state naming this tenant and this admin, and the public callback (`./hooks.ts`)
 * trusts nothing but that state. Nothing here reaches FreeAgent itself except through the queued
 * sync.
 */
import {
  type FreeAgentInvoiceListQuery,
  type FreeAgentTransactionListQuery,
  freeagentInvoiceListQuerySchema,
  freeagentTransactionListQuerySchema,
} from '@rocketflare/shared/plugins/freeagent/index'
import type { RequestCtx } from '@/plugins/api'
import { createRouter, requestCtx, validate } from '@/plugins/api'
import {
  disconnectAs,
  freeagentStatusAs,
  listInvoicesAs,
  listTransactionsAs,
  requestSyncAs,
  startConnectAs,
} from '../entry'

export const freeagentRouter = createRouter()

freeagentRouter.get('/status', async c => c.json(await freeagentStatusAs(requestCtx(c))))

freeagentRouter.post('/connect', async c => c.json(await startConnectAs(requestCtx(c))))

freeagentRouter.delete('/connection', async c => {
  await disconnectAs(requestCtx(c))
  return c.body(null, 204)
})

// The body is optional (the CLI and the page send none), so the service parses it, not validate().
freeagentRouter.post('/sync', async c => {
  const ctx: RequestCtx = requestCtx(c)
  return c.json(await requestSyncAs(ctx, await c.req.text()), 202)
})

freeagentRouter.get(
  '/transactions',
  validate('query', freeagentTransactionListQuerySchema),
  async c => {
    const ctx: RequestCtx = requestCtx(c)
    return c.json(await listTransactionsAs(ctx, ctx.valid<FreeAgentTransactionListQuery>('query')))
  }
)

freeagentRouter.get('/invoices', validate('query', freeagentInvoiceListQuerySchema), async c => {
  const ctx: RequestCtx = requestCtx(c)
  return c.json(await listInvoicesAs(ctx, ctx.valid<FreeAgentInvoiceListQuery>('query')))
})
