/**
 * The inbox plugin's tables (D31). Kit conventions throughout: `tenantRef()` first, `timestamps()`,
 * every index led by `tenant_id`, `tenantIsolation()` on each table.
 *
 * - `inbox_settings` — one row per organisation: the local part it receives on (UNIQUE across
 *   tenants — it is how an inbound message finds its organisation, so that one lookup is the
 *   plugin's only unscoped query), the sender allow-list and whether authentication is required.
 * - `inbox_messages` — one row per accepted message. The raw RFC 822 bytes live in R2 under
 *   `tenants/<id>/inbox/<message id>/raw.eml` (purged with the tenant by the kit); the row carries
 *   what the list and the consumers need. `message_id_header` is unique per tenant when present,
 *   so a message delivered twice (two forwarding rules, a retried SMTP hand-off) is stored once.
 *   A message that arrived as a `message/rfc822` part of another (Gmail's "Forward as
 *   attachment") is a row of its own — a CHILD — linked by `parent_message_id`, carrying the
 *   embedded email's own headers, the parent's authentication verdict and `forwarded_by`.
 *   `(tenant_id, parent_message_id, source_sha256)` is unique, so a redelivered parse cannot
 *   mint a second child for the same part.
 * - `inbox_local_part_holds` — the registry of local parts organisations have held (it outlives
 *   them), so a released address cannot be claimed by another organisation at once.
 * - `inbox_attachments` — one row per extracted part, cascading with its message, bytes in R2. An
 *   embedded message's row keeps the original `.eml` and points at the message it became through
 *   `expanded_message_id` — such a row is never handed to consumers or the knowledge base.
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
  type AnyPgColumn,
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core'

export const inboxSettings = pgTable(
  'inbox_settings',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: tenantRef(tenants),
    enabled: boolean('enabled').notNull().default(false),
    localPart: text('local_part'),
    allowedSenders: text('allowed_senders').array().notNull().default(sql`'{}'::text[]`),
    requireAuthentication: boolean('require_authentication').notNull().default(true),
    /** Forwarding confirmations are accepted from their provider until this moment; null = never. */
    confirmationWindowUntil: timestamp('confirmation_window_until', { withTimezone: true }),
    /** Index each parsed message and its documents into the knowledge base (chat can search it). */
    ingestToKnowledge: boolean('ingest_to_knowledge').notNull().default(true),
    updatedByUserId: uuid('updated_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    ...timestamps(),
  },
  table => [
    uniqueIndex('inbox_settings_tenant_uidx').on(table.tenantId),
    uniqueIndex('inbox_settings_local_part_uidx').on(table.localPart),
    tenantIsolation('inbox_settings'),
  ]
)

