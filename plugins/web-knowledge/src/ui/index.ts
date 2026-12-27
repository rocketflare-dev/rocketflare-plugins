/**
 * `web-knowledge`, UI entry: nothing but the old address. 4.x had a page of its own at
 * `/settings?tab=web-search`. The kit sends the link of a tab like this one to the page of its
 * unit's integration, `/settings/integrations/web`, and shows no second item in the menu.
 *
 * The guard is the integrations pages' own, so whoever cannot open that page has no empty tab.
 */
import type { UiPlugin } from '@rocketflare/kit-sdk/ui-wiring'
import { webKnowledgeShared } from '../contracts/index'

export const webKnowledgeUi = {
  shared: webKnowledgeShared,
  routes: [],
  settingsTabs: () => [
    {
      id: 'web-search',
      label: 'Web search',
      content: null,
      guard: [{ feature: 'integrations' }, { action: 'manage', subject: 'Integration' }],
    },
  ],
} satisfies UiPlugin<typeof webKnowledgeShared>
