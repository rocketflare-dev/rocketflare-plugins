/**
 * The status view of a connection: its counts and its cursors' progress, built from this plugin's
 * tables and the kit's connection row. Never a credential.
 */
import type { Database } from '@rocketflare/kit-sdk/types'
import { and, count, eq, isNotNull, isNull, sql } from 'drizzle-orm'
import type { ConnectorConnection, ConnectorResource, SyncCursorStatus } from '../contracts/index'
import {
  connectorsCalendarEvents,
  connectorsDirectoryGroups,
  connectorsDirectoryUsers,
  connectorsSyncCursors,
} from '../schema'
import type { LoadedConnection } from './kit'

async function countsFor(db: Database, tenantId: string, connectionId: string) {
  const [users] = await db
    .select({
      total: count(),
      matched: sql<number>`count(${connectorsDirectoryUsers.matchedUserId})::int`,
    })
    .from(connectorsDirectoryUsers)
    .where(
      and(
        eq(connectorsDirectoryUsers.tenantId, tenantId),
        eq(connectorsDirectoryUsers.integrationConnectionId, connectionId),
        isNull(connectorsDirectoryUsers.deletedAt)
      )
    )
  const [groups] = await db
    .select({ total: count() })
    .from(connectorsDirectoryGroups)
    .where(
      and(
        eq(connectorsDirectoryGroups.tenantId, tenantId),
        eq(connectorsDirectoryGroups.integrationConnectionId, connectionId),
        isNull(connectorsDirectoryGroups.deletedAt)
      )
    )
  const [mailboxes] = await db
    .select({ total: count() })
    .from(connectorsSyncCursors)
    .where(
      and(
        eq(connectorsSyncCursors.tenantId, tenantId),
        eq(connectorsSyncCursors.integrationConnectionId, connectionId),
        isNotNull(connectorsSyncCursors.directoryUserId)
      )
    )
  const [events] = await db
    .select({ total: count() })
    .from(connectorsCalendarEvents)
    .where(
      and(
        eq(connectorsCalendarEvents.tenantId, tenantId),
        eq(connectorsCalendarEvents.integrationConnectionId, connectionId)
      )
    )
  return {
    users: Number(users?.total ?? 0),
    matchedUsers: Number(users?.matched ?? 0),
    groups: Number(groups?.total ?? 0),
    mailboxes: Number(mailboxes?.total ?? 0),
    events: Number(events?.total ?? 0),
  }
}

async function cursorStatusFor(
  db: Database,
  tenantId: string,
  connectionId: string
): Promise<SyncCursorStatus[]> {
  const rows = await db
    .select({
      resource: connectorsSyncCursors.resource,
      count: count(),
      backfilling: sql<number>`count(*) filter (where ${connectorsSyncCursors.inProgress} or ${connectorsSyncCursors.lastSyncedAt} is null)::int`,
      lastSyncedAt: sql<Date | null>`max(${connectorsSyncCursors.lastSyncedAt})`,
      failing: sql<number>`count(${connectorsSyncCursors.lastError})::int`,
      lastError: sql<
        string | null
      >`(array_agg(${connectorsSyncCursors.lastError} order by ${connectorsSyncCursors.lastErrorAt} desc nulls last))[1]`,
    })
    .from(connectorsSyncCursors)
    .where(
      and(
        eq(connectorsSyncCursors.tenantId, tenantId),
        eq(connectorsSyncCursors.integrationConnectionId, connectionId)
      )
    )
    .groupBy(connectorsSyncCursors.resource)
    .orderBy(connectorsSyncCursors.resource)
  return rows.map(r => ({
    resource: r.resource as ConnectorResource,
    count: Number(r.count),
    backfilling: Number(r.backfilling),
    lastSyncedAt: r.lastSyncedAt ? new Date(r.lastSyncedAt) : null,
    failing: Number(r.failing),
    lastError: r.lastError,
  }))
}

/** The public shape of one connection. */
export async function toConnectorConnection(
  db: Database,
  { connection, installation }: LoadedConnection
): Promise<ConnectorConnection> {
  return {
    id: connection.id,
    provider: connection.integrationId,
    label: connection.label,
    state: connection.state,
    externalTenantId: installation.externalTenantId,
    grantedScopes: connection.scopes,
    problem: connection.lastProblem?.message ?? null,
    counts: await countsFor(db, connection.tenantId, connection.id),
    cursors: await cursorStatusFor(db, connection.tenantId, connection.id),
    createdAt: connection.createdAt,
    updatedAt: connection.updatedAt,
  }
}
