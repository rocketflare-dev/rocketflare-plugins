/**
 * `inbox` — the engine's UI half: the shared contracts and the query keys, and no pages. The app's
 * UI assembly (`apps/web/src/plugins/inbox/ui.ts`) attaches the page, nav item and settings tab
 * with `withPages`, each page `lazy()`, so this rides in the main bundle and stays small.
 */

import type { UiPlugin } from '@rocketflare/kit-sdk/ui-wiring'
import { inboxShared } from '../contracts/index'
import { inboxQueryKeys } from './query-keys'

export const inboxUiEngine = {
  shared: inboxShared,
  queryKeys: inboxQueryKeys,
} satisfies Omit<UiPlugin<typeof inboxShared>, 'routes'>
