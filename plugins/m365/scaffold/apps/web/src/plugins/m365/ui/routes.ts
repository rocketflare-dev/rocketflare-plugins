/**
 * The calendar page's route and nav item, which the UI
 * assembly (`../ui.ts`) attaches to the engine's unit with `withPages`. The pages are scaffold — the
 * example an app rewrites.
 *
 * **It ships in the MAIN bundle**, as the assembly does (that file imports this one statically), so
 * the same rule holds here: wiring only, the page arrives through `lazy()`.
 *
 * The connection is the kit's: Settings → Integrations.
 */
import { CalendarDaysIcon } from '@heroicons/react/24/outline'
import type { NavGuard } from '@rocketflare/kit-sdk/ui-wiring'
import { M365_FLAG } from '@rocketflare/plugin-m365/contracts'
import { lazy } from 'react'

const MyCalendarPage = lazy(() => import('./pages/MyCalendarPage'))

/** One const for the nav item and the route, so a link never points at a page that refuses. */
export const M365_CALENDAR_GUARD: NavGuard = { feature: M365_FLAG }

export const m365Routes = [
  { path: '/calendar', Component: MyCalendarPage, guard: M365_CALENDAR_GUARD },
]

export const m365Nav = [
  {
    items: [
      {
        to: '/calendar',
        label: 'My calendar',
        icon: CalendarDaysIcon,
        guard: M365_CALENDAR_GUARD,
      },
    ],
  },
]
