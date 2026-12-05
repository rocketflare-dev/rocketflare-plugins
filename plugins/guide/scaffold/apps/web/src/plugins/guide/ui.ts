/**
 * `guide` — the UI ASSEMBLY (`plugin.json` `scaffold.assembly.ui`), written by
 * `pnpm plugin convert`: the engine's unit (the package's `./ui`, which names no
 * pages) with the scaffold's pages attached by `withPages`. The UI barrel
 * imports this file. It is scaffold: an app may change what it attaches here, and the engine
 * never imports it back.
 *
 * It ships in the MAIN bundle: wiring only, the page through `lazy(() => import(…))`: the
 * reader's route, its nav item and its Home link. No guard: every signed-in member of an
 * organisation reads the guide (the server decides which pages); the shell already requires
 * sign-in and a tenant.
 */

import { BookOpenIcon } from '@heroicons/react/24/outline'
import { withPages } from '@rocketflare/kit-sdk/ui-wiring'
import { guideUiEngine } from '@rocketflare/plugin-guide/ui'
import { lazy } from 'react'

const GuideReader = lazy(() => import('./ui/pages/GuideReader'))

export const guideRoutes = [{ path: '/guide', Component: GuideReader }]

export const guideNav = [
  {
    label: 'Help',
    before: 'Platform',
    items: [{ to: '/guide', label: 'User guide', icon: BookOpenIcon }],
  },
]

export const guideHomeLinks = [
  {
    to: '/guide',
    label: 'User guide',
    description: 'How to use this app, and Ask the Guide',
    icon: BookOpenIcon,
  },
]

export const guideUi = withPages(guideUiEngine, {
  routes: guideRoutes,
  nav: guideNav,
  homeLinks: guideHomeLinks,
})
