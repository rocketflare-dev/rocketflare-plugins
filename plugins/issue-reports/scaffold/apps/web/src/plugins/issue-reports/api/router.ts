/**
 * `/api/issue-reports` — can a conversation end in a GitHub issue here, and where.
 *
 *   GET    /status        create AgentRun — `{ configured, repo, problem? }`
 *   GET    /repository    manage IssueReports — where the organisation's reports go
 *   PUT    /repository    manage IssueReports — check a repository, then use it (202)
 *   DELETE /repository    manage IssueReports — back to the deployment's
 *
 * Everything else is the kit's own agent-run API (`/api/agents/runs…`): starting a conversation is
 * `POST /api/agents/runs { agentKey: 'issue-reports' }`, answering is the interrupt route, and the
 * list of your reports is `GET /api/agents/runs?agentKey=issue-reports` — members see their own.
 *
 * **Thin**: each handler calls ONE service (through the package's `./public`) with the request
 * context whole, which guards first, so an app that rewrites this file cannot drop a check.
 */
import type { RequestCtx } from '@rocketflare/kit-sdk/http'
import { createRouter, requestCtx, validate } from '@rocketflare/kit-sdk/http'
import {
  type ChooseRepositoryRequest,
  chooseRepositoryRequestSchema,
} from '@rocketflare/plugin-issue-reports/contracts'
import {
  chooseRepositoryAs,
  clearRepositoryAs,
  issueReportsStatusAs,
  repositoryAs,
} from '@rocketflare/plugin-issue-reports/public'

export const issueReportsRouter = createRouter()

issueReportsRouter.get('/status', async c => c.json(await issueReportsStatusAs(requestCtx(c))))

issueReportsRouter.get('/repository', async c => c.json(await repositoryAs(requestCtx(c))))

issueReportsRouter.put('/repository', validate('json', chooseRepositoryRequestSchema), async c => {
  const ctx: RequestCtx = requestCtx(c)
  return c.json(await chooseRepositoryAs(ctx, ctx.valid<ChooseRepositoryRequest>('json')), 202)
})

issueReportsRouter.delete('/repository', async c => c.json(await clearRepositoryAs(requestCtx(c))))
