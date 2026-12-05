/**
 * `issue-reports` — the UI ASSEMBLY (`plugin.json` `scaffold.assembly.ui`), written by
 * `pnpm plugin convert`: the engine's unit (the package's `./ui`, which names no
 * pages) with the scaffold's pages attached by `withPages`. The UI barrel
 * imports this file. It is scaffold: an app may change what it attaches here, and the engine
 * never imports it back.
 *
 * It ships in the MAIN bundle: wiring only, every page through `lazy(() => import(…))`.
 *
 * The two pages and the nav item; the guard is the kit's own "may start an agent run", which
 * every role has — anyone on the team can share an idea or flag a problem. The only host module
 * it may import is `@rocketflare/kit-sdk/ui-wiring`.
 */

import { LightBulbIcon } from '@heroicons/react/24/outline'
import { type NavGuard, withPages } from '@rocketflare/kit-sdk/ui-wiring'
import { issueReportsUiEngine } from '@rocketflare/plugin-issue-reports/ui'
import { lazy } from 'react'

const ReportIssuePage = lazy(() => import('./ui/pages/ReportIssuePage'))
const ReportConversationPage = lazy(() => import('./ui/pages/ReportConversationPage'))

export const ISSUE_REPORTS_GUARD: NavGuard = { action: 'create', subject: 'AgentRun' }

export const issueReportsRoutes = [
  { path: '/ideas-and-issues', Component: ReportIssuePage, guard: ISSUE_REPORTS_GUARD },
  {
    path: '/ideas-and-issues/:runId',
    Component: ReportConversationPage,
    guard: ISSUE_REPORTS_GUARD,
  },
]

// Its own group, after the kit's last one: it is about the app, not part of the work in it.
export const issueReportsNav = [
  {
    label: 'Feedback',
    before: 'Platform',
    items: [
      {
        to: '/ideas-and-issues',
        label: 'Ideas & issues',
        icon: LightBulbIcon,
        guard: ISSUE_REPORTS_GUARD,
      },
    ],
  },
]

export const issueReportsUi = withPages(issueReportsUiEngine, {
  routes: issueReportsRoutes,
  nav: issueReportsNav,
})
