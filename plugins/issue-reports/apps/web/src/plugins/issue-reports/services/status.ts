/**
 * What `GET /api/issue-reports/status` answers: can a conversation end in a GitHub issue here?
 * Taking the request context whole, it asserts its own action (`create AgentRun`, the same check
 * that lets a person start the conversation) before it reads the configuration. The token never
 * leaves the server; only whether there is one does, and the repository is named only then.
 */
import type { IssueReportsStatus } from '@rocketflare/shared/plugins/issue-reports/index'
import type { RequestCtx } from '@/plugins/api'
import { githubConfigured, issueReportsConfig } from './github'

export function getIssueReportsStatusAs(ctx: RequestCtx): IssueReportsStatus {
  ctx.guard('create', 'AgentRun')
  const configured = githubConfigured(ctx.config)
  return {
    configured,
    repo: configured ? (issueReportsConfig(ctx.config).ISSUE_REPORTS_GITHUB_REPO ?? null) : null,
  }
}
