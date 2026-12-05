/**
 * `/api/connectors` — the organisation's connections (behind `authMiddleware` and the
 * `connectors` flag, like every plugin mount).
 *
 *   GET    /providers                   read Connector    — what installed provider plugins offer
 *   GET    /installations               read Connector    — status, counts, cursor progress
 *   POST   /installations               manage Connector  — start the admin-consent round trip
 *   DELETE /installations/:id           manage Connector  — disconnect and purge synced rows
 *   POST   /installations/:id/sync      manage Connector  — enqueue a sync now
 *   GET    /directory/users             manage Connector  — the synced directory (admins only)
 *   GET    /events?from=&to=            any member        — your own calendar; admins may widen
 *
 * **Thin**: each handler validates, calls ONE service in `../services/connections.ts` with the
 * request context whole and the RAW path id, and answers. It guards nothing itself — the action,
 * the id's shape, the tenant, the row's state, the activity and the nudge are the service's — so an
 * app that rewrites this file (it is scaffold: the plugin's manifest copies it into the app as an
 * example) cannot drop a check. It reaches the services through the plugin's entry for its
 * scaffold (`../public.ts`), never past it.
 *
 * The consent CALLBACK is not here: the provider redirects a browser to it with no guarantee of a
 * session cookie surviving the cross-site hop, so it lives on the public mount (`./hooks.ts`) and
 * trusts only the signed state this router minted.
 */

import type { RequestCtx } from '@rocketflare/kit-sdk/http'
import { createRouter, requestCtx, validate } from '@rocketflare/kit-sdk/http'
import {
  type CalendarEventListQuery,
  calendarEventListQuerySchema,
  directoryUserListQuerySchema,
  type StartInstallationRequest,
  type SyncInstallationRequest,
  startInstallationRequestSchema,
  syncInstallationRequestSchema,
} from '@rocketflare/plugin-connectors/contracts'
import {
  type DirectoryUserListQuery,
  disconnectInstallationAs,
  listCalendarEventsAs,
  listConnectorProvidersAs,
  listDirectoryUsersAs,
  listInstallationsAs,
  startInstallationAs,
  syncInstallationAs,
} from '@rocketflare/plugin-connectors/public'

export const connectorsRouter = createRouter()

connectorsRouter.get('/providers', c => c.json(listConnectorProvidersAs(requestCtx(c))))

connectorsRouter.get('/installations', async c => c.json(await listInstallationsAs(requestCtx(c))))

connectorsRouter.post(
  '/installations',
  validate('json', startInstallationRequestSchema),
  async c => {
    const ctx: RequestCtx = requestCtx(c)
    const body = ctx.valid<StartInstallationRequest>('json')
    return c.json(await startInstallationAs(ctx, body), 201)
  }
)

connectorsRouter.delete('/installations/:id', async c => {
  await disconnectInstallationAs(requestCtx(c), c.req.param('id'))
  return c.body(null, 204)
})

connectorsRouter.post(
  '/installations/:id/sync',
  validate('json', syncInstallationRequestSchema),
  async c => {
    const ctx: RequestCtx = requestCtx(c)
    const body = ctx.valid<SyncInstallationRequest>('json')
    return c.json(await syncInstallationAs(ctx, c.req.param('id'), body), 202)
  }
)

connectorsRouter.get(
  '/directory/users',
  validate('query', directoryUserListQuerySchema),
  async c => {
    const ctx: RequestCtx = requestCtx(c)
    return c.json(await listDirectoryUsersAs(ctx, ctx.valid<DirectoryUserListQuery>('query')))
  }
)

connectorsRouter.get('/events', validate('query', calendarEventListQuerySchema), async c => {
  const ctx: RequestCtx = requestCtx(c)
  return c.json(await listCalendarEventsAs(ctx, ctx.valid<CalendarEventListQuery>('query')))
})
