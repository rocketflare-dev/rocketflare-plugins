/**
 * LEGACY, kept for one release (expand, then contract). `connectors_installations` and
 * `connectors_connections` held the organisation's connection and its token cache before the kit
 * owned them (`kit:integrations`: `integration_installations`, `integration_connections`,
 * `integration_credentials`). Nothing reads or writes them any more except the data migration
 * (`migrations/plugin-connectors-on-integrations.sql`), which copies each row into the kit's tables
 * and then EMPTIES these. The next major version drops them.
 *
 * Their definitions stay exactly as 4.0.0 shipped them, so `pnpm db:generate` writes no change to
 * them. Never import from here outside `services/legacy.ts` and the tests of the migration.
 */

import {
  tenantIsolation,
  tenantRef,
  tenants,
  timestamps,
  users,
} from '@rocketflare/kit-sdk/schema-symbols'
import { sql } from 'drizzle-orm'
import { jsonb, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core'
import { connectorsDirectoryUsers } from './directory'

// A package entry, never an `@/` alias: drizzle-kit bundles this file itself and resolves no tsconfig path.

export const connectorsInstallations = pgTable(
  'connectors_installations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: tenantRef(tenants),
    /** A contributed provider's id (`m365`, `google-workspace`). Text, so a provider is not a migration. */
    provider: text('provider').notNull(),
    status: text('status', { enum: ['pending', 'active', 'error'] })
      .notNull()
      .default('pending'),
    appMode: text('app_mode', { enum: ['operator', 'byo'] })
      .notNull()
      .default('operator'),
    byoClientId: text('byo_client_id'),
    byoSecretEnc: text('byo_secret_enc'),
    /** The Entra tenant id / Google customer id — known once consent has come back. */
    externalTenantId: text('external_tenant_id'),
    displayName: text('display_name'),
    /** What the provider actually granted, read back from the last token (not what we asked for). */
    grantedScopes: text('granted_scopes').array().notNull().default(sql`'{}'::text[]`),
    settings: jsonb('settings').$type<Record<string, unknown>>().notNull().default({}),
    installedByUserId: uuid('installed_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    installedAt: timestamp('installed_at', { withTimezone: true }),
    lastError: text('last_error'),
    lastErrorAt: timestamp('last_error_at', { withTimezone: true }),
    ...timestamps(),
  },
  table => [
    uniqueIndex('connectors_installations_tenant_provider_idx').on(table.tenantId, table.provider),
    // One external organisation backs at most one workspace; NULLs (pending rows) never collide.
    uniqueIndex('connectors_installations_external_idx').on(table.provider, table.externalTenantId),
    tenantIsolation('connectors_installations'),
  ]
)

export type ConnectorsInstallationRow = typeof connectorsInstallations.$inferSelect

export const connectorsConnections = pgTable(
  'connectors_connections',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: tenantRef(tenants),
    installationId: uuid('installation_id')
      .notNull()
      .references(() => connectorsInstallations.id, { onDelete: 'cascade' }),
    ownerType: text('owner_type', { enum: ['tenant', 'user'] })
      .notNull()
      .default('tenant'),
    ownerUserId: uuid('owner_user_id').references(() => users.id, { onDelete: 'cascade' }),
    authKind: text('auth_kind', { enum: ['app_only', 'dwd', 'delegated'] }).notNull(),
    /** `'*'` for the organisation; otherwise the directory user's external id. */
    subject: text('subject').notNull(),
    /** The mailbox's directory row. Deleting it (disconnect, full-sync sweep) removes the mailbox. */
    directoryUserId: uuid('directory_user_id').references(() => connectorsDirectoryUsers.id, {
      onDelete: 'cascade',
    }),
    status: text('status', { enum: ['active', 'error'] })
      .notNull()
      .default('active'),
    accessTokenEnc: text('access_token_enc'),
    accessTokenExpiresAt: timestamp('access_token_expires_at', { withTimezone: true }),
    /** Phase 4 (delegated) only. */
    refreshTokenEnc: text('refresh_token_enc'),
    scopes: text('scopes').array().notNull().default(sql`'{}'::text[]`),
    lastError: text('last_error'),
    ...timestamps(),
  },
  table => [
    uniqueIndex('connectors_connections_subject_idx').on(
      table.installationId,
      table.ownerType,
      table.subject
    ),
    tenantIsolation('connectors_connections'),
  ]
)

export type ConnectorsConnectionRow = typeof connectorsConnections.$inferSelect
