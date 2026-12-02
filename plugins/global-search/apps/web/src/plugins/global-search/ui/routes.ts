/**
 * The UI half's MOUNT (`rocketflare-plugin.json` `scaffold.mounts.ui`): the results page's route
 * and the Settings → Search tab — the one file through which the plugin's engine (`./index.ts`,
 * the `UiPlugin`) reaches its pages. The pages are scaffold — the example an app rewrites — so the
 * boundary is one import wide.
 *
 * **It ships in the MAIN bundle**, as `./index.ts` does (that file imports this one statically):
 * wiring only, each page arrives as `lazy(() => import(...))`, and the only host module it may
 * import is `@/plugins/api/ui-wiring`.
 */
import { MagnifyingGlassIcon } from '@heroicons/react/24/outline'
import {
  GLOBAL_SEARCH_CONFIG_SUBJECT,
  GLOBAL_SEARCH_PAGE_PATH,
} from '@rocketflare/shared/plugins/global-search/index'
import { createElement, lazy, Suspense } from 'react'
import type { UiPlugin } from '@/plugins/api/ui-wiring'

const SearchPage = lazy(() => import('./pages/SearchPage'))
const SearchSettingsPage = lazy(() => import('./pages/SearchSettings'))

/** `/search/all`, the full results page the palette's "Search everything" row opens. */
export const globalSearchRoutes = [{ path: GLOBAL_SEARCH_PAGE_PATH, Component: SearchPage }]

/** Settings → Search, the re-ranker, for whoever may manage it (owners, admins). */
export const globalSearchSettingsTabs: NonNullable<UiPlugin['settingsTabs']> = ({ can }) =>
  can('manage', GLOBAL_SEARCH_CONFIG_SUBJECT)
    ? [
        {
          id: 'search',
          label: 'Search',
          icon: createElement(MagnifyingGlassIcon, { className: 'w-4 h-4' }),
          content: createElement(Suspense, { fallback: null }, createElement(SearchSettingsPage)),
        },
      ]
    : []
