/**
 * `web-knowledge` — the UI ASSEMBLY (`plugin.json` `scaffold.assembly.ui`): the Settings → Web
 * search tab, attached to the engine's UI half (`@rocketflare/plugin-web-knowledge/ui`) with
 * `withPages`. The UI barrel imports this file, not the engine. It is scaffold, and the engine
 * never imports it back.
 *
 * **It ships in the MAIN bundle**: wiring only, the page arrives as `lazy(() => import(...))`, and
 * the only host module it may import is `@rocketflare/kit-sdk/ui-wiring`.
 *
 * The tab is for anyone who may READ the configuration. The page itself turns read-only for
 * members; hiding it from them would leave them guessing why the assistant can (or cannot) search
 * the web. The lazy page gets its OWN `Suspense`: the nearest boundary otherwise is the whole
 * settings route, which would blank the tab strip while the chunk loads.
 */
import { GlobeAltIcon } from '@heroicons/react/24/outline'
import { withPages } from '@rocketflare/kit-sdk/ui-wiring'
import { WEB_SEARCH_CONFIG_SUBJECT } from '@rocketflare/plugin-web-knowledge/contracts'
import { webKnowledgeUiEngine } from '@rocketflare/plugin-web-knowledge/ui'
import { createElement, lazy, Suspense } from 'react'

const WebSearchSettingsPage = lazy(() => import('./ui/pages/WebSearchSettings'))

export const webKnowledgeUi = withPages(webKnowledgeUiEngine, {
  settingsTabs: ({ can }) =>
    can('read', WEB_SEARCH_CONFIG_SUBJECT)
      ? [
          {
            id: 'web-search',
            label: 'Web search',
            icon: createElement(GlobeAltIcon, { className: 'w-4 h-4' }),
            content: createElement(
              Suspense,
              { fallback: null },
              createElement(WebSearchSettingsPage)
            ),
          },
        ]
      : [],
})
