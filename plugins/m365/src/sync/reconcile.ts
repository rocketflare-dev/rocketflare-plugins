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
import {
  M365_ORGANISATION_SUBJECT,
  m365CalendarEvents,
  m365DirectoryUsers,
  m365SyncCursors,
} from '../schema'
import type { ConnectorProvider } from './provider-contract'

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
    eq(m365DirectoryUsers.tenantId, tenantId),
    eq(m365DirectoryUsers.integrationConnectionId, connectionId)
  )
  // 1. Match live directory rows to members of THIS organisation by lower-cased email.
  await db
    .update(m365DirectoryUsers)
    .set({
      matchedUserId: sql`(
        select ${users.id} from ${users}
        join ${tenantUsers} on ${tenantUsers.userId} = ${users.id}
          and ${tenantUsers.tenantId} = ${tenantId}
        where lower(${users.email}) = ${m365DirectoryUsers.email}
        limit 1
      )`,
    })
    .where(and(inScope, isNull(m365DirectoryUsers.deletedAt)))
  await db
    .update(m365DirectoryUsers)
    .set({ matchedUserId: null })
    .where(and(inScope, sql`${m365DirectoryUsers.deletedAt} is not null`))
  const [{ matched } = { matched: 0 }] = await db
    .select({ matched: sql<number>`count(*)::int` })
    .from(m365DirectoryUsers)
    .where(and(inScope, sql`${m365DirectoryUsers.matchedUserId} is not null`))

  // 2. Mailboxes that no longer qualify go, taking their cursor and events with them.
  const eligible = sql`(
    ${m365DirectoryUsers.deletedAt} is null
    and ${m365DirectoryUsers.accountEnabled}
    and ${m365DirectoryUsers.matchedUserId} is not null
  )`
  const stillQualifies = sql`exists (
    select 1 from ${m365DirectoryUsers}
    where ${m365DirectoryUsers.id} = ${m365SyncCursors.directoryUserId}
      and ${m365DirectoryUsers.tenantId} = ${tenantId}
      and ${eligible}
  )`
  await db.delete(m365CalendarEvents).where(
    and(
      eq(m365CalendarEvents.tenantId, tenantId),
      eq(m365CalendarEvents.integrationConnectionId, connectionId),
      sql`not exists (
        select 1 from ${m365DirectoryUsers}
        where ${m365DirectoryUsers.id} = ${m365CalendarEvents.directoryUserId}
          and ${m365DirectoryUsers.tenantId} = ${tenantId}
          and ${eligible}
      )`
    )
  )
  await db
    .delete(m365SyncCursors)
    .where(
      and(
        eq(m365SyncCursors.tenantId, tenantId),
        eq(m365SyncCursors.integrationConnectionId, connectionId),
        sql`${m365SyncCursors.subject} <> ${M365_ORGANISATION_SUBJECT}`,
        sql`not ${stillQualifies}`
      )
    )
  if (!provider.calendar) return { matched: Number(matched), newCursorIds: [] }

  // 3. Every qualifying mailbox has a calendar cursor.
  const people = await db
    .select({ id: m365DirectoryUsers.id, externalId: m365DirectoryUsers.externalId })
    .from(m365DirectoryUsers)
    .where(and(inScope, eligible))
  const created =
    people.length === 0
      ? []
      : await db
          .insert(m365SyncCursors)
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
          .returning({ id: m365SyncCursors.id })

  // 4. A mailbox whose owner changed (their directory email now names another member) re-homes
  //    its events, so they are never visible to the previous owner.
  await db
    .update(m365CalendarEvents)
    .set({
      ownerUserId: sql`(
        select ${m365DirectoryUsers.matchedUserId}
        from ${m365DirectoryUsers}
        where ${m365DirectoryUsers.id} = ${m365CalendarEvents.directoryUserId}
      )`,
    })
    .where(
      and(
        eq(m365CalendarEvents.tenantId, tenantId),
        eq(m365CalendarEvents.integrationConnectionId, connectionId),
        sql`exists (
          select 1 from ${m365DirectoryUsers}
          where ${m365DirectoryUsers.id} = ${m365CalendarEvents.directoryUserId}
            and ${m365DirectoryUsers.matchedUserId}
              is distinct from ${m365CalendarEvents.ownerUserId}
        )`
      )
    )
  return { matched: Number(matched), newCursorIds: created.map(c => c.id) }
}
