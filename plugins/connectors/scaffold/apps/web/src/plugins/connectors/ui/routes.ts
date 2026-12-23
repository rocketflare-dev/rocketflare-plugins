/**
 * The calendar page's route and nav item, and the old Settings → Connections address, which the UI
 * assembly (`../ui.ts`) attaches to the engine's unit with `withPages`. The pages are scaffold — the
 * example an app rewrites.
 *
 * **It ships in the MAIN bundle**, as the assembly does (that file imports this one statically), so
 * the same rule holds here: wiring only, the page arrives through `lazy()`.
 *
 * The connection is the kit's: Settings → Integrations. The tab this plugin used to add is gone, and
 * `/settings/connections` sends anyone with an old link there.
 */
import { CalendarDaysIcon } from '@heroicons/react/24/outline'
import type { NavGuard } from '@rocketflare/kit-sdk/ui-wiring'
import { CONNECTORS_FLAG } from '@rocketflare/plugin-connectors/contracts'
import { lazy } from 'react'

const MyCalendarPage = lazy(() => import('./pages/MyCalendarPage'))
const ConnectionsRedirect = lazy(() => import('./pages/ConnectionsRedirect'))

/** One const for the nav item and the route, so a link never points at a page that refuses. */
export const CONNECTORS_CALENDAR_GUARD: NavGuard = { feature: CONNECTORS_FLAG }

export const connectorsRoutes = [
  { path: '/calendar', Component: MyCalendarPage, guard: CONNECTORS_CALENDAR_GUARD },
  { path: '/settings/connections', Component: ConnectionsRedirect },
]

export const connectorsNav = [
  {
    items: [
      {
        to: '/calendar',
        label: 'My calendar',
        icon: CalendarDaysIcon,
        guard: CONNECTORS_CALENDAR_GUARD,
      },
    ],
  },
]
