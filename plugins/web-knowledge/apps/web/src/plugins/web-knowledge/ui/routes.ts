/**
 * The UI half's MOUNT (`rocketflare-plugin.json` `scaffold.mounts.ui`): the Settings → Web search
 * tab, the one file through which the plugin's engine (`./index.ts`, the `UiPlugin`) reaches its
 * page. The page is scaffold — the example an app rewrites — so the boundary is one import wide.
 *
 * **It ships in the MAIN bundle**, as `./index.ts` does (that file imports this one statically):
 * wiring only, the page arrives as `lazy(() => import(...))`, and the only host module it may
 * import is `@/plugins/api/ui-wiring`.
 *
 * The tab is for anyone who may READ the configuration. The page itself turns read-only for
 * members; hiding it from them would leave them guessing why the assistant can (or cannot) search
 * the web. The lazy page gets its OWN `Suspense`: the nearest boundary otherwise is the whole
 * settings route, which would blank the tab strip while the chunk loads.
 */
import { GlobeAltIcon } from '@heroicons/react/24/outline'
import { WEB_SEARCH_CONFIG_SUBJECT } from '@rocketflare/shared/plugins/web-knowledge/index'
import { createElement, lazy, Suspense } from 'react'
import type { UiPlugin } from '@/plugins/api/ui-wiring'

const WebSearchSettingsPage = lazy(() => import('./pages/WebSearchSettings'))

export const webKnowledgeSettingsTabs: NonNullable<UiPlugin['settingsTabs']> = ({ can }) =>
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
    : []
