/**
 * Reconciling the synced directory with this organisation's MEMBERS — the step that decides whose
 * calendar is synced at all.
 *
 * **Only a directory person who is a member of this organisation is synced beyond the directory.**
 * An org-wide grant could read every mailbox in the customer tenant, and "could" is not a reason
 * to: someone who has never joined the app has no one here to show their calendar to, and copying
 * it anyway would be holding data for nobody. So a mailbox cursor exists exactly while its
 * directory row is live, enabled and matched (lower-cased email) to a member — created when that
 * becomes true, deleted (with its events) when it stops being true.
 *
 * Runs after every users pass and on every cron tick, so a person who joins the app is picked up
 * within one tick without a directory change having to happen first.
 */

import { tenantUsers, users } from '@rocketflare/kit-sdk/schema-symbols'
import type { Database } from '@rocketflare/kit-sdk/types'
import { and, eq, isNull, sql } from 'drizzle-orm'
import type { ConnectorProvider } from '../providers'
import {
  CONNECTORS_ORGANISATION_SUBJECT,
  connectorsCalendarEvents,
  connectorsDirectoryUsers,
  connectorsSyncCursors,
} from '../schema'

export interface ReconcileResult {
  matched: number
  /** Calendar cursors that have never run — the caller enqueues these at once. */
  newCursorIds: string[]
}

export async function reconcileConnection(
  db: Database,
  tenantId: string,
  connectionId: string,
  provider: ConnectorProvider
): Promise<ReconcileResult> {
  const inScope = and(
    eq(connectorsDirectoryUsers.tenantId, tenantId),
    eq(connectorsDirectoryUsers.integrationConnectionId, connectionId)
  )
  // 1. Match live directory rows to members of THIS organisation by lower-cased email.
  await db
    .update(connectorsDirectoryUsers)
    .set({
      matchedUserId: sql`(
        select ${users.id} from ${users}
        join ${tenantUsers} on ${tenantUsers.userId} = ${users.id}
          and ${tenantUsers.tenantId} = ${tenantId}
        where lower(${users.email}) = ${connectorsDirectoryUsers.email}
        limit 1
      )`,
    })
    .where(and(inScope, isNull(connectorsDirectoryUsers.deletedAt)))
  await db
    .update(connectorsDirectoryUsers)
    .set({ matchedUserId: null })
    .where(and(inScope, sql`${connectorsDirectoryUsers.deletedAt} is not null`))
  const [{ matched } = { matched: 0 }] = await db
    .select({ matched: sql<number>`count(*)::int` })
    .from(connectorsDirectoryUsers)
    .where(and(inScope, sql`${connectorsDirectoryUsers.matchedUserId} is not null`))

  // 2. Mailboxes that no longer qualify go, taking their cursor and events with them.
  const eligible = sql`(
    ${connectorsDirectoryUsers.deletedAt} is null
    and ${connectorsDirectoryUsers.accountEnabled}
    and ${connectorsDirectoryUsers.matchedUserId} is not null
  )`
  const stillQualifies = sql`exists (
    select 1 from ${connectorsDirectoryUsers}
    where ${connectorsDirectoryUsers.id} = ${connectorsSyncCursors.directoryUserId}
      and ${connectorsDirectoryUsers.tenantId} = ${tenantId}
      and ${eligible}
  )`
  await db.delete(connectorsCalendarEvents).where(
    and(
      eq(connectorsCalendarEvents.tenantId, tenantId),
      eq(connectorsCalendarEvents.integrationConnectionId, connectionId),
      sql`not exists (
        select 1 from ${connectorsDirectoryUsers}
        where ${connectorsDirectoryUsers.id} = ${connectorsCalendarEvents.directoryUserId}
          and ${connectorsDirectoryUsers.tenantId} = ${tenantId}
          and ${eligible}
      )`
    )
  )
  await db
    .delete(connectorsSyncCursors)
    .where(
      and(
        eq(connectorsSyncCursors.tenantId, tenantId),
        eq(connectorsSyncCursors.integrationConnectionId, connectionId),
        sql`${connectorsSyncCursors.subject} <> ${CONNECTORS_ORGANISATION_SUBJECT}`,
        sql`not ${stillQualifies}`
      )
    )
  if (!provider.calendar) return { matched: Number(matched), newCursorIds: [] }

  // 3. Every qualifying mailbox has a calendar cursor.
  const people = await db
    .select({ id: connectorsDirectoryUsers.id, externalId: connectorsDirectoryUsers.externalId })
    .from(connectorsDirectoryUsers)
    .where(and(inScope, eligible))
  const created =
    people.length === 0
      ? []
      : await db
          .insert(connectorsSyncCursors)
          .values(
            people.map(p => ({
              tenantId,
              integrationConnectionId: connectionId,
              subject: p.externalId,
              directoryUserId: p.id,
              resource: 'calendar',
            }))
          )
          .onConflictDoNothing()
          .returning({ id: connectorsSyncCursors.id })

  // 4. A mailbox whose owner changed (their directory email now names another member) re-homes
  //    its events, so they are never visible to the previous owner.
  await db
    .update(connectorsCalendarEvents)
    .set({
      ownerUserId: sql`(
        select ${connectorsDirectoryUsers.matchedUserId}
        from ${connectorsDirectoryUsers}
        where ${connectorsDirectoryUsers.id} = ${connectorsCalendarEvents.directoryUserId}
      )`,
    })
    .where(
      and(
        eq(connectorsCalendarEvents.tenantId, tenantId),
        eq(connectorsCalendarEvents.integrationConnectionId, connectionId),
        sql`exists (
          select 1 from ${connectorsDirectoryUsers}
          where ${connectorsDirectoryUsers.id} = ${connectorsCalendarEvents.directoryUserId}
            and ${connectorsDirectoryUsers.matchedUserId}
              is distinct from ${connectorsCalendarEvents.ownerUserId}
        )`
      )
    )
  return { matched: Number(matched), newCursorIds: created.map(c => c.id) }
}
