/**
 * What `/api/m365` does, so its routes stay thin: each handler validates, calls ONE of these
 * with the request context whole and the RAW path id, and answers.
 *
 * Each takes `RequestCtx` WHOLE (never a `Pick` of it) and asserts its own action before it touches
 * a row, so a route rewritten in an app cannot drop the check. The order inside is the kit's: the
 * role first, then the id's shape, then the row, then its state — a 403 before a 404 never says an
 * connection exists. The body or query was validated by the route's `validate()` before any of
 * this runs, as it always was.
 *
 * The queries they call stay where they were (`./kit.ts`, `./events.ts`, `./engine.ts`):
 * plain `(db, tenantId, …)` functions a job, the cron and these share.
 */

import type { RequestCtx } from '@rocketflare/kit-sdk/http'
import { pageWindow } from '@rocketflare/kit-sdk/http'
import type { Database } from '@rocketflare/kit-sdk/types'
import { and, asc, count, eq } from 'drizzle-orm'
import {
  type CalendarEventListQuery,
  M365_CONNECTIONS_ENTITY,
  M365_SUBJECT,
  M365_SYNC_JOB,
  type SyncConnectionRequest,
} from '../contracts/index'
import { m365DirectoryUsers } from '../schema'
import { connectionCursorIds, ensureOrganisationCursors } from './cursors'
import { listEvents } from './events'
import { listConnections, loadConnection, SYNCABLE_STATES } from './kit'
import { syncProvider } from './provider'
import { reconcileConnection } from './reconcile'
import { toM365Connection } from './status'

/** The directory list's query, as `directoryUserListQuerySchema` parses it. */
export interface DirectoryUserListQuery {
  connectionId: string
  page: number
  pageSize: number
}

/** The organisation's directory connections: state, counts, cursor progress. */
export async function listConnectionsAs(ctx: RequestCtx) {
  ctx.guard('read', M365_SUBJECT)
  const rows = await listConnections(ctx, ctx.tenantId)
  return { items: await Promise.all(rows.map(row => toM365Connection(ctx.db, row))) }
}

/**
 * "Sync now": enqueue the connection's cursors (one resource, or all), making them first if the
 * connection has none yet. Answers how many were queued. The connection itself (connecting,
 * reconnecting, removing) is the kit's, in Settings → Integrations.
 */
export async function syncConnectionAs(
  ctx: RequestCtx,
  rawId: string,
  body: SyncConnectionRequest
): Promise<{ queued: number }> {
  ctx.guard('manage', M365_SUBJECT)
  const id = connectionId(ctx, rawId)
  const loaded = await loadConnection(ctx.db, ctx.tenantId, id)
  const provider = syncProvider()
  if (loaded?.connection.integrationId !== provider.id) ctx.notFound('Connection not found')
  if (!(SYNCABLE_STATES as readonly string[]).includes(loaded.connection.state)) {
    ctx.conflict('Reconnect it in Settings → Integrations before syncing', 'connection_unusable')
  }
  await ensureOrganisationCursors(ctx.db, ctx.tenantId, id, ['users', 'groups'])
  await reconcileConnection(ctx.db, ctx.tenantId, id, provider)
  const ids = await connectionCursorIds(ctx.db, ctx.tenantId, id, body.resource)
  if (ids.length > 0) {
    await ctx.enqueueMany(
      ids.map(cursorId => ({
        type: M365_SYNC_JOB,
        payload: { tenantId: ctx.tenantId, cursorId },
      }))
    )
  }
  ctx.nudge(M365_CONNECTIONS_ENTITY)
  return { queued: ids.length }
}

/** A page of the synced directory, admins only, by display name then id. */
export async function listDirectoryUsersAs(ctx: RequestCtx, query: DirectoryUserListQuery) {
  ctx.guard('manage', M365_SUBJECT)
  const { items, total } = await listDirectoryUsers(ctx.db, ctx.tenantId, query)
  return ctx.page(items, total, query)
}

/**
 * The reader's calendar. Needs no grant: every member reads their OWN events; `manage Microsoft365`
 * may widen to the organisation or name another person (`./events.ts` applies the rule).
 */
export async function listCalendarEventsAs(ctx: RequestCtx, query: CalendarEventListQuery) {
  return listEvents(
    ctx.db,
    {
      tenantId: ctx.tenantId,
      userId: ctx.userId,
      mayReadAll: ctx.can('manage', M365_SUBJECT),
    },
    query
  )
}

// ---- The query -------------------------------------------------------------------------------

/** One connection's synced people, a page of them, and how many there are in all. */
export async function listDirectoryUsers(
  db: Database,
  tenantId: string,
  query: DirectoryUserListQuery
) {
  const where = and(
    eq(m365DirectoryUsers.tenantId, tenantId),
    eq(m365DirectoryUsers.integrationConnectionId, query.connectionId)
  )
  const { limit, offset } = pageWindow(query)
  const rows = await db
    .select()
    .from(m365DirectoryUsers)
    .where(where)
    .orderBy(asc(m365DirectoryUsers.displayName), asc(m365DirectoryUsers.id))
    .limit(limit)
    .offset(offset)
  const [total] = await db.select({ n: count() }).from(m365DirectoryUsers).where(where)
  return {
    items: rows.map(r => ({
      id: r.id,
      externalId: r.externalId,
      email: r.email,
      displayName: r.displayName,
      jobTitle: r.jobTitle,
      accountEnabled: r.accountEnabled,
      matchedUserId: r.matchedUserId,
      deletedAt: r.deletedAt,
    })),
    total: Number(total?.n ?? 0),
  }
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * A raw path id that must be a UUID: anything else is the kit's own 404 for a `:id` (what
 * `ctx.uuid('id')` answers), never a database error — and checked AFTER the role, so a caller who
 * may not manage the sync learns nothing from the shape of an id.
 */
function connectionId(ctx: RequestCtx, rawId: string): string {
  if (!UUID_RE.test(rawId)) ctx.notFound('Not found: id')
  return rawId
}
