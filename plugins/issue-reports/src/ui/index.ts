/**
 * `issue-reports` — the ENGINE, UI half (`./ui`). **Ships in the main bundle**, so it wires and
 * renders nothing: the two pages and the nav item are scaffold, attached by the scaffold's UI
 * assembly (`apps/web/src/plugins/issue-reports/ui.ts`) with `withPages`. That file, not this one,
 * is what the UI barrel imports, and nothing here imports it back.
 */

import type { UiPlugin } from '@rocketflare/kit-sdk/ui-wiring'
import { issueReportsShared } from '../contracts/index'
import { issueReportsQueryKeys } from './query-keys'

export const issueReportsUiEngine = {
  shared: issueReportsShared,
  queryKeys: issueReportsQueryKeys,
} satisfies Omit<UiPlugin<typeof issueReportsShared>, 'routes'>
