/**
 * The UI half's MOUNT (`rocketflare-plugin.json` `scaffold.mounts.ui`): the two pages' routes and
 * the nav item, the one file through which the plugin's engine (`./index.ts`, the `UiPlugin`)
 * reaches its pages. The pages are scaffold — the example an app rewrites — so the boundary is one
 * import wide.
 *
 * **It ships in the MAIN bundle**, as `./index.ts` does (that file imports this one statically):
 * wiring only, each page arrives as `lazy(() => import(...))`, and the only host module it may
 * import is `@/plugins/api/ui-wiring`. The guard is the kit's own "may start an agent run", which
 * every role has — anyone on the team can share an idea or flag a problem.
 */
import { LightBulbIcon } from '@heroicons/react/24/outline'
import { lazy } from 'react'
import type { NavGuard } from '@/plugins/api/ui-wiring'

const ReportIssuePage = lazy(() => import('./pages/ReportIssuePage'))
const ReportConversationPage = lazy(() => import('./pages/ReportConversationPage'))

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
