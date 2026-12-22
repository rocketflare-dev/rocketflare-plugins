/**
 * `analytics_notebook_groups` — which groups a `visibility: 'groups'` notebook is shared with.
 * The same shape and rules as `analytics_page_groups`: a real FK per resource, and the grants are
 * never the decision (`analytics_notebooks.visibility` is).
 */

import { groups, tenantIsolation, tenantRef, tenants } from '@rocketflare/kit-sdk/schema-symbols'
import { index, pgTable, primaryKey, uuid } from 'drizzle-orm/pg-core'
import { analyticsNotebooks } from './analytics-notebooks'

export const analyticsNotebookGroups = pgTable(
  'analytics_notebook_groups',
  {
    tenantId: tenantRef(tenants),
    notebookId: uuid('notebook_id')
      .notNull()
      .references(() => analyticsNotebooks.id, { onDelete: 'cascade' }),
    groupId: uuid('group_id')
      .notNull()
      .references(() => groups.id, { onDelete: 'cascade' }),
  },
  table => [
    primaryKey({ columns: [table.notebookId, table.groupId] }),
    index('analytics_notebook_groups_tenant_group_idx').on(table.tenantId, table.groupId),
    tenantIsolation('analytics_notebook_groups'),
  ]
)
