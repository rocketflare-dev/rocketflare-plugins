/**
 * `freeagent` — the UI ASSEMBLY (`plugin.json` `scaffold.assembly.ui`): the engine's unit (the
 * package's `./ui`, which names no pages) with the FreeAgent page's route and nav item and the
 * Settings → FreeAgent tab attached by `withPages`. The UI barrel imports this file. It is
 * scaffold: an app may change what it attaches here, and the engine never imports it back.
 *
 * **It ships in the MAIN bundle**: wiring only, both pages arrive through `lazy()`, and the only
 * kit module it imports is `@rocketflare/kit-sdk/ui-wiring`. The route, the nav item and the tab
 * share one guard, so a link never points at a page its reader cannot open.
 */

import { BanknotesIcon } from '@heroicons/react/24/outline'
import type { NavGuard } from '@rocketflare/kit-sdk/ui-wiring'
import { withPages } from '@rocketflare/kit-sdk/ui-wiring'
import { FREEAGENT_SUBJECT } from '@rocketflare/plugin-freeagent/contracts'
import { freeagentUiEngine } from '@rocketflare/plugin-freeagent/ui'
import { createElement, lazy, Suspense } from 'react'

const FreeAgentPage = lazy(() => import('./ui/pages/FreeAgentPage'))
const FreeAgentSettingsPage = lazy(() => import('./ui/pages/FreeAgentSettings'))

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

export const freeagentUi = withPages(freeagentUiEngine, {
  routes: freeagentRoutes,
  nav: freeagentNav,
  settingsTabs: freeagentSettingsTabs,
})
