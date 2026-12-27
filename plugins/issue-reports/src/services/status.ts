/**
 * What `GET /api/issue-reports/status` answers: can a conversation end in a GitHub issue here, and
 * where. Taking the request context whole, it asserts its own action (`create AgentRun`, the same
 * check that lets a person start the conversation) before it reads anything. No credential leaves the
 * server; GitHub is not asked, so a repository deleted since is only found when a report is filed.
 */
import type { RequestCtx } from '@rocketflare/kit-sdk/http'
import type { IssueReportsStatus } from '../contracts/index'
import { connectionProblem } from './connection'
import { deploymentRepo } from './destination'
import { connectionFor } from './repository'
import { loadChosen } from './settings'

export async function issueReportsStatusAs(ctx: RequestCtx): Promise<IssueReportsStatus> {
  ctx.guard('create', 'AgentRun')
  const chosen = await loadChosen(ctx.db, ctx.tenantId)
  if (!chosen) {
    const repo = deploymentRepo(ctx.config)
    return { configured: repo !== null, repo }
  }
  const problem = connectionProblem(await connectionFor(ctx))
  return problem
    ? { configured: false, repo: null, problem }
    : { configured: true, repo: chosen.repository }
}
