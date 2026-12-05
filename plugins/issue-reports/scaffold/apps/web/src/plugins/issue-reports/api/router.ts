/**
 * `/api/issue-reports` — one read, for the page: can a conversation end in a GitHub issue here?
 *
 *   GET /status    create AgentRun — `{ configured, repo }`
 *
 * Everything else is the kit's own agent-run API (`/api/agents/runs…`): starting a conversation is
 * `POST /api/agents/runs { agentKey: 'issue-reports' }`, answering is the interrupt route, and the
 * list of your reports is `GET /api/agents/runs?agentKey=issue-reports` — members see their own.
 *
 * **Thin**: the handler calls ONE service (`../services/status.ts`, through `../public.ts`) with
 * the request context whole, which guards and reads the configuration, so an app that rewrites
 * this file cannot drop the check.
 */
import { createRouter, requestCtx } from '@rocketflare/kit-sdk/http'
import { getIssueReportsStatusAs } from '@rocketflare/plugin-issue-reports/public'

export const issueReportsRouter = createRouter()

issueReportsRouter.get('/status', c => c.json(getIssueReportsStatusAs(requestCtx(c))))
