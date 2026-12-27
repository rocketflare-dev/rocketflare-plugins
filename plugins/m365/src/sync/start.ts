/**
 * The first sync of a new connection. A provider's `onConnected` hands it to the queue
 * (`startFirstSync`, ids only: the organisation is the hook's own, the connection is the one just
 * made); the job then makes the connection's cursors and enqueues one job per cursor, the way "Sync
 * now" does. Without it the first sync would wait for the next hourly tick.
 */
import type { EventCtx } from '@rocketflare/kit-sdk/emit'
import type { IntegrationConnectedContext } from '@rocketflare/kit-sdk/integrations'
import type { JobCtx } from '@rocketflare/kit-sdk/jobs'
import { and, eq } from 'drizzle-orm'
import { M365_FLAG, M365_SYNC_JOB, type M365Resource } from '../contracts/index'
import { M365_ORGANISATION_SUBJECT, m365SyncCursors } from '../schema'
import { connectionCursorIds, ensureOrganisationCursors } from './cursors'
import { runSync, type SyncOutcome } from './engine'
import { loadConnection, SYNCABLE_STATES } from './kit'
import { syncProvider } from './provider'
import { reconcileConnection } from './reconcile'

/**
 * For a provider's `onConnected`: queue the connection's first sync. The kit binds the payload's
 * `tenantId` to the connection's organisation whatever is passed here.
 */
export async function startFirstSync(
  ctx: Pick<IntegrationConnectedContext, 'enqueue' | 'tenantId'>,
  connection: { id: string }
): Promise<void> {
  await ctx.enqueue({
    type: M365_SYNC_JOB,
    payload: { tenantId: ctx.tenantId, connectionId: connection.id },
  })
}

/** Make the connection's cursors and enqueue each; answers how many. A gone or unusable connection answers 0. */
export async function startConnection(
  ctx: Pick<JobCtx, 'db' | 'enqueueMany'>,
  payload: { tenantId: string; connectionId: string }
): Promise<number> {
  const { tenantId, connectionId } = payload
  const loaded = await loadConnection(ctx.db, tenantId, connectionId)
  const provider = syncProvider()
  if (loaded?.connection.integrationId !== provider.id) return 0
  if (!(SYNCABLE_STATES as readonly string[]).includes(loaded.connection.state)) return 0
  await ensureOrganisationCursors(ctx.db, tenantId, connectionId, ['users', 'groups'])
  await reconcileConnection(ctx.db, tenantId, connectionId, provider)
  const ids = await connectionCursorIds(ctx.db, tenantId, connectionId)
  if (ids.length > 0) {
    await ctx.enqueueMany(
      ids.map(cursorId => ({ type: M365_SYNC_JOB, payload: { tenantId, cursorId } }))
    )
  }
  return ids.length
}

/**
 * For a provider's change notification (a webhook it declared, `m365`'s Graph notifications): the
 * vendor says something changed, so advance that connection's cursor for `resource` now instead of at
 * the next hourly tick. For `calendar`, `mailbox` is the mailbox's external id (the cursor's `subject`). Ids only; the job
 * finds no cursor (a mailbox that is not synced, a connection since removed) and does nothing.
 * The hourly sync stays the fallback: a notification lost, or one that lands while that cursor is
 * mid-pass, is caught by it.
 */
export async function requestSync(
  ctx: Pick<EventCtx, 'enqueue' | 'tenantId'>,
  change: { connectionId: string; resource: M365Resource; mailbox?: string }
): Promise<void> {
  await ctx.enqueue({
    type: M365_SYNC_JOB,
    payload: {
      tenantId: ctx.tenantId,
      connectionId: change.connectionId,
      resource: change.resource,
      ...(change.mailbox ? { mailbox: change.mailbox } : {}),
    },
  })
}

/** The job behind `requestSync`: find the cursor under the organisation and advance it. */
export async function syncChanged(
  ctx: Pick<JobCtx, 'db' | 'config' | 'logger' | 'enqueue' | 'units' | 'integrations' | 'features'>,
  payload: { tenantId: string; connectionId: string; resource: M365Resource; mailbox?: string }
): Promise<SyncOutcome | { kind: 'skipped'; reason: string }> {
  const { tenantId, connectionId, resource } = payload
  if (!(await ctx.features(tenantId)).includes(M365_FLAG)) {
    return { kind: 'skipped', reason: 'the directory sync is off for this organisation' }
  }
  const [cursor] = await ctx.db
    .select({ id: m365SyncCursors.id })
    .from(m365SyncCursors)
    .where(
      and(
        eq(m365SyncCursors.tenantId, tenantId),
        eq(m365SyncCursors.integrationConnectionId, connectionId),
        eq(m365SyncCursors.resource, resource),
        eq(m365SyncCursors.subject, payload.mailbox ?? M365_ORGANISATION_SUBJECT)
      )
    )
    .limit(1)
  if (!cursor) return { kind: 'skipped', reason: 'no such cursor (not synced here)' }
  return runSync(ctx, { tenantId, cursorId: cursor.id })
}
