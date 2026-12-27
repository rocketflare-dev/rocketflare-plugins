/**
 * `inbox` — the UI ASSEMBLY (`plugin.json` `scaffold.assembly.ui`): the engine's unit (the
 * package's `./ui`, which names no pages) with the inbox page's route and nav item and the
 * Settings → Inbox tab attached by `withPages`. The UI barrel imports this file. It is scaffold:
 * an app may change what it attaches here, and the engine never imports it back.
 *
 * **It ships in the MAIN bundle**: wiring only, both pages arrive through `lazy()`, and the only
 * kit module it imports is `@rocketflare/kit-sdk/ui-wiring`.
 */

import { EnvelopeIcon } from '@heroicons/react/24/outline'
import type { NavGuard } from '@rocketflare/kit-sdk/ui-wiring'
import { withPages } from '@rocketflare/kit-sdk/ui-wiring'
import { INBOX_MESSAGE_SUBJECT, INBOX_SETTINGS_SUBJECT } from '@rocketflare/plugin-inbox/contracts'
import { inboxUiEngine } from '@rocketflare/plugin-inbox/ui'
import { createElement, lazy, Suspense } from 'react'

const InboxPage = lazy(() => import('./ui/pages/InboxPage'))
const InboxSettingsPage = lazy(() => import('./ui/pages/InboxSettings'))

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
          // The organisation's own address and who may write to it: no account anybody connects, so not
          // under Integrations, where a tab with no group goes.
          group: 'Workspace',
          icon: createElement(EnvelopeIcon, { className: 'w-4 h-4' }),
          content: createElement(Suspense, { fallback: null }, createElement(InboxSettingsPage)),
        },
      ]
    : []

export const inboxUi = withPages(inboxUiEngine, {
  routes: inboxRoutes,
  nav: inboxNav,
  settingsTabs: inboxSettingsTabs,
})
