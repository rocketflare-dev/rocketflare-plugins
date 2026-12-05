/**
 * `web-knowledge` — the ENGINE, UI half (`./ui`). **Ships in the main bundle**, so it wires and
 * renders nothing: the settings tab and its lazy page are scaffold, attached by the scaffold's UI
 * assembly (`apps/web/src/plugins/web-knowledge/ui.ts`) with `withPages`. That file, not this one,
 * is what the UI barrel imports, and nothing here imports it back.
 */

import type { UiPlugin } from '@rocketflare/kit-sdk/ui-wiring'
import { webKnowledgeShared } from '../contracts/index'
import { webKnowledgeQueryKeys } from './query-keys'

export const webKnowledgeUiEngine = {
  shared: webKnowledgeShared,
  queryKeys: webKnowledgeQueryKeys,
} satisfies Omit<UiPlugin<typeof webKnowledgeShared>, 'routes'>
