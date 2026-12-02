/**
 * `global-search` — UI entry. **Ships in the main bundle**, so it wires and renders nothing: the
 * header trigger, the results page and the settings tab each arrive through `lazy()`, and the
 * only host modules imported are the wiring half of the UI kit and the plugin types.
 *
 * - `header`: the search box in the middle of the top bar, for every signed-in member (the
 *   providers decide what each reader may find, server-side). It loads the palette on first use.
 * - `routes`: `/search/all`, the full results page the palette's "Search everything" row opens.
 * - `settingsTabs`: Settings → Search, the re-ranker, for whoever may manage it (owners, admins).
 * - `extensions['global-search.commands']`: palette commands for the kit's pages (`./commands.ts`).
 */
import {
  globalSearchShared,
  SEARCH_COMMANDS_EXTENSION,
} from '@rocketflare/shared/plugins/global-search/index'
import { lazy } from 'react'
import type { UiPlugin } from '@/plugins/api/ui-wiring'
import { KIT_COMMANDS } from './commands'
import { globalSearchQueryKeys } from './query-keys'
// The two pages are scaffold, reached through their one mount; the header trigger is engine.
import { globalSearchRoutes, globalSearchSettingsTabs } from './routes'

const GlobalSearchTrigger = lazy(() => import('./header/GlobalSearchTrigger'))

export const globalSearchUi = {
  shared: globalSearchShared,
  routes: globalSearchRoutes,
  header: [{ id: 'search', Component: GlobalSearchTrigger, placement: 'center' }],
  settingsTabs: globalSearchSettingsTabs,
  queryKeys: globalSearchQueryKeys,
  /** Commands for the kit's own pages, through the key any plugin uses (`./commands.ts`). */
  extensions: { [SEARCH_COMMANDS_EXTENSION]: KIT_COMMANDS },
} satisfies UiPlugin<typeof globalSearchShared>
