/**
 * `global-search` — the UI ASSEMBLY (`plugin.json` `scaffold.assembly.ui`), written by
 * `pnpm plugin convert`: the engine's unit (the package's `./ui`, which names no
 * pages) with the scaffold's pages attached by `withPages`. The UI barrel
 * imports this file. It is scaffold: an app may change what it attaches here, and the engine
 * never imports it back.
 *
 * It ships in the MAIN bundle: wiring only, every page through `lazy(() => import(…))`.
 *
 * From `apps/web/src/plugins/global-search/ui/routes.ts`, which it replaces:
 *
 * The UI half's MOUNT (`plugin.json` `scaffold.assembly.ui`): the results page's route
 * and the Settings → Search tab — the one file through which the plugin's engine (`./index.ts`,
 * the `UiPlugin`) reaches its pages. The pages are scaffold — the example an app rewrites — so the
 * boundary is one import wide.
 *
 * **It ships in the MAIN bundle**, as `./index.ts` does (that file imports this one statically):
 * wiring only, each page arrives as `lazy(() => import(...))`, and the only host module it may
 * import is `@rocketflare/kit-sdk/ui-wiring`.
 */

import { MagnifyingGlassIcon } from '@heroicons/react/24/outline'
import type { UiPlugin } from '@rocketflare/kit-sdk/ui-wiring'
import { withPages } from '@rocketflare/kit-sdk/ui-wiring'
import {
  GLOBAL_SEARCH_CONFIG_SUBJECT,
  GLOBAL_SEARCH_PAGE_PATH,
} from '@rocketflare/plugin-global-search/contracts'
import { globalSearchUiEngine } from '@rocketflare/plugin-global-search/ui'
import { createElement, lazy, Suspense } from 'react'

const SearchPage = lazy(() => import('./ui/pages/SearchPage'))
const SearchSettingsPage = lazy(() => import('./ui/pages/SearchSettings'))

/** `/search/all`, the full results page the palette's "Search everything" row opens. */
export const globalSearchRoutes = [{ path: GLOBAL_SEARCH_PAGE_PATH, Component: SearchPage }]

/** Settings → Re-ranking, the model that reorders results, for whoever may manage it (owners, admins). */
export const globalSearchSettingsTabs: NonNullable<UiPlugin['settingsTabs']> = ({ can }) =>
  can('manage', GLOBAL_SEARCH_CONFIG_SUBJECT)
    ? [
        {
          id: 'search',
          label: 'Re-ranking',
          // It orders what a search finds, and connects nothing: not one of the Integrations.
          group: 'Knowledge',
          icon: createElement(MagnifyingGlassIcon, { className: 'w-4 h-4' }),
          content: createElement(Suspense, { fallback: null }, createElement(SearchSettingsPage)),
        },
      ]
    : []

export const globalSearchUi = withPages(globalSearchUiEngine, {
  routes: globalSearchRoutes,
  settingsTabs: globalSearchSettingsTabs,
})
