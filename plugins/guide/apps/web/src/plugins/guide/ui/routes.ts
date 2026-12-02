/**
 * The UI half's MOUNT (`rocketflare-plugin.json` `scaffold.mounts.ui`): the reader's route, its nav
 * item and its Home link — the one file through which the plugin's engine (`./index.ts`, the
 * `UiPlugin`) reaches its page. The page is scaffold — the example an app rewrites — so the
 * boundary is one import wide.
 *
 * **It ships in the MAIN bundle**, as `./index.ts` does (that file imports this one statically):
 * wiring only, the page arrives as `lazy(() => import(...))`, and the only host module it may
 * import is `@/plugins/api/ui-wiring`. No guard: every signed-in member of an organisation reads
 * the guide (the server decides which pages); the shell already requires sign-in and a tenant.
 */
import { BookOpenIcon } from '@heroicons/react/24/outline'
import { lazy } from 'react'

const GuideReader = lazy(() => import('./pages/GuideReader'))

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
