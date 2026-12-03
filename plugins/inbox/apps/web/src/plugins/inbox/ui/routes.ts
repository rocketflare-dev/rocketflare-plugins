/**
 * The UI half's MOUNT (`plugin.json` `scaffold.mounts.ui`): the inbox page's route and nav item and
 * the Settings → Inbox tab, the one file through which the plugin's engine (`./index.ts`, the
 * `UiPlugin`) reaches its pages. The pages are scaffold — the example an app rewrites — so the
 * boundary is one import wide.
 *
 * **It ships in the MAIN bundle**, as `./index.ts` does (that file imports this one statically), so
 * the same rule holds here: wiring only, both pages arrive through `lazy()`, and the only host
 * module it may import is `@/plugins/api/ui-wiring`.
 */
import { EnvelopeIcon } from '@heroicons/react/24/outline'
import {
  INBOX_MESSAGE_SUBJECT,
  INBOX_SETTINGS_SUBJECT,
} from '@rocketflare/shared/plugins/inbox/index'
import { createElement, lazy, Suspense } from 'react'
import type { NavGuard } from '@/plugins/api/ui-wiring'

const InboxPage = lazy(() => import('./pages/InboxPage'))
const InboxSettingsPage = lazy(() => import('./pages/InboxSettings'))

const readInbox: NavGuard = { action: 'read', subject: INBOX_MESSAGE_SUBJECT }

export const inboxRoutes = [{ path: '/inbox', Component: InboxPage, guard: readInbox }]

export const inboxNav = [
  { items: [{ to: '/inbox', label: 'Inbox', icon: EnvelopeIcon, guard: readInbox }] },
]

export const inboxSettingsTabs = ({
  can,
}: {
  can: (action: string, subject: string) => boolean
}) =>
  can('read', INBOX_SETTINGS_SUBJECT)
    ? [
        {
          id: 'inbox',
          label: 'Inbox',
          icon: createElement(EnvelopeIcon, { className: 'w-4 h-4' }),
          content: createElement(Suspense, { fallback: null }, createElement(InboxSettingsPage)),
        },
      ]
    : []
