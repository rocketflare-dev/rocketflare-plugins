/**
 * The status view of a connection: its counts and its cursors' progress, built from this plugin's
 * tables and the kit's connection row. Never a credential.
 */
import type { Database } from '@rocketflare/kit-sdk/types'
import { and, count, eq, isNotNull, isNull, sql } from 'drizzle-orm'
import type { M365Connection, M365Resource, SyncCursorStatus } from '../contracts/index'
import {
  m365CalendarEvents,
  m365DirectoryGroups,
  m365DirectoryUsers,
  m365SyncCursors,
} from '../schema'
import type { LoadedConnection } from './kit'

async function countsFor(db: Database, tenantId: string, connectionId: string) {
  const [users] = await db
    .select({
      total: count(),
      matched: sql<number>`count(${m365DirectoryUsers.matchedUserId})::int`,
    })
    .from(m365DirectoryUsers)
    .where(
      and(
        eq(m365DirectoryUsers.tenantId, tenantId),
        eq(m365DirectoryUsers.integrationConnectionId, connectionId),
        isNull(m365DirectoryUsers.deletedAt)
      )
    )
  const [groups] = await db
    .select({ total: count() })
    .from(m365DirectoryGroups)
    .where(
      and(
        eq(m365DirectoryGroups.tenantId, tenantId),
        eq(m365DirectoryGroups.integrationConnectionId, connectionId),
        isNull(m365DirectoryGroups.deletedAt)
      )
    )
  const [mailboxes] = await db
    .select({ total: count() })
    .from(m365SyncCursors)
    .where(
      and(
        eq(m365SyncCursors.tenantId, tenantId),
        eq(m365SyncCursors.integrationConnectionId, connectionId),
        isNotNull(m365SyncCursors.directoryUserId)
      )
    )
  const [events] = await db
    .select({ total: count() })
    .from(m365CalendarEvents)
    .where(
      and(
        eq(m365CalendarEvents.tenantId, tenantId),
        eq(m365CalendarEvents.integrationConnectionId, connectionId)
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
      resource: m365SyncCursors.resource,
      count: count(),
      backfilling: sql<number>`count(*) filter (where ${m365SyncCursors.inProgress} or ${m365SyncCursors.lastSyncedAt} is null)::int`,
      lastSyncedAt: sql<Date | null>`max(${m365SyncCursors.lastSyncedAt})`,
      failing: sql<number>`count(${m365SyncCursors.lastError})::int`,
      lastError: sql<
        string | null
      >`(array_agg(${m365SyncCursors.lastError} order by ${m365SyncCursors.lastErrorAt} desc nulls last))[1]`,
    })
    .from(m365SyncCursors)
    .where(
      and(
        eq(m365SyncCursors.tenantId, tenantId),
        eq(m365SyncCursors.integrationConnectionId, connectionId)
      )
    )
    .groupBy(m365SyncCursors.resource)
    .orderBy(m365SyncCursors.resource)
  return rows.map(r => ({
    resource: r.resource as M365Resource,
    count: Number(r.count),
    backfilling: Number(r.backfilling),
    lastSyncedAt: r.lastSyncedAt ? new Date(r.lastSyncedAt) : null,
    failing: Number(r.failing),
    lastError: r.lastError,
  }))
}

/** The public shape of one connection. */
export async function toM365Connection(
  db: Database,
  { connection, installation }: LoadedConnection
): Promise<M365Connection> {
  return {
    id: connection.id,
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
