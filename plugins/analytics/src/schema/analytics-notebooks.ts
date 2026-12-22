/**
 * `analytics_notebooks` — one row per agentic notebook (drizzle-cube's `AgenticNotebook`) a
 * person keeps. `config` is the library's `NotebookConfig` (blocks and chat messages) stored whole
 * as jsonb, as `analytics_pages` stores a dashboard. Its own table rather than `analytics_pages`:
 * a page is a dashboard (slug, template key, a default flag) and none of that applies here.
 *
 * **Private until shared.** A dashboard's config holds only queries, run again for each reader; a
 * notebook's holds the ANSWERS — tool results and the model's text, computed under its author's
 * security context, which a cube's `groupFilter` may narrow. So a notebook starts `groups` with no
 * grants (its author and admin-level readers, `../visibility.ts`), and its author or a dashboard
 * manager shares it with groups or the organisation through `analytics_notebook_groups`, the same
 * column-plus-grants shape as `analytics_pages`.
 */

import {
  RESOURCE_VISIBILITY_VALUES,
  tenantIsolation,
  tenantRef,
  tenants,
  timestamps,
  users,
} from '@rocketflare/kit-sdk/schema-symbols'
import { relations } from 'drizzle-orm'
import { index, jsonb, pgTable, text, uuid } from 'drizzle-orm/pg-core'

export const analyticsNotebooks = pgTable(
  'analytics_notebooks',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: tenantRef(tenants),
    title: text('title').notNull(),
    /** The library's notebook config, whole; `{}` for a notebook nobody has written in yet. */
    config: jsonb('config').$type<Record<string, unknown>>().notNull().default({}),
    /** Who may READ it: `groups` with no grants is its author and admins only (the default). */
    visibility: text('visibility', { enum: RESOURCE_VISIBILITY_VALUES })
      .notNull()
      .default('groups'),
    createdByUserId: uuid('created_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    ...timestamps(),
  },
  table => [
    index('analytics_notebooks_tenant_updated_idx').on(table.tenantId, table.updatedAt),
    tenantIsolation('analytics_notebooks'),
  ]
)

export const analyticsNotebooksRelations = relations(analyticsNotebooks, ({ one }) => ({
  tenant: one(tenants, { fields: [analyticsNotebooks.tenantId], references: [tenants.id] }),
  createdBy: one(users, { fields: [analyticsNotebooks.createdByUserId], references: [users.id] }),
}))

export type AnalyticsNotebookRow = typeof analyticsNotebooks.$inferSelect
