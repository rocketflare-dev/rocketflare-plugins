/**
 * The sync cursors of a kit connection: the organisation's own (users, groups) and one calendar
 * cursor per qualifying mailbox (`reconcile.ts`). Created lazily and idempotently: the first sync
 * `onConnected` enqueues (`startConnection`), the hourly tick and "Sync now" each make sure the cursors exist
 * before they use them.
 */
import type { Database } from '@rocketflare/kit-sdk/types'
import { and, eq } from 'drizzle-orm'
import type { ConnectorResource } from '../contracts/index'
import { CONNECTORS_ORGANISATION_SUBJECT, connectorsSyncCursors } from '../schema'

/** The organisation's own cursors exist for these resources; answer the ids of every one. */
export async function ensureOrganisationCursors(
  db: Database,
  tenantId: string,
  connectionId: string,
  resources: readonly ConnectorResource[]
): Promise<string[]> {
  if (resources.length === 0) return []
  await db
    .insert(connectorsSyncCursors)
    .values(
      resources.map(resource => ({
        tenantId,
        integrationConnectionId: connectionId,
        subject: CONNECTORS_ORGANISATION_SUBJECT,
        resource,
      }))
    )
    .onConflictDoNothing()
  const rows = await db
    .select({ id: connectorsSyncCursors.id, resource: connectorsSyncCursors.resource })
    .from(connectorsSyncCursors)
    .where(
      and(
        eq(connectorsSyncCursors.tenantId, tenantId),
        eq(connectorsSyncCursors.integrationConnectionId, connectionId),
        eq(connectorsSyncCursors.subject, CONNECTORS_ORGANISATION_SUBJECT)
      )
    )
  return rows.filter(r => (resources as readonly string[]).includes(r.resource)).map(r => r.id)
}

/** Every cursor of a connection (optionally one resource) — what "Sync now" enqueues. */
export async function connectionCursorIds(
  db: Database,
  tenantId: string,
  connectionId: string,
  resource?: string
): Promise<string[]> {
  const rows = await db
    .select({ id: connectorsSyncCursors.id })
    .from(connectorsSyncCursors)
    .where(
      and(
        eq(connectorsSyncCursors.tenantId, tenantId),
        eq(connectorsSyncCursors.integrationConnectionId, connectionId),
        resource ? eq(connectorsSyncCursors.resource, resource) : undefined
      )
    )
  return rows.map(r => r.id)
}
