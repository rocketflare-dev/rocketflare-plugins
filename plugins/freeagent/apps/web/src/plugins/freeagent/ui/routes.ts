/**
 * The UI half's MOUNT (`plugin.json` `scaffold.mounts.ui`): the FreeAgent page's route and nav item
 * and the Settings → FreeAgent tab, the one file through which the plugin's engine (`./index.ts`,
 * the `UiPlugin`) reaches its pages. The pages are scaffold — the example an app rewrites — so the
 * boundary is one import wide.
 *
 * **It ships in the MAIN bundle**, as `./index.ts` does (that file imports this one statically), so
 * the same rule holds here: wiring only, both pages arrive through `lazy()`, and the only host
 * module it may import is `@/plugins/api/ui-wiring`. The route, the nav item and the tab share one
 * guard, so a link never points at a page its reader cannot open.
 */
import { BanknotesIcon } from '@heroicons/react/24/outline'
import { FREEAGENT_SUBJECT } from '@rocketflare/shared/plugins/freeagent/index'
import { createElement, lazy, Suspense } from 'react'
import type { NavGuard } from '@/plugins/api/ui-wiring'

const FreeAgentPage = lazy(() => import('./pages/FreeAgentPage'))
const FreeAgentSettingsPage = lazy(() => import('./pages/FreeAgentSettings'))

const readFreeAgent: NavGuard = { action: 'read', subject: FREEAGENT_SUBJECT }

export const freeagentRoutes = [
  { path: '/freeagent', Component: FreeAgentPage, guard: readFreeAgent },
]

export const freeagentNav = [
  {
    items: [{ to: '/freeagent', label: 'FreeAgent', icon: BanknotesIcon, guard: readFreeAgent }],
  },
]

export const freeagentSettingsTabs = ({
  can,
}: {
  can: (action: string, subject: string) => boolean
}) =>
  can('read', FREEAGENT_SUBJECT)
    ? [
        {
          id: 'freeagent',
          label: 'FreeAgent',
          icon: createElement(BanknotesIcon, { className: 'w-4 h-4' }),
          content: createElement(
            Suspense,
            { fallback: null },
            createElement(FreeAgentSettingsPage)
          ),
        },
      ]
    : []
