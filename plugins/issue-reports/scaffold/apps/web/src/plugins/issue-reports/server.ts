/**
 * `issue-reports` — the SERVER ASSEMBLY (`plugin.json` `scaffold.assembly.server`).
 *
 * The one file that imports both halves: the engine's unit (the package's `./server`: the agent
 * and its prompt, no route) and the scaffold's status router (`./api/router.ts`). `withRoutes`
 * attaches the router to the engine and hands back the `ServerPlugin` the server barrel lists.
 * This file is scaffold: an app may move the prefix or gate it differently here, and an upgrade
 * of the engine never touches it. The engine never imports it back.
 */
import { withRoutes } from '@rocketflare/kit-sdk/assembly'
import { ISSUE_REPORTS_API_ROOT } from '@rocketflare/plugin-issue-reports/contracts'
import { issueReportsEngine } from '@rocketflare/plugin-issue-reports/server'
import { issueReportsRouter } from './api/router'

export const issueReportsServer = withRoutes(issueReportsEngine, {
  mounts: [[ISSUE_REPORTS_API_ROOT, issueReportsRouter]],
})
