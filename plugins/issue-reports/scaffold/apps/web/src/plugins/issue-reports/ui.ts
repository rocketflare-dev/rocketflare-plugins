/**
 * `issue-reports` — the UI ASSEMBLY (`plugin.json` `scaffold.assembly.ui`), written by
 * `pnpm plugin convert`: the engine's unit (the package's `./ui`, which names no
 * pages) with the scaffold's pages attached by `withPages`. The UI barrel
 * imports this file. It is scaffold: an app may change what it attaches here, and the engine
 * never imports it back.
 *
 * It ships in the MAIN bundle: wiring only, every page through `lazy(() => import(…))`.
 *
 * The two pages, the nav item and the Settings → Ideas & issues tab; the pages' guard is the kit's own "may start an agent run", which
 * every role has — anyone on the team can share an idea or flag a problem. The only host module
 * it may import is `@rocketflare/kit-sdk/ui-wiring`.
 */

import { LightBulbIcon } from '@heroicons/react/24/outline'
import { type NavGuard, withPages } from '@rocketflare/kit-sdk/ui-wiring'
import {
  ISSUE_REPORTS_SETTINGS_TAB,
  ISSUE_REPORTS_SUBJECT,
} from '@rocketflare/plugin-issue-reports/contracts'
import { issueReportsUiEngine } from '@rocketflare/plugin-issue-reports/ui'
import { createElement, lazy, Suspense } from 'react'

const ReportIssuePage = lazy(() => import('./ui/pages/ReportIssuePage'))
const ReportConversationPage = lazy(() => import('./ui/pages/ReportConversationPage'))
const IssueReportsSettingsPage = lazy(() => import('./ui/pages/IssueReportsSettings'))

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

export const issueReportsSettingsTabs = ({
  can,
}: {
  can: (action: string, subject: string) => boolean
}) =>
  can('manage', ISSUE_REPORTS_SUBJECT)
    ? [
        {
          id: ISSUE_REPORTS_SETTINGS_TAB,
          label: 'Ideas & issues',
          // Where reports go, not an account anybody connects, so not under Integrations.
          group: 'Workspace',
          icon: createElement(LightBulbIcon, { className: 'w-4 h-4' }),
          content: createElement(
            Suspense,
            { fallback: null },
            createElement(IssueReportsSettingsPage)
          ),
        },
      ]
    : []

export const issueReportsUi = withPages(issueReportsUiEngine, {
  routes: issueReportsRoutes,
  nav: issueReportsNav,
  settingsTabs: issueReportsSettingsTabs,
})
