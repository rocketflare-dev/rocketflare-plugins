/**
 * `web-knowledge` — UI entry. **Ships in the main bundle**, so it wires and renders nothing: the
 * settings tab and its lazy page come from `./routes.ts` (the UI half's mount), and the only host
 * module imported is the wiring half of the UI kit.
 *
 * One tab, "Web search", in `/settings` — for anyone who may READ the configuration (see
 * `./routes.ts`).
 */
import { webKnowledgeShared } from '@rocketflare/shared/plugins/web-knowledge/index'
import type { UiPlugin } from '@/plugins/api/ui-wiring'
import { webKnowledgeQueryKeys } from './query-keys'
// The settings page is scaffold, reached through its one mount.
import { webKnowledgeSettingsTabs } from './routes'

export const webKnowledgeUi = {
  shared: webKnowledgeShared,
  routes: [],
  settingsTabs: webKnowledgeSettingsTabs,
  queryKeys: webKnowledgeQueryKeys,
} satisfies UiPlugin<typeof webKnowledgeShared>
