/**
 * `issue_reports_settings`: the repository an organisation chose for its own reports, one row per
 * organisation. No row, or no `repository`, means the deployment's (`ISSUE_REPORTS_GITHUB_*`).
 *
 * **No foreign key to the kit's connection, on purpose.** A cascade would delete the choice with the
 * connection, and the organisation's reports would then go to the deployment's repository without
 * anybody deciding it. The choice stays, and filing stops until an admin puts it right.
 *
 * The `check_*` columns are a repository being checked against GitHub by the job
 * (`jobs/check-repository.ts`). What was chosen before stays in force until the check passes.
 */
import {
  tenantIsolation,
  tenantRef,
  tenants,
  timestamps,
  users,
} from '@rocketflare/kit-sdk/schema-symbols'
import { boolean, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core'

export const issueReportsSettings = pgTable(
  'issue_reports_settings',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: tenantRef(tenants),
    /** `owner/name` as GitHub spells it. */
    repository: text('repository'),
    /** GitHub's id for it: a name can be given up and taken by somebody else, an id cannot. */
    repositoryId: text('repository_id'),
    /** Could anybody read it when it was checked. */
    isPublic: boolean('is_public'),
    chosenByUserId: uuid('chosen_by_user_id').references(() => users.id, { onDelete: 'set null' }),
    chosenAt: timestamp('chosen_at', { withTimezone: true }),
    /** Names one check, so an older one that finishes late changes nothing. */
    checkId: uuid('check_id'),
    checkRepository: text('check_repository'),
    /** Why the check failed, in words for the admin; null while it is under way. */
    checkProblem: text('check_problem'),
    checkByUserId: uuid('check_by_user_id').references(() => users.id, { onDelete: 'set null' }),
    checkStartedAt: timestamp('check_started_at', { withTimezone: true }),
    ...timestamps(),
  },
  table => [
    uniqueIndex('issue_reports_settings_tenant_idx').on(table.tenantId),
    tenantIsolation('issue_reports_settings'),
  ]
)

export type IssueReportsSettingsRow = typeof issueReportsSettings.$inferSelect
