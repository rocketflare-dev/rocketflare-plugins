/**
 * An admin choosing where their organisation's reports go, and GitHub being asked about it.
 *
 * A route has no `ctx.integrations`, so choosing is two steps: `chooseRepositoryAs` records what was
 * asked for and queues the check, and `checkRepository` (the job) asks GitHub as the organisation.
 * What was chosen before stays in force until the new one passes, and a refused one never replaces it.
 */

import { recordActivityAs } from '@rocketflare/kit-sdk/events'
import type { RequestCtx } from '@rocketflare/kit-sdk/http'
import type { JobCtx } from '@rocketflare/kit-sdk/jobs'
import { and, eq } from 'drizzle-orm'
import {
  type ChooseRepositoryRequest,
  ISSUE_REPORTS_CHECK_JOB,
  ISSUE_REPORTS_REPOSITORY_ENTITY,
  ISSUE_REPORTS_STATUS_ENTITY,
  ISSUE_REPORTS_SUBJECT,
  type IssueReportsRepository,
} from '../contracts/index'
import { type IssueReportsSettingsRow, issueReportsSettings } from '../schema/index'
import {
  connectionProblem,
  GITHUB_INTEGRATION,
  loadOrganisationConnection,
  type OrganisationConnection,
} from './connection'
import { DestinationError, deploymentRepo, explainFailure, openConnection } from './destination'
import { type GithubRepository, mayOpenIssues, readRepository } from './github'
import { chosenOf, loadSettings } from './settings'

/** A check that has said nothing for this long is not going to. */
const CHECK_GIVES_UP_MS = 2 * 60_000

/** The connection as a request sees it: with the kit's integrations off, no call goes out. */
export async function connectionFor(ctx: RequestCtx): Promise<OrganisationConnection | null> {
  const connection = await loadOrganisationConnection(ctx.db, ctx.tenantId)
  if (!connection || ctx.hasFeature('integrations')) return connection
  return { ...connection, status: 'turned_off' }
}

export async function repositoryAs(ctx: RequestCtx): Promise<IssueReportsRepository> {
  ctx.guard('manage', ISSUE_REPORTS_SUBJECT)
  const [row, connection] = await Promise.all([
    loadSettings(ctx.db, ctx.tenantId),
    connectionFor(ctx),
  ])
  const chosen = chosenOf(row)
  return {
    deploymentRepo: deploymentRepo(ctx.config),
    connection: connection && { account: connection.account, status: connection.status },
    chosen: chosen && {
      repository: chosen.repository,
      isPublic: chosen.isPublic,
      problem: connectionProblem(connection),
    },
    check: checkOf(row),
  }
}

function checkOf(row: IssueReportsSettingsRow | undefined): IssueReportsRepository['check'] {
  if (!row?.checkId || !row.checkRepository) return null
  const quiet = Date.now() - (row.checkStartedAt?.getTime() ?? 0) > CHECK_GIVES_UP_MS
  return {
    repository: row.checkRepository,
    problem: row.checkProblem ?? (quiet ? 'The check did not finish. Try again.' : null),
  }
}

const NO_CHECK = {
  checkId: null,
  checkRepository: null,
  checkProblem: null,
  checkByUserId: null,
  checkStartedAt: null,
}

export async function chooseRepositoryAs(
  ctx: RequestCtx,
  { repository }: ChooseRepositoryRequest
): Promise<IssueReportsRepository> {
  ctx.guard('manage', ISSUE_REPORTS_SUBJECT)
  const problem = connectionProblem(await connectionFor(ctx))
  if (problem) ctx.conflict(problem, 'issue_reports_github_not_connected')
  const check = {
    checkId: crypto.randomUUID(),
    checkRepository: repository,
    checkProblem: null,
    checkByUserId: ctx.userId,
    checkStartedAt: new Date(),
  }
  await ctx.db
    .insert(issueReportsSettings)
    .values({ tenantId: ctx.tenantId, ...check })
    .onConflictDoUpdate({ target: issueReportsSettings.tenantId, set: check })
  await ctx.enqueue({
    type: ISSUE_REPORTS_CHECK_JOB,
    payload: { tenantId: ctx.tenantId, checkId: check.checkId },
  })
  return repositoryAs(ctx)
}

