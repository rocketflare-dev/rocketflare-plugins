/**
 * The calendar page's route and nav item and the Settings → Connections tab, which the UI assembly
 * (`../ui.ts`) attaches to the engine's unit with `withPages`. The pages are scaffold — the example
 * an app rewrites.
 *
 * **It ships in the MAIN bundle**, as the assembly does (that file imports this one statically), so
 * the same rule holds here: wiring only, both pages arrive through `lazy()`.
 *
 * Each lazy page gets its OWN `Suspense` where it renders inside the settings layout, so the tab
 * strip never blanks while a chunk loads.
 */
import { CalendarDaysIcon, LinkIcon } from '@heroicons/react/24/outline'
import type { NavGuard } from '@rocketflare/kit-sdk/ui-wiring'
import { CONNECTOR_SUBJECT, CONNECTORS_FLAG } from '@rocketflare/plugin-connectors/contracts'
import { createElement, lazy, Suspense } from 'react'

const ConnectionsSettingsPage = lazy(() => import('./pages/ConnectionsSettings'))
const MyCalendarPage = lazy(() => import('./pages/MyCalendarPage'))

/** One const for the nav item and the route, so a link never points at a page that refuses. */
export const CONNECTORS_CALENDAR_GUARD: NavGuard = { feature: CONNECTORS_FLAG }

export const connectorsRoutes = [
  { path: '/calendar', Component: MyCalendarPage, guard: CONNECTORS_CALENDAR_GUARD },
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

/** Settings → Connections, for anyone who may `read Connector` (owner, admin, support). */
export const connectorsSettingsTabs = ({
  can,
}: {
  can: (action: string, subject: string) => boolean
}) =>
  can('read', CONNECTOR_SUBJECT)
    ? [
        {
          id: 'connections',
          label: 'Connections',
          icon: createElement(LinkIcon, { className: 'w-4 h-4' }),
          content: createElement(
            Suspense,
            { fallback: null },
            createElement(ConnectionsSettingsPage)
          ),
        },
      ]
    : []
