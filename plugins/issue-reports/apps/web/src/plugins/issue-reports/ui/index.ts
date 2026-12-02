/**
 * `issue-reports` — the UI entry. Ships in the main bundle, so it wires and nothing else: two lazy
 * pages and one nav item, both from `./routes.ts` (the UI half's mount). The guard is the kit's own
 * "may start an agent run", which every role has — anyone on the team can share an idea or flag a
 * problem.
 */
import { issueReportsShared } from '@rocketflare/shared/plugins/issue-reports/index'
import type { UiPlugin } from '@/plugins/api/ui-wiring'
import { issueReportsQueryKeys } from './query-keys'
// The two pages are scaffold, reached through their one mount.
import { ISSUE_REPORTS_GUARD, issueReportsNav, issueReportsRoutes } from './routes'

export { ISSUE_REPORTS_GUARD }

export const issueReportsUi = {
  shared: issueReportsShared,
  routes: issueReportsRoutes,
  nav: issueReportsNav,
  queryKeys: issueReportsQueryKeys,
} satisfies UiPlugin<typeof issueReportsShared>
