/** The one row of `issue_reports_settings` an organisation has: read, and written by its admins. */
import type { Database } from '@rocketflare/kit-sdk/types'
import { eq } from 'drizzle-orm'
import { type IssueReportsSettingsRow, issueReportsSettings } from '../schema/index'

export interface ChosenRepository {
  repository: string
  repositoryId: string
  isPublic: boolean
}

export async function loadSettings(
  db: Database,
  tenantId: string
): Promise<IssueReportsSettingsRow | undefined> {
  const [row] = await db
    .select()
    .from(issueReportsSettings)
    .where(eq(issueReportsSettings.tenantId, tenantId))
    .limit(1)
  return row
}

export function chosenOf(row: IssueReportsSettingsRow | undefined): ChosenRepository | null {
  if (!row?.repository || !row.repositoryId) return null
  return {
    repository: row.repository,
    repositoryId: row.repositoryId,
    // Unknown is treated as public: the warning is shown, never left out.
    isPublic: row.isPublic !== false,
  }
}

/** The repository this organisation chose, or null: the deployment's applies. */
export async function loadChosen(db: Database, tenantId: string): Promise<ChosenRepository | null> {
  return chosenOf(await loadSettings(db, tenantId))
}
