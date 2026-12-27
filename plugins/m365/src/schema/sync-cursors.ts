/**
 * `m365_sync_cursors` — one per (kit connection, subject, resource): where the next sync starts.
 *
 * `integration_connection_id` is the kit's connection (composite foreign key, cascading); `subject` is
 * `'*'` for the organisation (users, groups) or the directory user's external id for one mailbox
 * (calendar), whose `directory_user_id` ends the cursor with the person.
 *
 * `cursor` is opaque provider state — a Graph `@odata.nextLink`/`@odata.deltaLink`,. `in_progress` says which: true means it is a PAGE link in
 * the middle of a pass, false means it is the delta token a finished pass left behind (or null:
 * never synced, or reset for a full resync).
 *
 * `claimed_until` is the concurrency control — a DB claim row, never an in-memory Map (the kit's
 * rule). A job claims its cursor with one conditional UPDATE, and a second job for the same cursor
 * (a double enqueue, a cron overlapping a "Sync now") sees the claim and acks without work. The
 * claim expires on its own, so a job that died mid-pass never wedges the cursor.
 *
 * `generation` counts FULL passes; `full_pass` says the current pass started from nothing, which
 * is what entitles its completion to sweep rows the pass did not see (see `directory.ts`).
 */

import {
  tenantIsolation,
  tenantRef,
  tenants,
  timestamps,
} from '@rocketflare/kit-sdk/schema-symbols'
import { boolean, integer, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core'
import { m365DirectoryUsers } from './directory'
import { connectionFk } from './kit-connection'

/** The subject of the organisation's own cursors: the directory itself, not a person. */
export const M365_ORGANISATION_SUBJECT = '*'

export const m365SyncCursors = pgTable(
  'm365_sync_cursors',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: tenantRef(tenants),
    integrationConnectionId: uuid('integration_connection_id').notNull(),
    /** `'*'` for the organisation; otherwise the directory user's external id (one mailbox). */
    subject: text('subject').notNull().default('*'),
    /** The mailbox's person; the cursor goes with the directory row. */
    directoryUserId: uuid('directory_user_id').references(() => m365DirectoryUsers.id, {
      onDelete: 'cascade',
    }),
    /** One of `M365_RESOURCES`. */
    resource: text('resource').notNull(),
    cursor: text('cursor'),
    inProgress: boolean('in_progress').notNull().default(false),
    generation: integer('generation').notNull().default(0),
    fullPass: boolean('full_pass').notNull().default(false),
    /** When the current delta chain began — a provider may cap how long one may live. */
    fullSyncAt: timestamp('full_sync_at', { withTimezone: true }),
    lastSyncedAt: timestamp('last_synced_at', { withTimezone: true }),
    itemsSynced: integer('items_synced').notNull().default(0),
    claimedUntil: timestamp('claimed_until', { withTimezone: true }),
    claimToken: uuid('claim_token'),
    lastError: text('last_error'),
    lastErrorAt: timestamp('last_error_at', { withTimezone: true }),
    ...timestamps(),
  },
  table => [
    uniqueIndex('m365_sync_cursors_conn_subject_idx').on(
      table.integrationConnectionId,
      table.subject,
      table.resource
    ),
    connectionFk('m365_sync_cursors_connection_fk', table),
    tenantIsolation('m365_sync_cursors'),
  ]
)

export type M365SyncCursorRow = typeof m365SyncCursors.$inferSelect