export const inboxMessages = pgTable(
  'inbox_messages',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: tenantRef(tenants),
    status: text('status').notNull().default('received'),
    kind: text('kind').notNull().default('message'),
    envelopeFrom: text('envelope_from').notNull(),
    fromAddress: text('from_address'),
    fromName: text('from_name'),
    toAddress: text('to_address').notNull(),
    subaddress: text('subaddress'),
    subject: text('subject'),
    messageIdHeader: text('message_id_header'),
    sentAt: timestamp('sent_at', { withTimezone: true }),
    receivedAt: timestamp('received_at', { withTimezone: true }).notNull().defaultNow(),
    rawKey: text('raw_key').notNull(),
    rawSize: integer('raw_size').notNull(),
    htmlKey: text('html_key'),
    textBody: text('text_body'),
    /** `{ spf, dkim, dmarc }` from `Authentication-Results`. */
    auth: jsonb('auth').notNull().default({}),
    /** `{ provider, code, url }` for a forwarding confirmation, else null. */
    confirmation: jsonb('confirmation'),
    attachmentCount: integer('attachment_count').notNull().default(0),
    error: text('error'),
    parsedAt: timestamp('parsed_at', { withTimezone: true }),
    /**
     * The message this one was forwarded inside (a `message/rfc822` part of it), else null.
     * `set null`, not cascade: deleting the wrapper leaves the receipts it carried in place.
     */
    parentMessageId: uuid('parent_message_id').references((): AnyPgColumn => inboxMessages.id, {
      onDelete: 'set null',
    }),
    /**
     * Who forwarded a child — the parent's authenticated envelope sender (the top-level one, at
     * any depth). The child's own SPF/DKIM/DMARC cannot be checked; it inherits the parent's.
     */
    forwardedBy: text('forwarded_by'),
    /**
     * The delivery this message arrived in: the top message of its forward tree, null on that top
     * message itself. Carried so the whole tree counts against one budget.
     */
    rootMessageId: uuid('root_message_id').references((): AnyPgColumn => inboxMessages.id, {
      onDelete: 'set null',
    }),
    /** On a top message: how much of its split budget the tree has used (claimed atomically). */
    forwardTreeCount: integer('forward_tree_count').notNull().default(0),
    /** 0 for mail that arrived on its own; a child is its parent's depth + 1 (capped). */
    forwardDepth: integer('forward_depth').notNull().default(0),
    /** SHA-256 of the embedded part a child was made from — its idempotency key with the parent. */
    sourceSha256: text('source_sha256'),
    /** How many embedded messages this one was split into (new children plus linked duplicates). */
    forwardedCount: integer('forwarded_count').notNull().default(0),
    ...timestamps(),
  },
  table => [
    index('inbox_messages_tenant_received_idx').on(table.tenantId, table.receivedAt),
    index('inbox_messages_tenant_status_idx').on(table.tenantId, table.status),
    uniqueIndex('inbox_messages_tenant_message_id_uidx')
      .on(table.tenantId, table.messageIdHeader)
      .where(sql`${table.messageIdHeader} IS NOT NULL`),
    uniqueIndex('inbox_messages_tenant_parent_part_uidx')
      .on(table.tenantId, table.parentMessageId, table.sourceSha256)
      .where(sql`${table.parentMessageId} IS NOT NULL`),
    tenantIsolation('inbox_messages'),
  ]
)

/**
 * One row per local part that has been held by an organisation — current or given up. It outlives
 * the organisation, so `holder_tenant_id` is a plain value with no foreign key and this table has
 * no `tenant_id` (and no RLS): it is the registry that answers "may this organisation take this
 * address?" across tenants, which is why `inbox_settings`' row alone cannot.
 */
export const inboxLocalPartHolds = pgTable('inbox_local_part_holds', {
  localPart: text('local_part').primaryKey(),
  holderTenantId: uuid('holder_tenant_id').notNull(),
  /** Null while held. Once set, other organisations wait out the holding period from here. */
  releasedAt: timestamp('released_at', { withTimezone: true }),
  ...timestamps(),
})

export const inboxAttachments = pgTable(
  'inbox_attachments',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: tenantRef(tenants),
    messageId: uuid('message_id')
      .notNull()
      .references(() => inboxMessages.id, { onDelete: 'cascade' }),
    filename: text('filename').notNull(),
    contentType: text('content_type').notNull(),
    size: integer('size').notNull(),
    sha256: text('sha256').notNull(),
    storageKey: text('storage_key').notNull(),
    inline: boolean('inline').notNull().default(false),
    /**
     * For an embedded `message/rfc822` part: the inbox message it was split into (a new child, or
     * an earlier message with the same Message-ID). Null for an ordinary attachment.
     */
    expandedMessageId: uuid('expanded_message_id').references(() => inboxMessages.id, {
      onDelete: 'set null',
    }),
    ...timestamps(),
  },
  table => [
    index('inbox_attachments_tenant_message_idx').on(table.tenantId, table.messageId),
    uniqueIndex('inbox_attachments_message_sha_uidx').on(
      table.tenantId,
      table.messageId,
      table.sha256
    ),
    tenantIsolation('inbox_attachments'),
  ]
)

export type InboxLocalPartHoldRow = typeof inboxLocalPartHolds.$inferSelect
export type InboxSettingsRow = typeof inboxSettings.$inferSelect
export type InboxMessageRow = typeof inboxMessages.$inferSelect
export type NewInboxMessageRow = typeof inboxMessages.$inferInsert
export type InboxAttachmentRow = typeof inboxAttachments.$inferSelect
