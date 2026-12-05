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

import type { UiPlugin } from '@rocketflare/kit-sdk/ui-wiring'
import { lazy } from 'react'
import { globalSearchShared, SEARCH_COMMANDS_EXTENSION } from '../contracts/index'
import { KIT_COMMANDS } from './commands'
import { globalSearchQueryKeys } from './query-keys'

const GlobalSearchTrigger = lazy(() => import('./header/GlobalSearchTrigger'))

export const globalSearchUiEngine = {
  shared: globalSearchShared,
  header: [{ id: 'search', Component: GlobalSearchTrigger, placement: 'center' }],
  queryKeys: globalSearchQueryKeys,
  /** Commands for the kit's own pages, through the key any plugin uses (`./commands.ts`). */
  extensions: { [SEARCH_COMMANDS_EXTENSION]: KIT_COMMANDS },
} satisfies Omit<UiPlugin<typeof globalSearchShared>, 'routes'>
