/**
 * `web_search_settings`: where 4.x kept each organisation's provider, sealed key and tool choices.
 * 5.0.0's data fragment (`migrations/plugin-web-knowledge-on-integrations.sql`) moves each row to the
 * kit's tables and empties this one. Nothing reads or writes it; the next major version drops it.
 */

// A package entry, never an `@/` alias: drizzle-kit bundles this file itself and resolves no tsconfig path.
import {
  tenantIsolation,
  tenantRef,
  tenants,
  timestamps,
  users,
} from '@rocketflare/kit-sdk/schema-symbols'
import { boolean, integer, jsonb, pgTable, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core'

export const webSearchSettings = pgTable(
  'web_search_settings',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: tenantRef(tenants),
    enabled: boolean('enabled').notNull().default(false),
    provider: text('provider').notNull().default('tavily'),
    apiKeyEnc: text('api_key_enc'),
    maxResults: integer('max_results').notNull().default(5),
    tools: jsonb('tools').$type<Record<string, string>>().notNull().default({}),
    updatedByUserId: uuid('updated_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    ...timestamps(),
  },
  table => [
    uniqueIndex('web_search_settings_tenant_idx').on(table.tenantId),
    tenantIsolation('web_search_settings'),
  ]
)
