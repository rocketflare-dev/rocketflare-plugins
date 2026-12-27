/**
 * The synced directory: `m365_directory_users`, `m365_directory_groups` and
 * `m365_group_members`. All three belong to a kit connection (`integration_connection_id`,
 * a composite foreign key `(tenant_id, integration_connection_id)` that cascades), so removing the
 * connection in Settings → Integrations leaves nothing behind.
 *
 * `matched_user_id` links a directory person to a MEMBER of this organisation by lower-cased email
 * — never to an arbitrary user row: a person who is in the customer's directory but has never
 * joined the app matches nobody, and nobody's calendar is synced until they do.
 *
 * `sync_generation` is how a full resync removes what disappeared while a delta token was expired:
 * every row written during a pass carries the pass's generation, and when a FULL pass completes,
 * rows from an older generation are marked deleted. Memberships carry it for the same reason.
 * Removals seen in a delta are applied directly and need no generation.
 */

import {
  tenantIsolation,
  tenantRef,
  tenants,
  timestamps,
  users,
} from '@rocketflare/kit-sdk/schema-symbols'
import { sql } from 'drizzle-orm'
import {
  boolean,
  index,
  integer,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core'
import { connectionFk } from './kit-connection'

export const m365DirectoryUsers = pgTable(
  'm365_directory_users',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: tenantRef(tenants),
    /** The kit connection (Settings → Integrations) this was synced through. */
    integrationConnectionId: uuid('integration_connection_id').notNull(),
    /** The provider's immutable id (an Entra object id). Never the email. */
    externalId: text('external_id').notNull(),
    /** Lower-cased on write; the address matching and impersonation read. */
    email: text('email'),
    displayName: text('display_name'),
    jobTitle: text('job_title'),
    accountEnabled: boolean('account_enabled').notNull().default(true),
    matchedUserId: uuid('matched_user_id').references(() => users.id, { onDelete: 'set null' }),
    syncGeneration: integer('sync_generation').notNull().default(0),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    ...timestamps(),
  },
  table => [
    uniqueIndex('m365_directory_users_conn_ext_idx').on(
      table.integrationConnectionId,
      table.externalId
    ),
    connectionFk('m365_directory_users_connection_fk', table),
    index('m365_directory_users_email_idx').on(table.tenantId, sql`lower(${table.email})`),
    tenantIsolation('m365_directory_users'),
  ]
)

export const m365DirectoryGroups = pgTable(
  'm365_directory_groups',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: tenantRef(tenants),
    /** The kit connection (Settings → Integrations) this was synced through. */
    integrationConnectionId: uuid('integration_connection_id').notNull(),
    externalId: text('external_id').notNull(),
    displayName: text('display_name'),
    email: text('email'),
    description: text('description'),
    syncGeneration: integer('sync_generation').notNull().default(0),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    ...timestamps(),
  },
  table => [
    uniqueIndex('m365_directory_groups_conn_ext_idx').on(
      table.integrationConnectionId,
      table.externalId
    ),
    connectionFk('m365_directory_groups_connection_fk', table),
    tenantIsolation('m365_directory_groups'),
  ]
)

/**
 * Membership by EXTERNAL ids on both sides, so a member can arrive before (or without) the user row
 * it names — delta streams for users and groups are independent and interleave freely.
 */
export const m365GroupMembers = pgTable(
  'm365_group_members',
  {
    tenantId: tenantRef(tenants),
    /** The kit connection (Settings → Integrations) this was synced through. */
    integrationConnectionId: uuid('integration_connection_id').notNull(),
    groupExternalId: text('group_external_id').notNull(),
    userExternalId: text('user_external_id').notNull(),
    syncGeneration: integer('sync_generation').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  table => [
    primaryKey({
      columns: [table.integrationConnectionId, table.groupExternalId, table.userExternalId],
    }),
    connectionFk('m365_group_members_connection_fk', table),
    tenantIsolation('m365_group_members'),
  ]
)

export type M365DirectoryUserRow = typeof m365DirectoryUsers.$inferSelect
export type M365DirectoryGroupRow = typeof m365DirectoryGroups.$inferSelect