/** Give the choice up: reports go to the deployment's repository again, if it names one. */
export async function clearRepositoryAs(ctx: RequestCtx): Promise<IssueReportsRepository> {
  ctx.guard('manage', ISSUE_REPORTS_SUBJECT)
  const before = chosenOf(await loadSettings(ctx.db, ctx.tenantId))
  await ctx.db
    .update(issueReportsSettings)
    .set({
      repository: null,
      repositoryId: null,
      isPublic: null,
      chosenByUserId: null,
      chosenAt: null,
      ...NO_CHECK,
    })
    .where(eq(issueReportsSettings.tenantId, ctx.tenantId))
  if (before) {
    await recordActivityAs(
      ctx.db,
      {
        tenantId: ctx.tenantId,
        userId: ctx.userId,
        type: 'issue-reports.repository_cleared',
        metadata: { from: before.repository },
      },
      ctx.actor
    )
  }
  ctx.nudge(ISSUE_REPORTS_REPOSITORY_ENTITY)
  ctx.nudge(ISSUE_REPORTS_STATUS_ENTITY)
  return repositoryAs(ctx)
}

/** Ask GitHub, as the organisation, whether issues can be opened in `asked`; throws why not. */
async function usableRepository(
  ctx: JobCtx,
  tenantId: string,
  asked: string
): Promise<GithubRepository> {
  const send = await openConnection(
    await loadOrganisationConnection(ctx.db, tenantId),
    connectionId =>
      ctx.integrations.client({ tenantId, integration: GITHUB_INTEGRATION, connectionId })
  )
  const found = await readRepository(send, asked)
  if (found.archived) {
    throw new DestinationError(
      `${found.repo} is archived on GitHub, so nothing can be added to it.`
    )
  }
  if (!found.hasIssues) {
    throw new DestinationError(
      `Issues are turned off in ${found.repo}. Turn them on in its settings on GitHub, then try again.`
    )
  }
  if (!(await mayOpenIssues(send, found.repo))) {
    throw new DestinationError(
      `Your organisation’s GitHub account can see ${found.repo} but may not open issues in it. Give its token, or the GitHub App, permission to write issues there, then try again.`
    )
  }
  return found
}

/** The job. A newer check, or the choice being given up, makes this one change nothing. */
export async function checkRepository(
  ctx: JobCtx,
  { tenantId, checkId }: { tenantId: string; checkId: string }
): Promise<void> {
  const row = await loadSettings(ctx.db, tenantId)
  if (!row?.checkRepository || row.checkId !== checkId || row.checkProblem) return
  const asked = row.checkRepository
  const thisCheck = and(
    eq(issueReportsSettings.tenantId, tenantId),
    eq(issueReportsSettings.checkId, checkId)
  )
  let found: GithubRepository
  try {
    found = await usableRepository(ctx, tenantId, asked)
  } catch (err) {
    const problem = refusedWords(err, asked)
    if (problem === null) throw err
    ctx.logger.info({ err, tenantId }, 'issue-reports: the repository was refused')
    await ctx.db.update(issueReportsSettings).set({ checkProblem: problem }).where(thisCheck)
    await ctx.nudge(tenantId, ISSUE_REPORTS_REPOSITORY_ENTITY)
    return
  }
  const [chosen] = await ctx.db
    .update(issueReportsSettings)
    .set({
      repository: found.repo,
      repositoryId: found.id,
      isPublic: found.isPublic,
      chosenByUserId: row.checkByUserId,
      chosenAt: new Date(),
      ...NO_CHECK,
    })
    .where(thisCheck)
    .returning({ id: issueReportsSettings.id })
  if (!chosen) return
  await recordActivityAs(
    ctx.db,
    {
      tenantId,
      userId: row.checkByUserId,
      type: 'issue-reports.repository_chosen',
      metadata: { from: row.repository, to: found.repo, public: found.isPublic },
    },
    ctx.actor
  )
  await ctx.nudge(tenantId, ISSUE_REPORTS_REPOSITORY_ENTITY)
  await ctx.nudge(tenantId, ISSUE_REPORTS_STATUS_ENTITY)
}

/** {@link explainFailure} for the admin choosing, who can put a 404 right themselves. */
function refusedWords(err: unknown, asked: string): string | null {
  if ((err as { status?: unknown })?.status === 404) {
    return `GitHub has no ${asked} that your organisation’s account can reach. Check the spelling, and that the account’s token or GitHub App includes this repository.`
  }
  return explainFailure(err, { via: 'organisation', repo: asked })
}
