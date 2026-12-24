/**
 * `/api/connectors` — what is synced through the organisation's connection (behind `authMiddleware`
 * and the `connectors` flag, like every plugin mount).
 *
 *   GET    /connections                 read Connector    — state, counts, cursor progress
 *   POST   /connections/:id/sync        manage Connector  — enqueue a sync now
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
 * Connecting, reconnecting and removing the connection are not here: they are the kit's, in
 * Settings → Integrations, and the vendor's consent redirect lands on the kit's callback.
 */

import type { RequestCtx } from '@rocketflare/kit-sdk/http'
import { createRouter, requestCtx, validate } from '@rocketflare/kit-sdk/http'
import {
  type CalendarEventListQuery,
  calendarEventListQuerySchema,
  directoryUserListQuerySchema,
  type SyncConnectionRequest,
  syncConnectionRequestSchema,
} from '@rocketflare/plugin-connectors/contracts'
import {
  type DirectoryUserListQuery,
  listCalendarEventsAs,
  listConnectionsAs,
  listDirectoryUsersAs,
  syncConnectionAs,
} from '@rocketflare/plugin-connectors/public'

export const connectorsRouter = createRouter()

connectorsRouter.get('/connections', async c => c.json(await listConnectionsAs(requestCtx(c))))

connectorsRouter.post(
  '/connections/:id/sync',
  validate('json', syncConnectionRequestSchema),
  async c => {
    const ctx: RequestCtx = requestCtx(c)
    const body = ctx.valid<SyncConnectionRequest>('json')
    return c.json(await syncConnectionAs(ctx, c.req.param('id'), body), 202)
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
